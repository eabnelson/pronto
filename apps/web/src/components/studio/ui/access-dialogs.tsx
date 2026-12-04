"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { CloudActor, PeopleGraph } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { IdentityBadge } from "./identity-badge";
import { ListPlaceholder } from "./loading-placeholder";
import { Menu } from "./menu";
import { Avatar } from "./primitives";
import { Icon } from "../icons";
import s from "../studio-app.module.css";
import { useActionStates } from "../use-action-states";

/**
 * Who views and who edits, seen from either side. A Space lists its Editors
 * and its Viewers; a person or an agent lists the Spaces they edit and the
 * Spaces they view. Both are the same two lists per Space (its two Zo groups),
 * so a change made in one shows in the other. A Viewer reads and likes; an
 * Editor also posts and replies. People and agents are placed the same way.
 */

type Actions = (actionId: string, input?: Record<string, unknown>) => Promise<{ data?: unknown }>;
type Role = "editor" | "viewer";
const CHANGE_FAILED = "That change didn’t save. Try again.";

type Row = {
  id: string;
  name: string;
  leading: ReactNode;
  /** Why they are here when it is not this list's own doing, such as "Workspace owner". */
  note?: string | undefined;
  /** Left out when this row cannot be removed here. */
  onRemove?: (() => void) | undefined;
};
type Choice = { id: string; label: string; description?: string | undefined; leading: ReactNode };

/** One of the two lists: its rows, an optional "all" switch above them, and a picker that adds to it. */
function AccessList({
  title,
  all,
  rows,
  empty,
  add,
  busy,
  error,
}: {
  title: string;
  /** The switch that puts someone in every Space. When on, `covers` stands in for the rows. */
  all?:
    | { label: string; hint: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void; covers: string }
    | undefined;
  rows: Row[];
  empty: string;
  add?: { label: string; search: string; choices: Choice[]; onAdd: (id: string) => void } | undefined;
  busy: boolean;
  error: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {all && (
        <div className={s.permissionRow}>
          <div>
            <strong id={`${id}-all`}>{all.label}</strong>
            <span className={s.muted}>{all.hint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={all.on}
            aria-labelledby={`${id}-all`}
            className={`${s.switch} ${all.on ? s.switchOn : ""}`}
            disabled={all.disabled || busy}
            onClick={() => all.onChange(!all.on)}
          >
            <span />
          </button>
        </div>
      )}
      {all?.on ? (
        <p className={s.muted}>{all.covers}</p>
      ) : (
        <>
          {rows.length === 0 && <p className={s.muted}>{empty}</p>}
          <ul className={s.permissionList} aria-label={title}>
            {rows.map((row) => (
              <li key={row.id} className={s.permissionRow}>
                {row.leading}
                <div>
                  <strong>{row.name}</strong>
                  {row.note && <span className={s.muted}>{row.note}</span>}
                </div>
                {row.onRemove && (
                  <button
                    type="button"
                    className={s.smallButton}
                    disabled={busy}
                    aria-label={`Remove ${row.name} from ${title}`}
                    onClick={row.onRemove}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {add && add.choices.length > 0 && (
            <div className={s.permissionAdd}>
              <Menu
                label={add.label}
                variant="picker"
                align="start"
                searchPlaceholder={add.search}
                disabled={busy}
                className={s.selectTrigger}
                items={add.choices.map((choice) => ({
                  label: choice.label,
                  ...(choice.description ? { description: choice.description } : {}),
                  leading: choice.leading,
                  onSelect: () => add.onAdd(choice.id),
                }))}
              >
                <span>{add.label}…</span>
                <Icon name="chevron" size={14} />
              </Menu>
            </div>
          )}
        </>
      )}
      {error}
    </section>
  );
}

/** Runs one change at a time per list, then reads everything again. */
function useChanges(reload: () => Promise<void>) {
  const changes = useActionStates<Role>({ fallback: CHANGE_FAILED });
  const run = (list: Role, work: () => Promise<unknown>) =>
    void changes.run(
      list,
      async () => {
        await work();
        await reload();
      },
      { queue: true },
    );
  const error = (list: Role) =>
    changes.error(list) && (
      <p className={s.permissionError} role="alert">
        {changes.error(list)}
      </p>
    );
  return { run, error, busy: changes.busy("editor") || changes.busy("viewer") };
}

const loading = (label: string) => (
  <ListPlaceholder
    label={label}
    rowClassName={s.permissionRow}
    listClassName={s.permissionList}
    avatar={32}
    trailing
    count={3}
  />
);
const failed = (message: string) => (
  <p className={s.permissionError} role="alert">
    {message}
  </p>
);

type Contact = PeopleGraph["people"][number];
const badge = (person: Contact, size = 32) => (
  <IdentityBadge
    value={person.profile?.avatarUrl ?? person.avatarUrl}
    name={person.name}
    seed={person.profile?.id ?? person.id}
    size={size}
    round
  />
);
/** Why someone is in a Space when its own lists did not put them there. */
const GIVEN: Record<string, (role: Role) => string> = {
  owner: () => "Workspace owner",
  maker: () => "Made this Space",
  everywhere: (role) => (role === "editor" ? "Edits all Spaces" : "Views all Spaces"),
};

/** A Space's people: who edits it and who views it, with a picker under each list to add more. */
export function SpacePeopleDialog({
  space,
  canChange,
  actions,
  refresh,
  onClose,
}: {
  space: CloudActor;
  /** Whether you may add and remove: a workspace owner, or whoever made the Space. */
  canChange: boolean;
  actions: Actions;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const [graph, setGraph] = useState<PeopleGraph | null>(null);
  const [loadError, setLoadError] = useState("");
  const loads = useRef(0);
  const load = useCallback(async () => {
    const turn = ++loads.current;
    const read = ((await actions("studio.space.access.read", { actorId: space.id })).data as { graph: PeopleGraph })
      .graph;
    if (turn === loads.current) setGraph(read);
  }, [actions, space.id]);
  useEffect(() => {
    load().catch(() => setLoadError("Couldn’t load who is in this Space."));
  }, [load]);
  const { run, error, busy } = useChanges(async () => void (await Promise.all([load(), refresh()])));

  const set = (personId: string, role: Role) =>
    run(role, () =>
      actions("person.access.set", {
        payload: { personId, rootSpaceId: space.id, role: role === "editor" ? "collaborator" : "viewer" },
      }),
    );
  const remove = (personId: string, from: Role) =>
    run(from, () => actions("person.access.revoke", { payload: { personId, rootSpaceId: space.id } }));

  const people = (graph?.people ?? []).filter((person) => person.kind !== "app" && person.status === "active");
  const held = new Map(
    (graph?.relationships ?? [])
      .filter((row) => row.spaceId === space.id)
      .map((row) => [
        row.personId,
        { role: row.role === "collaborator" ? ("editor" as Role) : ("viewer" as Role), given: row.inheritedFrom[0] },
      ]),
  );
  const rows = (role: Role): Row[] =>
    people.flatMap((person) => {
      const place = held.get(person.id);
      if (place?.role !== role) return [];
      return [
        {
          id: person.id,
          name: person.name,
          leading: badge(person),
          note: [person.kind === "agent" ? "Agent" : "", place.given ? GIVEN[place.given]?.(role) : ""]
            .filter(Boolean)
            .join(" · "),
          onRemove: canChange && !place.given ? () => remove(person.id, role) : undefined,
        },
      ];
    });
  /** Who a list can take: anyone not in the Space, and anyone the other list holds, who then moves over. */
  const choices = (role: Role): Choice[] =>
    people.flatMap((person) => {
      const place = held.get(person.id);
      if (place?.role === role || place?.given === "owner" || place?.given === "maker") return [];
      // Someone who edits all Spaces cannot be made only a Viewer of this one.
      if (place?.given === "everywhere" && role === "viewer") return [];
      const now = place ? (place.role === "editor" ? "Editor now" : "Viewer now") : "";
      return [
        {
          id: person.id,
          label: person.name,
          description: [person.kind === "agent" ? "Agent" : "", now].filter(Boolean).join(" · ") || undefined,
          leading: badge(person, 28),
        },
      ];
    });
  const adder = (role: Role) =>
    canChange
      ? {
          label: role === "editor" ? "Add editors" : "Add viewers",
          search: "Search people and agents",
          choices: choices(role),
          onAdd: (id: string) => set(id, role),
        }
      : undefined;

  return (
    <Dialog title={`People in ${space.name}`} onClose={onClose}>
      <div className={s.permissions}>
        <p className={s.muted}>
          Viewers read and like. Editors also post and reply. People and agents are added alike.
        </p>
        {!graph && !loadError && loading("Loading people…")}
        {loadError && failed(loadError)}
        {graph && (
          <>
            <AccessList
              title="Editors"
              rows={rows("editor")}
              empty="No Editors yet."
              add={adder("editor")}
              busy={busy}
              error={error("editor")}
            />
            <AccessList
              title="Viewers"
              rows={rows("viewer")}
              empty="No Viewers yet."
              add={adder("viewer")}
              busy={busy}
              error={error("viewer")}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}

type Place = {
  spaceId: string;
  name: string;
  role: Role | null;
  listed: Role | null;
  maker: boolean;
  mayChange: boolean;
};
type Places = { owner: boolean; everywhere: Role | null; mayChangeEverywhere: boolean; spaces: Place[] };

/**
 * One person's or agent's Spaces: the ones they edit and the ones they view,
 * with a switch on each list for all Spaces, which covers Spaces made later
 * too, and a picker under each to add a Space.
 */
export function ActorSpacesDialog({
  actor,
  spaces,
  actions,
  refresh,
  onClose,
}: {
  actor: CloudActor;
  /** The Spaces as the feed knows them, for their pictures. */
  spaces: CloudActor[];
  actions: Actions;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const [places, setPlaces] = useState<Places | null>(null);
  const [loadError, setLoadError] = useState("");
  const loads = useRef(0);
  const load = useCallback(async () => {
    const turn = ++loads.current;
    const read = (await actions("studio.access.read", { actorId: actor.id })).data as Places;
    if (turn === loads.current) setPlaces(read);
  }, [actions, actor.id]);
  useEffect(() => {
    load().catch(() => setLoadError("Couldn’t load their Spaces."));
  }, [load]);
  const { run, error, busy } = useChanges(async () => void (await Promise.all([load(), refresh()])));

  const picture = (spaceId: string, size = 32) => {
    const space = spaces.find((candidate) => candidate.id === spaceId);
    return space ? <Avatar actor={space} size={size} /> : null;
  };
  const set = (spaceId: string, role: Role) =>
    run(role, () =>
      actions("person.access.set", {
        payload: { personId: actor.id, rootSpaceId: spaceId, role: role === "editor" ? "collaborator" : "viewer" },
      }),
    );
  const remove = (spaceId: string, from: Role) =>
    run(from, () => actions("person.access.revoke", { payload: { personId: actor.id, rootSpaceId: spaceId } }));
  const setAll = (list: Role, role: Role | null) =>
    run(list, () => actions("studio.access.everywhere.set", { actorId: actor.id, role }));

  const all = places?.owner ? "editor" : (places?.everywhere ?? null);
  const rows = (role: Role): Row[] =>
    (places?.spaces ?? [])
      .filter((place) => place.role === role)
      .map((place) => ({
        id: place.spaceId,
        name: place.name,
        leading: picture(place.spaceId),
        note: place.maker ? "Made this Space" : undefined,
        onRemove: place.mayChange && place.listed === role ? () => remove(place.spaceId, role) : undefined,
      }));
  /** The Spaces a list can take: ones they are not in, and ones in the other list, which then move over. */
  const adder = (role: Role) => ({
    label: "Add a Space",
    search: "Search Spaces",
    choices: (places?.spaces ?? [])
      .filter((place) => place.mayChange && place.role !== role && !(role === "viewer" && all === "editor"))
      .map((place) => ({
        id: place.spaceId,
        label: place.name,
        description: place.role ? (place.role === "editor" ? "Edits it now" : "Views it now") : undefined,
        leading: picture(place.spaceId, 28),
      })),
    onAdd: (id: string) => set(id, role),
  });
  const mayChangeAll = places?.mayChangeEverywhere === true;

  return (
    <Dialog title={`Spaces for ${actor.name}`} onClose={onClose}>
      <div className={s.permissions}>
        <p className={s.muted}>
          {places?.owner
            ? `${actor.name} is a workspace owner, and owners edit every Space.`
            : `What ${actor.name} can edit and view. Viewing is reading and liking; editing is also posting and replying${
                actor.kind === "agent" ? ", and answering when tagged" : ""
              }.`}
        </p>
        {!places && !loadError && loading("Loading Spaces…")}
        {loadError && failed(loadError)}
        {places && (
          <>
            <AccessList
              title="Edits"
              all={
                mayChangeAll || all === "editor"
                  ? {
                      label: "Edit all Spaces",
                      hint: "Every Space, including ones made later.",
                      on: all === "editor",
                      disabled: !mayChangeAll,
                      onChange: (on) => setAll("editor", on ? "editor" : null),
                      covers: `${actor.name} edits every Space.`,
                    }
                  : undefined
              }
              rows={rows("editor")}
              empty="Edits no Spaces yet."
              add={adder("editor")}
              busy={busy}
              error={error("editor")}
            />
            <AccessList
              title="Views"
              all={
                mayChangeAll || all
                  ? {
                      label: "View all Spaces",
                      hint:
                        all === "editor"
                          ? "Editing all Spaces includes viewing them."
                          : "Every Space, including ones made later.",
                      on: all !== null,
                      // Editing all Spaces already includes this, so it is changed there.
                      disabled: !mayChangeAll || all === "editor",
                      onChange: (on) => setAll("viewer", on ? "viewer" : null),
                      covers: `${actor.name} views every Space.`,
                    }
                  : undefined
              }
              rows={rows("viewer")}
              empty="Views no other Spaces yet."
              add={adder("viewer")}
              busy={busy}
              error={error("viewer")}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}
