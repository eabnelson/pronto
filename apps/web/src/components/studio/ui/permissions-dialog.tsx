"use client";
import { VerificationBadge } from "./verification-badge";
import { useEffect, useRef, useState } from "react";
import type { CloudActor, PeopleGraph } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { IdentityBadge } from "./identity-badge";
import s from "../studio-app.module.css";
import { ListPlaceholder } from "./loading-placeholder";
import { Menu } from "./menu";
import { SelectMenu } from "./select-menu";
import { Icon } from "../icons";
import { useActionStates } from "../use-action-states";

type Actions = (actionId: string, input?: Record<string, unknown>) => Promise<{ data?: unknown }>;
type Role = "viewer" | "editor";
/** The dialog's changes, each with its own busy and error state: the Public switch, Add, and each person's row. */
type Change = "visibility" | "add" | `person:${string}`;
/** Puts back the role someone had before a removal or role change. */
type Undo = { name: string; restore: () => Promise<unknown> };
const CHANGE_FAILED = "That change didn’t save. Try again.";

/** What a role means for each kind of profile; people can only ever be viewed. */
export function roleOptions(kind: CloudActor["kind"]): { value: Role; label: string; hint: string }[] {
  const viewer = {
    value: "viewer" as const,
    label: "Viewer",
    hint: kind === "space" ? "Can see what is in this Space" : "Can see this profile and its posts",
  };
  if (kind === "person") return [viewer];
  return [
    viewer,
    {
      value: "editor",
      label: "Editor",
      hint: kind === "agent" ? "Can prompt this agent in your cloud" : "Can post in this Space",
    },
  ];
}

type Contact = PeopleGraph["people"][number];
/** Someone else's agent, given access like a person; the Studio's own agents already have the owner's reach. */
const isAgent = (p: Contact) => p.kind === "agent";
/** "Sam Rivera's agent" beside an agent Contact. */
const agentLine = (p: Contact) => (p.agent?.ownerName ? `${p.agent.ownerName}’s agent` : "Agent");
/** An agent's Edit means it can act there when someone who can post asks it. */
const roleHint = (p: Contact, hint: string | undefined, role: Role) =>
  isAgent(p)
    ? `${agentLine(p)} · ${role === "editor" ? "Can post in this Space" : "Can see what is in this Space"}`
    : hint;

/** "Ann", "Ann and Remy", or "Ann and 2 others". */
function peopleNames(people: { name: string }[]) {
  const [first, second] = people;
  if (!first) return "";
  if (!second) return first.name;
  return people.length === 2 ? `${first.name} and ${second.name}` : `${first.name} and ${people.length - 1} others`;
}

/**
 * Who can see or use one profile or Space. A Space has Viewers and Editors,
 * people and agents alike: the ones listed here are its two Zo groups, so what
 * is set here is what Zo enforces. Workspace owners, and anyone made a Viewer
 * or an Editor of every Space, are shown too; that is not changed per Space.
 */
export function PermissionsDialog({
  actor,
  isOwner,
  actions,
  loadPeople,
  refresh,
  onClose,
  onToast,
}: {
  actor: CloudActor;
  isOwner: boolean;
  actions: Actions;
  loadPeople: () => Promise<PeopleGraph>;
  refresh: () => Promise<void>;
  onClose: () => void;
  /** A short confirmation, with Undo when the change can be put back. */
  onToast?: (text: string, undo?: () => void) => void;
}) {
  const [graph, setGraph] = useState<PeopleGraph | null>(null);
  const [loadError, setLoadError] = useState("");
  const changes = useActionStates<Change>({ fallback: CHANGE_FAILED });
  /** Only the latest read of the people applies, when changes finish side by side. */
  const loads = useRef(0);
  const [adding, setAdding] = useState<{ personIds: string[]; role: Role }>({ personIds: [], role: "viewer" });
  const options = roleOptions(actor.kind);

  useEffect(() => {
    let live = true;
    loadPeople()
      .then((g) => {
        if (live) setGraph(g);
      })
      .catch(() => {
        if (live) setLoadError("Couldn’t load people.");
      });
    return () => {
      live = false;
    };
  }, [loadPeople]);

  // Each change runs on its own (ADR 0060). Changes to the same thing run one
  // after another: an Undo pressed in a toast while that person's change saves
  // waits its turn, and their row stays busy until the last one finishes.
  const settle = async () => {
    await refresh();
    const load = ++loads.current;
    const g = await loadPeople();
    if (load === loads.current) setGraph(g);
  };
  const run = (change: Change, work: () => Promise<void>, done?: string, undo?: Undo) => {
    void changes.run(
      change,
      async () => {
        await work();
        await settle();
        if (done) onToast?.(done, undo && (() => restore(change, undo)));
      },
      { queue: true },
    );
  };
  // Undo runs once its notice is gone, and after a removal the person has no
  // row to show an error in, so a failed Undo comes back as a notice whose
  // Undo tries again (as on iOS).
  const restore = (change: Change, undo: Undo) => {
    let failure = "";
    void changes
      .run(
        change,
        async () => {
          try {
            await undo.restore();
          } catch (error) {
            failure = error instanceof Error && error.message ? error.message : CHANGE_FAILED;
            throw error;
          }
          await settle();
        },
        { queue: true },
      )
      .then((outcome) => {
        if (outcome !== "failed" || !failure) return;
        changes.dismiss(change);
        onToast?.(`Couldn’t restore ${undo.name}’s access. ${failure}`, () => restore(change, undo));
      });
  };
  const changeError = (change: Change) =>
    changes.error(change) && (
      <p className={s.permissionError} role="alert">
        {changes.error(change)}
      </p>
    );
  const rootSpaceId = actor.spaceId;
  const access =
    graph && rootSpaceId
      ? graph.relationships
          .filter((r) => r.spaceId === rootSpaceId && (r.role === "collaborator" || r.role === "viewer"))
          .map((r) => ({
            person: graph.people.find((p) => p.id === r.personId),
            role: r.role === "collaborator" ? ("editor" as Role) : ("viewer" as Role),
            // There as a workspace owner, or for being in every Space, not by this Space's own list.
            given: r.inheritedFrom[0] ?? null,
          }))
          .filter(
            (entry): entry is { person: PeopleGraph["people"][number]; role: Role; given: string | null } =>
              entry.person !== undefined,
          )
      : [];
  const candidates = graph
    ? graph.people.filter(
        (p) =>
          p.kind !== "app" &&
          !p.owner &&
          p.status === "active" &&
          !p.agent?.yours &&
          // Whoever made a Space always edits it. Home has no maker.
          (actor.home || p.id !== actor.ownerId) &&
          // A Viewer of every Space can still be made an Editor of this one.
          !access.some((a) => a.person.id === p.id && !(a.given && a.role === "viewer")),
      )
    : [];
  const setAccess = (personId: string, role: Role) =>
    actions("person.access.set", {
      payload: { personId, rootSpaceId, role: role === "editor" ? "collaborator" : "viewer" },
    });
  const isSpace = actor.kind === "space";
  /** A profile's Public switch. A Space has none: who is in it is its Viewers and Editors. */
  const switchOn = !isSpace && actor.visibility === "public";
  const setVisibility = (visibility: "private" | "public") =>
    actions("studio.profile.update", {
      actorId: actor.id,
      name: actor.name,
      handle: actor.handle,
      bio: actor.bio,
      visibility,
    });

  return (
    <Dialog title={isSpace ? `Share ${actor.name}` : `Permissions for ${actor.name}`} onClose={onClose}>
      <div className={s.permissions}>
        {isOwner && !isSpace && (
          <section aria-labelledby="permissions-visibility">
            <div className={s.permissionRow}>
              <div>
                <strong id="permissions-visibility">Public</strong>
                <span className={s.muted}>
                  {switchOn ? "Anyone with the link can see it." : "Only you and the people listed below can see it."}
                </span>
                {changeError("visibility")}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={switchOn}
                aria-labelledby="permissions-visibility"
                className={`${s.switch} ${switchOn ? s.switchOn : ""}`}
                disabled={changes.busy("visibility")}
                onClick={() =>
                  run("visibility", async () => {
                    await setVisibility(switchOn ? "private" : "public");
                  })
                }
              >
                <span />
              </button>
            </div>
          </section>
        )}

        <section aria-labelledby="permissions-people">
          <h3 id="permissions-people">People with access</h3>
          <p className={s.muted}>
            {actor.kind === "agent"
              ? "Viewers can see this agent’s profile. Editors can also prompt it in your cloud. This never changes what they can see in your spaces."
              : actor.kind === "person"
                ? "Viewers can see this profile and its posts. This never changes what they can see in your spaces."
                : "Viewers can see this Space; Editors can also post in it. People and agents are added the same way. Each Space has its own list, besides the workspace’s owners and whoever is in every Space."}
          </p>
          {!graph && !loadError && (
            <ListPlaceholder
              label="Loading people…"
              rowClassName={s.permissionRow}
              listClassName={s.permissionList}
              avatar={32}
              trailing
              count={2}
            />
          )}
          {access.length === 0 && graph && <p className={s.muted}>Nobody else has access yet.</p>}
          <ul className={s.permissionList} aria-label="People with access">
            {access.map(({ person, role, given }) => (
              <li key={person.id} className={s.permissionRow}>
                <IdentityBadge
                  value={person.profile?.avatarUrl ?? person.avatarUrl}
                  name={person.name}
                  seed={person.profile?.id ?? person.id}
                  size={32}
                  round
                />
                <div>
                  <strong className={s.verifiedName}>
                    {person.name}
                    <VerificationBadge verified={person.verified} />
                  </strong>
                  <span className={s.muted}>
                    {given
                      ? `${isAgent(person) ? `${agentLine(person)} · ` : ""}${
                          given === "owner"
                            ? "Workspace owner. Owners edit every Space."
                            : "In every Space. Change that from their profile."
                        }`
                      : roleHint(person, options.find((o) => o.value === role)?.hint, role)}
                  </span>
                  {changeError(`person:${person.id}`)}
                </div>
                {given ? (
                  <span className={s.badge}>{role === "editor" ? "Editor" : "Viewer"}</span>
                ) : options.length > 1 ? (
                  <SelectMenu
                    label={`Role for ${person.name}`}
                    value={role}
                    disabled={changes.busy(`person:${person.id}`)}
                    onChange={(value) => {
                      const next = value as Role;
                      if (next === role) return;
                      run(
                        `person:${person.id}`,
                        async () => {
                          await setAccess(person.id, next);
                        },
                        `${person.name} is now ${next === "editor" ? "an editor" : "a viewer"}.`,
                        { name: person.name, restore: () => setAccess(person.id, role) },
                      );
                    }}
                    options={options.map((o) => ({ value: o.value, label: o.label, description: o.hint }))}
                  />
                ) : (
                  <span className={s.badge}>Viewer</span>
                )}
                {!given && (
                  <button
                    type="button"
                    className={s.smallButton}
                    disabled={changes.busy(`person:${person.id}`)}
                    aria-label={`Remove ${person.name}`}
                    onClick={() =>
                      run(
                        `person:${person.id}`,
                        async () => {
                          await actions("person.access.revoke", { payload: { personId: person.id, rootSpaceId } });
                        },
                        `${person.name} removed.${!isSpace && actor.visibility === "public" ? " Public viewing remains available." : ""}`,
                        { name: person.name, restore: () => setAccess(person.id, role) },
                      )
                    }
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {graph && candidates.length > 0 && rootSpaceId && (
            <form
              className={s.permissionAdd}
              onSubmit={(e) => {
                e.preventDefault();
                const people = candidates.filter((p) => adding.personIds.includes(p.id));
                if (!people.length) return;
                // Someone added back starts clean, without an error left from before they were removed.
                for (const person of people) changes.dismiss(`person:${person.id}`);
                run(
                  "add",
                  async () => {
                    for (const person of people) await setAccess(person.id, adding.role);
                    setAdding({ personIds: [], role: adding.role });
                  },
                  `${peopleNames(people)} added as ${adding.role}${people.length > 1 ? "s" : ""}.`,
                );
              }}
            >
              <Menu
                label="Add people"
                variant="picker"
                align="start"
                searchPlaceholder={candidates.some(isAgent) ? "Search people and agents" : "Search people"}
                disabled={changes.busy("add")}
                className={s.selectTrigger}
                items={candidates.map((p) => ({
                  label: p.name,
                  ...(isAgent(p) ? { description: agentLine(p) } : p.verified ? { description: "Verified" } : {}),
                  leading: (
                    <IdentityBadge
                      value={p.profile?.avatarUrl ?? p.avatarUrl}
                      name={p.name}
                      seed={p.profile?.id ?? p.id}
                      size={28}
                      round
                    />
                  ),
                  selected: adding.personIds.includes(p.id),
                  checkbox: true,
                  keepOpen: true,
                  onSelect: () =>
                    setAdding((a) => ({
                      ...a,
                      personIds: a.personIds.includes(p.id)
                        ? a.personIds.filter((id) => id !== p.id)
                        : [...a.personIds, p.id],
                    })),
                }))}
              >
                <span>
                  {adding.personIds.length
                    ? peopleNames(candidates.filter((p) => adding.personIds.includes(p.id)))
                    : candidates.some(isAgent)
                      ? "Add people or agents…"
                      : "Add people…"}
                </span>
                <Icon name="chevron" size={14} />
              </Menu>
              {options.length > 1 && (
                <SelectMenu
                  label="Role"
                  disabled={changes.busy("add")}
                  value={adding.role}
                  onChange={(role) => setAdding((a) => ({ ...a, role: role as Role }))}
                  options={options.map((o) => ({ value: o.value, label: o.label, description: o.hint }))}
                />
              )}
              <button className={s.button} disabled={changes.busy("add") || !adding.personIds.length}>
                Add
              </button>
            </form>
          )}
          {changeError("add")}
        </section>

        {loadError && (
          <p className={s.identityError} role="alert">
            {loadError}
          </p>
        )}
      </div>
    </Dialog>
  );
}
