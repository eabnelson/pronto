"use client";
import type { AppContactActions } from "../use-app-contact";
import { useEffect, useState } from "react";
import { cloudAgentStatusLabel, type CloudActor, type PeopleGraph } from "@zo-feed/contracts";
import { IdentityBadge } from "./identity-badge";
import { Dialog } from "./dialog";
import { AgentTagList, Avatar, Button, profileTabs, Tabs } from "./primitives";
import s from "../studio-app.module.css";
import { VerificationBadge } from "./verification-badge";
import { Icon } from "../icons";
import { ListPlaceholder } from "./loading-placeholder";
import { ContactInfo, accountLinkLabel, type AccountReference } from "./contact-account";
import { ContactDialog, type ContactActions, type ContactChanges } from "./contact-dialog";
import type { AgentContactActions } from "./agent-contact-fields";
import { AgentHandleLine } from "./agent-model";

type Contact = PeopleGraph["people"][number];
/** Someone else's agent added as a Contact; the Studio's own agents come as profiles instead. */
const isAgentContact = (p: Contact) => p.kind === "agent";
/** "Sam Rivera's agent", for an agent Contact. */
export const agentOwnerLine = (p: Contact) =>
  p.agent?.yours ? "Your agent" : p.agent?.ownerName ? `${p.agent.ownerName}’s agent` : "Agent";

export type { ContactActions, ContactChanges };

type RelationshipFilter = "read" | "collab";
type ListFilter = "all" | "people" | "apps" | "verified" | "unverified";
// Classify current access, not follow intent. Edit access includes view access.
const accessLevel = (row: PeopleGraph["relationships"][number]): RelationshipFilter | null => {
  if (row.accessRelationship === "mutual") return "collab";
  if (row.accessRelationship === "following" || row.resourceAccess || row.channelAccess || row.cloudAccess)
    return "read";
  return null;
};
const matches = (row: PeopleGraph["relationships"][number], filter: RelationshipFilter) => accessLevel(row) === filter;
const summary = (rows: PeopleGraph["relationships"]) =>
  `${rows.filter((r) => matches(r, "read")).length} view · ${rows.filter((r) => matches(r, "collab")).length} edit`;
/** "Views 2 spaces · Edits 1 space", the person's line where a profile shows its audience. */
const spacesLine = (view: number, edit: number) => {
  const count = (n: number) => `${n} ${n === 1 ? "space" : "spaces"}`;
  return `Views ${count(view)} · Edits ${count(edit)}`;
};
const roleLabel = (role: PeopleGraph["relationships"][number]["role"]) =>
  role === "owner"
    ? "Owner"
    : role === "collaborator"
      ? "Editor"
      : role === "viewer"
        ? "Viewer"
        : role === "channel"
          ? "Scoped access"
          : "No current grant";

export function PeopleDirectory({
  load,
  selectedId,
  spaceActorId,
  onPerson,
  onSpace,
  editContact,
  contactActions,
  adding = false,
  onCloseAdd,
  query = "",
  agents = [],
  onAgent,
  spaces = [],
  profileTab = "posts",
  onProfileTab,
  onProfileResolved,
  linkAccount,
  revealIdentifier,
  agentActions,
  appActions,
  onAgentChanged,
}: {
  adding?: boolean;
  onCloseAdd?: () => void;
  /** The owner finds, adds and makes agents here (ADR 0029). */
  agentActions?: AgentContactActions | undefined;
  appActions?: AppContactActions | undefined;
  /** Reloads the owner's Agents after their Agent controls change one. */
  onAgentChanged?: (() => void) | undefined;
  /** Space profiles, so rows show each Space's own badge. */
  spaces?: CloudActor[];
  /** A contact's page has a profile's tabs; the page shows the posts below. */
  profileTab?: (typeof profileTabs)[number]["id"];
  onProfileTab?: (tab: (typeof profileTabs)[number]["id"]) => void;
  /** Reports the selected person's profile, whose posts belong on their page. */
  onProfileResolved?: (personId: string, actorId: string | null) => void;
  /** From the search in the page header. */
  query?: string;
  /** Agents appear beside people so everyone can be found in one place. */
  agents?: CloudActor[];
  onAgent?: (id: string) => void;
  /** The owner's own name and photo for a Contact (ADR 0029). */
  editContact?: ((personId: string, changes: ContactChanges) => Promise<void>) | undefined;
  /** The owner adds Contacts and keeps their phone numbers and emails. */
  contactActions?: ContactActions | undefined;
  load: () => Promise<PeopleGraph>;
  selectedId: string | null;
  spaceActorId?: string | null;
  onPerson: (id: string | null) => void;
  onSpace: (id: string) => void;
  /** The owner links an unlinked Contact to someone's account by hand (person.link). */
  linkAccount?: ((personId: string, account: AccountReference) => Promise<void>) | undefined;
  /** The owner sees one of a Contact's phone numbers or emails in full (person.identifier.reveal). */
  revealIdentifier?: ((personId: string, identifierId: string) => Promise<string>) | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<{
    source: typeof load;
    attempt: number;
    graph: PeopleGraph | null;
    error: string;
  } | null>(null);
  const [listFilter, setListFilter] = useState<ListFilter>("all");
  const [showingSpaces, setShowingSpaces] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const valid = result?.source === load && result.attempt === attempt;
  const graph = valid ? result.graph : null;
  const error = valid ? result.error : "";
  useEffect(() => {
    let current = true;
    load()
      .then((data) => {
        if (current) setResult({ source: load, attempt, graph: data, error: "" });
      })
      .catch(() => {
        if (current)
          setResult({
            source: load,
            attempt,
            graph: null,
            error: "Couldn’t load people. Try again.",
          });
      });
    return () => {
      current = false;
    };
  }, [load, attempt]);
  const selectedProfile = graph?.people.find((p) => p.id === selectedId)?.profile?.id ?? null;
  useEffect(() => {
    if (graph && selectedId) onProfileResolved?.(selectedId, selectedProfile);
  }, [graph, selectedId, selectedProfile, onProfileResolved]);
  if (error)
    return (
      <div className={s.empty}>
        <p role="alert">{error}</p>
        <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </div>
    );
  if (!graph) return <ListPlaceholder label="Loading contacts…" rowClassName={s.directoryRow} avatar={44} count={6} />;
  const person = graph.people.find((p) => p.id === selectedId);
  if (selectedId && !person) return <p className={s.bio}>This person is no longer available.</p>;
  const rows = graph.relationships.filter((r) => r.personId === selectedId);
  if (person) {
    const profile = person.profile ?? null;
    // The owner's own agent, with its connection and setup (only its Owner's profile carries setupLink).
    const ownAgent = person.agent?.yours
      ? agents.find((a) => a.id === person.agent!.actorId && a.setupLink !== undefined)
      : undefined;
    const counts = {
      read: rows.filter((r) => matches(r, "read")).length,
      collab: rows.filter((r) => matches(r, "collab")).length,
    };
    const spaceRow = (row: PeopleGraph["relationships"][number]) => {
      const space = graph.spaces.find((s) => s.id === row.spaceId);
      if (!space) return null;
      const actor = spaces.find((a) => a.id === space.actorId);
      const inherited = row.inheritedFrom.map((id) => graph.spaces.find((s) => s.id === id)?.name ?? "Studio grant");
      const detail = [
        roleLabel(row.role),
        row.membership === "current" ? "In the conversation" : null,
        inherited.length ? `Through ${inherited.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      return (
        <div className={s.actorRow} key={row.spaceId}>
          <button
            className={s.actorRowMain}
            onClick={() => space.actorId && onSpace(space.actorId)}
            disabled={!space.actorId}
          >
            {actor ? <Avatar actor={actor} /> : <IdentityBadge name={space.name} seed={space.actorId ?? space.id} />}
            <span>
              <strong>
                {space.name}
                {space.archived ? " · Archived" : ""}
              </strong>
              {space.handle && <small>@{space.handle}</small>}
              <small>{detail}</small>
            </span>
          </button>
        </div>
      );
    };
    return (
      <>
        <div className={s.profileHeader}>
          <div>
            <h1 className={s.profileName}>
              {person.name}
              <VerificationBadge verified={person.verified} />
              {/* An account the owner linked by hand reads as theirs, not proven (ADR 0029). */}
              {accountLinkLabel(person) === "Linked by you" && (
                <span className={s.badge} title="You linked this contact to their account; they haven’t proved it yet">
                  <Icon name="link" size={14} />
                  Linked by you
                </span>
              )}
            </h1>
            <div className={s.profileHandle}>
              {isAgentContact(person) ? (
                // Its model is a tag below, with where it runs.
                <span>
                  <AgentHandleLine handle={person.agent?.handle} model={null} about={person.agent?.bio} /> ·{" "}
                  {agentOwnerLine(person)}
                </span>
              ) : person.kind === "app" ? (
                "App"
              ) : (person.tag ?? profile?.handle) ? (
                `@${person.tag ?? profile?.handle}`
              ) : (
                <span className={s.muted}>No tag yet</span>
              )}
              {person.owner && <span className={s.badge}>Studio owner</span>}
              {person.status !== "active" && <span className={s.badge}>Archived</span>}
            </div>
          </div>
          {profile ? (
            <Avatar actor={profile} large />
          ) : (
            <IdentityBadge value={person.avatarUrl} name={person.name} seed={person.id} size={84} round />
          )}
        </div>
        {profile?.bio && <div className={s.bio}>{profile.bio}</div>}
        {/* Your own agent shows how it answers; its controls are on Edit contact (ADR 0053, 31 October 2026; ADR 0059). */}
        {person.agent && (
          <AgentTagList
            status={
              ownAgent
                ? cloudAgentStatusLabel(ownAgent)
                : person.agent.connected
                  ? { label: "Set up", detail: "It has its own account." }
                  : cloudAgentStatusLabel({ connected: false })
            }
            lastConnectedAt={ownAgent?.lastConnectedAt}
            location={ownAgent?.agentLocation ?? person.agent.location}
            model={ownAgent?.agentModel ?? person.agent.model}
          />
        )}
        {person.kind !== "app" && <ContactInfo person={person} reveal={revealIdentifier} />}
        {person.kind !== "app" && (
          <div className={s.profileAudience}>
            {/* Your own agent has your reach, so it has no grants to count (ADR 0051). */}
            {person.agent?.yours ? (
              <span>Works in all your spaces</span>
            ) : (
              <button type="button" onClick={() => setShowingSpaces(true)}>
                {spacesLine(counts.read, counts.collab)}
              </button>
            )}
          </div>
        )}
        {editContact && (
          <div className={s.profileControls}>
            <Button onClick={() => setEditing(true)}>Edit contact</Button>
          </div>
        )}
        {isAgentContact(person) ? (
          <p className={s.directoryEmpty}>
            {person.agent?.yours
              ? `${person.name} works in all your spaces, including new ones. When someone else tags it, it uses only the spaces they can see.`
              : `${person.name} runs wherever its owner set it up. It works in the spaces you give it access to, when someone who can post there asks it.`}
          </p>
        ) : (
          <Tabs
            label="Profile content"
            items={profileTabs}
            value={profileTab}
            onChange={(tab) => onProfileTab?.(tab)}
          />
        )}
        {!profile && !isAgentContact(person) && (
          <p className={s.directoryEmpty}>
            {person.kind === "app"
              ? "This App can publish updates to the Spaces you choose."
              : person.accountStatus === "linked"
                ? `${person.name} hasn’t posted yet.`
                : `Posts appear here once ${person.name} signs in.`}
          </p>
        )}
        {showingSpaces && (
          <Dialog title={`${person.name}’s spaces`} onClose={() => setShowingSpaces(false)}>
            {(["collab", "read"] as const).map((level) => {
              const shown = rows.filter((row) => matches(row, level));
              return (
                <section key={level} aria-label={level === "collab" ? "Can edit" : "Can view"}>
                  <h3 className={s.sectionLabel} style={{ margin: "16px 24px 4px" }}>
                    {level === "collab" ? `Can edit · ${shown.length}` : `Can view · ${shown.length}`}
                  </h3>
                  {shown.map((row) => spaceRow(row))}
                  {!shown.length && (
                    <p className={`${s.bio} ${s.muted}`}>
                      {level === "collab" ? "No spaces to edit yet." : "No view-only spaces."}
                    </p>
                  )}
                </section>
              );
            })}
          </Dialog>
        )}
        {editing && editContact && (
          <ContactDialog
            person={person}
            agentActions={ownAgent ? agentActions : undefined}
            agentAccount={ownAgent}
            onAgentChanged={onAgentChanged}
            appActions={appActions}
            actions={contactActions}
            editContact={editContact}
            linkAccount={
              linkAccount &&
              (async (personId, account) => {
                await linkAccount(personId, account);
                setAttempt((n) => n + 1);
              })
            }
            onClose={() => {
              setEditing(false);
              // Phone numbers and emails save as they change.
              if (contactActions) setAttempt((n) => n + 1);
            }}
            onSaved={() => {
              setEditing(false);
              setAttempt((n) => n + 1);
            }}
            onDeleted={() => {
              setEditing(false);
              onPerson(null);
              setAttempt((n) => n + 1);
              onAgentChanged?.();
            }}
            onOpenContact={(id) => {
              setEditing(false);
              onPerson(id);
            }}
          />
        )}
      </>
    );
  }
  const selectedSpace = graph.spaces.find((s) => s.actorId === spaceActorId);
  const relatedIds = selectedSpace
    ? new Set(graph.relationships.filter((r) => r.spaceId === selectedSpace.id).map((r) => r.personId))
    : null;
  const needle = query.trim().toLocaleLowerCase();
  const found = (...words: (string | null | undefined)[]) =>
    words.filter(Boolean).join(" ").toLocaleLowerCase().includes(needle);
  // The owner reaches themselves through their own profile, so the directory lists everyone else.
  // Archived and merged Contacts aren't Contacts any more: they stay resolvable for history only.
  const people = graph.people
    .filter((p) => p.status === "active" && !p.owner && !isAgentContact(p))
    .filter((p) => !relatedIds || relatedIds.has(p.id))
    .filter((p) => found(p.name, p.tag ?? p.profile?.handle));
  const agentRows = relatedIds ? [] : agents.filter((a) => found(a.name, a.handle, a.agentModel?.label));
  // Keep a newly created Contact visible while the Studio's profile state refreshes.
  // Once its own profile is available above, show it only once.
  const agentContacts = graph.people
    .filter(
      (p) =>
        p.status === "active" &&
        isAgentContact(p) &&
        (!p.agent?.yours || !agentRows.some((a) => a.id === p.agent?.actorId)),
    )
    .filter((p) => !relatedIds || relatedIds.has(p.id))
    .filter((p) => found(p.name, p.agent?.handle, p.agent?.ownerName, p.agent?.model?.label));
  const verified = people.filter((p) => p.verified);
  const filters = [
    { id: "all" as const, label: "All", count: people.length + agentRows.length + agentContacts.length },
    { id: "people" as const, label: "People", count: people.filter((p) => p.kind !== "app").length },
    { id: "apps" as const, label: "Apps", count: people.filter((p) => p.kind === "app").length },
    { id: "verified" as const, label: "Verified", count: verified.length },
    { id: "unverified" as const, label: "Unverified", count: people.length - verified.length },
  ].filter((item) => item.id === "all" || item.id === listFilter || item.count > 0);
  const shownPeople =
    listFilter === "apps"
      ? people.filter((p) => p.kind === "app")
      : listFilter === "people"
        ? people.filter((p) => p.kind !== "app")
        : listFilter === "verified"
          ? verified
          : listFilter === "unverified"
            ? people.filter((p) => !p.verified)
            : people;
  // Agents are Contacts like anyone else (ADR 0029): one list, by name, with no section of their own.
  const entries = [
    ...shownPeople.map((p) => ({ key: p.id, name: p.name, row: personRow(p) })),
    ...(listFilter === "all"
      ? [
          ...agentRows.map((a) => ({ key: a.id, name: a.name, row: agentRow(a) })),
          ...agentContacts.map((p) => ({ key: p.id, name: p.name, row: agentContactRow(p) })),
        ]
      : []),
  ].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.key.localeCompare(b.key));
  function personRow(p: Contact) {
    return (
      <button type="button" className={s.directoryRow} key={p.id} onClick={() => onPerson(p.id)}>
        {p.profile ? (
          <Avatar actor={p.profile} size={44} />
        ) : (
          <IdentityBadge value={p.avatarUrl} name={p.name} seed={p.id} size={44} round />
        )}
        <span>
          <strong className={s.verifiedName}>
            {p.name}
            <VerificationBadge verified={p.verified} />
          </strong>
          <small>
            <span>
              {/* Their tag here, which every Contact has, account or not (ADR 0055). */}
              {(p.tag ?? p.profile?.handle) && p.kind !== "app" && `@${p.tag ?? p.profile?.handle} · `}
              {p.kind === "app" ? "App" : summary(graph!.relationships.filter((r) => r.personId === p.id))}
            </span>
            {p.status !== "active" && <span className={s.badge}>Archived</span>}
            {p.linkSource === "owner" && <span className={s.badge}>Linked by you</span>}
          </small>
        </span>
      </button>
    );
  }
  function agentRow(a: CloudActor) {
    return (
      <button type="button" className={s.directoryRow} key={a.id} onClick={() => onAgent?.(a.id)}>
        <Avatar actor={a} size={44} />
        <span>
          <strong className={s.verifiedName}>
            {a.name}
            <VerificationBadge verified={a.verified === true} />
          </strong>
          <small>
            <span>
              <AgentHandleLine handle={a.handle} model={a.agentModel} about={a.bio} />
            </span>
          </small>
          <small>
            <span>{cloudAgentStatusLabel(a).label}</span>
          </small>
        </span>
      </button>
    );
  }
  function agentContactRow(p: Contact) {
    return (
      <button type="button" className={s.directoryRow} key={p.id} onClick={() => onPerson(p.id)}>
        <IdentityBadge value={p.avatarUrl} name={p.name} seed={p.agent?.actorId ?? p.id} size={44} round />
        <span>
          <strong className={s.verifiedName}>
            {p.name}
            <VerificationBadge verified={p.verified} />
          </strong>
          <small>
            <span>
              <AgentHandleLine handle={p.agent?.handle} model={p.agent?.model} about={p.agent?.bio} />
              {" · "}
              {agentOwnerLine(p)}
            </span>
          </small>
        </span>
      </button>
    );
  }
  return (
    <>
      {selectedSpace && (
        <div className={s.threadTools}>
          <strong>People connected to {selectedSpace.name}</strong>
          <button className={s.smallButton} onClick={() => onPerson(null)}>
            All contacts
          </button>
        </div>
      )}
      <div className={s.directoryTools}>
        <Tabs pills label="Show people" items={filters} value={listFilter} onChange={setListFilter} />
      </div>
      {adding && contactActions && (
        <ContactDialog
          actions={contactActions}
          agentActions={agentActions}
          appActions={appActions}
          onClose={() => onCloseAdd?.()}
          onSaved={(id, options) => {
            onCloseAdd?.();
            setAttempt((n) => n + 1);
            if (options?.open !== false) onPerson(id);
          }}
          onOpenContact={(id) => {
            onCloseAdd?.();
            onPerson(id);
          }}
        />
      )}
      <div>{entries.map((entry) => entry.row)}</div>
      {!entries.length && (
        <p className={s.directoryEmpty}>
          {needle
            ? "No one matches your search."
            : contactActions
              ? "No contacts yet. Add the people you work with, or share a space and they appear here."
              : "No contacts yet."}
        </p>
      )}
    </>
  );
}
