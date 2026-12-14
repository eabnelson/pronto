import { z } from "zod";

import type { ChannelCapabilitySet } from "./channel-capabilities";
import { channelOpaqueCoordinateSchema, channelSha256DigestSchema } from "./channel-primitives";

const digestSchema = channelSha256DigestSchema;
const coordinateSchema = channelOpaqueCoordinateSchema;

/** Every state of a channel delivery effect, on the server and in the host's fence. */
export const CHANNEL_DELIVERY_STATES = [
  "authorized",
  "submitted",
  "confirmed",
  "accepted_without_provider_id",
  "rejected",
  "ambiguous",
  "reconciled",
  "abandoned",
  "action_required",
] as const;

export type ChannelDeliveryState = (typeof CHANNEL_DELIVERY_STATES)[number];

export const channelDeliveryPermitSchema = z
  .object({
    effectId: coordinateSchema,
    permitDigest: digestSchema,
    replyDigest: digestSchema,
    targetDigest: digestSchema,
    audienceDigest: digestSchema,
    hostInstanceId: coordinateSchema,
    adapterId: coordinateSchema,
    eventId: coordinateSchema,
    sessionId: coordinateSchema,
    attemptId: coordinateSchema,
    revision: z.number().int().positive(),
    expiresAt: z.iso.datetime({ offset: true }),
    nonce: coordinateSchema,
  })
  .strict();

export const channelDeliveryAttemptOutcomeSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("confirmed"),
      providerReceiptId: coordinateSchema,
    })
    .strict(),
  z.object({ status: z.literal("accepted_without_provider_id") }).strict(),
  z
    .object({
      status: z.literal("rejected"),
      code: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      status: z.literal("rate_limited"),
      retryAfterMs: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      status: z.literal("ambiguous"),
      code: z.string().min(1).max(120),
    })
    .strict(),
]);

export type ChannelDeliveryPermit = z.infer<typeof channelDeliveryPermitSchema>;
export type ChannelDeliveryAttemptOutcome = z.infer<typeof channelDeliveryAttemptOutcomeSchema>;

const authorityRevisionSchema = z.number().int().positive();

export const channelDeliveryPermitV2Schema = z
  .object({
    contract: z.literal("channel-delivery-permit/v2"),
    effectId: coordinateSchema,
    studioId: coordinateSchema,
    hostInstanceId: coordinateSchema,
    adapterId: coordinateSchema,
    connectionId: coordinateSchema,
    providerAccountKey: coordinateSchema,
    targetSelector: coordinateSchema,
    targetSelectorDigest: digestSchema,
    receiptCapability: z.enum(["provider_id", "queryable", "none"]),
    eventId: coordinateSchema,
    sessionId: coordinateSchema,
    attemptId: coordinateSchema,
    replyDigest: digestSchema,
    replyByteLength: z.number().int().positive().max(32_000),
    audienceDigest: digestSchema,
    revisions: z
      .object({
        binding: authorityRevisionSchema,
        grant: authorityRevisionSchema,
        audience: authorityRevisionSchema,
        qualification: authorityRevisionSchema,
        settlement: authorityRevisionSchema,
        adapter: authorityRevisionSchema,
        host: authorityRevisionSchema,
      })
      .strict(),
    issuedAt: z.iso.datetime({ offset: true }),
    expiresAt: z.iso.datetime({ offset: true }),
    nonce: coordinateSchema,
  })
  .strict()
  .superRefine((permit, context) => {
    if (Date.parse(permit.expiresAt) <= Date.parse(permit.issuedAt)) {
      context.addIssue({
        code: "custom",
        path: ["expiresAt"],
        message: "delivery_permit_expiry_invalid",
      });
    }
  });

export const channelKeyedDigestSchema = z
  .object({
    generation: z.number().int().positive(),
    digest: digestSchema,
  })
  .strict();

export const channelDeliveryEffectSchema = z
  .object({
    contract: z.literal("channel-delivery-effect/v2"),
    effectId: coordinateSchema,
    eventId: coordinateSchema,
    sessionId: coordinateSchema,
    attemptId: coordinateSchema,
    connectionId: coordinateSchema,
    provider: coordinateSchema,
    state: z.enum(CHANNEL_DELIVERY_STATES),
    replyDigest: digestSchema,
    targetDigest: digestSchema,
    audienceDigest: digestSchema,
    permitDigest: digestSchema,
    correlationDigest: channelKeyedDigestSchema,
    receiptCapability: z.enum(["provider_id", "queryable", "none"]),
    providerReceiptIdDigest: channelKeyedDigestSchema.optional(),
    receiptProvenance: z.enum(["send_response", "provider_query", "provider_webhook"]).optional(),
    actionCode: z.string().min(1).max(120).optional(),
    createdAt: z.iso.datetime({ offset: true }),
    submittedAt: z.iso.datetime({ offset: true }).optional(),
    settledAt: z.iso.datetime({ offset: true }).optional(),
    correlationRetentionUntil: z.iso.datetime({ offset: true }).optional(),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .strict()
  .superRefine((effect, context) => {
    const issue = (path: string, message: string): void =>
      context.addIssue({
        code: "custom",
        path: [path],
        message,
      });
    const hasReceipt = effect.providerReceiptIdDigest !== undefined;
    const hasSubmitted = effect.submittedAt !== undefined;
    const hasSettled = effect.settledAt !== undefined;
    const hasRetention = effect.correlationRetentionUntil !== undefined;
    const provenance = effect.receiptProvenance;
    const hasAction = effect.actionCode !== undefined;
    const queryProvenance = provenance === "provider_query" || provenance === "provider_webhook";
    const requireSubmitted = (): void => {
      if (!hasSubmitted) issue("submittedAt", "submitted_at_required");
    };
    const rejectTerminalFields = (): void => {
      if (hasSettled || hasRetention || hasReceipt || provenance !== undefined) {
        issue("state", "delivery_effect_terminal_fields_forbidden");
      }
    };
    switch (effect.state) {
      case "authorized":
        if (hasSubmitted || hasAction) issue("state", "authorized_effect_shape_invalid");
        rejectTerminalFields();
        break;
      case "submitted":
        requireSubmitted();
        if (hasAction) issue("actionCode", "submitted_action_forbidden");
        rejectTerminalFields();
        break;
      case "ambiguous":
        requireSubmitted();
        rejectTerminalFields();
        if (!hasAction) issue("actionCode", "ambiguous_action_required");
        break;
      case "action_required":
        requireSubmitted();
        if (hasSettled || hasRetention || hasReceipt || !queryProvenance || !hasAction) {
          issue("state", "action_required_effect_shape_invalid");
        }
        break;
      case "confirmed":
        requireSubmitted();
        if (!hasSettled || !hasRetention || !hasReceipt || provenance !== "send_response" || hasAction) {
          issue("state", "confirmed_effect_shape_invalid");
        }
        break;
      case "accepted_without_provider_id":
        requireSubmitted();
        if (
          effect.receiptCapability !== "none" ||
          !hasSettled ||
          !hasRetention ||
          hasReceipt ||
          provenance !== undefined ||
          hasAction
        ) {
          issue("state", "accepted_without_id_effect_shape_invalid");
        }
        break;
      case "rejected":
        requireSubmitted();
        if (
          !hasSettled ||
          !hasRetention ||
          hasReceipt ||
          !hasAction ||
          (provenance !== undefined && (!queryProvenance || effect.actionCode !== "reconciled_no_effect"))
        ) {
          issue("state", "rejected_effect_shape_invalid");
        }
        break;
      case "reconciled":
        requireSubmitted();
        if (!hasSettled || !hasRetention || !hasReceipt || !queryProvenance || hasAction) {
          issue("state", "reconciled_effect_shape_invalid");
        }
        break;
      case "abandoned":
        if (hasSettled || hasRetention || hasReceipt || provenance !== undefined) {
          issue("state", "abandoned_effect_shape_invalid");
        }
        break;
    }
  });

export const channelDeliveryReconciliationProofSchema = z
  .object({
    contract: z.literal("channel-delivery-reconciliation/v2"),
    effectId: coordinateSchema,
    adapterId: coordinateSchema,
    providerAccountKey: coordinateSchema,
    targetDigest: digestSchema,
    replyDigest: digestSchema,
    submissionWindow: z
      .object({
        startedAt: z.iso.datetime({ offset: true }),
        endedAt: z.iso.datetime({ offset: true }),
      })
      .strict(),
    outcome: z.enum(["confirmed", "rejected", "inconclusive"]),
    receiptProvenance: z.enum(["provider_query", "provider_webhook"]),
    providerReceiptId: coordinateSchema.optional(),
    observedAt: z.iso.datetime({ offset: true }),
  })
  .strict()
  .superRefine((proof, context) => {
    if ((proof.outcome === "confirmed") !== (proof.providerReceiptId !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["providerReceiptId"],
        message: "reconciliation_receipt_shape_invalid",
      });
    }
  });

export type ChannelDeliveryPermitV2 = z.infer<typeof channelDeliveryPermitV2Schema>;
export type ChannelDeliveryEffect = z.infer<typeof channelDeliveryEffectSchema>;
export type ChannelDeliveryReconciliationProof = z.infer<typeof channelDeliveryReconciliationProofSchema>;

/**
 * The one delivery-effect lifecycle. Every writer of an effect's state (the
 * server's `channel_delivery_effect` and the Channel Host's SQLite fence)
 * moves only along these edges.
 *
 * ADR 0012 governs: never re-send something that may have been sent. Nothing
 * returns to `authorized`, and nothing leaves `submitted` except a provider
 * outcome or `ambiguous`.
 *
 * Settled on 2026-11-06 (state machines ticket 11):
 * - authorized -> abandoned: allowed. Nothing was submitted, so nothing can
 *   have been sent.
 * - ambiguous -> abandoned: allowed, only when the server proves the permit
 *   was never consumed (the host sends only after consuming it), so the reply
 *   cannot have been sent. The host's restart recovery uses this.
 * - ambiguous -> confirmed / accepted_without_provider_id: refused. A
 *   possibly sent effect is settled by reconciliation (`reconciled`,
 *   `rejected` or `action_required`), never by reopening it. The host now
 *   heals a journaled provider outcome while the row is still `submitted`.
 * - action_required -> abandoned: allowed. A person gave up on it; it is
 *   closed without sending.
 */
export const CHANNEL_DELIVERY_TRANSITIONS: Readonly<Record<ChannelDeliveryState, readonly ChannelDeliveryState[]>> = {
  authorized: ["submitted", "abandoned"],
  submitted: ["confirmed", "accepted_without_provider_id", "rejected", "ambiguous"],
  confirmed: [],
  accepted_without_provider_id: [],
  rejected: [],
  ambiguous: ["reconciled", "rejected", "action_required", "abandoned"],
  reconciled: [],
  abandoned: [],
  action_required: ["abandoned"],
};

/** States with no way out. */
export const CHANNEL_DELIVERY_TERMINAL_STATES = [
  "confirmed",
  "accepted_without_provider_id",
  "rejected",
  "reconciled",
  "abandoned",
] as const satisfies readonly ChannelDeliveryState[];

export function canTransitionChannelDelivery(current: ChannelDeliveryState, next: ChannelDeliveryState): boolean {
  return CHANNEL_DELIVERY_TRANSITIONS[current].includes(next);
}

/** The states that may move to `next`, in table order. */
export function channelDeliveryStatesInto(next: ChannelDeliveryState): readonly ChannelDeliveryState[] {
  return CHANNEL_DELIVERY_STATES.filter((current) => canTransitionChannelDelivery(current, next));
}

export function assertChannelDeliveryTransition(current: ChannelDeliveryState, next: ChannelDeliveryState): void {
  if (!canTransitionChannelDelivery(current, next)) {
    throw new Error("invalid_channel_delivery_transition");
  }
}

export function assertDeliveryOutcomeSupported(
  capabilities: ChannelCapabilitySet,
  outcome: ChannelDeliveryAttemptOutcome,
): void {
  if (outcome.status === "confirmed" && capabilities.deliveryReceipts !== "available")
    throw new Error("provider_receipt_without_capability");
}
