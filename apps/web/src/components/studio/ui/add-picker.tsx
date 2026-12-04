"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { spaceCategories, type CloudActor, type CloudResolvedReference } from "@zo-feed/contracts";
import { Icon, type Glyph } from "../icons";
import { artifactType } from "./artifact-type";
import { Dialog } from "./dialog";
import { IdentityBadge } from "./identity-badge";
import { MentionResults, rankMentions, usernameQuery, type TagCandidate } from "./mentions";
import { Avatar, SearchField, Tabs } from "./primitives";
import { spaceAccess } from "./format";
import { zoResourceKind } from "./zo-resources";
import s from "../studio-app.module.css";

/** Who can see a Space. */
const access = (actor: CloudActor): string => spaceAccess(actor).label;

/**
 * Where a new post is going, as a dropdown of the Spaces it can go to. A
 * Space the assistant suggested shows here like any other choice.
 */
export function PostingTo({
  destination,
  destinations,
  canHoldContent,
  onDestination,
  disabled = false,
}: {
  destination: CloudActor | undefined;
  /** Spaces you can post in, Home first. */
  destinations: readonly CloudActor[];
  /** Whether a Space can take the post's files and items; omitted when it has none. */
  canHoldContent?: ((space: CloudActor) => boolean) | undefined;
  onDestination: (space: CloudActor) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={
          destination
            ? `Posting to ${destination.name}, ${access(destination)}. Choose where to post`
            : "Choose where to post"
        }
        className={`${s.muted} ${s.postingTo}`}
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {destination ? (
          <>
            <Icon name={spaceAccess(destination).icon} size={16} />
            Posting to {destination.name} · {access(destination)}
          </>
        ) : (
          "Choose a Space"
        )}
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <SpaceChoiceDialog
          title="Post to"
          label="Spaces to post in"
          destination={destination}
          destinations={destinations}
          canHoldContent={canHoldContent}
          onDestination={onDestination}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * The Spaces a post can go to, searched by name or tag: where a new post is
 * going, and where an existing one moves to.
 */
export function SpaceChoiceDialog({
  title,
  label,
  destination,
  destinations,
  canHoldContent,
  onDestination,
  onClose,
}: {
  title: string;
  /** What the list of Spaces is, for assistive technology. */
  label: string;
  /** The Space chosen now, shown selected. */
  destination?: CloudActor | undefined;
  destinations: readonly CloudActor[];
  canHoldContent?: ((space: CloudActor) => boolean) | undefined;
  onDestination: (space: CloudActor) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(""),
    [active, setActive] = useState(0);
  const id = useId(),
    q = usernameQuery(query);
  const matches = q
    ? rankMentions(
        destinations.filter((space) =>
          [space.name, space.handle, ...spaceCategories(space)].some((value) => value.toLowerCase().includes(q)),
        ),
        q,
      )
    : [...destinations];
  const options = matches.map((space) => ({
    id: space.id,
    label: space.name,
    handle: space.handle,
    kind: space.kind,
    detail:
      space.id !== destination?.id && canHoldContent && !canHoldContent(space)
        ? "Files and items only go in your own Spaces"
        : access(space),
    badge: <Avatar actor={space} small />,
    selected: space.id === destination?.id,
    disabled: space.id !== destination?.id && canHoldContent !== undefined && !canHoldContent(space),
  }));
  const enabled = options.filter((option) => !option.disabled);
  const chosen = enabled[Math.min(active, enabled.length - 1)];
  const choose = (spaceId: string) => {
    const space = matches.find((actor) => actor.id === spaceId);
    if (space && !options.find((option) => option.id === spaceId)?.disabled) {
      onDestination(space);
      onClose();
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <SearchField
        autoFocus
        data-autofocus
        role="combobox"
        label="Search Spaces"
        placeholder="Search by name or @tag"
        aria-autocomplete="list"
        aria-expanded
        aria-controls={id}
        aria-activedescendant={chosen ? `${id}-${options.indexOf(chosen)}` : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Tab") {
            event.preventDefault();
            if (chosen) choose(chosen.id);
            else onClose();
          } else if (enabled.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setActive((index) => (index + (event.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length);
          } else if (event.key === "Enter" && chosen) {
            event.preventDefault();
            choose(chosen.id);
          }
        }}
      />
      <MentionResults
        id={id}
        options={options}
        label={label}
        active={chosen ? options.indexOf(chosen) : undefined}
        onChoose={(option) => choose(option.id)}
      />
      {!options.length && (
        <p role="status" className={s.muted}>
          No matching Spaces.
        </p>
      )}
    </Dialog>
  );
}

/** A person, Space, Artifact or Post, badged like the thing it points at. */
export function ReferenceBadge({ reference, size = 36 }: { reference: CloudResolvedReference; size?: number }) {
  if (reference.kind === "post") return <Icon name="reply" size={Math.round(size * 0.6)} />;
  if (reference.kind === "resource")
    return <Icon name={zoResourceKind(reference.resourceType).icon} size={Math.round(size * 0.6)} />;
  const isSpace = reference.kind === "space";
  const fallbackIcon =
    reference.kind === "artifact"
      ? artifactType({
          kind: reference.artifactKind ?? "",
          name: reference.label,
          mimeType: reference.mimeType ?? null,
        }).icon
      : undefined;
  return (
    <IdentityBadge
      value={reference.avatarUrl ?? null}
      name={reference.label}
      seed={reference.id}
      size={size}
      round={reference.kind === "profile"}
      fallbackIcon={fallbackIcon}
      fallbackText={isSpace ? reference.emoji : null}
    />
  );
}

export function referenceKindLabel(reference: CloudResolvedReference): string {
  if (reference.kind === "profile")
    return reference.actorKind === "agent" ? "Agent" : reference.actorKind === "app" ? "App" : "Person";
  if (reference.kind === "space") return "Space";
  if (reference.kind === "post") return "Post";
  if (reference.kind === "resource") return zoResourceKind(reference.resourceType).label;
  return artifactType({
    kind: reference.artifactKind ?? "",
    name: reference.label,
    mimeType: reference.mimeType ?? null,
  }).label;
}

/** A person, agent or Space as a reference, for context in a message. */
export function actorReference(actor: CloudActor): CloudResolvedReference {
  return {
    kind: actor.kind === "space" ? "space" : "profile",
    id: actor.id,
    label: actor.name,
    handle: actor.handle,
    available: true,
    avatarUrl: actor.avatarUrl,
    actorKind: actor.kind,
  };
}

export type PickerRow = {
  id: string;
  label: string;
  detail: string;
  badge: ReactNode;
  /** Shown at the end of the row; a check when chosen. */
  icon?: Glyph;
  chosen?: boolean;
  disabled?: boolean;
  choose: () => void;
};

export type PickerTab = {
  id: PickerTabId;
  label: string;
  /** A line above the list, such as who can be tagged. */
  note?: string | undefined;
  /** Why nothing can be added from this tab here, shown instead of the list. */
  unavailable?: string | undefined;
  empty: string;
  load: (query: string) => Promise<PickerRow[]>;
};

export type PickerTabId = "people" | "spaces" | "artifacts" | "posts" | "resources";

/** The + menu's entry for each tab, the same in both composers and on iOS. */
export const pickerEntries = {
  people: { label: "People and Spaces", icon: "at" },
  items: { label: "Artifacts and Posts", icon: "attachment" },
  resources: { label: "From Zo", icon: "globe" },
} as const satisfies Record<string, { label: string; icon: Glyph }>;

type Found = { key: string; rows: PickerRow[] } | { key: string; failed: true };

/**
 * People, Spaces, Artifacts and Posts to add to a post or message, opened
 * from the composer's + menu. What choosing does belongs to each tab.
 */
export function AddPicker({
  title,
  tabs,
  initialTab,
  header,
  onClose,
}: {
  title: string;
  tabs: readonly PickerTab[];
  initialTab?: PickerTabId | undefined;
  /** Shown above the tabs, such as where a post is going. */
  header?: ReactNode;
  onClose: () => void;
}) {
  const [tabId, setTabId] = useState<PickerTabId>(initialTab ?? tabs[0]!.id);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const tab = tabs.find((t) => t.id === tabId) ?? tabs[0]!;
  const trimmed = query.trim();
  const key = `${tab.id}\u0000${trimmed}\u0000${attempt}`;
  // The tab's loader changes identity with each render; the search runs per tab and query.
  const load = useRef(tab.load);
  useEffect(() => {
    load.current = tab.load;
  });
  const unavailable = tab.unavailable;
  useEffect(() => {
    if (unavailable) return;
    let current = true;
    const timer = setTimeout(() => {
      load
        .current(trimmed)
        .then((rows) => {
          if (current) setFound({ key, rows });
        })
        .catch(() => {
          if (current) setFound({ key, failed: true });
        });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, trimmed, unavailable]);
  // Results remember what they answer, so an old list never shows for a new query or tab.
  const result = found?.key === key ? found : null;
  return (
    <Dialog title={title} onClose={onClose}>
      {header && <div className={s.pickerNote}>{header}</div>}
      {tabs.length > 1 && (
        <Tabs
          label="What to add"
          items={tabs.map(({ id, label }) => ({ id, label }))}
          value={tab.id}
          onChange={(id) => setTabId(id)}
        />
      )}
      <SearchField
        autoFocus
        className={s.referenceSearch}
        label={`Search ${tab.label.toLowerCase()}`}
        placeholder="Search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {tab.unavailable ? (
        <p className={s.referenceEmpty} role="status">
          {tab.unavailable}
        </p>
      ) : (
        <>
          {tab.note && <p className={s.pickerNote}>{tab.note}</p>}
          {result === null ? (
            <p className={s.referenceEmpty} role="status">
              Loading…
            </p>
          ) : "failed" in result ? (
            <div className={s.referenceEmpty} role="alert">
              Couldn’t load {tab.label.toLowerCase()}.{" "}
              <button type="button" className={s.pickerRetry} onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </div>
          ) : result.rows.length === 0 ? (
            <p className={s.referenceEmpty} role="status">
              {trimmed ? "Nothing matches that yet." : tab.empty}
            </p>
          ) : (
            result.rows.map((row) => (
              <button
                type="button"
                key={row.id}
                className={s.referenceResult}
                aria-pressed={row.chosen ?? false}
                disabled={row.disabled}
                onClick={() => {
                  row.choose();
                  onClose();
                }}
              >
                {row.badge}
                <span className={s.referenceText}>
                  {row.label}
                  <small className={s.muted}>{row.detail}</small>
                </span>
                {row.chosen ? <Icon name="check" size={18} /> : row.icon && <Icon name={row.icon} size={18} />}
              </button>
            ))
          )}
        </>
      )}
    </Dialog>
  );
}

const KIND_LABEL = { person: "Person", agent: "Agent", space: "Space", app: "App" } as const;
const matches = (actor: CloudActor, query: string) => {
  const q = query.replace(/^@/u, "").toLowerCase();
  return (
    !actor.infrastructure &&
    (!q ||
      actor.name.toLowerCase().includes(q) ||
      actor.handle.toLowerCase().includes(q) ||
      (actor.kind === "space" && spaceCategories(actor).some((category) => category.toLowerCase().includes(q))))
  );
};

const actorRow = (
  actor: CloudActor,
  detail: string,
  choose: () => void,
  extra: Partial<PickerRow> = {},
): PickerRow => ({
  id: actor.id,
  label: actor.name,
  detail,
  badge: <Avatar actor={actor} />,
  choose,
  ...extra,
});

const referenceRow = (reference: CloudResolvedReference, chosen: boolean, choose: () => void): PickerRow => ({
  id: reference.id,
  label: reference.label,
  detail: referenceKindLabel(reference),
  badge: <ReferenceBadge reference={reference} />,
  icon: "plus",
  chosen,
  choose,
});

/** Artifacts or Posts, for the tabs both composers share. */
function itemTabs({
  searchItems,
  chosenIds,
  onItem,
  unavailable,
  note,
}: {
  searchItems: (query: string, kind: "artifact" | "post") => Promise<CloudResolvedReference[]>;
  chosenIds: readonly string[];
  onItem: (reference: CloudResolvedReference) => void;
  unavailable?: string | undefined;
  note: string;
}): PickerTab[] {
  return (
    [
      ["artifacts", "Artifacts", "artifact"],
      ["posts", "Posts", "post"],
    ] as const
  ).map(([id, label, kind]) => ({
    id,
    label,
    note,
    unavailable,
    empty: `${label} you can open will appear here.`,
    load: async (query) =>
      (await searchItems(query, kind)).map((r) => referenceRow(r, chosenIds.includes(r.id), () => onItem(r))),
  }));
}

/** Sending an Artifact or Post to a person shares nothing: it follows the access they already have. */
const PERSON_ITEMS_NOTE = "They see an Artifact or Post only if they already have access to it.";

/**
 * Create Post's tabs. Spaces set where the post goes, People are tagged in
 * its text, and Artifacts and Posts go with it as context for the agent.
 */
export function postPickerTabs({
  spaces,
  canAddItems,
  chosenIds,
  taggedIds,
  searchPeople,
  searchItems,
  onPerson,
  onSpace,
  onItem,
}: {
  /** Spaces that can be tagged; omitted for replies, which stay in their Space. */
  spaces?: readonly CloudActor[] | undefined;
  /** Files and items only go with posts in your own Spaces. */
  canAddItems: boolean;
  chosenIds: readonly string[];
  /** People and Spaces already tagged in the text. */
  taggedIds: readonly string[];
  /** People, and the agents that can be asked where the post is going. */
  searchPeople: (query: string) => Promise<TagCandidate[]>;
  searchItems: (query: string, kind: "artifact" | "post" | "resource") => Promise<CloudResolvedReference[]>;
  onPerson: (person: CloudActor) => void;
  onSpace: (space: CloudActor) => void;
  onItem: (reference: CloudResolvedReference) => void;
}): PickerTab[] {
  return [
    {
      id: "people",
      label: "People",
      note: "Tagged people are notified if they can see the post. Tag an agent to ask it.",
      empty: "People you know will appear here.",
      load: async (query) =>
        (await searchPeople(query)).map((person) =>
          actorRow(person, person.detail ?? (person.kind === "agent" ? "Agent" : "Person"), () => onPerson(person), {
            icon: "at",
            chosen: taggedIds.includes(person.id),
          }),
        ),
    },
    ...(spaces
      ? [
          {
            id: "spaces" as const,
            label: "Spaces",
            note: "Tag a Space to post there. Your assistant checks whether you only meant to mention it.",
            empty: "Spaces you can post in will appear here.",
            load: async (query: string) =>
              spaces
                .filter((space) => matches(space, query))
                .map((space) =>
                  actorRow(space, access(space), () => onSpace(space), {
                    icon: "at",
                    chosen: taggedIds.includes(space.id),
                  }),
                ),
          },
        ]
      : []),
    zoResourcesTab({
      search: (query) => searchItems(query, "resource"),
      chosenIds,
      onItem,
      note: "Websites, databases, machines, files and more from this workspace. People open one only if Zo lets them.",
    }),
  ];
}

/** What the signed-in person can see in the Zo workspace, to point a Post at or keep with a Space. */
export function zoResourcesTab({
  search,
  chosenIds,
  onItem,
  note,
}: {
  search: (query: string) => Promise<CloudResolvedReference[]>;
  chosenIds: readonly string[];
  onItem: (reference: CloudResolvedReference) => void;
  note: string;
}): PickerTab {
  return {
    id: "resources",
    label: "Zo",
    note,
    empty: "Nothing in this workspace matches. You see only what Zo lets you open.",
    load: async (query) => (await search(query)).map((r) => referenceRow(r, chosenIds.includes(r.id), () => onItem(r))),
  };
}

/** Messages' tabs: everything chosen goes with the message as context. */
export function messagePickerTabs({
  actors,
  chosenIds,
  searchItems,
  onReference,
  homeId,
  audience = "agent",
}: {
  /** An Agent takes people, Spaces and items as context. A person is sent Artifacts and Posts by reference. */
  audience?: "agent" | "person";
  /** People, agents and Spaces that can be added: not yourself or anything archived. */
  actors: readonly CloudActor[];
  chosenIds: readonly string[];
  /** Home, listed first among the Spaces. */
  homeId?: string;
  searchItems: (query: string, kind: "artifact" | "post") => Promise<CloudResolvedReference[]>;
  onReference: (reference: CloudResolvedReference) => void;
}): PickerTab[] {
  const list = (kinds: readonly CloudActor["kind"][]) => async (query: string) =>
    actors
      .filter((actor) => kinds.includes(actor.kind) && matches(actor, query))
      .sort((a, b) => Number(b.id === homeId) - Number(a.id === homeId) || a.name.localeCompare(b.name))
      .map((actor) =>
        actorRow(actor, KIND_LABEL[actor.kind], () => onReference(actorReference(actor)), {
          icon: "plus",
          chosen: chosenIds.includes(actor.id),
        }),
      );
  if (audience === "person") return itemTabs({ searchItems, chosenIds, onItem: onReference, note: PERSON_ITEMS_NOTE });
  const note = "Your agent gets what you add as context.";
  return [
    {
      id: "people",
      label: "People",
      note,
      empty: "People in your Studio will appear here.",
      load: list(["person", "agent"]),
    },
    { id: "spaces", label: "Spaces", note, empty: "Your Spaces will appear here.", load: list(["space"]) },
    ...itemTabs({ searchItems, chosenIds, onItem: onReference, note }),
  ];
}
