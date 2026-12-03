import { z } from "zod";

import { channelSetupRequiredActionSchema, channelSetupStateSchema } from "./channel-device-lifecycle";
import type { ChannelRemediationCode } from "./channel-remediation";

export const CHANNEL_ADMISSION_HTTP_STATUS = {
  admitted: 201,
  duplicate: 200,
  claim_required: 202,
  private_claim_required: 202,
  limited: 429,
  connection_unavailable: 404,
  no_access: 404,
  audience_unavailable: 409,
  direct_root_selection_required: 409,
} as const;

export type ChannelAdmissionStatus = keyof typeof CHANNEL_ADMISSION_HTTP_STATUS;

export function isChannelAdmissionStatus(value: unknown): value is ChannelAdmissionStatus {
  return typeof value === "string" && Object.hasOwn(CHANNEL_ADMISSION_HTTP_STATUS, value);
}

/**
 * Stable, privacy-safe reasons for a `connection_unavailable` refusal.
 *
 * Every reason names a server-side or host-side precondition, never message
 * content, a handle, a phone number, an email, or a person. The host logs the
 * reason verbatim, the service persists the latest one per device, and
 * `pronto channels doctor` plus the devices view show it to the owner.
 */
export const CHANNEL_ADMISSION_REFUSAL_REASONS = [
  // Service admission (apps/web admission.ts)
  "sender_identifier_invalid",
  "connection_inactive",
  "local_user_identity_mismatch",
  "attestation_invalid",
  "attestation_replayed",
  "sender_evidence_mismatch",
  "provider_unsupported",
  "provider_policy_invalid",
  "messages_capability_mismatch",
  "binding_missing",
  "binding_disabled",
  "binding_handle_unreviewed",
  "binding_revision_stale",
  "binding_feature_off",
  "binding_rollout_not_live",
  "platform_contract_unavailable",
  "cross_account_fencing_unproven",
  "personal_targets_dedicated",
  "event_claimed_by_other_host",
  "route_claimed_by_other_host",
  "binding_replay_mismatch",
  "conversation_roster_invalid",
  "conversation_unavailable",
  "sender_identity_unresolved",
  "studio_unavailable",
  "direct_root_selection_invalid",
  // Host-side short circuits (channel-host service client)
  "adapter_registration_inactive",
  "binding_catalog_unavailable",
  "binding_not_in_catalog",
  "v2_attestation_unavailable",
  "v2_envelope_unavailable",
  "v2_canary_refused",
  "v2_canary_unavailable",
] as const;

export type ChannelAdmissionRefusalReason = (typeof CHANNEL_ADMISSION_REFUSAL_REASONS)[number];

const refusalReasonSet: ReadonlySet<string> = new Set(CHANNEL_ADMISSION_REFUSAL_REASONS);

export function isChannelAdmissionRefusalReason(value: unknown): value is ChannelAdmissionRefusalReason {
  return typeof value === "string" && refusalReasonSet.has(value);
}

export const CHANNEL_REFUSAL_REASON_PATTERN = /^[a-z][a-z0-9_]{2,63}$/u;

export const CHANNEL_REFUSAL_REASON_UNAVAILABLE = "refusal_reason_unavailable";

export const CHANNEL_ADMISSION_DIAGNOSTIC_REASONS = [
  ...CHANNEL_ADMISSION_REFUSAL_REASONS,
  // Other admission outcomes the host may retain or log locally. Keep this
  // list explicit: accepting arbitrary grammar-valid strings could still leak
  // an identifier encoded as snake_case.
  "connection_unavailable",
  "no_access",
  "audience_unavailable",
  "duplicate_event",
  "message_too_large",
  "connection_rate_limit",
  "sender_rate_limit",
  "pending_claim_limit",
  "host_concurrency_limit",
  "group_budget_limit",
] as const;

export type ChannelAdmissionDiagnosticReason = (typeof CHANNEL_ADMISSION_DIAGNOSTIC_REASONS)[number];

const admissionDiagnosticReasonSet: ReadonlySet<string> = new Set(CHANNEL_ADMISSION_DIAGNOSTIC_REASONS);

/**
 * Restricts any reason to the explicit privacy-reviewed code set before it is
 * logged or persisted. Grammar alone is insufficient: a handle or phone
 * number can be encoded as a perfectly valid snake_case token.
 */
export function safeChannelAdmissionRefusalReason(value: unknown): string {
  return typeof value === "string" && admissionDiagnosticReasonSet.has(value)
    ? value
    : CHANNEL_REFUSAL_REASON_UNAVAILABLE;
}

const REFUSAL_REMEDIATIONS: Partial<Record<string, ChannelRemediationCode>> = {
  binding_missing: "enable_studio_connection",
  binding_disabled: "enable_studio_connection",
  binding_not_in_catalog: "enable_studio_connection",
  binding_handle_unreviewed: "review_binding_handle",
  binding_rollout_not_live: "set_binding_rollout_live",
  binding_feature_off: "set_binding_rollout_live",
  binding_revision_stale: "restart_launch_agent",
  binding_catalog_unavailable: "refresh_host_auth",
  adapter_registration_inactive: "rerun_setup",
  connection_inactive: "rerun_setup",
  attestation_invalid: "rerun_setup",
  cross_account_fencing_unproven: "rerun_setup",
  platform_contract_unavailable: "check_for_updates",
  route_claimed_by_other_host: "release_route_from_other_device",
  event_claimed_by_other_host: "release_route_from_other_device",
  setup_incomplete: "rerun_setup",
  setup_failed: "rerun_setup",
  qualification_stale: "rerun_qualification",
  v2_attestation_unavailable: "check_for_updates",
  v2_envelope_unavailable: "check_for_updates",
  v2_canary_refused: "check_for_updates",
  v2_canary_unavailable: "check_for_updates",
};

/** The one owner-facing remediation for a refusal or readiness blocker, when one exists. */
export function channelAdmissionRefusalRemediation(reason: string | undefined): ChannelRemediationCode | undefined {
  return reason === undefined ? undefined : REFUSAL_REMEDIATIONS[reason];
}

const reasonCodeSchema = z.string().regex(CHANNEL_REFUSAL_REASON_PATTERN);

/**
 * Per-device admittability as the service sees it. The host doctor asserts
 * this end to end instead of trusting local capability checks alone.
 */
export const channelConnectionReadinessSchema = z
  .object({
    contract: z.literal("channel-connection-readiness/v1"),
    connectionId: z.string().min(1),
    hostId: z.string().min(1),
    accountMode: z.enum(["personal", "dedicated"]),
    admittable: z.boolean(),
    blockers: z.array(reasonCodeSchema).max(32),
    registration: z
      .object({
        status: z.enum(["active", "missing", "inactive"]),
        envelopeVersion: z.number().int().positive().optional(),
        evidenceVersion: z.number().int().positive().optional(),
      })
      .strict(),
    bindings: z
      .array(
        z
          .object({
            bindingId: z.string().min(1),
            studioId: z.string().min(1),
            handle: z.string().min(1).max(64),
            handleRevision: z.number().int().positive(),
            ownerReview: z.enum(["pending", "confirmed"]),
            rolloutMode: z.enum(["legacy", "shadow", "canary", "live", "feature_off"]),
            platformRolloutMode: z.enum(["v1", "shadow", "canary", "live", "feature_off"]),
            blockers: z.array(reasonCodeSchema).max(32),
          })
          .strict(),
      )
      .max(100),
    routes: z
      .object({
        claimedByThisDevice: z.number().int().nonnegative(),
        claimedByOtherDevices: z.number().int().nonnegative(),
      })
      .strict(),
    qualification: z
      .object({
        current: z.boolean(),
        expiresAt: z.string().datetime({ offset: true }).optional(),
      })
      .strict(),
    setup: z
      .object({
        state: channelSetupStateSchema,
        requiredAction: channelSetupRequiredActionSchema.nullable(),
        failureCode: z.string().max(64).nullable(),
        updatedAt: z.string().datetime({ offset: true }),
      })
      .strict()
      .nullable(),
    lastRefusal: z
      .object({
        reason: reasonCodeSchema,
        bindingId: z.string().min(1).nullable().optional(),
        count: z.number().int().positive(),
        firstRefusedAt: z.string().datetime({ offset: true }),
        lastRefusedAt: z.string().datetime({ offset: true }),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type ChannelConnectionReadiness = z.infer<typeof channelConnectionReadinessSchema>;
