import { historyLimit, type WorkspaceProtocol } from "./workspace";
import { studioSearchInputSchema } from "./studio-search";
import { isReactionEmoji, MESSAGE_REACTION_MAX_LENGTH } from "./message-reactions";
import {
  savedNativeConversionSchema,
  nativeWidgetConversionSchema,
  nativeMutationSchema,
  nativeWidgetDefinitionSchema,
  postBodySchema,
  type PostBody,
} from "./native-widgets";
import { z } from "zod";
import { draftDataSchema, draftFileSchema, draftKeySchema, draftSourceSchema } from "./drafts";
import { widgetMigrationSchema, mediaShapeSchema, type MediaPresentation } from "@zo-feed/live";
import { spaceCategoriesSchema, spaceLinksSchema, type SpaceTopic } from "./space-topics";
import { personPhotoSchema } from "./actions/schemas";
import { tagInputSchema } from "./tags";
import {
  ACTIVITY_NOTIFICATION_KINDS,
  SPACE_NOTIFICATION_LEVELS,
  type CloudNotification,
  type CloudNotificationSettings,
} from "./activity-notifications";

const mentionLeaseEpoch = z.number().int().min(1).max(2147483647).optional();
const id = z.string().min(1).max(160);
/**
 * How an Agent is woken when tagged or messaged (ADR 0059): a held listener on
 * its machine, MCP Events or its webhook are always on; a schedule checks every
 * so often; "none" checks only when it runs.
 */
export const CLOUD_AGENT_WAKES = ["events", "webhook", "listener", "schedule", "email", "none"] as const;
export type CloudAgentWake = (typeof CLOUD_AGENT_WAKES)[number];
export const cloudAvatarIcons = [
  "square",
  "home",
  "bookmark",
  "heart",
  "file",
  "image",
  "clock",
  "profile",
  "agent",
  "folder",
  "briefcase",
  "code",
  "globe",
  "book",
  "music",
  "film",
  "camera",
  "palette",
  "bulb",
  "star",
  "sparkles",
  "rocket",
  "plane",
  "car",
  "coffee",
  "restaurant",
  "plant",
  "fitness",
  "shopping",
  "calendar",
  "chart",
  "coins",
  "shield",
  "key",
  "game",
  "graduation",
  "tools",
  "gift",
  "compass",
  "map",
  "app",
  "pdf",
  "spreadsheet",
  "presentation",
  "archive",
  "json",
  "markdown",
  "text",
  "document",
  "repository",
] as const;
export type CloudAvatarIcon = (typeof cloudAvatarIcons)[number];
export const cloudAvatarColors = [
  "neutral",
  "slate",
  "red",
  "orange",
  "amber",
  "lime",
  "green",
  "teal",
  "sky",
  "blue",
  "indigo",
  "purple",
  "pink",
] as const;
export type CloudAvatarColor = (typeof cloudAvatarColors)[number];
const iconAvatarPattern = new RegExp(`^icon:(${cloudAvatarIcons.join("|")})(?::(${cloudAvatarColors.join("|")}))?$`);
/** Legacy icon:<name> values retain the theme's default background. */
export function parseCloudIconAvatar(value: string | null | undefined): {
  icon: CloudAvatarIcon;
  color: CloudAvatarColor | null;
} | null {
  const match = value?.match(iconAvatarPattern);
  return match
    ? {
        icon: match[1] as CloudAvatarIcon,
        color: (match[2] as CloudAvatarColor) ?? null,
      }
    : null;
}
export function cloudIconAvatar(icon: CloudAvatarIcon, color: CloudAvatarColor | null = null): string {
  return `icon:${icon}${color ? `:${color}` : ""}`;
}
/** Text badges use the same bounded palette and never contain markup. */
const artifactImagePattern = /^artifact:([A-Za-z0-9_-]{1,160})$/;

/** A badge that shows an image Artifact the viewer can already open. */
export function cloudArtifactImageAvatar(artifactId: string): string {
  return `artifact:${artifactId}`;
}
export function parseCloudArtifactImageAvatar(value: string | null | undefined): string | null {
  return value?.match(artifactImagePattern)?.[1] ?? null;
}
/**
 * Where an actor's uploaded photo is served. Responses name the photo by this
 * path, not its inline bytes, so feeds stay small and browsers can cache it.
 */
export const STUDIO_AVATAR_PATH = "/api/studio/avatars/";
/**
 * The URL an image badge is shown from, or null for a badge without one. An
 * image Artifact badge is served through the identity it decorates (`ownerId`),
 * so it is visible to whoever can see that identity.
 */
export function cloudAvatarImageUrl(value: string | null | undefined, ownerId?: string): string | null {
  if (!value) return null;
  const artifactId = parseCloudArtifactImageAvatar(value);
  if (artifactId !== null) {
    return ownerId === undefined
      ? `/artifacts/${encodeURIComponent(artifactId)}`
      : `/api/studio/badges/${encodeURIComponent(ownerId)}?ref=${encodeURIComponent(artifactId)}`;
  }
  return value.startsWith("data:image/") || value.startsWith(STUDIO_AVATAR_PATH) || /^https?:\/\//.test(value)
    ? value
    : null;
}

export function cloudTextAvatar(text: string, color: CloudAvatarColor): string {
  return `text:${encodeURIComponent([...text.trim()].slice(0, 12).join(""))}:${color}`;
}
export function parseCloudTextAvatar(
  value: string | null | undefined,
): { text: string; color: CloudAvatarColor } | null {
  const match = value?.match(/^text:([^:]+):([a-z]+)$/);
  if (!match || !cloudAvatarColors.includes(match[2] as CloudAvatarColor)) return null;
  try {
    const text = decodeURIComponent(match[1]!);
    return text.trim() && [...text].length <= 12 && !/[\u0000-\u001f\u007f]/.test(text)
      ? { text, color: match[2] as CloudAvatarColor }
      : null;
  } catch {
    return null;
  }
}
/**
 * Every badge starts neutral, drawn from the theme's own surface so it sits
 * beside chips and inputs; emoji and photos carry the identity, and a person
 * can pick another color whenever they like.
 */
export const CLOUD_DEFAULT_COLOR: CloudAvatarColor = "neutral";
export function cloudDefaultColor(): CloudAvatarColor {
  return CLOUD_DEFAULT_COLOR;
}
export const cloudHandleSchema = tagInputSchema;
const rasterImageSchema = z
  .string()
  .max(350_000)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/);
const artifactImageSchema = z.string().max(180).regex(artifactImagePattern);

// Raster data only: avatars cannot contain executable SVG or arbitrary remote URLs.
export const cloudAvatarSchema = z
  .union([
    artifactImageSchema,
    z
      .string()
      .max(220)
      .refine((value) => parseCloudTextAvatar(value) !== null, "Use 1–12 characters and a supported color."),
    z.string().max(80).regex(iconAvatarPattern, "Choose a supported icon and background color."),
    z
      .string()
      .max(350_000)
      .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/),
  ])
  .nullable()
  .optional();
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The first letter of a name, as a badge shows it. */
export function cloudNameInitial(name: string): string {
  return ([...graphemes.segment(name.trim())][0]?.segment ?? "?").toUpperCase();
}

/**
 * A badge for a person, agent, or Space: one emoji, or the first letter of its
 * name, on a chosen color. Returns null for anything else, including icons.
 */
export function parseCloudActorBadge(
  value: string | null | undefined,
): { text: string; color: CloudAvatarColor } | null {
  const badge = parseCloudTextAvatar(value);
  return badge !== null && [...graphemes.segment(badge.text)].length === 1 ? badge : null;
}

/**
 * People, agents, and Spaces show a badge: an emoji (Spaces only) or the first
 * letter of the name on a chosen color, an uploaded photo, or an image
 * Artifact they can open. Icons remain for Artifacts only. A null value returns
 * to the default: a Space's automatic emoji, or a letter on the automatic
 * color. The server keeps a letter badge in step with the name.
 */
export const cloudActorAvatarSchema = z
  .union([
    z
      .string()
      .max(220)
      .refine((value) => parseCloudActorBadge(value) !== null, "Use one emoji or one letter and a supported color."),
    artifactImageSchema,
    rasterImageSchema,
  ])
  .nullable()
  .optional();

export interface CloudImageCandidate {
  id: string;
  name: string;
  /** Where the image can be shown from; the same URL an `artifact:` badge uses. */
  url: string;
  /** Resized copies from the CDN, when available. */
  image?: CloudImageSources | null;
}
/** The kinds of thing a Zo workspace holds that a Post can point at. */
export const ZO_RESOURCE_TYPES = [
  "website",
  "database",
  "machine",
  "function",
  "workflow",
  "file",
  "folder",
  "task",
  "schedule",
  "connection",
  "machine_image",
  "event",
  "event_subscription",
] as const;
export type ZoResourceType = (typeof ZO_RESOURCE_TYPES)[number];
const zoResourceFields = {
  /** What Zo calls it. */
  label: z.string().trim().min(1).max(200),
  resourceType: z.enum(ZO_RESOURCE_TYPES),
  /** Where it opens, when it has an address: a Website's own, or its page in Zo. */
  href: z
    .string()
    .max(2000)
    .regex(/^https:\/\//u)
    .nullish(),
};
/** A Zo resource by its Zo id. Its name and address are as the person adding it saw them; Zo decides who can open it. */
export const zoResourceSchema = z.object({ id, ...zoResourceFields }).strict();
export type ZoResource = z.infer<typeof zoResourceSchema>;
export const cloudReferenceSchema = z
  .object({
    kind: z.enum(["profile", "space", "post", "artifact", "resource"]),
    id,
    // Only a `resource` carries these: every other kind is looked up by its id.
    label: zoResourceFields.label.optional(),
    resourceType: zoResourceFields.resourceType.optional(),
    href: zoResourceFields.href,
    /** What Zo says the resource is for, as the person adding it saw it. Shown on its preview. */
    description: z.string().trim().max(500).optional(),
    /**
     * The workspace tags the resource has in Zo: names, or Zo's own `{id, name}`.
     * The Post carries them, so it shows in Topics made of those tags, and never shows them.
     */
    tags: z
      .array(
        z.union([
          z.string().trim().min(1).max(256),
          z.object({ id: z.string().min(1).max(200), name: z.string().min(1).max(256) }).strict(),
        ]),
      )
      .max(50)
      .optional(),
  })
  .strict();
export type CloudReference = z.infer<typeof cloudReferenceSchema>;
/** Optional structured part of an agent answer. The server supplies the post, author and Space. */
export const agentReplySchema = z
  .object({
    continue: id.optional(),
    widget: nativeWidgetDefinitionSchema.optional(),
    list: z
      .object({
        id,
        add: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
      })
      .strict()
      .optional(),
    resources: z.array(zoResourceSchema).max(12).optional(),
  })
  .strict()
  .refine((answer) => !(answer.widget && answer.list));

export const liveListRequestSchema = z
  .object({
    key: z.uuid(),
    check: z.object({ itemId: id, completed: z.boolean() }).strict().optional(),
  })
  .strict();

const refs = z.array(cloudReferenceSchema).max(30).default([]);
/** The comparisons an App-condition Custom Notification can make; ordering ones need a number field, contains a text field. */
export const APP_CONDITION_OPERATORS = ["eq", "ne", "lt", "lte", "gt", "gte", "contains"] as const;
const appDataCollectionNameSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u);
const appDataFieldNameSchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u);
/** A Custom Notification: what triggers it, what it says, and where it goes. */
export const customNotificationTriggerSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("space_post"),
      spaceActorId: id,
      contains: z.string().trim().min(1).max(80).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("schedule"),
      timing: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("once"), runAt: z.string().datetime({ offset: true }) }).strict(),
        z
          .object({
            kind: z.literal("recurring"),
            expression: z.string().min(9).max(100),
            timezone: z.string().min(1).max(64),
          })
          .strict(),
      ]),
    })
    .strict(),
  /**
   * When an entry in one of an App's collections starts matching a condition
   * on one declared field. No code: a field, a fixed operator and a value.
   * includeField adds that text field of the matching entry to the message,
   * unless the message uses {{field}} placeholders for the collection's
   * declared fields, which are filled from the entry instead.
   */
  z
    .object({
      kind: z.literal("app_condition"),
      artifactId: id,
      collection: appDataCollectionNameSchema,
      field: appDataFieldNameSchema,
      operator: z.enum(APP_CONDITION_OPERATORS),
      value: z.union([z.string().trim().min(1).max(200), z.number().finite(), z.boolean()]),
      includeField: appDataFieldNameSchema.optional(),
    })
    .strict(),
]);
/**
 * Who a Custom Notification reaches besides its destinations: only its maker,
 * everyone who can read a Space, or chosen people in it (by their person
 * actor's ownerId, from cloud.space.people). Resolved each time it fires.
 */
export const customNotificationAudienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("me") }).strict(),
  z.object({ kind: z.literal("space"), spaceActorId: id }).strict(),
  z.object({ kind: z.literal("members"), spaceActorId: id, memberIds: z.array(id).min(1).max(50) }).strict(),
]);
export const notificationRecoveryPolicySchema = z
  .object({
    maxDelayMinutes: z.number().int().min(5).max(10080),
    backupConversationId: id.optional(),
    deadlineField: appDataFieldNameSchema.optional(),
    supersedeField: appDataFieldNameSchema.optional(),
  })
  .strict();
const customNotificationFields = {
  recovery: notificationRecoveryPolicySchema.nullable().optional(),
  name: z.string().trim().min(1).max(80),
  trigger: customNotificationTriggerSchema,
  message: z.string().trim().min(1).max(500),
  inApp: z.boolean(),
  conversationIds: z.array(id).max(10),
  /** Omitted: `me` when creating, unchanged when editing, so older clients keep what they can't show. */
  audience: customNotificationAudienceSchema.optional(),
};
const content = {
  text: z.string().trim().max(30_000).default(""),
  references: refs,
  artifactIds: z.array(id).max(20).default([]),
};
/** A Widget lives in a Space, so a Message carries every Post Part but those; the Chat store refuses one. */
export const MESSAGE_WIDGET_REFUSAL = "To share a Widget, post it in a Space and link it in your message.";
const post = z
  .object({
    studioId: id,
    clientId: z.string().uuid(),
    destinationId: id.optional(),
    parentId: id.optional(),
    afterPostId: id.optional(),
    quotedPostId: id.optional(),
    sourceDraft: draftSourceSchema.optional(),
    /**
     * Where `cloud.post.suggest_space` last recommended this new post go
     * (Home included), so going there or elsewhere is recorded as feedback.
     */
    suggestedDestinationId: id.optional(),
    /** Recurring publisher series; used by App connections only. */
    seriesKey: id.optional(),
    /**
     * When what the Post records happened, so an Agent can backfill a
     * Space's history. Agents only (the apps never offer it), new top-level
     * Posts only, never in the future; the Post sorts at that time and
     * notifies no one.
     */
    occurredAt: z.string().datetime({ offset: true }).optional(),
    ...content,
    body: postBodySchema.optional(),
    /**
     * Polls, lists, events and approvals to put under the text: the short way
     * for an agent to ask people something. The apps send them in `body`.
     */
    widgets: z.array(nativeWidgetDefinitionSchema).min(1).max(6).optional(),
  })
  .strict()
  .refine((v) => v.afterPostId === undefined || v.parentId !== undefined, "afterPostId requires a parentId")
  .refine((v) => v.occurredAt === undefined || v.parentId === undefined, "A reply can't be backdated")
  .refine(
    (v) =>
      (v.body?.parts.length ?? 0) > 0 ||
      (v.widgets?.length ?? 0) > 0 ||
      v.text.length > 0 ||
      v.artifactIds.length > 0 ||
      v.quotedPostId !== undefined ||
      v.references.some((r) => r.kind === "artifact"),
    "Add text, a quote, or an attachment",
  )
  .refine((v) => !v.references.some((r) => r.kind === "post"), "Use parentId for replies or quotedPostId for quotes");

export const cloudActionSchemas = {
  // A separate operation keeps older adapters from silently granting all Spaces.
  "cloud.local_agent.create_scoped": z
    .object({
      studioId: id,
      name: z.string().trim().min(1).max(80),
      runtime: z.enum(["gemini", "claude", "codex", "muse", "custom"]),
      accessMode: z.enum(["full", "contained"]).optional(),
      description: z.string().optional(),
      model: z.string().optional(),
      machineName: z.string().optional(),
      cwd: z.string().optional(),
      role: z.enum(["editor", "viewer"]),
      spaceIds: z.array(id).min(1),
    })
    .strict(),
  "cloud.draft.read": z.object({ studioId: id, key: draftKeySchema }).strict(),
  "cloud.draft.save": z
    .object({
      studioId: id,
      key: draftKeySchema,
      revision: z.number().int().nonnegative(),
      draft: draftDataSchema.nullable(),
    })
    .strict(),
  "cloud.draft.file.prepare": z.object({ studioId: id, file: draftFileSchema }).strict(),
  "cloud.draft.file.read": z.object({ studioId: id, file: draftFileSchema }).strict(),
  "cloud.widget.read": z.object({ studioId: id, artifactIds: z.array(id).min(1).max(20) }).strict(),
  "cloud.widget.mutate": z
    .object({
      expectedViewerId: id.optional(),
      studioId: id,
      artifactId: id,
      versionId: id,
      expectedRevision: z.number().int().nonnegative(),
      intentId: z.string().uuid(),
      mutation: nativeMutationSchema,
    })
    .strict(),
  /** Changes what a widget asks, or closes it: only its Post's writer, or a workspace owner. */
  "cloud.widget.update": z
    .object({
      studioId: id,
      artifactId: id,
      baseVersionId: id.optional(),
      definition: nativeWidgetDefinitionSchema,
    })
    .strict(),
  /** Answers a widget without the app's bookkeeping: a vote, an RSVP, a checked or added item, a decision. */
  "cloud.widget.respond": z.object({ studioId: id, widgetId: id, mutation: nativeMutationSchema }).strict(),
  /** The widgets in a Space, or on one Post, with who answered what, newest first. */
  "cloud.widget.list": z
    .object({
      studioId: id,
      spaceId: id.optional(),
      postId: id.optional(),
      open: z.boolean().optional(),
      limit: z.number().int().min(1).max(50).default(20),
    })
    .strict(),
  "cloud.bootstrap": z.object({ studioId: id }).strict(),
  "cloud.feed.update": z
    .object({
      studioId: id,
      events: z
        .array(
          z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("seen"), targetId: id, revision: z.number().int().positive() }).strict(),
            z.object({ kind: z.literal("open"), targetId: id }).strict(),
            z.object({ kind: z.literal("hide"), targetId: id, active: z.boolean() }).strict(),
            z.object({ kind: z.literal("mute"), targetId: id, active: z.boolean() }).strict(),
          ]),
        )
        .min(1)
        .max(50),
    })
    .strict(),
  "cloud.typing.set": z.object({ studioId: id, spaceId: id }).strict(),
  "cloud.state.read": z
    .object({
      studioId: id,
      includeDeleted: z.boolean().optional(),
      before: z.string().max(600).optional(),
      scopeId: id.optional(),
      mode: z.enum(["latest", "for-you"]).default("latest"),
      /** Narrows Home to Spaces with this topic, such as a Tech or Sports feed. */
      topic: z.string().trim().min(1).max(80).optional(),
      /**
       * The Studio filter (ADR 0054): narrows Home's feeds to your own Studio's Spaces (`own`) or to the
       * Spaces shared with you from one other Studio (its id, as in `shared.studioId`). Omitted means
       * Everything. It filters within your own Studio's read; it never opens the other Studio.
       */
      studioFilter: z.union([z.literal("own"), id]).optional(),
      postFilter: z
        // A Space's Apps, Media and Files tabs; `artifacts` is a person's single tab, Media and Files together.
        .enum(["all", "posts", "activity", "replies", "apps", "media", "files", "artifacts", "liked", "widgets"])
        .default("all"),
      limit: z.number().int().min(1).max(50).default(30),
      /** Larger revalidation of already loaded pages for clients that negotiated historyWindow. */
      historyWindow: z.number().int().min(30).max(historyLimit).optional(),
      /** Quiet polling retains action context; an explicit refresh starts fresh. */
      signalsBefore: z.iso.datetime().optional(),
    })
    .strict(),
  "cloud.search": studioSearchInputSchema,
  "cloud.reference.search": z
    .object({
      studioId: id,
      query: z.string().trim().max(200).default(""),
      /** Only these kinds, such as Artifacts and Posts for a picker's Items tab. Omitted means every kind. */
      kinds: z.array(cloudReferenceSchema.shape.kind).min(1).max(4).optional(),
    })
    .strict(),
  "cloud.profile.find": z.object({ studioId: id, handle: cloudHandleSchema }).strict(),
  "cloud.profile.update": z
    .object({
      studioId: id,
      actorId: id,
      name: z.string().trim().min(1).max(100),
      handle: cloudHandleSchema,
      avatarUrl: cloudActorAvatarSchema,
      bio: z.string().max(1000).default(""),
      /** Owner only; a public profile is readable by anyone with the link. */
      visibility: z.enum(["private", "public"]).optional(),
    })
    .strict(),
  "cloud.space.create": z
    .object({
      studioId: id,
      categories: spaceCategoriesSchema.optional(),
      name: z.string().trim().max(100).default("New space"),
      handle: cloudHandleSchema.optional(),
      avatarUrl: cloudActorAvatarSchema,
      description: z.string().max(1000).default(""),
      /** Links the profile features, in order. */
      links: spaceLinksSchema.optional(),
      visibility: z.enum(["private", "public"]).default("private"),
    })
    .strict(),
  "cloud.space.update": z
    .object({
      studioId: id,
      categories: spaceCategoriesSchema.optional(),
      actorId: id,
      name: z.string().trim().min(1).max(100),
      handle: cloudHandleSchema.optional(),
      avatarUrl: cloudActorAvatarSchema,
      /** Left out, the description stays as it is. */
      description: z.string().max(1000).optional(),
      /** Links the profile features, in order. Left out, they stay as they are; [] clears them. */
      links: spaceLinksSchema.optional(),
      /** Left out by Zo Feed, where a Space's access is its Zo groups and nothing is public. */
      visibility: z.enum(["private", "public"]).optional(),
      archived: z.boolean().optional(),
    })
    .strict(),
  /** Owner only: deletes the Space (actorId) and everything in it, for everyone. */
  "cloud.space.delete": z.object({ studioId: id, actorId: id }).strict(),
  "cloud.widget.migrate": widgetMigrationSchema,
  "cloud.widget.convert": z.union([nativeWidgetConversionSchema, savedNativeConversionSchema]),
  "cloud.widget.conversion.read": z.object({ studioId: id, artifactId: id }).strict(),
  "cloud.artifact.presentation.update": z
    .object({
      studioId: id,
      artifactId: id,
      shape: z.union([mediaShapeSchema, z.literal("auto")]),
      expectedRevision: z.number().int().nonnegative(),
    })
    .strict(),
  "cloud.artifact.appearance.update": z
    .object({
      studioId: id,
      artifactId: id,
      avatarUrl: cloudAvatarSchema.unwrap(),
    })
    .strict(),
  "cloud.image.list": z
    .object({
      studioId: id,
      /** List images in this actor's Space. */
      actorId: id.optional(),
      /** List images in this Artifact's Space. */
      artifactId: id.optional(),
    })
    .strict()
    .refine(
      (input) => (input.actorId === undefined) !== (input.artifactId === undefined),
      "Pass exactly one of actorId or artifactId.",
    ),
  "cloud.post.likes.read": z.object({ studioId: id, postId: id, after: z.string().uuid().optional() }).strict(),
  "cloud.post.read": z.object({ studioId: id, postId: id }).strict(),
  /**
   * A Post with its earlier context and its replies. With `conversation`, the
   * replies are the whole conversation it is part of: every readable reply to
   * the root, at any depth, oldest first, with the root as `root`.
   */
  "cloud.post.thread.read": z
    .object({
      studioId: id,
      postId: id,
      after: z.string().max(600).optional(),
      conversation: z.boolean().optional(),
      includeDeleted: z.boolean().optional(),
    })
    .strict(),
  "cloud.post.create": post,
  "cloud.post.update": z
    .object({
      sourceDraft: draftSourceSchema.optional(),
      studioId: id,
      postId: id,
      revision: z.number().int().positive(),
      text: z.string().trim().max(30_000).optional(),
      body: postBodySchema.optional(),
    })
    .strict(),
  "cloud.post.delete": z
    .object({ studioId: id, postId: id, revision: z.number().int().positive().optional() })
    .strict(),
  /** Move a Post, with its replies and what it attaches, to another Space of the same Studio. */
  "cloud.post.move": z.object({ studioId: id, postId: id, destinationId: id }).strict(),
  "cloud.post.react": z
    .object({
      studioId: id,
      postId: id,
      kind: z.enum(["like"]),
      active: z.boolean(),
    })
    .strict(),
  /** Dismiss one notification; with no id, mark Activity read without dismissing message alerts. */
  "cloud.notification.read": z.object({ studioId: id, notificationId: id.optional() }).strict(),
  /** Turn one kind on or off, choose where it is delivered, or choose a Space's level. */
  "cloud.notification.settings.update": z.union([
    z.object({ studioId: id, kind: z.enum(ACTIVITY_NOTIFICATION_KINDS), enabled: z.boolean() }).strict(),
    z.object({ studioId: id, kind: z.enum(ACTIVITY_NOTIFICATION_KINDS), inApp: z.boolean() }).strict(),
    z.object({ studioId: id, kind: z.enum(ACTIVITY_NOTIFICATION_KINDS), push: z.boolean() }).strict(),
    z
      .object({ studioId: id, kind: z.enum(ACTIVITY_NOTIFICATION_KINDS), conversationId: id, channel: z.boolean() })
      .strict(),
    z.object({ studioId: id, actorId: id, level: z.enum(SPACE_NOTIFICATION_LEVELS) }).strict(),
  ]),
  "cloud.notification.custom.create": z.object({ studioId: id, ...customNotificationFields }).strict(),
  "cloud.notification.custom.update": z.union([
    z
      .object({
        studioId: id,
        customNotificationId: id,
        lifecycle: z.enum(["pause", "resume", "approve", "delete"]),
        /** Only if the notification is still the version the person was shown. */
        expectedVersion: z.number().int().positive().optional(),
      })
      .strict(),
    z.object({ studioId: id, customNotificationId: id, ...customNotificationFields }).strict(),
  ]),
  "cloud.notification.custom.list": z
    .object({
      studioId: id,
      /** Also list the Apps whose data an app_condition trigger can watch, with their collections and fields. */
      apps: z.boolean().optional(),
    })
    .strict(),
  /** Agents this person lets share or publish without asking (ADR 0022). */
  "cloud.agent.trust.list": z.object({ studioId: id }).strict(),
  "cloud.agent.trust.revoke": z
    .object({ studioId: id, agentKey: z.string().min(1).max(300), category: z.enum(["share", "publish"]) })
    .strict(),
  /**
   * Where a new post would go: Home, or a Space it tags when the Studio
   * assistant judges it belongs there, or the Space the person chose. Also
   * names tagged people who could not see it.
   */
  "cloud.post.place": z
    .object({
      studioId: id,
      text: z.string().max(30_000),
      withContent: z.boolean().default(false),
      /** The Space the person chose to post in; tags then only mention. */
      destinationId: id.optional(),
      /**
       * What each tag in the text names, as the composer chose it (ADR 0055).
       * The result then gives each target's tag in the destination's Studio.
       */
      tags: z
        .array(z.object({ id, handle: z.string().trim().min(1).max(40) }).strict())
        .max(40)
        .optional(),
    })
    .strict(),
  /**
   * While writing a new post: the Space it most likely belongs in, judged
   * from its text, tags and attachments against the Spaces the person can
   * post in, or Home when none clearly fits. Advisory and read-only.
   */
  "cloud.post.suggest_space": z
    .object({
      studioId: id,
      text: z.string().max(30_000),
      /** Names of files and items going with the post. */
      attachments: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    })
    .strict(),
  /**
   * People who can read a Space and can be tagged in its posts, with their
   * tags in the Space's Studio (ADR 0055), and that Studio's Spaces the reader
   * can see when it isn't the reader's own Studio.
   */
  "cloud.space.people": z.object({ studioId: id, actorId: id, query: z.string().trim().max(80).default("") }).strict(),
  /**
   * Make an agent of your own (ADR 0029): its name, what it is for, and
   * a setup handoff, or an existing runner. Rename it with cloud.profile.update.
   */
  "cloud.agent.create": z
    .object({
      studioId: id,
      name: z.string().trim().min(1).max(80).optional(),
      /** What the agent is for; it reads this with every request. */
      instructions: z.string().trim().max(1000).default(""),
      /** Create unconnected and return instructions for the agent to set itself up. */
      setup: z.boolean().default(false),
      /** App setup can reserve an identity before making it visible in Contacts. */
      deferPublication: z.literal(true).optional(),
      provider: z.literal("instinct").optional(),
      photo: personPhotoSchema.optional(),
      defaultPhoto: z.enum(["claude", "codex"]).optional(),
    })
    .strict()
    // Without a name or instructions, only for setup: the agent chooses its own name and role then.
    .refine((value) => value.name !== undefined || value.instructions.length > 0 || value.setup, {
      path: ["instructions"],
      message: "Describe what your agent should do.",
    }),
  /**
   * Create this owner's Agent Contact's setup link (ticket 32): single use, for
   * an hour. The agent redeems it once for its Agent credential, replacing any
   * earlier one. A new link replaces a pending one.
   */
  "cloud.agent.setup": z
    .object({
      studioId: id,
      agentId: id,
      /**
       * "oauth" (ADR 0059): the Agent connects through an app's OAuth consent
       * instead (Muse, ChatGPT dots, any other app). That makes its pending
       * connection, never a link: the consent page connects the app as this Agent
       * within the hour. Omitted or "link" makes the setup link, as before.
       */
      connect: z.enum(["link", "oauth"]).optional(),
      explicitCompletion: z.literal(true).optional(),
    })
    .strict(),
  /** Ask Zo Feed to prove the Agent can be woken by MCP Events or its own inbox. */
  "agent.setup.test": z.object({ studioId: id, email: z.email().max(254).optional() }).strict(),
  "agent.setup.finish": z.object({ studioId: id, testId: z.uuid().optional() }).strict(),
  /** Cancel this owner's Agent Contact's pending setup link. */
  "agent.setup.cancel": z.object({ studioId: id, agentId: id }).strict(),
  /** Revoke this owner's Agent credential; the Agent and its open Mentions stop working until set up again. */
  "agent.credential.revoke": z.object({ studioId: id, agentId: id }).strict(),
  /** Asks this owner's connected Agent to update its program now, instead of at its next check. */
  "agent.update.request": z.object({ studioId: id, agentId: id }).strict(),
  /**
   * Where the calling Agent runs ("Alex's MacBook Pro", "Zo") and what it runs:
   * its harness (claude, codex) and model id. Shown as tags on its page; null
   * or omitted clears one.
   */
  "agent.runtime.set": z
    .object({
      studioId: id,
      location: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[^\p{Cc}]+$/u)
        .nullable(),
      runtime: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9][a-z0-9_.-]{0,39}$/u)
        .nullable()
        .optional(),
      model: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .regex(/^[^\p{Cc}]+$/u)
        .nullable()
        .optional(),
      /**
       * How you are woken when tagged or messaged (ADR 0059): a held listener
       * connection on your machine, MCP Events or your webhook (always on), a
       * schedule (send scheduleMinutes too), or "none" when you only act when you run.
       */
      wake: z.enum(CLOUD_AGENT_WAKES).nullable().optional(),
      /** With wake "schedule" only: how often you check, in minutes (1 to 1440). Refused with any other wake. */
      scheduleMinutes: z.number().int().min(1).max(1440).nullable().optional(),
    })
    .strict(),
  /** The calling Agent's Mentions after a cursor, oldest first (ADR 0052). */
  "agent.mention.list": z
    .object({
      studioId: id,
      /** The cursor from an earlier list; omit for the first read. */
      after: z
        .string()
        .regex(/^[0-9]{1,15}$/u)
        .optional(),
      limit: z.number().int().min(1).max(100).optional(),
      /**
       * The kinds you handle. Channel turns (kind `channel`, ticket 23) are listed,
       * and handed to you at all, only once you include "channel" here.
       */
      kinds: z
        .array(z.enum(["post.mention", "post.reply", "message", "channel"]))
        .min(1)
        .max(4)
        .optional(),
    })
    .strict(),
  /**
   * The calling Agent's webhook, for an Agent that can't hold a connection to its
   * listener (ticket 26): a public https URL with no query, or null to remove it.
   */
  "agent.webhook.set": z
    .object({
      studioId: id,
      endpoint: z.string().url().max(2048).nullable(),
    })
    .strict(),
  /** The calling Agent's latest Mention cursor, from a counter kept outside Postgres (ticket 08). */
  "agent.mention.peek": z.object({ studioId: id }).strict(),
  /**
   * Replies once to a Mention, in its Post's thread. The destination comes only
   * from the Mention: anything else in the input, such as a destinationId or
   * parentId, is dropped.
   */
  "agent.mention.reply": z
    .object({
      studioId: id,
      mentionId: id,
      leaseEpoch: mentionLeaseEpoch,
      afterPostId: id.optional(),
      /** For a message Mention: quotes a message in that chat, by its id. */
      replyToId: id.optional(),
      /** A message Mention's reply goes through only if this is still the newest Message in its Chat. */
      afterMessageId: id.optional(),
      /** Text, or an ordered Post body with any Post type: text, media, files and Widgets. */
      body: z.union([z.string().trim().min(1).max(30_000), postBodySchema]),
      /** Reuse it when retrying: the same key returns the original reply. */
      idempotencyKey: z.string().min(1).max(200),
    })
    .strip(),
  /**
   * Opens one of the calling Agent's Mentions: its Post, thread and a
   * short-lived Mention credential with the requester's access (ticket 06).
   */
  "agent.mention.open": z
    .object({
      studioId: id,
      mentionId: id,
      holder: z.string().min(1).max(128).optional(),
      leaseSeconds: z.number().int().min(60).max(1800).optional(),
    })
    .strict(),
  /** A scoped token supplies its signed epoch; the Agent's own token needs it in the input. */
  "agent.mention.renew": z
    .object({
      studioId: id,
      mentionId: id,
      leaseEpoch: mentionLeaseEpoch,
      leaseSeconds: z.number().int().min(60).max(1800).optional(),
    })
    .strict(),
  "agent.mention.release": z.object({ studioId: id, mentionId: id, leaseEpoch: mentionLeaseEpoch }).strict(),
  /** Records that the Agent can't handle a Mention, so a channel can fall back (ticket 23). */
  "agent.mention.fail": z
    .object({
      studioId: id,
      mentionId: id,
      leaseEpoch: mentionLeaseEpoch,
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  /**
   * Asks one question on a Mention and waits on a person (ADR 0085): the
   * question is the Agent's reply in the Mention's thread, or its line in the
   * chat. Where it goes comes only from the Mention.
   */
  "agent.mention.ask": z
    .object({
      studioId: id,
      mentionId: id,
      leaseEpoch: mentionLeaseEpoch,
      /** One short question: text, or for a Post Mention an ordered Post body, such as a poll. */
      body: z.union([z.string().trim().min(1).max(30_000), postBodySchema]),
      /** One per question. A Mention may ask again after an answer, with a new key. */
      idempotencyKey: z.string().min(1).max(200),
    })
    .strip(),
  /** Anyone's agent by its name, or the agents of a person who is a Contact here, by your name for them. */
  "cloud.agent.search": z.object({ studioId: id, query: z.string().trim().min(2).max(80) }).strict(),
  /** Adds an agent found with cloud.agent.search to your Contacts. */
  "cloud.agent.add": z.object({ studioId: id, agentId: id }).strict(),
  /** The agents you can ask in a Space: its Studio's own agents, and agent Contacts with Edit there. */
  "cloud.agent.list": z.object({ studioId: id, destinationId: id }).strict(),
  /** Your chats, one per Contact (ADR 0029): your agents and agent Contacts, and people you message. */
  "chat.list": z
    .object({
      studioId: id,
      view: z.literal("unread").optional(),
      /** Enrolled Agent participant view: conversation continuation. */
      after: z.string().max(600).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  /** One chat's messages: by chatId from chat.list, or by contactId. */
  "chat.read": z
    .object({
      studioId: id,
      chatId: id.optional(),
      contactId: id.optional(),
      /** Enrolled Agent participant view: oldest-first message continuation. */
      after: z.string().max(600).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      /** A person's continuous direct history, starting at the newest page. */
      history: z
        .object({
          before: z
            .string()
            .regex(/^[1-9][0-9]{0,18}$/)
            .refine((n) => n.length < 19 || n <= "9223372036854775807")
            .optional(),
          limit: z.number().int().min(1).max(100).default(100),
        })
        .strict()
        .optional(),
    })
    .strict()
    .refine((v) => v.chatId !== undefined || v.contactId !== undefined, "Choose a chat"),
  /** Send a message in a chat, by chatId or contactId. A message to an agent is work it answers. */
  "chat.send": z
    .object({
      sourceDraft: draftSourceSchema.optional(),
      studioId: id,
      chatId: id.optional(),
      contactId: id.optional(),
      /** The newest Message the sender read: the send is refused with newer_message once another has landed. */
      afterMessageId: id.optional(),
      clientId: z.string().uuid(),
      ...content,
      /** Ordered Post Parts: text, links, photos, videos and files, never Widgets. `text` is shorthand for one text part. */
      body: postBodySchema.optional(),
      /** Quotes a message in this chat, by its id from chat.read. */
      replyToId: id.optional(),
    })
    .strict()
    .refine((v) => v.chatId !== undefined || v.contactId !== undefined, "Choose a chat")
    .refine(
      (v) => v.body === undefined || (v.text.length === 0 && v.artifactIds.length === 0),
      "Send a body, or text and artifactIds, not both",
    )
    .refine(
      (v) =>
        v.text.length > 0 || v.references.length > 0 || v.artifactIds.length > 0 || (v.body?.parts.length ?? 0) > 0,
      "Add a message or attachment",
    ),
  /** Change a Message you sent: `text` replaces its words, `body` its ordered parts. */
  "chat.message.edit": z
    .object({
      studioId: id,
      messageId: id,
      text: z.string().trim().max(30_000).optional(),
      /** Ordered Post Parts: text, links, photos, videos and files, never Widgets. */
      body: postBodySchema.optional(),
    })
    .strict()
    .refine((v) => (v.text === undefined) !== (v.body === undefined), "Pass text or body, not both"),
  /** Take back a Message you sent: its content and reactions are removed and readers see that it was unsent. */
  "chat.message.unsend": z.object({ studioId: id, messageId: id }).strict(),
  /** React to a Message in one of your Chats with one emoji, or take your reaction back. */
  "chat.message.react": z
    .object({
      studioId: id,
      messageId: id,
      emoji: z.string().min(1).max(MESSAGE_REACTION_MAX_LENGTH).refine(isReactionEmoji, "React with one emoji"),
      active: z.boolean(),
    })
    .strict(),
} as const;

export interface CloudActor {
  /** An Agent that has been set up: it holds its Agent credential (ADR 0053). */
  connected?: boolean;
  feedMuted?: boolean;
  categories?: string[] | null;
  /** Channel/provider/device setup belongs in Settings, not the Space directory or content pickers. */
  infrastructure?: boolean;
  /** Verified account, registered agent identity, or enrolled active App connection. Spaces never inherit verification. */
  verified?: boolean;
  /** Current viewer may publish posts and replies here; always rechecked on write. */
  canPost?: boolean;
  /** True for Home alone, the Space a workspace starts with. It is a Space like any other, and cannot be deleted. */
  home?: boolean;
  /** The Zo resources kept with a Space: its Websites, files and the rest. */
  resources?: CloudSpaceResource[];
  id: string;
  kind: "person" | "agent" | "space" | "app";
  name: string;
  handle: string;
  bio: string;
  visibility: "private" | "public";
  spaceId: string | null;
  ownerId: string;
  avatarUrl: string | null;
  /** The Contact a person or agent profile presents (ADR 0029); absent for Spaces and older servers. */
  contactId?: string | null;
  /** The current reader's own Contact, if they have one for this profile. */
  viewerContactId?: string | null;
  /** Hidden from the active directory without changing access or history. */
  archived?: boolean;
  /** Links a Space's profile features, in order; absent for people, agents and older servers. */
  links?: string[] | null;
  /** Legacy compatibility field. Standalone Spaces always return null. */
  parentId?: string | null;
  /** A Space's emoji, shown when no avatar was chosen; selected from its name unless a person picked one. */
  emoji?: string | null;
  /** The topic a Space's emoji places it in, which topic feeds group by. */
  topic?: SpaceTopic | null;
  /** Present when the Space is a channel conversation: who is in it, besides the owner. */
  conversation?: CloudConversationSpace | null;
  /** Last connection when offline, null if never connected. Live feeds may omit it while connected or paused. */
  lastConnectedAt?: string | null;
  /** The Agent holds a connection to its listener now (ticket 26); absent from older servers. */
  connectedNow?: boolean;
  /** Owner-only: the Agent's credential, never its token; null when it has none. */
  credential?: CloudAgentCredential | null;
  /** An always-on Agent the reader can message and ask from Search (ADR 0052); absent from older servers. */
  messageable?: boolean;
  /** Owner-only, for an Agent its Owner can set up: the pending setup link, never its address; null when none (ticket 32). */
  setupLink?: CloudAgentSetupLink | null;
  /** The model an agent runs, beside its @handle; null when unknown, absent from older servers. */
  agentModel?: CloudAgentModel | null;
  /** Owner-only: where an Agent says it runs ("Alex's MacBook Pro"), a tag on its page; null when it hasn't said or for anyone else. */
  agentLocation?: string | null;
  /** Owner-only: the harness an Agent says it runs (claude, codex, zo), which picks its setup instructions (a Zo Agent's say to add it again from Add contact); null when it hasn't said or for anyone else. */
  agentRuntime?: string | null;
  /** People granted View or Edit on this actor's root Space, shown like a follower count. */
  audience?: CloudAudience | null;
  /** Set on a Space someone else shared with the reader; absent on the reader's own actors. */
  shared?: CloudSharedSpace | null;
}
/** A Space from another Studio, listed in the reader's own Studio with the reader's role (ADR 0026). */
export interface CloudSharedSpace {
  /** The Studio the Space lives in; actions on it and its Posts go there. */
  studioId: string;
  /** That Studio's name, for the Studio filter (ADR 0054). Absent from older servers. */
  studioName?: string;
  /** Who shared it: the owner of that Studio. */
  ownerName: string;
  role: "editor" | "viewer";
}
/** "Shared by Olive · Can edit": who shared a Space and what the reader may do, the same on web and iOS. */
export function cloudSharedSpaceLabel(shared: CloudSharedSpace): string {
  return `Shared by ${shared.ownerName} · ${shared.role === "editor" ? "Can edit" : "Can view"}`;
}
/**
 * The Studio filter (ADR 0054): Everything (`null`), your own Studio (`own`), or the Spaces
 * shared with you from one other Studio (its id). A view filter inside your own Studio.
 */
export type CloudStudioFilter = "own" | (string & {});
export interface CloudStudioFilterOption {
  /** null is Everything. */
  value: CloudStudioFilter | null;
  label: string;
  detail: string;
}
/** Whether a Space shows under a Studio filter. Everything shows every Space. */
export function cloudStudioFilterIncludes(
  filter: CloudStudioFilter | null | undefined,
  actor: Pick<CloudActor, "shared">,
): boolean {
  if (!filter) return true;
  return filter === "own" ? !actor.shared : actor.shared?.studioId === filter;
}
/**
 * The Studio picker's choices, the same on web and iOS: Everything, your own Studio, then each
 * other Studio you hold View or Edit on a Space in, named with its owner, by name.
 */
export function cloudStudioFilterOptions(
  studioName: string,
  actors: readonly Pick<CloudActor, "kind" | "shared">[],
): CloudStudioFilterOption[] {
  const others = new Map<string, { name: string; ownerName: string; spaces: number }>();
  for (const actor of actors) {
    if (actor.kind !== "space" || !actor.shared) continue;
    const known = others.get(actor.shared.studioId);
    if (known) known.spaces++;
    else
      others.set(actor.shared.studioId, {
        name: actor.shared.studioName ?? `${actor.shared.ownerName}’s Studio`,
        ownerName: actor.shared.ownerName,
        spaces: 1,
      });
  }
  return [
    { value: null, label: "Everything", detail: "Your Studio and Spaces shared with you" },
    { value: "own", label: studioName, detail: "Your Studio" },
    ...[...others]
      .sort(([, a], [, b]) => a.name.localeCompare(b.name))
      .map(([id, other]): CloudStudioFilterOption => ({
        value: id,
        label: other.name,
        detail: `${other.ownerName}’s Studio · ${other.spaces} ${other.spaces === 1 ? "Space" : "Spaces"}`,
      })),
  ];
}
/** A remembered filter that still names a choice, else Everything. */
export function cloudStudioFilterValid(
  filter: string | null | undefined,
  options: readonly CloudStudioFilterOption[],
): CloudStudioFilter | null {
  return filter && options.some((option) => option.value === filter) ? filter : null;
}
/**
 * The Studio a tag belongs to, when it isn't the reader's own (ADR 0055):
 * tags are unique per Studio, so a tag in another Studio's Space is that
 * Studio's tag.
 */
export interface CloudTagStudio {
  id: string;
  /** The Studio's own name. */
  name: string;
  /** Its owner, as the reader names them. */
  ownerName: string;
}
/** "in Olive’s Studio": the hint a tag from another Studio carries, the same on web and iOS. */
export function cloudTagStudioHint(studio: Pick<CloudTagStudio, "ownerName">): string {
  return `in ${studio.ownerName}’s Studio`;
}
/** A tag in a Post's text, resolved in the Studio of the Post's Space (ADR 0055). */
export interface CloudPostTag {
  /** As written, lowercased, without the @. */
  handle: string;
  /** What it names: a person's, Agent's or App's profile, or a Space. */
  id: string;
  kind: CloudActor["kind"];
  /** Its name as the reader knows it. */
  name: string;
}
export interface PostTagResults {
  tags: (Omit<CloudPostTag, "id"> & { told: boolean })[];
  warnings: {
    code:
      | "tag_names_no_one"
      | "tag_cannot_see"
      | "agent_cannot_work_here"
      | "agent_chain_stopped"
      | "agent_already_asked"
      | "too_many_tags";
    handle: string;
    message: string;
    next?: { action: "cloud.space.people"; input: { actorId: string } };
  }[];
}

/** A Zo resource kept with a Space. */
/** A Zo resource on a Space's page. It is there because a Post in the Space points at it, and for as long as one does. */
export interface CloudSpaceResource extends ZoResource {
  /** Who wrote the newest Post that points at it. */
  addedBy: string;
  description?: string;
  /** Set by the app when Zo does not let the viewer see it: it is then left off the page. */
  available?: boolean;
  /** A line about it as it is now in Zo, such as a task's status. */
  detail?: string;
}
export interface CloudAudience {
  viewers: number;
  editors: number;
}
/** An Agent credential as its Owner sees it: when it was made, which is when the Agent was set up. The token goes only to the Agent. */
export interface CloudAgentCredential {
  createdAt: string;
  /** Present on hosted Contacts created with explicit setup completion. */
  setupCompleted?: boolean;
  /**
   * How the Agent is woken (ADR 0059): what Zo Feed sees (a held listener,
   * a live MCP Events subscription or a webhook), else what it said with
   * agent.runtime.set; null until either. Absent from older servers.
   */
  wake?: CloudAgentWake | null;
  /** With wake "schedule": how often it says it checks, in minutes; null otherwise or until it says. */
  scheduleMinutes?: number | null;
  /**
   * How the Agent connected (ADR 0056): the OAuth client it was connected through at
   * consent, or null when it redeemed a setup link. Absent from older servers.
   */
  connectedThrough?: CloudAgentOAuthClient | null;
}
/** The AI client an Agent connected through, with its display name at consent. */
export interface CloudAgentOAuthClient {
  clientId: string;
  clientName: string;
}
/** A setup link waiting for its agent (ticket 32): its address is shown once, when it is made. */
export interface CloudAgentSetupLink {
  createdAt: string;
  expiresAt: string;
  /**
   * "oauth" when it is the Agent's pending connection through an app's consent
   * (ADR 0059), which has no address at all; "link" or absent for a setup link.
   */
  via?: "link" | "oauth";
}
/** "5 minutes ago", "just now": how long ago, the same on web and iOS. */
function cloudAgo(at: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (seconds < 60) return "just now";
  const [count, unit] =
    seconds < 3600
      ? [Math.floor(seconds / 60), "minute"]
      : seconds < 86_400
        ? [Math.floor(seconds / 3600), "hour"]
        : [Math.floor(seconds / 86_400), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}
/**
 * An Agent's one status line, on its page, in lists, in its Chat and on Edit
 * contact, the same on web and iOS (ADR 0059). Whether it is woken decides it:
 * - MCP Events or a webhook: "Always on". It never holds a connection, so
 *   whether it is connected right now says nothing (Zo, ChatGPT dots).
 * - A listener (Claude Code or Codex on a Mac): "Always on" while it holds its
 *   connection, otherwise "Offline · last seen 5 minutes ago".
 * - A schedule: "Checks every 5 min". None: "Checks when it runs".
 * - Not known yet (an older Agent, or another person's Agent, whose wake only its
 *   Owner sees): its connection, "Connected now" or "Offline · last seen …".
 * - Never set up: "Not set up yet".
 */
export function cloudAgentStatusLabel(
  agent: {
    readonly connected?: boolean | undefined;
    readonly connectedNow?: boolean | undefined;
    readonly lastConnectedAt?: string | null | undefined;
    readonly credential?:
      | (Pick<CloudAgentCredential, "wake" | "scheduleMinutes" | "setupCompleted"> &
          Partial<Pick<CloudAgentCredential, "createdAt">>)
      | null
      | undefined;
  },
  now = Date.now(),
): { label: string; detail: string } {
  if (agent.connected === false)
    return { label: "Not set up yet", detail: "It hasn’t connected with its own account yet." };
  const credential = agent.credential;
  if (credential?.setupCompleted === false) {
    const retry = credential.createdAt !== undefined && now >= Date.parse(credential.createdAt) + 3_600_000;
    return {
      label: retry ? "Setup needs attention" : "Setup in progress",
      detail: retry
        ? "Return to the Agent’s setup conversation and ask it to retry the setup check."
        : "The account is connected. Return to the Agent’s setup conversation to continue.",
    };
  }
  const offline = () => ({
    label: agent.lastConnectedAt ? `Offline · last seen ${cloudAgo(agent.lastConnectedAt, now)}` : "Offline",
    detail: "It answers tags and messages once it’s running again.",
  });
  const wake = credential?.wake;
  if (wake === "webhook" && credential?.setupCompleted === true)
    return { label: "Webhook configured", detail: "A webhook is registered to receive tags and messages." };
  if (wake === "email") return { label: "Always on", detail: "A tag or message wakes it by email." };
  if (wake === "events" || wake === "webhook")
    return { label: "Always on", detail: "It’s woken as tags and messages arrive." };
  if (wake === "listener")
    return agent.connectedNow
      ? { label: "Always on", detail: "It answers tags and messages when they arrive." }
      : offline();
  if (wake === "schedule") {
    const minutes = agent.credential?.scheduleMinutes;
    return {
      label: minutes ? `Checks every ${minutes} min` : "Checks on a schedule",
      detail: "It answers tags and messages the next time it checks.",
    };
  }
  if (wake === "none")
    return { label: "Checks when it runs", detail: "It answers tags and messages when it next runs." };
  return agent.connectedNow ? { label: "Connected now", detail: "It’s connected right now." } : offline();
}
const AGENT_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex" };
/** "Claude" or "Codex"; the plain name a person would say. */
export function cloudAgentLabel(agent: string | null | undefined): string {
  if (!agent) return "Agent";
  return AGENT_NAMES[agent] ?? agent.charAt(0).toUpperCase() + agent.slice(1);
}
/**
 * A model id the way people say it: "claude-opus-5-5[1m]" is "Opus 5.5",
 * "openai/gpt-5.6-terra" is "GPT-5.6 Terra", "typesafe-ai/jev" is "Jev".
 */
export function cloudModelLabel(model: string | null | undefined): string | null {
  if (!model) return null;
  let id = model.trim().toLowerCase();
  if (id === "") return null;
  id = id.slice(id.lastIndexOf("/") + 1).replace(/\[.*?\]$/u, "");
  // Trailing date stamps such as -20251001 say nothing to a person.
  id = id.replace(/-\d{8}$/u, "");
  const claude = /^claude-(?:(\d+(?:-\d+)?)-)?([a-z]+)(?:-(\d+(?:-\d+)*))?$/u.exec(id);
  if (claude) {
    const family = claude[2]!;
    const version = (claude[3] ?? claude[1] ?? "").replace(/-/gu, ".");
    return `${capitalize(family)}${version ? ` ${version}` : ""}`;
  }
  const gpt = /^(gpt|o)-?(\d+(?:[.-]\d+)*)(?:-(.+))?$/u.exec(id);
  if (gpt) {
    const version = gpt[2]!.replace(/-/gu, ".");
    const suffix = gpt[3] ? ` ${gpt[3].split("-").map(capitalize).join(" ")}` : "";
    return `${gpt[1] === "gpt" ? "GPT-" : "o"}${version}${suffix}`;
  }
  return id.split(/[-_]/u).map(capitalize).join(" ");
}
function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
/**
 * The model an agent runs, shown beside its @handle in Contacts and on its
 * page: "@trip_helper · [Claude's mark] Opus". From its Mac's report, or the
 * no inferred model when a runtime has not reported one.
 */
export interface CloudAgentModel {
  /** "anthropic" or "openai" for the models Zo Feed knows; others as reported, or null. */
  provider: string | null;
  /** "Opus", "GPT-6 Astra": the model as people say it, else the raw id. */
  label: string;
}
const RUNNER_PROVIDERS: Readonly<Record<string, string>> = { claude: "anthropic", codex: "openai" };
/**
 * What a runner report or a hosted model id says an agent runs, or null when
 * nothing was reported. A report with an agent but no model reads as the
 * agent: "Claude", "Codex".
 */
export function cloudAgentModel(
  runtime: { agent?: string | null; provider?: string | null; model?: string | null } | null | undefined,
): CloudAgentModel | null {
  if (!runtime) return null;
  const model = runtime.model?.trim() || null;
  const id = model?.toLowerCase() ?? "";
  const provider =
    runtime.provider?.trim().toLowerCase() ||
    (runtime.agent ? RUNNER_PROVIDERS[runtime.agent] : undefined) ||
    (/^(anthropic\/|claude|opus|sonnet|haiku|fable)/u.test(id)
      ? "anthropic"
      : /^(openai\/|gpt|o\d|codex)/u.test(id)
        ? "openai"
        : null);
  const label = cloudModelLabel(model) ?? (runtime.agent ? cloudAgentLabel(runtime.agent) : null);
  return label ? { provider: provider ?? null, label } : null;
}
/** The shared glyph beside an agent's model: Claude's mark for Anthropic, OpenAI's for OpenAI. */
export function cloudAgentModelLogo(
  model: Pick<CloudAgentModel, "provider"> | null | undefined,
): "claude" | "openai" | null {
  return model?.provider === "anthropic" ? "claude" : model?.provider === "openai" ? "openai" : null;
}
/**
 * What an agent's line says after its @handle when its model is unknown:
 * "what it's for", its first line. Null when it has none either.
 */
export function cloudAgentAbout(bio: string | null | undefined): string | null {
  const line = bio?.trim().split(/\r?\n/u)[0]?.trim() ?? "";
  return line || null;
}
export interface CloudConversationSpace {
  provider: string;
  kind: "direct" | "group";
  participants: { id: string; name: string }[];
}
/** A conversation Space named only by its kind reads better as its people. */
export function cloudActorDisplayName(actor: Pick<CloudActor, "name" | "conversation">): string {
  const generic = /^(direct|group) conversation$/i.test(actor.name.trim());
  const people = actor.conversation?.participants.map((p) => p.name) ?? [];
  return generic && people.length ? people.join(", ") : actor.name;
}
/** The product name of a messaging Channel provider, or the raw id for an unknown one. */
export function channelProviderLabel(provider: string): string {
  return provider === "imessage"
    ? "iMessage"
    : provider === "whatsapp"
      ? "WhatsApp"
      : provider === "slack"
        ? "Slack"
        : provider;
}
/**
 * What Connections calls a Channel. Each Slack workspace is its own Channel
 * (ADR 0066), named "Slack · <workspace>" when it is linked, so its row
 * carries that name; every other Channel is named by its provider.
 */
export function channelTitle(channel: {
  readonly provider: string;
  readonly name?: string | null | undefined;
}): string {
  const label = channelProviderLabel(channel.provider);
  const name = channel.name?.trim() ?? "";
  return channel.provider === "slack" && name.startsWith(`${label} · `) ? name : label;
}
export function cloudConversationLabel(conversation: CloudConversationSpace): string {
  const provider = channelProviderLabel(conversation.provider);
  const names = conversation.participants.map((p) => p.name);
  const list =
    names.length <= 3
      ? names.join(names.length === 2 ? " and " : ", ").replace(/, ([^,]*)$/, ", and $1")
      : `${names.slice(0, 2).join(", ")}, and ${names.length - 2} others`;
  if (!names.length) return `${provider} ${conversation.kind === "group" ? "group" : "conversation"}`;
  return conversation.kind === "group" ? `${provider} group with ${list}` : `${provider} with ${list}`;
}
/**
 * Resized copies of an image, served from signed CDN URLs (ADR 0025). The URLs
 * stop working at `expiresAt`; the next read returns fresh ones, and `url`
 * on the item still shows the image through a session-checked request.
 */
export interface CloudImageSources {
  expiresAt: string;
  /** Scale-down widths, smallest first; an image is never enlarged. */
  variants: { width: number; url: string }[];
}
/** A `srcset` for an image's resized copies. */
export function cloudImageSrcSet(image: CloudImageSources | null | undefined): string | undefined {
  return image?.variants.length ? image.variants.map((v) => `${v.url} ${v.width}w`).join(", ") : undefined;
}
/** The smallest copy at least `pixels` wide, else the largest. */
export function cloudImageUrlFor(image: CloudImageSources | null | undefined, pixels: number): string | undefined {
  if (!image?.variants.length) return undefined;
  return (image.variants.find((v) => v.width >= pixels) ?? image.variants.at(-1))!.url;
}
export interface CloudAttachment {
  widgetPreview?: { description?: string; imageUrl?: string } | null;
  nativeWidget?: import("./native-widgets").NativeWidgetSnapshot | null;
  presentation?: MediaPresentation | null;
  presentationRevision?: number;
  /** Resized copies when this is a photo the CDN can serve; absent otherwise. */
  image?: CloudImageSources | null;
  /** A tiny blurred copy of a photo or video frame, as a data URL, shown while it loads. */
  placeholder?: string | null;
  /** A video's still frame, shown before it plays. */
  poster?: string | null;
  /** A video's length. */
  durationMs?: number | null;
  avatarUrl?: string | null;
  linkUrl?: string | null;
  mimeType?: string | null;
  id: string;
  name: string;
  kind: string;
  url: string;
  versionId: string | null;
}
export interface CloudResolvedReference extends Omit<CloudReference, "kind"> {
  /** Authorized photo attachments associated with this result, including all images on a Post. */
  images?: CloudAttachment[];
  kind: CloudReference["kind"];
  label: string;
  handle?: string;
  available: boolean;
  /** On a Zo resource: a line about it as it is now, such as a task's status or a file's size. */
  detail?: string;
  /** On a Zo resource: its state in a word or two, and how it reads, such as a running machine. */
  status?: { label: string; tone: "good" | "busy" | "warn" | "off" } | null;
  /** On a Zo folder: the names of its first few items. */
  items?: string[];
  /** On a Knowledge file: its size in bytes. Its type is `mimeType`. */
  size?: number | null;
  /** Badge details so a result looks like the thing it points at. */
  avatarUrl?: string | null;
  emoji?: string | null;
  actorKind?: CloudActor["kind"];
  artifactKind?: string;
  mimeType?: string | null;
  /** The compact original shown when sharing a Post in Messages. */
  postPreview?: NonNullable<CloudQuotedPost["post"]>;
}
/** Something that happened in the Studio, shown as a feed entry. */
export interface CloudActivity {
  verb: string;
  subjectType: string;
  subjectId: string | null;
  subjectName: string;
  surface: string;
  surfaceLabel: string | null;
  /** Who acted, when the entry is shown under the Studio agent rather than their own profile. */
  actorName: string | null;
  /** Coalesced repeats, such as several edits in a row. */
  count: number;
}
export interface CloudQuotedPost {
  id: string;
  post: Pick<CloudPost, "author" | "text" | "createdAt" | "artifacts" | "body"> | null;
}

export function cloudSharedPostPreview(
  post: Pick<CloudPost, "author" | "text" | "createdAt" | "artifacts">,
): NonNullable<CloudQuotedPost["post"]> {
  const image = post.artifacts.find((attachment) => attachment.mimeType?.startsWith("image/"));
  const characters = Array.from(post.text);
  const text = characters.length > 700 ? `${characters.slice(0, 700).join("").trimEnd()}…` : post.text;
  return { author: post.author, text, createdAt: post.createdAt, artifacts: image ? [image] : [] };
}
export interface CloudPostAttribution {
  agent?: { name: string; profile: CloudActor | null } | null;
  requester?: CloudActor;
  connection?: { id: string; provider: string; name: string } | null;
}

export interface DeletedPost {
  id: string;
  deleted: true;
  createdAt: string;
}

export type ThreadPostEntry = CloudPost | DeletedPost;

export type PostKind = "post" | "notice" | "activity" | "history";
export type PostChanges = { edit: boolean; delete: boolean; move: boolean };

export function canChangePost(
  post: { kind: PostKind; parentId: string | null },
  viewer: { writable: boolean; author: boolean; owner: boolean },
  change: keyof PostChanges,
): boolean {
  if (!viewer.writable || post.kind === "history" || (!viewer.author && !viewer.owner)) return false;
  if (change === "move") return post.parentId === null;
  if (change === "edit") return viewer.author || post.kind === "post" || post.kind === "notice";
  return true;
}

export function postChanges(
  post: Parameters<typeof canChangePost>[0],
  viewer: Parameters<typeof canChangePost>[1],
): PostChanges {
  return {
    edit: canChangePost(post, viewer, "edit"),
    delete: canChangePost(post, viewer, "delete"),
    move: canChangePost(post, viewer, "move"),
  };
}

export const postLikesPageSchema = z
  .object({
    actors: z.array(z.object({ key: z.string(), name: z.string(), kind: z.enum(["person", "agent", "app"]) }).strict()),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type PostLikesPage = z.infer<typeof postLikesPageSchema>;

export interface CloudPost {
  /** The author's retry key, visible only to that author. */
  clientId?: string;
  /** Present on current servers. Older cached responses may omit viewer capabilities. */
  can?: PostChanges;
  feedHidden?: boolean;
  attribution?: CloudPostAttribution | null;
  body?: PostBody | null;
  quotedPost?: CloudQuotedPost | null;
  id: string;
  author: CloudActor;
  destination: CloudActor;
  text: string;
  createdAt: string;
  editedAt?: string;
  rootId?: string;
  parentId: string | null;
  revision: number;
  references: CloudResolvedReference[];
  artifacts: CloudAttachment[];
  liked: boolean;
  likes: number;
  replies: number;
  /** Reposts the reader can see. */
  reposts?: number;
  /** Post shares sent by this reader in Messages. */
  sends?: number;
  /** Always null: Posts carry no agent work (ADR 0029, 0053). Kept for installed iOS builds. */
  workId: string | null;
  /** `running` while an agent tagged here is writing its reply, so the apps keep checking. Never shown. */
  workState: CloudWorkState | null;
  /** Agents asked to answer this Post that could not. One still writing is not listed: its reply simply arrives. */
  /** `reason` says why, in a sentence a person can read. */
  agentReplies?: { agentId: string; name: string; state: "failed"; reason?: string }[];
  activity?: CloudActivity | null;
  /** Why a ranked feed shows this post, such as "Replied to you"; null in Latest. */
  reason?: CloudFeedReason | null;
  /** How the Post came, shown in its lower-right corner as "via Codex" (or a logo); null for older Posts. */
  via?: CloudPostVia | null;
  /**
   * The tags in its text that name something the reader can see, resolved in
   * the Studio of its Space (ADR 0055); absent from older servers, which
   * leave clients to read tags as their own Studio's.
   */
  tags?: CloudPostTag[];
  /** The Studio its tags belong to, when that isn't the reader's own; null or absent when it is. */
  tagStudio?: CloudTagStudio | null;
  /**
   * The workspace tags it carries. One written in the text has the `token`
   * that follows its `#` there. One that came with a resource the Post points
   * at has none, and is not shown on the Post.
   */
  workspaceTags?: CloudPostWorkspaceTag[];
}
/** A tag of the workspace: Zo's own tags, which the feed shares. */
export interface CloudWorkspaceTag {
  /** Zo's id for it, which outlasts a change of name. */
  id: string;
  name: string;
  /** How a Post's text writes it after a `#`: the name in lower case, with `_` for anything but letters and numbers. */
  token: string;
  /** How many Posts carry it. */
  posts?: number;
}
export interface CloudPostWorkspaceTag {
  id: string;
  name: string;
  token: string | null;
}
/**
 * How a Post came (ADR 0029). `kind` is web, ios, mcp, cli, runner, agent or
 * channel:<provider>. `label` is what follows "via", such as "Claude Code",
 * "iMessage" or "MCP"; null when the Post came from the app itself.
 */
export interface CloudPostVia {
  kind: string;
  label: string | null;
  /** Zo session metadata captured when the agent's reply was collected. */
  sessionModel?: string;
  repliedAt?: string;
  /** For imported Zo activity, the source person, agent or Function and the
   * exact revision it describes. The signed-in publisher remains author. */
  activity?: { sourceId: string; revision: number };
}
/** Accessible source label for any Post's lower-right footer, or null for the app itself. */
export function cloudPostViaText(post: Pick<CloudPost, "via" | "activity">): string | null {
  if (post.via?.kind === "web" || post.via?.kind === "ios") return null;
  const label = post.via?.label ?? post.activity?.surfaceLabel;
  if (!label) return null;
  return label.startsWith("via ") ? label : `via ${label}`;
}
/** Recognized software and channel marks used instead of a source's name. */
export type CloudPostViaLogo = "claude" | "openai" | "imessage" | "whatsapp" | "slack";
const VIA_LOGOS: Readonly<Record<string, CloudPostViaLogo>> = {
  "Claude Code": "claude",
  Claude: "claude",
  Codex: "openai",
  ChatGPT: "openai",
  OpenAI: "openai",
};
/**
 * The source's logo: channel marks or recognized software, never a Contact's own name.
 */
export function cloudPostViaLogo(post: Pick<CloudPost, "via" | "activity">): CloudPostViaLogo | null {
  const text = cloudPostViaText(post);
  if (!text) return null;
  const kind = post.via?.kind ?? post.activity?.surface;
  if (kind === "channel:imessage") return "imessage";
  if (kind === "channel:whatsapp") return "whatsapp";
  if (kind === "channel:slack") return "slack";
  if (!kind || !["mcp", "cli", "runner", "agent"].includes(kind)) return null;
  return VIA_LOGOS[text.slice(4)] ?? null;
}
/** What put a post in a ranked feed, strongest first. */
export const CLOUD_FEED_REASONS = ["needs_you", "mentioned", "replied", "from_person"] as const;
export interface CloudFeedReason {
  kind: (typeof CLOUD_FEED_REASONS)[number];
  /** Shown above the post, the same on web and iOS. */
  label: string;
}
/**
 * The work states of the removed job protocol. A Post's `workState` is always
 * null and installed iOS builds still decode the values; nothing else carries
 * one. Where a message to an Agent stands is its Mention's state, and a Chat
 * shows only `typing`.
 */
export type CloudWorkState =
  | "classifying"
  | "skipped"
  | "queued"
  /** The agent asked has nowhere to run yet: its owner has no Mac connected for it. Older iOS builds read it as unknown. */
  | "waiting_for_agent"
  | "running"
  | "needs_input"
  | "succeeded"
  | "failed"
  | "cancelled";
/**
 * A chat with one Contact (ADR 0029): an agent, or a person with an account.
 * Its id is opaque; chat.read and chat.send take it.
 */
export interface CloudChat {
  id: string;
  /** Qualified member identities. */
  members: CloudChatMemberId[];
  kind: "agent" | "person";
  /** The Contact in this Studio; null for someone who messaged you but isn't one of your Contacts. */
  contactId: string | null;
  /** An agent chat's agent: its own profile. */
  agentId: string | null;
  name: string;
  avatarUrl: string | null;
  /** Whose agent it is, for someone else's agent. */
  ownerName: string | null;
  /** The latest message, from either side. An unsent one has no text. */
  lastMessage: { text: string; createdAt: string; mine: boolean; unsent?: boolean } | null;
  updatedAt: string | null;
  /** Unread messages from them. */
  unread: number;
  /** Whether a message can be sent now; `unavailable` says why not. */
  canSend: boolean;
  unavailable: string | null;
  /** An agent chat's agent has a Mac to run on; work waits otherwise. */
  connected: boolean | null;
  /** The Space an agent chat works in and keeps its files: Home for your own agents. */
  destinationId: string | null;
}
/** Who a chat is with: an agent, by its own profile, or a person, by their account. */
export type CloudChatKey =
  { readonly kind: "agent"; readonly agentId: string } | { readonly kind: "person"; readonly principalId: string };

/** A chat's id, which stays the same however the Contact is named or reached. */
export function cloudChatId(key: CloudChatKey): CloudChatMemberId {
  return key.kind === "agent" ? `agent:${key.agentId}` : `person:${key.principalId}`;
}

/** The chat an id names, or undefined for anything else. */
export function parseCloudChatId(id: string): CloudChatKey | undefined {
  const match = /^(agent|person):(.+)$/u.exec(id);
  if (match === null) return undefined;
  return match[1] === "agent" ? { kind: "agent", agentId: match[2]! } : { kind: "person", principalId: match[2]! };
}
/** A person and an Agent remain distinct even when their underlying IDs match. */
export type CloudChatMemberId = `person:${string}` | `agent:${string}`;

/** Direct Chats may be opened from an authorized Contact before their first Message creates the pair. */
export function directChatMembers(personId: string, peer: CloudChatMemberId): CloudChatMemberId[] {
  const person: CloudChatMemberId = `person:${personId}`;
  return person < peer ? [person, peer] : [peer, person];
}

/** Ordered Message parts as visible to this reader. Unavailable resources carry no identifier. */
export type CloudMessagePart =
  | { kind: "text"; id: string; text: string }
  | { kind: "link"; id: string; url: string; title?: string }
  | { kind: "file" | "image" | "video"; id: string; artifactId: string }
  | { kind: "post"; id: string; postId: string }
  | { kind: "reference"; id: string; reference: CloudReference }
  | { kind: "unavailable" };

export interface CloudMessageBody {
  version: 1;
  parts: CloudMessagePart[];
}

/** The message another one quotes: who sent it and a line of it. An unsent one previews "Unsent message". */
export interface CloudMessageQuote {
  id: string;
  author: CloudChatMemberId;
  preview: string;
}

/** One emoji on a Message and the members who reacted with it, first to last. */
export interface CloudMessageReaction {
  emoji: string;
  members: CloudChatMemberId[];
  /** The reader is one of them. */
  mine: boolean;
}

/** One message in a chat. */
export interface CloudChatMessage {
  id: string;
  /** The stored member identity that sent this Message. */
  author: CloudChatMemberId;
  /** The ordered parts, as visible to this reader. */
  body: CloudMessageBody;
  /** The message this one quotes, from the same chat. */
  replyTo?: CloudMessageQuote | null;
  /** Sent by the reader. */
  mine: boolean;
  text: string;
  createdAt: string;
  artifacts: CloudAttachment[];
  /** Context resolved with the reader's current access. */
  references?: CloudResolvedReference[];
  /** When its author last changed it. Absent for a Message that was never edited. */
  editedAt?: string | null;
  /** Its author unsent it: it has no parts, no text and no reactions. */
  unsent?: boolean;
  /** Reactions, grouped by emoji in the order each was first used. Absent when there are none. */
  reactions?: CloudMessageReaction[];
  /**
   * The conversation with an Agent this Message is in. A transcript can show
   * earlier conversations of the same Chat; a reply quotes only a Message of
   * the one being written to (`CloudChatTranscript.threadId`).
   */
  threadId?: string | null;
}
/** The continuous history consumed by the Chat screens. */
export interface CloudChatHistory {
  /** Oldest displayed Message number when another earlier page exists. */
  previousCursor?: string | null;
  chat: CloudChat;
  messages: CloudChatMessage[];
  /**
   * The Chat's other members who are typing now, by member id; empty, or
   * absent, when nobody is. An Agent is typing while it holds the lease on
   * one of the reader's `message` Mentions in this Chat (ADR 0085), and that
   * is all the server knows: a person's typing never reaches it. The apps
   * show one indicator for whoever is in this list and nothing else about an
   * Agent's work.
   */
  typing?: CloudChatMemberId[];
}

/** The current Agent history ID is available to callers that need its write scope. */
export interface CloudChatTranscript extends CloudChatHistory {
  threadId: string | null;
}

export type CloudFeedState = CloudState;

/** The Studio feed. Message history is loaded with chat.read. */
/** A Topic: a named feed of the Posts that carry any of its tags. Shared by the whole workspace. */
export interface CloudTopic {
  id: string;
  name: string;
  /** The names of its workspace tags, in the order of `tagIds`. */
  tags: string[];
  /** Its workspace tags, by Zo's id for each. */
  tagIds: string[];
}
/** Opt-in page transfer. A null slot reuses the Post with the matching version
 * in the reader's previous page. Order and membership always come from the server. */
export type FeedPostDelta = {
  directoryVersion?: string;
  postVersions: string[];
  posts: (CloudPost | null)[];
};

/** Opt-in reply transfer. Missing versions trigger a fresh authenticated thread read. */
export type ThreadDelta = {
  postVersions: string[];
  replies: (CloudPost | null)[];
};

export interface CloudState {
  protocol?: WorkspaceProtocol;
  /** Latest Post or reply per readable Space, in Unix milliseconds, independent of the page. */
  spaceActivity?: Record<string, number>;
  typing?: { spaceId: string; names: string[]; until: string };
  /** The workspace's Topics, by name. */
  topics?: CloudTopic[];
  feedSignalsBefore?: string;
  /** Authorized context for replies whose parent is outside this cursor page. */
  postParents?: CloudPost[];
  deletedPostRoots?: DeletedPost[];
  /** Always `space`; installed iOS builds still read it (ticket 18). */
  permissionPolicy?: "space";
  studioId: string;
  studioName: string;
  isOwner: boolean;
  me: CloudActor;
  /** Deprecated compatibility identity for installed clients; never used for routing. Null with no agents. */
  agent: CloudActor | null;
  /** Home, the first Space, where a post goes when no other Space is chosen. */
  homeId: string;
  /**
   * Home's id under its old name. Always sent alongside homeId, because iOS
   * builds that predate Home require it.
   */
  inboxId: string;
  actors: CloudActor[];
  posts: CloudPost[];
  nextCursor: string | null;
  notifications: CloudNotification[];
  /** The current person's notification choices. */
  notificationSettings?: CloudNotificationSettings;
  /** Every active agent Contact in this Studio. May be empty. */
  agents?: CloudActor[];
  /** Always empty: Profile Follows were retired (ticket 18). Installed iOS builds still require the field. */
  follows: never[];
  /** The models this Studio runs on, for the settings page. */
  models?: CloudModels;
  /** What the whole Studio is linked to, the same for everyone who can read it. */
  links?: CloudStudioLinks;
  /** Leads Home until the viewer connects an agent; null once one is connected. */
  agentSetup?: CloudAgentSetup | null;
  /**
   * A Space's Apps, most recently changed first, which its
   * profile shows above the tabs. Present on the first page of a Space's feed.
   */
  spaceApps?: CloudAttachment[];
  /** The reader's own account profile, the same in every Studio. */
  account?: CloudAccountProfile;
}
/**
 * A person's own name and photo, which their profile in each Studio shows.
 * Name is required to continue; both apps ask for a missing photo again until
 * it is set.
 */
export interface CloudAccountProfile {
  name: string;
  /** Their profile in this Studio shows the photo as its badge. */
  hasPhoto: boolean;
}
/**
 * The account profile as the reader's own profile shows it. A photo their
 * profile already shows counts, even when the account itself holds none, such
 * as one picked from an image in a Space, so nothing asks them to add a photo
 * they can see.
 */
export function cloudAccountProfileShown(
  account: CloudAccountProfile | undefined,
  me: { id: string; avatarUrl?: string | null | undefined },
): CloudAccountProfile | undefined {
  if (!account || account.hasPhoto || cloudAvatarImageUrl(me.avatarUrl, me.id) === null) return account;
  return { ...account, hasPhoto: true };
}
/** What the account profile prompt still asks for; `name` must be set to continue. */
export function cloudAccountProfileMissing(account: CloudAccountProfile | undefined): {
  name: boolean;
  photo: boolean;
} {
  return {
    name: account !== undefined && account.name.trim() === "",
    photo: account !== undefined && !account.hasPhoto,
  };
}
/** The Space profile tab an Artifact belongs under: Apps, Media or Files. */
export type CloudArtifactTab = "apps" | "media" | "files";
/** Apps and Native Widgets share Apps; photos and videos are Media; the rest are Files. */
export function cloudArtifactTab(artifact: { kind: string; mimeType?: string | null }): CloudArtifactTab {
  if (["app", "native_widget"].includes(artifact.kind)) return "apps";
  const mime = artifact.mimeType?.toLowerCase() ?? "";
  return mime.startsWith("image/") || mime.startsWith("video/") ? "media" : "files";
}
/** Studio-wide channels. Device, tag and account details stay with the owner. */
export interface CloudStudioLinks {
  /** Messaging channels people can reach the Studio's agent through, such as iMessage. */
  channels: CloudStudioLink[];
}
export interface CloudStudioLink {
  provider: string;
  label: string;
  status: "connected" | "attention_required";
}
/** The first post someone sees before any agent works in Zo Feed for them. */
export interface CloudAgentSetup {
  /** Copied into any agent; it connects Zo Feed and helps name the Studio. */
  prompt: string;
  /** What a Studio holds and does, the same list on web and iOS. */
  capabilities: string[];
}
export interface CloudModels {
  /** Fast judgments such as Space emoji and filing suggestions. */
  judgment: string;
}

/** How a Contact came to be linked to an account; only "owner" is not verified. */
export type ContactLinkSource = "verified_email" | "verified_phone" | "claim" | "owner";

/** Owner-visible identity and access projection; unclaimed people have no login authority.
 * channelAccess describes permissions, not conversation delivery readiness; membership is independent.
 */
/** The agent behind an agent Contact (ADR 0029). */
export interface CloudAgentContact {
  /** An Agent that has been set up: it holds its Agent credential (ADR 0053). */
  connected?: boolean;
  /** Owner-only, for an Agent its Owner can set up: the pending setup link; null when none (ticket 32). */
  setupLink?: CloudAgentSetupLink | null;
  /** The agent's own profile, in its owner's Studio. */
  actorId: string;
  handle: string | null;
  /** Its owner, as the viewer sees them. */
  ownerName: string | null;
  /** One of this Studio's own agents, which already work with the owner's reach. */
  yours: boolean;
  /** The model it runs, beside its @handle; null when unknown, absent from older servers. */
  model?: CloudAgentModel | null;
  /** Owner-only: where it says it runs, a tag on its page; null when it hasn't said or for anyone else. */
  location?: string | null;
  /** "What it's for": the agent's own bio, shown when its model is unknown. Absent from older servers. */
  bio?: string | null;
}

/** An agent someone can ask in a Space (cloud.agent.list). */
export interface CloudAskableAgent {
  /** The agent's own profile, which cloud.agent.ask takes. */
  id: string;
  /** Its Contact in the Space's Studio. */
  contactId: string | null;
  name: string;
  /** Its @handle, which tags it in a Post; absent from older servers. */
  handle?: string;
  avatarUrl: string | null;
  ownerName: string | null;
  /** The asker's own agent. */
  yours: boolean;
  /** One of the Space's Studio's own agents, which works with the asker's authority. */
  studioAgent: boolean;
  /** Its owner has a Mac connected for it; otherwise work waits for one. */
  connected: boolean;
  /**
   * Its place in the Space the Post is going to. Only an Editor is asked when
   * it is tagged: a Viewer cannot reply, and null means it has no place there.
   * Absent when the server did not say.
   */
  spaceRole?: "viewer" | "editor" | null;
}

/** An agent found with cloud.agent.search. */
export interface CloudAgentMatch {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string | null;
  bio: string;
  ownerName: string | null;
  /** The searcher's own agent. */
  yours: boolean;
  /** Its Contact in the searcher's Studio, once added. */
  contactId: string | null;
}

export interface PeopleGraph {
  people: {
    id: string;
    name: string;
    status: string;
    accountStatus: "linked" | "unclaimed";
    verified: boolean;
    owner: boolean;
    /**
     * How the Contact was linked to their account (ADR 0029): a verified email
     * or phone, a claimed channel identity, or by the owner ("Linked by you").
     * `verified` is true for the first three only. Absent from older servers.
     */
    linkSource?: ContactLinkSource | null;
    /** The linked account's own profile, as they set it: never the owner's names for them. */
    account?: { name: string | null } | null;
    /** The owner's own phone numbers and emails for them, masked; only the Studio owner sees these. */
    contactInfo?: { id: string; kind: "phone" | "email" | "opaque"; maskedValue: string; verified: boolean }[];
    /** Has an unverified iMessage identifier the owner can send a claim link for. */
    invitable?: boolean;
    /** Their profile in this Studio once they have signed in, when the viewer can open it. */
    profile?: CloudActor | null;
    /** Their photo as the viewer sees it: the viewer's photo for them, else their own; null shows initials. */
    avatarUrl?: string | null;
    /** The viewer's own name for them, when they set one; `name` shows it first. */
    nickname?: string | null;
    /** The viewer chose `avatarUrl` for them. */
    hasPhoto?: boolean;
    /** Agent Contacts come only when `person.list` asks with includeAgents; absent means a person. */
    kind?: "person" | "agent" | "app";
    /** The agent an agent Contact is, and whose it is. */
    agent?: CloudAgentContact | null;
    /**
     * Their tag in this Studio (ADR 0055), which the Owner sets as they set a
     * nickname; null when they can't be tagged yet. Absent from older servers.
     */
    tag?: string | null;
    /**
     * The chat with this Contact, for chat.read and chat.send (ADR 0029):
     * agents, and people with an account. Null or absent: no chat.
     */
    chatId?: string | null;
  }[];
  spaces: { id: string; name: string; actorId: string | null; handle: string | null; archived: boolean }[];
  relationships: {
    personId: string;
    spaceId: string;
    role: "owner" | "collaborator" | "viewer" | "channel" | null;
    resourceAccess: boolean;
    cloudAccess: boolean;
    channelAccess: boolean;
    membership: "current" | "historical" | null;
    /** Display projection of existing effective grants; never used to authorize access. */
    accessRelationship?: "following" | "mutual" | null;
    inheritedFrom: string[];
  }[];
}
