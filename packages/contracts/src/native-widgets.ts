import { z } from "zod";

export function widgetSharePath(id: string): string {
  return `/widgets/${encodeURIComponent(id)}`;
}

const key = z.string().min(1).max(160);
const label = z.string().trim().min(1).max(200);
const instant = z.iso.datetime({ offset: true });
const item = z
  .object({
    id: key,
    label,
    archived: z.boolean().default(false),
    /** Who added the item, when someone other than the list's maker did. */
    addedBy: key.optional(),
  })
  .strict();
const unique = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;
/** An IANA time zone. An agent may leave it out: a time's own offset fixes the moment, and UTC names it. */
const zone = z
  .string()
  .max(100)
  .refine((value) => {
    try {
      if (/^[+-]/.test(value)) return false;
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Choose a valid time zone")
  .default("UTC");
/** When answers stop being taken, if ever. */
const closesAt = instant.nullable().default(null);
export const nativeWidgetDefinitionSchema = z
  .discriminatedUnion("type", [
    z
      .object({
        type: z.literal("poll"),
        title: z.string().trim().max(200).default(""),
        choices: z
          .array(z.object({ id: key, label }).strict())
          .min(2)
          .max(8)
          .refine(unique, "Choice IDs must be unique"),
        closesAt,
        closed: z.boolean().default(false),
        /** Whether each person may pick more than one choice. */
        multiple: z.boolean().default(false),
        results: z.enum(["after_voting", "always"]).default("always"),
        // Absence preserves the privacy of polls created before named voting.
        voters: z.enum(["totals", "named"]).optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("checklist"),
        title: z.string().trim().max(200).default(""),
        mode: z.enum(["shared", "personal"]).default("shared"),
        /** Who may add items: the list's maker only, or anyone who can see it. */
        adding: z.enum(["author", "anyone"]).default("author"),
        items: z
          .array(item)
          .max(200)
          .refine(unique, "Item IDs must be unique")
          .refine((items) => items.filter((i) => !i.archived).length <= 100, "At most 100 active items"),
      })
      .strict(),
    z
      .object({
        type: z.literal("event"),
        title: label,
        description: z.string().max(2000).default(""),
        startsAt: instant,
        timeZone: zone,
        endsAt: instant.nullable().default(null),
        location: z.string().max(500).default(""),
        link: z
          .url()
          .max(2000)
          .refine((value) => new URL(value).protocol === "https:")
          .nullable()
          .default(null),
        canceled: z.boolean().default(false),
        closed: z.boolean().default(false),
        guestList: z.enum(["totals", "named"]).default("totals"),
      })
      .strict(),
    z
      .object({
        /** A yes-or-no request: whoever the Post tags decides, or any Editor of its Space when it tags no one. */
        type: z.literal("approval"),
        title: label,
        details: z.string().max(2000).default(""),
        closesAt,
        closed: z.boolean().default(false),
      })
      .strict(),
    z
      .object({
        /** "Find a time": each person picks every time that works for them, and the asker picks one. */
        type: z.literal("schedule"),
        title: z.string().trim().max(200).default(""),
        timeZone: zone,
        slots: z
          .array(z.object({ id: key, startsAt: instant, endsAt: instant.nullable().default(null) }).strict())
          .min(2)
          .max(20)
          .refine(unique, "Time IDs must be unique")
          .refine(
            (slots) => slots.every((slot) => !slot.endsAt || Date.parse(slot.endsAt) >= Date.parse(slot.startsAt)),
            "Each time must end after it starts",
          ),
        /** The time the asker settled on; picking one closes it. */
        chosen: key.nullable().default(null),
        closesAt,
        closed: z.boolean().default(false),
        voters: z.enum(["totals", "named"]).default("named"),
      })
      .strict(),
    z
      .object({
        /** A few questions each person answers in words. */
        type: z.literal("form"),
        title: z.string().trim().max(200).default(""),
        fields: z
          .array(
            z
              .object({
                id: key,
                label,
                kind: z.enum(["short", "long"]).default("short"),
                required: z.boolean().default(false),
              })
              .strict(),
          )
          .min(1)
          .max(10)
          .refine(unique, "Question IDs must be unique"),
        /** Who reads the answers: everyone in the Space, or only whoever asked. */
        answers: z.enum(["everyone", "author"]).default("everyone"),
        closesAt,
        closed: z.boolean().default(false),
      })
      .strict(),
  ])
  .refine(
    (d) => d.type !== "event" || !d.endsAt || Date.parse(d.endsAt) >= Date.parse(d.startsAt),
    "End must follow start",
  )
  .refine(
    (d) => d.type !== "schedule" || d.chosen === null || d.slots.some((slot) => slot.id === d.chosen),
    "Pick one of the times",
  );
export type NativeWidgetDefinition = z.infer<typeof nativeWidgetDefinitionSchema>;
export const nativeReferenceSchema = z
  .object({
    artifactId: key.optional(),
    definition: nativeWidgetDefinitionSchema.optional(),
  })
  .strict()
  .refine(
    (r) => Number(r.artifactId !== undefined) + Number(r.definition !== undefined) === 1,
    "Choose an existing Widget or a new definition",
  );
export const postPartSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id: key,
      kind: z.literal("text"),
      text: z.string().min(1).max(30000),
    })
    .strict(),
  z
    .object({
      id: key,
      kind: z.literal("link"),
      title: z.string().trim().min(1).max(500).optional(),
      url: z
        .url()
        .max(2000)
        .refine((v) => ["https:", "http:"].includes(new URL(v).protocol)),
    })
    .strict(),
  ...(["image", "video", "file", "custom_widget"] as const).map((kind) =>
    z.object({ id: key, kind: z.literal(kind), artifactId: key }).strict(),
  ),
  z
    .object({
      id: key,
      kind: z.literal("native_widget"),
      widget: nativeReferenceSchema,
    })
    .strict(),
  z
    .object({
      id: key,
      kind: z.literal("widget_group"),
      widgets: z.array(nativeReferenceSchema).min(2).max(6),
    })
    .strict(),
]);
export const postBodySchema = z
  .object({ version: z.literal(1), parts: z.array(postPartSchema).max(20) })
  .strict()
  .superRefine((body, ctx) => {
    const ids = body.parts.map((p) => p.id);
    const refs = body.parts.flatMap((p) =>
      p.kind === "widget_group"
        ? p.widgets
        : p.kind === "native_widget"
          ? [p.widget]
          : "artifactId" in p
            ? [{ artifactId: p.artifactId }]
            : [],
    );
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Part IDs must be unique" });
    const resources = refs.flatMap((r) => (r.artifactId ? [r.artifactId] : []));
    if (new Set(resources).size !== resources.length || refs.length > 20)
      ctx.addIssue({
        code: "custom",
        message: "Use at most 20 distinct resource references",
      });
    if (body.parts.reduce((n, p) => n + (p.kind === "text" ? p.text.length : 0), 0) > 30000)
      ctx.addIssue({
        code: "custom",
        message: "Text exceeds 30,000 characters",
      });
  });
export type PostBody = z.infer<typeof postBodySchema>;
export type PostPart = PostBody["parts"][number];
export function postBodyProjection(body: PostBody) {
  return {
    text: body.parts.flatMap((p) => (p.kind === "text" ? [p.text] : p.kind === "link" ? [p.url] : [])).join("\n\n"),
    artifactIds: body.parts.flatMap((p) =>
      p.kind === "widget_group"
        ? p.widgets.flatMap((w) => (w.artifactId ? [w.artifactId] : []))
        : p.kind === "native_widget"
          ? p.widget.artifactId
            ? [p.widget.artifactId]
            : []
          : "artifactId" in p
            ? [p.artifactId]
            : [],
    ),
  };
}
export const nativeMutationSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("vote"), choiceId: key.nullable() }).strict(),
  /** Every choice of a poll that takes several, or every time that works in "find a time"; empty takes them back. */
  z
    .object({ operation: z.literal("choose"), choiceIds: z.array(key).max(20) })
    .strict()
    .refine((m) => new Set(m.choiceIds).size === m.choiceIds.length, "Pick each choice once"),
  z
    .object({
      operation: z.literal("rsvp"),
      response: z.enum(["going", "maybe", "not_going"]).nullable(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("check"),
      itemId: key,
      completed: z.boolean(),
    })
    .strict(),
  z.object({ operation: z.literal("add"), itemId: key, label }).strict(),
  /** Answers to a form's questions, by question id; all empty takes them back. */
  z.object({ operation: z.literal("submit"), answers: z.record(key, z.string().max(2000)) }).strict(),
  z
    .object({
      operation: z.literal("decide"),
      decision: z.enum(["approved", "declined"]).nullable(),
      note: z.string().trim().max(500).default(""),
    })
    .strict(),
]);
export type NativeMutation = z.infer<typeof nativeMutationSchema>;
export interface NativeWidgetPerson {
  principalId: string;
  name: string;
  avatarUrl?: string | null;
}
export interface NativeWidgetSnapshot {
  url?: string;
  viewerPrincipalId?: string | null;
  viewerName?: string;
  viewerAvatarUrl?: string | null;
  studioId: string;
  artifactId: string;
  versionId: string;
  revision: number;
  definition: NativeWidgetDefinition;
  canEdit: boolean;
  canParticipate: boolean;
  ownResponse: string | null;
  /** A poll that takes several choices, or "find a time": every choice the reader picked. */
  ownResponses?: string[];
  counts: Record<string, number> | null;
  /** How many people answered: voted, picked times, or answered a form. */
  responseCount?: number;
  /** A form: the reader's own answers, and everyone's when the reader may read them. */
  ownAnswers?: Record<string, string>;
  responses?: (NativeWidgetPerson & { answers: Record<string, string> })[];
  completed: Record<string, boolean>;
  participants?: (NativeWidgetPerson & { response: string })[];
  completedBy?: Record<string, NativeWidgetPerson>;
  /** A list anyone may add to: whether the reader may add an item now. */
  canAdd?: boolean;
  /** An approval: who may decide, whether the reader may, and what was decided. */
  approvers?: NativeWidgetPerson[];
  canDecide?: boolean;
  decision?: { value: "approved" | "declined"; by: NativeWidgetPerson; note: string; at: string } | null;
}
export function nativeWidgetClosed(d: NativeWidgetDefinition, now = Date.now()) {
  if (d.type === "checklist") return false;
  if (d.type === "event") return d.closed || d.canceled;
  if (d.type === "schedule" && d.chosen) return true;
  return d.closed || (!!d.closesAt && Date.parse(d.closesAt) <= now);
}
/** Whether two values hold the same data, whatever order their keys were written in (a database may reorder them). */
function same(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
              .map(([key, inner]) => [key, canonical(inner)]),
          )
        : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
/** Definition invariants apply to every update, including version restore. */
export function nativeDefinitionChangeAllowed(
  before: NativeWidgetDefinition,
  after: NativeWidgetDefinition,
  hasResponses: boolean,
  now = Date.now(),
) {
  if (before.type !== after.type) return false;
  // A closed widget stays closed.
  if (nativeWidgetClosed(before, now) && !nativeWidgetClosed(after, now)) return false;
  if (before.type === "poll" && after.type === "poll") {
    if (hasResponses && before.voters !== "named" && after.voters === "named") return false;
    return (
      !hasResponses ||
      (before.title === after.title && before.multiple === after.multiple && same(before.choices, after.choices))
    );
  }
  if (before.type === "schedule" && after.type === "schedule") {
    if (hasResponses && before.voters !== "named" && after.voters === "named") return false;
    return !hasResponses || same(before.slots, after.slots);
  }
  // Answers given privately never become public, and the questions stay what was answered.
  if (before.type === "form" && after.type === "form")
    return (
      !hasResponses ||
      ((before.answers === after.answers || after.answers === "author") && same(before.fields, after.fields))
    );
  if (before.type === "checklist" && after.type === "checklist") return before.mode === after.mode;
  // What was decided stays what was asked.
  if (before.type === "approval" && after.type === "approval")
    return !hasResponses || (before.title === after.title && before.details === after.details);
  if (before.type === "event" && after.type === "event")
    return !(hasResponses && before.guestList === "totals" && after.guestList === "named");
  return true;
}

export const nativeWidgetConversionSchema = z
  .object({
    studioId: key,
    artifactId: key,
    baseVersionId: key,
    migrationId: z.string().uuid(),
    mode: z.enum(["preview", "apply", "rollback"]).default("preview"),
    planHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    target: nativeWidgetDefinitionSchema,
    collection: key,
    valueField: key,
    labelField: key.optional(),
    valueMap: z.record(z.string().max(200), z.string().max(160)).default({}),
    itemMap: z.record(z.string().max(160), z.string().max(160)).default({}),
    restyle: z.boolean().default(false),
  })
  .strict();
export const savedNativeConversionSchema = z
  .object({
    studioId: key,
    artifactId: key,
    migrationId: z.string().uuid(),
    mode: z.enum(["apply", "rollback"]),
    planHash: z.string().regex(/^[a-f0-9]{64}$/u),
  })
  .strict();
