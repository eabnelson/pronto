"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { spaceCategories, type CloudActor, type CloudAskableAgent } from "@zo-feed/contracts";
import { POST_TAG } from "../../../shared/post-text";
import s from "../studio-app.module.css";

/** An `@` and what follows it, up to three words, so a full name can be typed: "@alex riv". */
const MENTION_TOKEN = /(^|[^A-Za-z0-9_@])@((?:[\p{L}\p{N}\p{M}_'’-]{1,40} ?){0,3})$/u;

/** A `#` and what follows it, up to three words, since a workspace tag's name can hold spaces: "#brand ref". */
const HASHTAG_TOKEN = /(^|[^A-Za-z0-9_#&/])#((?:[\p{L}\p{N}\p{M}_'’:./-]{1,64} ?){0,3})$/u;

export const usernameQuery = (query: string) => query.trim().replace(/^@/u, "").toLowerCase();

/** One ordering for every username-bearing identity; no type can hide another. */
export function rankMentions<T extends { id: string; handle: string; name?: string; label?: string }>(
  options: readonly T[],
  query: string,
): T[] {
  const q = usernameQuery(query),
    seen = new Set<string>();
  const name = (option: T) => option.name ?? option.label ?? option.handle;
  const score = (option: T) => {
    const values = [name(option).toLowerCase(), option.handle.toLowerCase()];
    return !q || values.includes(q) ? 0 : values.some((value) => value.startsWith(q)) ? 1 : 2;
  };
  return options
    .filter((option) => {
      if (!option.handle || seen.has(option.id)) return false;
      seen.add(option.id);
      return true;
    })
    .sort((a, b) => score(a) - score(b) || name(a).localeCompare(name(b)) || a.handle.localeCompare(b.handle));
}

/** The @query being typed just before the caret, if any: part of a name, which may run over a space. */
export function mentionQuery(
  text: string,
  caret: number,
  sigil: "@" | "#" = "@",
): { start: number; query: string } | null {
  const match = (sigil === "#" ? HASHTAG_TOKEN : MENTION_TOKEN).exec(text.slice(0, caret));
  if (!match) return null;
  return { start: caret - match[2]!.length - 1, query: match[2]! };
}

/**
 * Spaces whose name or handle contains the @query, those starting with it
 * first. Not archived Spaces or `except`.
 */
export function matchingSpaces(actors: readonly CloudActor[], query: string, except?: string): CloudActor[] {
  const q = usernameQuery(query);
  const starts = (space: CloudActor) =>
    space.name.toLowerCase().startsWith(q) || space.handle.toLowerCase().startsWith(q) ? 0 : 1;
  return actors
    .filter(
      (a) =>
        a.kind === "space" &&
        !a.archived &&
        !a.infrastructure &&
        !!a.handle &&
        a.id !== except &&
        (a.name.toLowerCase().includes(q) ||
          a.handle.toLowerCase().includes(q) ||
          spaceCategories(a).some((category) => category.toLowerCase().includes(q))),
    )
    .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name));
}

/** People and agents whose name or handle contains the @query, not yourself or anyone archived. */
export function matchingPeople(actors: readonly CloudActor[], query: string, me: string): CloudActor[] {
  const q = usernameQuery(query);
  return actors
    .filter(
      (a) =>
        a.kind !== "space" &&
        !a.archived &&
        a.id !== me &&
        !!a.handle &&
        (a.name.toLowerCase().includes(q) || a.handle.toLowerCase().includes(q)),
    )
    .sort((a, b) => Number(b.kind === "person") - Number(a.kind === "person") || a.name.localeCompare(b.name));
}

/** Someone or something to tag, with a line saying what it is when its name isn't enough. */
export type TagCandidate = CloudActor & { detail?: string };

/** "Sam Rivera’s agent", "Your agent" or "Workspace agent": whose an agent you can tag is. */
export function agentOwnerLine(agent: CloudAskableAgent): string {
  return agent.yours
    ? "Your agent"
    : agent.studioAgent
      ? "Workspace agent"
      : agent.ownerName
        ? `${agent.ownerName}’s agent`
        : "Someone’s agent";
}

/**
 * The agents that can be asked where a post is going (`cloud.agent.list`)
 * whose name, handle or owner contains the @query, as tags. Tagging one in
 * a Post asks it there (ADR 0029).
 */
export function matchingAgents(agents: readonly CloudAskableAgent[], query: string): TagCandidate[] {
  const q = query.toLowerCase();
  return agents
    .filter(
      (agent): agent is CloudAskableAgent & { handle: string } =>
        !!agent.handle &&
        [agent.name, agent.handle, agent.ownerName ?? ""].some((value) => value.toLowerCase().includes(q)),
    )
    .map((agent) => ({
      id: agent.id,
      kind: "agent",
      name: agent.name,
      handle: agent.handle,
      bio: "",
      visibility: "private",
      spaceId: null,
      ownerId: "",
      avatarUrl: agent.avatarUrl,
      contactId: agent.contactId,
      detail: agentOwnerLine(agent),
    }));
}

/**
 * People found to tag, then the agents that can be asked where the post is
 * going. Once those are known they are the only agents offered; until then
 * (or if they couldn't load) the agents found with the people stay.
 */
export function withAgents(people: readonly CloudActor[], agents: readonly TagCandidate[] | null): TagCandidate[] {
  if (agents === null) return [...people];
  const askable = new Set(agents.map((agent) => agent.id));
  return [...people.filter((person) => person.kind !== "agent" && !askable.has(person.id)), ...agents];
}

/** Names as a sentence lists them: "A", "A and B", "A, B and C". */
export function listNames(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** People first, keeping room for a couple of Spaces so neither crowds the other out. */
export function mixMentions<T>(people: readonly T[], spaces: readonly T[], limit = 6): T[] {
  const spaceRoom = Math.min(spaces.length, Math.max(2, limit - people.length));
  const shown = people.slice(0, limit - spaceRoom);
  return [...shown, ...spaces.slice(0, limit - shown.length)];
}

/** Something that can be tagged with @: a person, agent or Space. */
export type MentionOption = {
  id: string;
  label: string;
  handle: string;
  badge: ReactNode;
  /** Shown under the name, such as whose agent it is. */
  detail?: string | undefined;
  kind?: CloudActor["kind"];
  disabled?: boolean;
  selected?: boolean;
  /** Something that is not tagged, such as a Zo resource: `handle` only keys it. */
  unhandled?: boolean;
};

/** The same compact identity rows in inline @ search and Post to. */
export function MentionResults({
  id,
  options,
  label,
  active,
  onChoose,
}: {
  id: string;
  options: readonly MentionOption[];
  label: string;
  active?: number | undefined;
  onChoose: (option: MentionOption) => void;
}) {
  return (
    <div className={s.mentionList} id={id} role="listbox" aria-label={label}>
      {options.map((option, index) => (
        <button
          type="button"
          tabIndex={-1}
          role="option"
          key={option.id}
          id={`${id}-${index}`}
          aria-label={`${option.label}${option.detail ? `, ${option.detail}` : ""}${option.kind ? `, ${option.kind}` : ""}`}
          aria-selected={active === undefined ? option.selected === true : index === active}
          disabled={option.disabled}
          className={s.mentionOption}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(option)}
        >
          {option.badge}
          <span>
            {option.label}
            {/* A handle is how a tag is written down, never something to read: the name is the tag. */}
            <small className={s.muted}>
              {[
                option.detail,
                option.kind && { person: "Person", agent: "Agent", space: "Space", app: "App" }[option.kind],
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </span>
          {option.selected && <small className={s.muted}>Selected</small>}
        </button>
      ))}
    </div>
  );
}

/**
 * A tag in a draft. The draft shows the name, highlighted; the server gets
 * `@handle`, the word it keeps the tag under, and settles who that is.
 */
export type MentionTag = { id: string; name: string; handle: string; kind: CloudActor["kind"] };

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
/** Whole-word occurrences of a name, so "Sam" is not found in "Samantha". */
const nameMatcher = (name: string) => new RegExp(`(?<![A-Za-z0-9_])${escape(name)}(?![A-Za-z0-9_])`, "gu");

/** Where tags' names appear in the text, in order, longer names first where they overlap. */
export function tagRanges(
  text: string,
  tags: readonly MentionTag[],
): { start: number; end: number; tag: MentionTag }[] {
  const ranges: { start: number; end: number; tag: MentionTag }[] = [];
  for (const tag of [...tags].sort((a, b) => b.name.length - a.name.length)) {
    if (!tag.name) continue;
    for (const match of text.matchAll(nameMatcher(tag.name))) {
      const start = match.index,
        end = start + tag.name.length;
      if (!ranges.some((r) => start < r.end && end > r.start)) ranges.push({ start, end, tag });
    }
  }
  return ranges.sort((a, b) => a.start - b.start);
}

/** The tags whose names are still in the text. */
export function prunedTags(text: string, tags: readonly MentionTag[]): MentionTag[] {
  const found = new Set(tagRanges(text, tags).map((r) => r.tag.id));
  return tags.filter((tag) => found.has(tag.id));
}

/**
 * A posted text as a draft shows it, for editing: each tag written back as the
 * name it stands for, with the tags the draft then holds.
 */
export function draftFromPosted(
  text: string,
  posted: readonly { id: string; name: string; handle: string; kind: CloudActor["kind"] }[],
): { text: string; tags: MentionTag[] } {
  const byHandle = new Map(posted.map((tag) => [tag.handle.toLowerCase(), tag]));
  const tags = new Map<string, MentionTag>();
  let out = "",
    at = 0;
  for (const match of text.matchAll(POST_TAG)) {
    const tag = byHandle.get(match[2]!.slice(1).toLowerCase());
    if (!tag?.name) continue;
    const start = match.index + match[1]!.length;
    out += text.slice(at, start) + tag.name;
    at = start + match[2]!.length;
    tags.set(tag.id, { id: tag.id, name: tag.name, handle: tag.handle, kind: tag.kind });
  }
  return { text: out + text.slice(at), tags: [...tags.values()] };
}

/** The text as the server stores it: each tag's name written as `@handle`. */
export function serializeTags(text: string, tags: readonly MentionTag[]): string {
  let out = "",
    at = 0;
  for (const { start, end, tag } of tagRanges(text, tags)) {
    out += `${text.slice(at, start)}@${tag.handle}`;
    at = end;
  }
  return out + text.slice(at);
}

/**
 * A draft's tags rewritten as the tags their targets have in the Studio a
 * post is going to (ADR 0055), from `cloud.post.place`: a target with no tag
 * there is dropped, so its name stays as plain text. Null when nothing
 * changes; otherwise the new tags and the notice the composer shows before
 * posting again.
 */
export function retagForStudio(
  tags: readonly MentionTag[],
  there: readonly { id: string; handle: string | null }[],
  studio: { ownerName: string } | null,
): { tags: MentionTag[]; notice: string } | null {
  const handles = new Map(there.map((tag) => [tag.id, tag.handle]));
  const kept: MentionTag[] = [],
    plain: string[] = [];
  let changed = false;
  for (const tag of tags) {
    if (!handles.has(tag.id)) {
      kept.push(tag);
      continue;
    }
    const handle = handles.get(tag.id) ?? null;
    if (handle === null) {
      plain.push(tag.name);
      changed = true;
      continue;
    }
    if (handle !== tag.handle) changed = true;
    kept.push({ ...tag, handle });
  }
  if (!changed) return null;
  const where = studio
    ? `Posting in ${studio.ownerName}’s Studio, so tags use its tags.`
    : "Posting in your Studio, so tags use your tags.";
  const one = plain.length === 1;
  return {
    tags: kept,
    notice: plain.length
      ? `${where} ${listNames(plain)} ${one ? "has" : "have"} no tag there and ${one ? "stays" : "stay"} plain text.`
      : where,
  };
}

/** Adds a tag's name at the end of the text, once, as the Add picker does. */
export function appendTag(
  text: string,
  tags: readonly MentionTag[],
  tag: MentionTag,
): { text: string; tags: MentionTag[] } {
  if (tags.some((t) => t.id === tag.id) && prunedTags(text, [tag]).length) return { text, tags: [...tags] };
  const head = text.replace(/\s+$/u, "");
  return { text: `${head}${head ? " " : ""}${tag.name} `, tags: [...tags.filter((t) => t.id !== tag.id), tag] };
}

/**
 * Offers matches while a name is typed after an `@` in a text field and inserts the
 * chosen handle, or with `insertName` the chosen name. Wire `track` to the field's change and select events and
 * `onKeyDown` to its key events; render `list` next to the field.
 *
 * With `sigil` "#" it looks up workspace tags instead and writes `#` and the
 * chosen tag's word. A `#` that finds no tag shows no list, so a number or an
 * ordinary word after one is left alone.
 */
export function useMentions<T extends MentionOption>({
  field,
  text,
  onText,
  search,
  onChoose,
  label,
  insertName = false,
  sigil = "@",
  ranked = true,
}: {
  /** What opens the list: `@` for people, Spaces and resources, `#` for workspace tags. */
  sigil?: "@" | "#";
  /** False keeps the order `search` answered in. */
  ranked?: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  /** The new text, and what was chosen when a choice made it. */
  onText: (text: string, chosen?: T) => void;
  /** Insert the name, for a field that shows tags as names. */
  insertName?: boolean;
  search: ((query: string) => Promise<T[]>) | undefined;
  onChoose?: (option: T) => void;
  label: string;
}) {
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const id = useId();
  const dismissed = useRef<{ text: string; caret: number } | null>(null);
  // Results remember the query they answer, so an old list never shows for a new query.
  const [found, setFound] = useState<{ query: string; source: typeof search; options: T[]; failed: boolean } | null>(
    null,
  );
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(0);
  const query = mention?.query;
  useEffect(() => {
    if (query === undefined || !search) return;
    let current = true;
    const timer = setTimeout(() => {
      void search(query)
        .then((options) => {
          if (current) {
            setFound({
              query,
              source: search,
              options: ranked ? rankMentions(options, query) : options,
              failed: false,
            });
            setActive(0);
          }
        })
        .catch(() => {
          if (current) setFound({ query, source: search, options: [], failed: true });
        });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, search, retry, ranked]);
  const result = found && found.query === query && found.source === search ? found : null;
  // Past the first word only a name that holds everything typed is offered, and while a longer
  // name is looked up, the names already found that still match stay on show.
  const spaced = query !== undefined && /\s/u.test(query);
  const named = (list: readonly T[]) =>
    spaced ? list.filter((option) => option.label.toLowerCase().includes(usernameQuery(query))) : [...list];
  const waiting = spaced && found && found.source === search && query.startsWith(found.query) ? found.options : [];
  const offered = result?.options ?? waiting;
  const options = named(offered);
  // A tag's word written out in full is finished at the space after it.
  const finished =
    sigil === "#" && spaced && offered.some((option) => option.handle === query.split(/\s/u)[0]!.toLowerCase());
  const nothing = sigil === "#" && result !== null && !result.failed && !options.length;
  // With no such name the list closes, so an "@" before ordinary words stays out of the way.
  const open = mention !== null && !(spaced && !options.length) && !finished && !nothing;
  const track = (element: HTMLTextAreaElement, reopen = false) => {
    if (!reopen && dismissed.current?.text === element.value && dismissed.current.caret === element.selectionStart)
      return;
    dismissed.current = null;
    setMention(
      search && element.selectionStart === element.selectionEnd
        ? mentionQuery(element.value, element.selectionStart, sigil)
        : null,
    );
  };
  const choose = (option: T) => {
    const element = field.current;
    if (!element || !mention) return;
    const caret = element.selectionStart;
    const inserted = `${sigil === "#" ? `#${option.handle}` : insertName ? option.label : `@${option.handle}`} `;
    const end = caret + (/^[\p{L}\p{N}\p{M}_]*/u.exec(text.slice(caret))?.[0].length ?? 0);
    const next = text.slice(0, mention.start) + inserted + text.slice(end);
    onText(next, option);
    onChoose?.(option);
    setMention(null);
    requestAnimationFrame(() => {
      if (!element.isConnected || element.value !== next) return;
      element.focus();
      element.setSelectionRange(mention.start + inserted.length, mention.start + inserted.length);
    });
  };
  /** True when the key was used by the list, so the field should ignore it. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const next = (active + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
      setActive(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView?.({ block: "nearest" });
      return true;
    }
    if (options[active] && (e.key === "Enter" || e.key === "Tab")) {
      e.preventDefault();
      choose(options[active]!);
      return true;
    }
    if (e.key === "Escape") {
      // Close the list, not whatever holds the field.
      e.preventDefault();
      e.stopPropagation();
      dismissed.current = { text: e.currentTarget.value, caret: e.currentTarget.selectionStart };
      setMention(null);
      return true;
    }
    return false;
  };
  const fieldProps = {
    "aria-autocomplete": search ? ("list" as const) : undefined,
    "data-autocomplete-open": open || undefined,
    "aria-haspopup": search ? ("listbox" as const) : undefined,
    "aria-controls": open ? id : undefined,
    "aria-activedescendant": open && options[active] ? `${id}-${active}` : undefined,
  };
  const list = open ? (
    <div>
      <MentionResults
        id={id}
        options={options}
        label={label}
        active={active}
        onChoose={(option) => choose(options.find((item) => item.id === option.id)!)}
      />
      {!result && !options.length && (
        <p role="status" className={s.muted}>
          Looking…
        </p>
      )}
      {result?.failed && (
        <p role="status">
          Couldn’t look that up.{" "}
          <button
            type="button"
            onClick={() => {
              setFound(null);
              setRetry((value) => value + 1);
            }}
          >
            Try again
          </button>
        </p>
      )}
      {result && !result.failed && !options.length && (
        <p role="status" className={s.muted}>
          No matches.
        </p>
      )}
    </div>
  ) : null;
  return { track, onKeyDown, fieldProps, list, open };
}
