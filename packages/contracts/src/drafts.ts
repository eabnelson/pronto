import { z } from "zod";
import { nativeWidgetDefinitionSchema, nativeReferenceSchema } from "./native-widgets";

const id = z.string().min(1).max(160);
// Preserve unfinished forms without weakening the publishing contract.
const choice = z.object({ id, label: z.string().max(200) }).strict();
const [poll, checklist, event, approval, schedule, form] = nativeWidgetDefinitionSchema.options;
const draftDefinition = z.discriminatedUnion("type", [
  poll.extend({
    multiple: z.boolean().default(false),
    choices: z.array(choice).max(8),
    closesAt: z.string().max(100).nullable().default(null),
  }),
  checklist.extend({
    items: z.array(choice.extend({ archived: z.boolean().default(false), addedBy: id.optional() })).max(200),
  }),
  event.extend({
    title: z.string().max(200),
    startsAt: z.string().max(100),
    timeZone: z.string().max(100),
    endsAt: z.string().max(100).nullable().default(null),
    link: z.string().max(2000).nullable().default(null),
  }),
  approval.extend({ title: z.string().max(200) }),
  schedule.extend({
    title: z.string().max(200),
    timeZone: z.string().max(100),
    slots: z
      .array(z.object({ id, startsAt: z.string().max(100), endsAt: z.string().max(100).nullable().default(null) }))
      .max(20),
    chosen: id.nullable().default(null),
    closesAt: z.string().max(100).nullable().default(null),
  }),
  form.extend({
    title: z.string().max(200),
    fields: z
      .array(
        z.object({
          id,
          label: z.string().max(200),
          kind: z.enum(["short", "long"]).default("short"),
          required: z.boolean().default(false),
        }),
      )
      .max(10),
    closesAt: z.string().max(100).nullable().default(null),
  }),
]);
const draftWidget = nativeReferenceSchema.safeExtend({
  definition: draftDefinition.optional(),
});
const draftPartSchema = z.discriminatedUnion("kind", [
  z.object({ id, kind: z.literal("text"), text: z.string().max(30000) }).strict(),
  z.object({ id, kind: z.literal("link"), url: z.string().max(2000) }).strict(),
  ...(["image", "video", "file", "custom_widget"] as const).map((kind) =>
    z.object({ id, kind: z.literal(kind), artifactId: id }).strict(),
  ),
  z.object({ id, kind: z.literal("native_widget"), widget: draftWidget }).strict(),
  z
    .object({
      id,
      kind: z.literal("widget_group"),
      widgets: z.array(draftWidget).max(6),
    })
    .strict(),
]);
export const draftKeySchema = z
  .string()
  .min(1)
  .max(340)
  .regex(/^(post|reply|edit|quote|chat):.+$/);
export const draftSourceSchema = z
  .object({
    studioId: id,
    key: draftKeySchema,
    revision: z.number().int().nonnegative(),
    clientId: id,
  })
  .strict();
export type CloudDraftSource = z.infer<typeof draftSourceSchema>;
export const draftFileSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(500),
    mimeType: z.string().min(1).max(200),
    size: z
      .number()
      .int()
      .min(1)
      .max(50 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    lastModified: z.number().nonnegative(),
  })
  .strict();
/** One portable draft format for web, native and authorized personal clients. */
export const draftDataSchema = z
  .object({
    text: z.string().max(100_000),
    clientId: z.string().min(1).max(160),
    destinationId: id.optional(),
    parentId: id.optional(),
    quotedPostId: id.optional(),
    editRevision: z.number().int().nonnegative().optional(),
    chosen: z.boolean().optional(),
    suggestedId: id.optional(),
    tags: z
      .array(
        z
          .object({
            id,
            name: z.string().max(500),
            handle: z.string().max(160),
            kind: z.enum(["person", "agent", "space", "app"]),
          })
          .strict(),
      )
      .max(200)
      .default([]),
    parts: z.array(draftPartSchema).max(20).default([]),
    references: z
      .array(
        z
          .object({
            kind: z.enum(["profile", "space", "artifact", "post", "chat"]),
            id,
            label: z.string().max(500),
            handle: z.string().max(160).optional(),
            available: z.boolean().default(true),
            artifactKind: z.string().max(80).optional(),
            mimeType: z.string().max(200).nullable().optional(),
          })
          .strict(),
      )
      .max(100)
      .default([]),
    artifactIds: z.array(id).max(100).default([]),
    files: z.array(draftFileSchema).max(20).default([]),
  })
  .strict();
export type CloudDraftData = z.infer<typeof draftDataSchema>;
/** Compare content across clients without local file identities or JSON key order. */
export function draftContentKey(data: CloudDraftData | null): string {
  if (
    !data ||
    (!data.text.trim() &&
      !data.parts.length &&
      !data.references.length &&
      !data.artifactIds.length &&
      !data.files.length &&
      !data.quotedPostId)
  )
    return "null";
  data = draftDataSchema.parse(data);
  const ids = new Map(data.files.map((file) => [`pending-file:${file.id}`, `pending-file:${file.sha256}`]));
  const value = {
    ...data,
    files: data.files.map(({ name, mimeType, size, sha256 }) => ({
      name,
      mimeType,
      size,
      sha256,
    })),
    parts: data.parts.map((part) =>
      "artifactId" in part ? { ...part, artifactId: ids.get(part.artifactId) ?? part.artifactId } : part,
    ),
  };
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([, x]) => x !== undefined)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, sorted(x)]),
          )
        : v;
  return JSON.stringify(sorted(value));
}
export type CloudDraftFile = z.infer<typeof draftFileSchema>;
export interface CloudDraftState {
  revision: number;
  draft: CloudDraftData | null;
  conflict?: boolean;
}
