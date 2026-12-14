import { z } from "zod";

import { channelCapabilitySetSchema } from "./channel-capabilities";
import { channelOpaqueCoordinateSchema, channelSha256DigestSchema } from "./channel-primitives";

const opaqueCoordinateSchema = channelOpaqueCoordinateSchema;
const sha256DigestSchema = channelSha256DigestSchema;

export const channelEventClaimScopeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("account"),
      scopeKey: opaqueCoordinateSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("conversation"),
      scopeKey: opaqueCoordinateSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("provider_global"),
      proof: z.literal("provider_stable_id"),
    })
    .strict(),
]);

export const channelActivationEvidenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z
    .object({
      kind: z.literal("text_tag"),
      marker: z.string().min(1).max(80),
      contentDigest: sha256DigestSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("structured"),
      trigger: z.enum(["mention", "callback"]),
      evidenceId: opaqueCoordinateSchema,
    })
    .strict(),
]);

export const channelParticipantCoordinateSchema = z
  .object({
    senderKey: opaqueCoordinateSchema,
    issuer: opaqueCoordinateSchema,
  })
  .strict();

export const channelEnvelopeSchema = z
  .object({
    contract: z.literal("channel-envelope/provisional-v2"),
    provider: opaqueCoordinateSchema,
    providerAccountKey: opaqueCoordinateSchema,
    providerConversationKey: opaqueCoordinateSchema,
    providerEventKey: opaqueCoordinateSchema,
    providerRecipientKey: opaqueCoordinateSchema,
    duplicateKey: opaqueCoordinateSchema,
    duplicateScope: channelEventClaimScopeSchema,
    sender: channelParticipantCoordinateSchema,
    conversationKind: z.enum(["direct", "group"]),
    participants: z.array(channelParticipantCoordinateSchema).max(100).optional(),
    rosterEvidence: z
      .object({
        key: opaqueCoordinateSchema,
        revision: z.number().int().positive(),
        observedAt: z.iso.datetime({ offset: true }),
        complete: z.boolean(),
      })
      .strict()
      .optional(),
    eventKind: z.enum(["message", "edit", "delete", "reaction", "callback"]),
    occurredAt: z.iso.datetime({ offset: true }),
    contentDigest: sha256DigestSchema,
    capabilities: channelCapabilitySetSchema,
    activation: channelActivationEvidenceSchema,
    providerEvidence: z
      .object({
        provider: opaqueCoordinateSchema,
        schemaVersion: z.number().int().positive(),
        digest: sha256DigestSchema,
        payload: z.unknown(),
      })
      .strict(),
    cursor: z
      .object({
        key: opaqueCoordinateSchema,
        value: opaqueCoordinateSchema,
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((event, context) => {
    if (event.providerEvidence.provider !== event.provider) {
      context.addIssue({
        code: "custom",
        path: ["providerEvidence", "provider"],
        message: "provider_evidence_mismatch",
      });
    }
    if (event.rosterEvidence !== undefined && event.capabilities.roster !== "available") {
      context.addIssue({
        code: "custom",
        path: ["rosterEvidence"],
        message: "roster_evidence_without_capability",
      });
    }
    if (event.activation.kind === "structured" && event.capabilities.structuredActivation !== "available") {
      context.addIssue({
        code: "custom",
        path: ["activation"],
        message: "structured_activation_without_capability",
      });
    }
    const mutationCapability =
      event.eventKind === "edit"
        ? "edits"
        : event.eventKind === "delete"
          ? "deletes"
          : event.eventKind === "reaction"
            ? "reactions"
            : undefined;
    if (mutationCapability !== undefined && event.capabilities[mutationCapability] !== "available") {
      context.addIssue({
        code: "custom",
        path: ["eventKind"],
        message: "mutation_event_without_capability",
      });
    }
    if (event.duplicateScope.kind === "account" && event.duplicateScope.scopeKey !== event.providerAccountKey) {
      context.addIssue({
        code: "custom",
        path: ["duplicateScope", "scopeKey"],
        message: "event_claim_account_scope_mismatch",
      });
    }
    if (
      event.duplicateScope.kind === "conversation" &&
      event.duplicateScope.scopeKey !== event.providerConversationKey
    ) {
      context.addIssue({
        code: "custom",
        path: ["duplicateScope", "scopeKey"],
        message: "event_claim_conversation_scope_mismatch",
      });
    }
  });

export type ChannelEnvelope = z.infer<typeof channelEnvelopeSchema>;
export type ChannelActivationEvidence = z.infer<typeof channelActivationEvidenceSchema>;
export type ChannelEventClaimScope = z.infer<typeof channelEventClaimScopeSchema>;

/** Final additive v2 name; provisional bytes continue to parse only via the old schema. */
export const channelEnvelopeV2Schema = z
  .preprocess((value) => {
    if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Reflect.get(value, "contract") !== "channel-envelope/v2"
    )
      return { contract: "invalid-channel-envelope-v2" };
    return { ...(value as Record<string, unknown>), contract: "channel-envelope/provisional-v2" };
  }, channelEnvelopeSchema)
  .transform((value) => ({
    ...value,
    contract: "channel-envelope/v2" as const,
  }));

export type ChannelEnvelopeV2 = z.infer<typeof channelEnvelopeV2Schema>;

/**
 * Event identity is an admission fence, not best-effort metadata. A provider
 * may use an account- or conversation-scoped key, but it cannot rotate the
 * duplicate key for the same provider event coordinate.
 */
export function assertStableChannelEventIdentity(
  current: Pick<ChannelEnvelope, "provider" | "providerAccountKey" | "providerEventKey" | "duplicateKey">,
  previous?: Pick<ChannelEnvelope, "provider" | "providerAccountKey" | "providerEventKey" | "duplicateKey">,
): void {
  if (current.providerEventKey.length === 0 || current.duplicateKey.length === 0)
    throw new Error("stable_event_identity_required");
  if (
    previous !== undefined &&
    previous.provider === current.provider &&
    previous.providerAccountKey === current.providerAccountKey &&
    previous.providerEventKey === current.providerEventKey &&
    previous.duplicateKey !== current.duplicateKey
  )
    throw new Error("event_duplicate_key_rotated");
}

export type ChannelEventIdentityClaimResult = { readonly status: "claimed" } | { readonly status: "duplicate" };

/** Test-oriented claim oracle for proving duplicate-scope semantics before U7. */
export class InMemoryChannelEventIdentityRegistry {
  readonly #claims = new Map<string, string>();
  readonly #eventClaims = new Map<string, string>();

  claim(eventInput: unknown): ChannelEventIdentityClaimResult {
    const event = channelEnvelopeSchema.parse(eventInput);
    const claim = claimKey(event);
    const eventCoordinate = [
      event.provider,
      event.duplicateScope.kind,
      eventScopeKey(event),
      event.providerEventKey,
    ].join("\0");
    const previousClaim = this.#eventClaims.get(eventCoordinate);
    if (previousClaim !== undefined && previousClaim !== claim) {
      throw new Error("event_duplicate_key_rotated");
    }
    const claimedEvent = this.#claims.get(claim);
    if (claimedEvent !== undefined && claimedEvent !== eventCoordinate) {
      throw new Error("event_duplicate_key_collision");
    }
    if (claimedEvent === eventCoordinate) return { status: "duplicate" };
    this.#claims.set(claim, eventCoordinate);
    this.#eventClaims.set(eventCoordinate, claim);
    return { status: "claimed" };
  }
}

function claimKey(event: ChannelEnvelope): string {
  return [event.provider, event.duplicateScope.kind, eventScopeKey(event), event.duplicateKey].join("\0");
}

function eventScopeKey(event: ChannelEnvelope): string {
  return event.duplicateScope.kind === "provider_global" ? "*" : event.duplicateScope.scopeKey;
}
