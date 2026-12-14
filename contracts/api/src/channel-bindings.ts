import { z } from "zod";

import { channelCrossAccountFencingSchema } from "./channel-device-lifecycle";

export const CHANNEL_ADMISSION_MAX_MESSAGE_BYTES = 32_000;
export const CHANNEL_ADMISSION_MAX_PARTICIPANTS = 100;
/**
 * The largest prompt Zo Feed accepts when a Channel Host hands a turn to
 * a mapped always-on Agent (`POST /api/channel/v1/events/:id/agents`,
 * operation `handoff`). The host keeps every handoff prompt within it.
 */
export const CHANNEL_AGENT_HANDOFF_MAX_PROMPT_BYTES = 512 * 1024;
export const CHANNEL_BINDING_HANDLE_PATTERN = /^@[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/u;

export const channelBindingHandleSchema = z.string().regex(CHANNEL_BINDING_HANDLE_PATTERN);
export const channelBindingTriggerAliasesSchema = z.array(channelBindingHandleSchema).max(7);

/** `always_on` remains readable only for compatibility with persisted pre-cutover catalogs. */
export const channelBindingActivationSchema = z
  .object({
    mode: z.enum(["always_on", "mention_only"]),
  })
  .strict();

export type ChannelBindingActivation = z.infer<typeof channelBindingActivationSchema>;

export function isChannelBindingHandle(value: unknown): value is string {
  return typeof value === "string" && CHANNEL_BINDING_HANDLE_PATTERN.test(value);
}

export const channelBindingCatalogSchema = z
  .object({
    connectionId: z.string().min(1),
    accountMode: z.enum(["personal", "dedicated"]).default("personal"),
    identityRevision: z.number().int().positive().optional(),
    crossAccountFencing: channelCrossAccountFencingSchema.optional(),
    evidenceQualifications: z.array(
      z
        .object({
          id: z.string().min(1),
          revision: z.number().int().positive(),
          runtimeId: z.string().min(1).max(160),
          modelProvider: z.string().min(1).max(160),
          model: z.string().min(1).max(160),
          region: z.string().min(1).max(160),
          runtimeConfigDigest: z.string().regex(/^[a-f0-9]{64}$/u),
          telemetryState: z.literal("disabled"),
          policyVersion: z.string().min(1).max(160),
          evidenceDigest: z.string().regex(/^[a-f0-9]{64}$/u),
          capabilityVersion: z.string().min(1).max(160),
          expiresAt: z.string().datetime({ offset: true }),
        })
        .strict(),
    ),
    bindings: z.array(
      z
        .object({
          bindingId: z.string().min(1),
          handle: channelBindingHandleSchema,
          revision: z.number().int().positive(),
          activation: channelBindingActivationSchema.default({ mode: "mention_only" }),
          policy: z
            .object({
              entry: z.enum(["closed", "public_profile"]),
              groupAccess: z.enum(["owner_present", "any_group"]),
            })
            .strict(),
          budgets: z
            .object({
              maxMessageBytes: z.literal(CHANNEL_ADMISSION_MAX_MESSAGE_BYTES),
              maxParticipants: z.literal(CHANNEL_ADMISSION_MAX_PARTICIPANTS),
            })
            .strict(),
          attestation: z
            .object({
              provider: z.enum(["imessage", "whatsapp", "slack"]),
              requiresProviderGuid: z.literal(true),
              requiresProviderRowId: z.literal(true),
              requiresHostSignature: z.literal(true),
            })
            .strict(),
          ownerReview: z.enum(["pending", "confirmed"]),
        })
        .strict(),
    ),
  })
  .strict();

export type ChannelBindingCatalog = z.infer<typeof channelBindingCatalogSchema>;
export type ChannelBindingHandle = Pick<
  ChannelBindingCatalog["bindings"][number],
  "bindingId" | "handle" | "revision" | "activation"
>;

export const channelPlatformRolloutSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("v1") }).strict(),
  z.object({ mode: z.literal("shadow") }).strict(),
  z
    .object({
      mode: z.literal("canary"),
      canaryPercent: z.number().int().min(1).max(99),
    })
    .strict(),
  z.object({ mode: z.literal("live") }).strict(),
  z.object({ mode: z.literal("feature_off") }).strict(),
]);

export type ChannelPlatformRollout = z.infer<typeof channelPlatformRolloutSchema>;

export function channelPlatformCanarySelected(input: {
  readonly bindingId: string;
  readonly bindingRevision: number;
  readonly platformRevision: number;
  readonly providerConversationKey: string;
  readonly canaryPercent: number;
}): boolean {
  if (input.canaryPercent <= 0) return false;
  if (input.canaryPercent >= 100) return true;
  const cohort = stableChannelCohortBucket(
    [input.bindingId, input.bindingRevision, input.platformRevision, input.providerConversationKey].join("\0"),
  );
  return cohort < input.canaryPercent;
}

/** Portable FNV-1a bucket used identically by browser, server, and host runtimes. */
export function stableChannelCohortBucket(value: string): number {
  const bytes = new TextEncoder().encode(value);
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

/** Additive provisional projection; the v1 iMessage catalog remains canonical. */
export const channelBindingCatalogV2Schema = z
  .object({
    contract: z.literal("channel-binding-catalog/provisional-v2"),
    connectionId: z.string().min(1),
    adapter: z
      .object({
        id: z.string().min(1).max(160),
        contractVersion: z.number().int().positive(),
        envelopeVersions: z.array(z.number().int().positive()).min(1).max(8),
        evidenceVersions: z.array(z.number().int().positive()).min(1).max(8),
      })
      .strict(),
    bindings: z
      .array(
        z
          .object({
            bindingId: z.string().min(1),
            handle: channelBindingHandleSchema,
            revision: z.number().int().positive(),
            endpointPurpose: z.enum(["owner_mirror", "studio_endpoint"]),
            activationPolicy: z.enum(["tag_only", "direct_authorized"]),
            ownerReview: z.enum(["pending", "confirmed"]),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export type ChannelBindingCatalogV2 = z.infer<typeof channelBindingCatalogV2Schema>;

const channelBindingStableV2Schema = channelBindingCatalogV2Schema.shape.bindings.element
  .extend({
    admission: z
      .object({
        mode: z.enum(["v1", "shadow", "canary", "live", "feature_off"]),
        canaryPercent: z.number().int().min(0).max(100),
        revision: z.number().int().positive(),
      })
      .strict()
      .superRefine((value, context) => {
        const valid =
          value.mode === "canary"
            ? value.canaryPercent >= 1 && value.canaryPercent <= 99
            : value.mode === "live"
              ? value.canaryPercent === 100
              : value.canaryPercent === 0;
        if (!valid) context.addIssue({ code: "custom", message: "platform_rollout_invalid" });
      }),
  })
  .strict();

export const channelBindingCatalogStableV2Schema = z
  .object({
    contract: z.literal("channel-binding-catalog/v2"),
    connectionId: z.string().min(1),
    adapter: z
      .object({
        id: z.string().min(1).max(160),
        revision: z.number().int().positive(),
        acceptedEnvelopeVersions: z.array(z.literal(2)).length(1),
        acceptedEvidenceVersions: z.array(z.number().int().positive()).min(1).max(8),
      })
      .strict(),
    compatibilityLease: z
      .object({
        v1AdmissionAllowed: z.boolean(),
        expiresAt: z.iso.datetime({ offset: true }),
        revision: z.number().int().positive(),
      })
      .strict(),
    bindings: z.array(channelBindingStableV2Schema).max(100),
  })
  .strict();

export type ChannelBindingCatalogStableV2 = z.infer<typeof channelBindingCatalogStableV2Schema>;
