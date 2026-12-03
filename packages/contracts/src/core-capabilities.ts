import { z } from "zod";

export const CHANNEL_CORE_CAPABILITY_DESCRIPTOR_VERSION = "studio-four.channel-core-capability/v1" as const;

export const CHANNEL_CORE_CAPABILITY_IDS = [
  "channel.history.query",
  "channel.attachment.read",
  "channel.attachment.import",
  "channel.preview.publish",
] as const;

export type ChannelCoreCapabilityId = (typeof CHANNEL_CORE_CAPABILITY_IDS)[number];

export const channelCoreCapabilityIdSchema = z.enum(CHANNEL_CORE_CAPABILITY_IDS);

/**
 * A descriptor is safe routing metadata for one broker-issued opaque handle.
 * It never contains provider paths, attachment bytes, Core credentials, or a
 * reusable Studio session token.
 */
const descriptorBase = z.object({
  version: z.literal(CHANNEL_CORE_CAPABILITY_DESCRIPTOR_VERSION),
  handle: z.string().min(32).max(256),
  scopeDigest: z.string().min(32).max(128),
  expiresAt: z.string().datetime({ offset: true }),
});

export const channelCoreCapabilityDescriptorSchema = z.discriminatedUnion("id", [
  descriptorBase
    .extend({
      id: z.literal("channel.history.query"),
      toolId: z.literal("channel_history_query"),
      compatibilityToolIds: z.tuple([z.literal("imessage_history_query")]),
    })
    .strict(),
  descriptorBase
    .extend({
      id: z.literal("channel.attachment.read"),
      toolId: z.literal("channel_attachment_read"),
      compatibilityToolIds: z.tuple([z.literal("imessage_attachment_read")]),
    })
    .strict(),
  descriptorBase
    .extend({
      id: z.literal("channel.attachment.import"),
      toolId: z.literal("channel_attachment_import"),
      compatibilityToolIds: z.tuple([z.literal("imessage_attachment_import")]),
    })
    .strict(),
  descriptorBase
    .extend({
      id: z.literal("channel.preview.publish"),
      toolId: z.literal("channel_preview_publish"),
      compatibilityToolIds: z.tuple([z.literal("app_preview_publish")]),
    })
    .strict(),
]);

export type ChannelCoreCapabilityDescriptor = z.infer<typeof channelCoreCapabilityDescriptorSchema>;

/**
 * Complete host-side scope used to derive the descriptor digest. The scope is
 * never serialized into the model prompt or journal.
 */
export const channelCoreCapabilityScopeSchema = z
  .object({
    studioId: z.string().min(1).max(512),
    principalScopeDigest: z.string().min(16).max(128),
    provider: z.string().min(1).max(160),
    adapterInstanceId: z.string().min(1).max(512),
    adapterBootEpoch: z.string().min(1).max(512),
    hostInstanceId: z.string().min(1).max(512),
    connectionId: z.string().min(1).max(512),
    bindingId: z.string().min(1).max(512),
    bindingRevision: z.number().int().positive(),
    conversationId: z.string().min(1).max(8_192),
    eventId: z.string().min(1).max(8_192),
    turnId: z.string().min(1).max(8_192),
    attemptId: z.string().min(1).max(512),
    capabilityId: channelCoreCapabilityIdSchema,
    databaseGeneration: z.string().min(1).max(8_192),
    rosterDigest: z.string().min(1).max(8_192),
    audienceDigest: z.string().min(1).max(8_192),
    grantRevision: z.number().int().nonnegative(),
    qualificationRevision: z.string().min(1).max(8_192),
    expiresAt: z.string().datetime({ offset: true }),
    nonce: z.string().min(16).max(256),
  })
  .strict();

export type ChannelCoreCapabilityScope = z.infer<typeof channelCoreCapabilityScopeSchema>;

export const channelCoreInvocationSchema = z
  .object({
    version: z.literal(CHANNEL_CORE_CAPABILITY_DESCRIPTOR_VERSION),
    capabilityId: channelCoreCapabilityIdSchema,
    eventId: z.string().min(1).max(8_192),
    turnId: z.string().min(1).max(8_192),
    attemptId: z.string().min(1).max(512),
    input: z.record(z.string(), z.unknown()),
  })
  .strict();

export type ChannelCoreInvocation = z.infer<typeof channelCoreInvocationSchema>;
