import {
  nativeWidgetClosed,
  type NativeMutation,
  type NativeWidgetDefinition,
  type NativeWidgetPerson,
  type NativeWidgetSnapshot,
  type PostBody,
} from "@zo-feed/contracts";

/**
 * A widget is a poll, a list, an event or an approval that lives in a Post.
 * Its definition is what it asks; its answers are rows of their own, one per
 * person and question, so two people answering at once never undo each other.
 */
export type WidgetRow = {
  id: string;
  post_id: string;
  space_id: string;
  author_id: string;
  position: number;
  type: NativeWidgetDefinition["type"];
  definition: NativeWidgetDefinition;
  version: number;
  revision: number;
  created_at: string;
  answers: AnswerRow[] | null;
  /** The Post's text, which names a widget the composer left untitled. */
  post_text?: string | null;
};

/**
 * One answer. `owner` is whose answer it is: a person or agent, or `*` for
 * what a whole list shares (a shared list's ticks, an approval's decision).
 * `actor_id` is who gave it.
 */
export type AnswerRow = {
  owner: string;
  key: string;
  value: string;
  actor_id: string;
  note: string;
  updated_at: string;
};

/** The SQL for a Post's widgets with their answers, as `WidgetRow`s. */
export const widgetsJson = (postRow: string) => `(select json_agg(json_build_object(
    'id', w.id, 'post_id', w.post_id, 'space_id', ${postRow}.space_id, 'author_id', ${postRow}.author_id,
    'position', w.position, 'type', w.type, 'definition', w.definition, 'version', w.version,
    'revision', w.revision, 'created_at', w.created_at,
    'answers', (select json_agg(json_build_object('owner', a.owner, 'key', a.key, 'value', a.value,
                 'actor_id', a.actor_id, 'note', a.note, 'updated_at', a.updated_at) order by a.updated_at, a.owner)
               from widget_answer a where a.widget_id = w.id))
    order by w.position, w.id) from widget w where w.post_id = ${postRow}.id)`;

export const versionIdOf = (row: Pick<WidgetRow, "id" | "version">) => `${row.id}.${row.version}`;

export function widgetId(): string {
  return `wdg_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
}

export function widgetTitle(definition: NativeWidgetDefinition, postText?: string | null): string {
  if (definition.title) return definition.title;
  // A poll or list made in the composer asks its question in the Post itself.
  const line = postText
    ?.split("\n")
    .find((part) => part.trim())
    ?.trim();
  if (line) return line.length > 120 ? `${line.slice(0, 119)}…` : line;
  return { poll: "Poll", checklist: "List", event: "Event", approval: "Approval" }[definition.type];
}

/**
 * Puts each new widget a body describes in place, by id, so the Post keeps
 * where it sits among the text, and lists the widgets to make. Widgets the
 * body already names by id are kept as they are.
 */
export function placeWidgets(
  body: PostBody | null,
  extra: readonly NativeWidgetDefinition[] = [],
): { body: PostBody | null; made: { id: string; definition: NativeWidgetDefinition }[]; kept: string[] } {
  const made: { id: string; definition: NativeWidgetDefinition }[] = [];
  const kept: string[] = [];
  const place = (reference: { artifactId?: string | undefined; definition?: NativeWidgetDefinition | undefined }) => {
    if (reference.artifactId) {
      kept.push(reference.artifactId);
      return { artifactId: reference.artifactId };
    }
    const id = widgetId();
    made.push({ id, definition: fresh(reference.definition!) });
    return { artifactId: id };
  };
  let parts = (body?.parts ?? []).map((part) =>
    part.kind === "native_widget"
      ? { ...part, widget: place(part.widget) }
      : part.kind === "widget_group"
        ? { ...part, widgets: part.widgets.map(place) }
        : part,
  );
  if (extra.length) {
    // The short form an agent uses: text first, then each widget, in order.
    if (!body && parts.length === 0) parts = [];
    for (const definition of extra) {
      const id = widgetId();
      made.push({ id, definition: fresh(definition) });
      parts.push({ id: `widget:${id}`, kind: "native_widget", widget: { artifactId: id } });
    }
  }
  return { body: body || extra.length ? { version: 1, parts } : null, made, kept };
}

/** Gives every choice and item an id of its own, so ids a writer repeats or leaves out never collide. */
function fresh(definition: NativeWidgetDefinition): NativeWidgetDefinition {
  const unique = <T extends { id: string }>(rows: T[]) => {
    const seen = new Set<string>();
    return rows.map((row) => {
      const id = row.id && !seen.has(row.id) ? row.id : crypto.randomUUID();
      seen.add(id);
      return { ...row, id };
    });
  };
  if (definition.type === "poll") return { ...definition, choices: unique(definition.choices) };
  if (definition.type === "checklist") return { ...definition, items: unique(definition.items) };
  return definition;
}

export type WidgetReader = {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** The reader's place in the widget's Space. */
  role: "editor" | "viewer" | null;
  isOwner: boolean;
};

export type WidgetContext = {
  workspaceId: string;
  person: (id: string) => NativeWidgetPerson;
  /** Who the widget's Post tags, other than its writer. */
  tagged: string[];
};

/** Who may decide an approval: whoever its Post tags, or else any Editor of its Space other than its writer. */
export function mayDecide(row: Pick<WidgetRow, "author_id">, reader: WidgetReader, tagged: readonly string[]) {
  if (tagged.length) return tagged.includes(reader.id);
  return reader.role === "editor" && reader.id !== row.author_id;
}

/** What one reader sees of a widget: what it asks, their own answer, and the totals or names they may see. */
export function snapshotOf(row: WidgetRow, reader: WidgetReader, ctx: WidgetContext): NativeWidgetSnapshot {
  const d = row.definition;
  const answers = row.answers ?? [];
  const closed = nativeWidgetClosed(d);
  const canParticipate = reader.role !== null && !closed;
  const canEdit = (reader.id === row.author_id && reader.role === "editor") || reader.isOwner;
  const base = {
    viewerPrincipalId: reader.id,
    viewerName: reader.name,
    viewerAvatarUrl: reader.avatarUrl,
    studioId: ctx.workspaceId,
    artifactId: row.id,
    versionId: versionIdOf(row),
    revision: row.revision,
    definition: d,
    canEdit,
    canParticipate,
  };
  if (d.type === "checklist") {
    const owner = d.mode === "shared" ? "*" : reader.id;
    const ticks = answers.filter((answer) => answer.owner === owner && answer.key.startsWith("check:"));
    const completed: Record<string, boolean> = {};
    const completedBy: Record<string, NativeWidgetPerson> = {};
    for (const tick of ticks) {
      const itemId = tick.key.slice("check:".length);
      completed[itemId] = true;
      completedBy[itemId] = ctx.person(tick.actor_id);
    }
    return {
      ...base,
      ownResponse: null,
      counts: null,
      completed,
      completedBy,
      canAdd: canParticipate && (d.adding === "anyone" || canEdit),
    };
  }
  if (d.type === "approval") {
    const decided = answers.find((answer) => answer.owner === "*" && answer.key === "decision");
    const approvers = ctx.tagged.map((id) => ctx.person(id));
    return {
      ...base,
      ownResponse: null,
      counts: null,
      completed: {},
      approvers,
      canDecide: !closed && mayDecide(row, reader, ctx.tagged),
      decision: decided
        ? {
            value: decided.value as "approved" | "declined",
            by: ctx.person(decided.actor_id),
            note: decided.note,
            at: decided.updated_at,
          }
        : null,
    };
  }
  // A poll's votes, or an event's replies: one answer per person.
  const key = d.type === "poll" ? "vote" : "rsvp";
  const votes = answers.filter((answer) => answer.key === key);
  const own = votes.find((answer) => answer.owner === reader.id)?.value ?? null;
  const hidden = d.type === "poll" && d.results === "after_voting" && !own && !closed;
  const counts: Record<string, number> = {};
  for (const vote of votes) counts[vote.value] = (counts[vote.value] ?? 0) + 1;
  const named = d.type === "poll" ? d.voters === "named" : d.guestList === "named";
  return {
    ...base,
    ownResponse: own,
    counts: hidden ? null : counts,
    completed: {},
    ...(named && !hidden
      ? { participants: votes.map((vote) => ({ ...ctx.person(vote.owner), response: vote.value })) }
      : {}),
  };
}

/** Why an answer cannot be given, as the person giving it reads it; null when it can. */
export function refusal(
  row: WidgetRow,
  mutation: NativeMutation,
  reader: WidgetReader,
  tagged: readonly string[],
): string | null {
  const d = row.definition;
  if (reader.role === null) return "You can't see this widget's Space.";
  if (nativeWidgetClosed(d)) return `This ${widgetTitle({ ...d, title: "" }).toLowerCase()} is closed.`;
  if (mutation.operation === "vote") {
    if (d.type !== "poll") return "Only a poll takes a vote.";
    if (mutation.choiceId && !d.choices.some((choice) => choice.id === mutation.choiceId))
      return "That choice isn't in the poll.";
    return null;
  }
  if (mutation.operation === "rsvp") return d.type === "event" ? null : "Only an event takes a reply.";
  if (mutation.operation === "check") {
    if (d.type !== "checklist") return "Only a list has items to tick.";
    if (!d.items.some((item) => item.id === mutation.itemId && !item.archived)) return "That item isn't on the list.";
    return null;
  }
  if (mutation.operation === "add") {
    if (d.type !== "checklist") return "Only a list takes new items.";
    const editor = (reader.id === row.author_id && reader.role === "editor") || reader.isOwner;
    if (d.adding !== "anyone" && !editor) return "Only the list's maker adds items to it.";
    if (d.items.filter((item) => !item.archived).length >= 100) return "The list is full: it holds 100 items.";
    if (d.items.some((item) => item.id === mutation.itemId)) return null;
    return null;
  }
  if (d.type !== "approval") return "Only an approval takes a decision.";
  if (!mayDecide(row, reader, tagged))
    return tagged.length
      ? "Only the people this Post tags can decide."
      : "Any Editor of this Space other than the person asking can decide.";
  const decided = (row.answers ?? []).find((answer) => answer.owner === "*" && answer.key === "decision");
  if (decided && mutation.decision === null && decided.actor_id !== reader.id)
    return "Only whoever decided can take the decision back.";
  return null;
}

/** A widget as an agent reads it: what it asks and every answer, by name, in plain words. */
export function summaryOf(row: WidgetRow, nameOf: (id: string) => string, readerId: string): string {
  const d = row.definition;
  const answers = row.answers ?? [];
  const state = nativeWidgetClosed(d) ? " (closed)" : "";
  if (d.type === "poll") {
    const votes = answers.filter((answer) => answer.key === "vote");
    const own = votes.find((vote) => vote.owner === readerId);
    // The reader is told what the poll shows them, and no more.
    if (d.results === "after_voting" && !own && !nativeWidgetClosed(d))
      return [
        `  poll "${widgetTitle(d, row.post_text)}", widget id ${row.id}, ${votes.length} voted; its results show only after you vote:`,
        ...d.choices.map((choice) => `    - ${choice.label} (choice id ${choice.id})`),
      ].join("\n");
    const lines = d.choices.map((choice) => {
      const who = votes.filter((vote) => vote.value === choice.id).map((vote) => nameOf(vote.owner));
      const names = d.voters === "named" && who.length ? ` (${who.join(", ")})` : "";
      return `    - ${choice.label}: ${who.length}${names}${own?.value === choice.id ? ", your vote" : ""}`;
    });
    return [
      `  poll "${widgetTitle(d, row.post_text)}"${state}, widget id ${row.id}, ${votes.length} voted${d.voters === "named" ? "" : " (totals only)"}:`,
      ...lines,
    ].join("\n");
  }
  if (d.type === "checklist") {
    const ticks = answers.filter((answer) => answer.key.startsWith("check:"));
    const items = d.items.filter((item) => !item.archived);
    const lines = items.map((item) => {
      const done = ticks.filter((tick) => tick.key === `check:${item.id}`);
      const by = item.addedBy ? `, added by ${nameOf(item.addedBy)}` : "";
      if (d.mode === "shared")
        return `    - [${done.length ? "x" : " "}] ${item.label}${done.length ? ` (ticked by ${nameOf(done[0]!.actor_id)})` : ""}${by}`;
      return `    - ${item.label}: ticked by ${done.length ? done.map((tick) => nameOf(tick.owner)).join(", ") : "no one"}${by}`;
    });
    return [
      `  ${d.mode === "shared" ? "shared" : "personal"} list "${widgetTitle(d, row.post_text)}"${state}, widget id ${row.id}${d.adding === "anyone" ? ", anyone may add items" : ""}:`,
      ...(lines.length ? lines : ["    (no items)"]),
    ].join("\n");
  }
  if (d.type === "event") {
    const replies = answers.filter((answer) => answer.key === "rsvp");
    const group = (value: string) => {
      const who = replies.filter((reply) => reply.value === value);
      if (d.guestList !== "named")
        return `${who.length}${who.some((reply) => reply.owner === readerId) ? ", you among them" : ""}`;
      return who.map((reply) => nameOf(reply.owner)).join(", ") || "no one";
    };
    return [
      `  event "${d.title}"${d.canceled ? " (canceled)" : state}, widget id ${row.id}, starts ${d.startsAt} (${d.timeZone})${d.location ? ` at ${d.location}` : ""}:`,
      `    going: ${group("going")}`,
      `    maybe: ${group("maybe")}`,
      `    not going: ${group("not_going")}`,
    ].join("\n");
  }
  const decided = answers.find((answer) => answer.owner === "*" && answer.key === "decision");
  return [
    `  approval "${d.title}"${state}, widget id ${row.id}: ${
      decided
        ? `${decided.value} by ${nameOf(decided.actor_id)}${decided.note ? `, who said: ${decided.note}` : ""}`
        : "waiting for a decision"
    }`,
    ...(d.details ? [`    details: ${d.details.slice(0, 500)}`] : []),
  ].join("\n");
}
