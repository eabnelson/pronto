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
        closesAt: instant.nullable().default(null),
        closed: z.boolean().default(false),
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
        timeZone: z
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
          // An agent may leave it out: the start's own offset fixes the moment, and UTC names it.
          .default("UTC"),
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
        closed: z.boolean().default(false),
      })
      .strict(),
  ])
  .refine(
    (d) => d.type !== "event" || !d.endsAt || Date.parse(d.endsAt) >= Date.parse(d.startsAt),
    "End must follow start",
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
  counts: Record<string, number> | null;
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
  return d.type === "poll"
    ? d.closed || (!!d.closesAt && Date.parse(d.closesAt) <= now)
    : d.type === "event"
      ? d.closed || d.canceled
      : d.type === "approval"
        ? d.closed
        : false;
}
/** Definition invariants apply to every update, including version restore. */
export function nativeDefinitionChangeAllowed(
  before: NativeWidgetDefinition,
  after: NativeWidgetDefinition,
  hasResponses: boolean,
  now = Date.now(),
) {
  if (before.type !== after.type) return false;
  if (before.type === "poll" && after.type === "poll") {
    if (hasResponses && before.voters !== "named" && after.voters === "named") return false;
    if (nativeWidgetClosed(before, now) && !nativeWidgetClosed(after, now)) return false;
    return (
      !hasResponses ||
      (before.title === after.title && JSON.stringify(before.choices) === JSON.stringify(after.choices))
    );
  }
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
