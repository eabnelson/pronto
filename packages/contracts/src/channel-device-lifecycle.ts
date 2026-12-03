import { z } from "zod";

/** Monotonic sequence encoded by the signed release publisher. */
export function channelHostReleaseSequenceForVersion(version: string): number {
  if (!/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error("release version cannot form host release sequence");
  }
  const [major, minor, patch] = version.split(".").map(Number);
  if ([major, minor, patch].some((part) => !Number.isSafeInteger(part) || part! < 0 || part! >= 1_000_000)) {
    throw new Error("release version cannot form host release sequence");
  }
  const sequence = major! * 1_000_000_000_000 + minor! * 1_000_000 + patch! + 1;
  if (!Number.isSafeInteger(sequence)) {
    throw new Error("release version cannot form host release sequence");
  }
  return sequence;
}

/** The release-sequence floor the channel release evidence must meet: host 0.1.0. */
export const CHANNEL_HOST_MAINTENANCE_MINIMUM_RELEASE_SEQUENCE = channelHostReleaseSequenceForVersion("0.1.0");

/**
 * SHA-256 of the privacy-safe 2026-08-20 two-Mac observation recorded in
 * docs/release/channel-host-evidence.md. No Apple account, chat, or message
 * identifier is part of the recorded proof.
 */
export const CHANNEL_CROSS_ACCOUNT_EVENT_GUID_EVIDENCE_DIGEST =
  "996099d577c06d83797d02f3a6e34a0d951410c88d87a78c003ead9b4fb50841";

/**
 * SHA-256 of the WhatsApp event-fencing statement recorded in ADR 0033:
 * "studio-four/cross-account-event-fencing/whatsapp/v1: a WhatsApp message ID
 * is assigned by the sending device and every recipient account observes the
 * same ID; routes stay account-local and the message ID is the Studio-wide
 * inbound event fence." No account, chat, or message identifier is part of it.
 */
export const CHANNEL_WHATSAPP_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST =
  "cce6d5ea883f8786f6c797878db5bd91e74cfb1dae367994d484d6ea5cc51ead";

/**
 * SHA-256 of the Slack event-fencing statement recorded in ADR 0066:
 * "studio-four/cross-account-event-fencing/slack/v1: a Slack message is named
 * by its workspace, its conversation and the timestamp Slack assigned it, and
 * every member of that conversation observes the same three; routes stay
 * account-local and that triple is the Studio-wide inbound event fence." (one
 * line, single spaces). No workspace, conversation, or message identifier is
 * part of it.
 */
export const CHANNEL_SLACK_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST =
  "d497524cba47ad1e531fa28a5ce7a1259407d87bd4770ea70507be6eb12e1a24";

export type ChannelCrossAccountEvidenceDigest =
  | typeof CHANNEL_CROSS_ACCOUNT_EVENT_GUID_EVIDENCE_DIGEST
  | typeof CHANNEL_WHATSAPP_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST
  | typeof CHANNEL_SLACK_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST;

/** The proven cross-account event fence for each messaging provider. */
export const CHANNEL_CROSS_ACCOUNT_EVIDENCE_DIGESTS: Readonly<{
  readonly imessage: typeof CHANNEL_CROSS_ACCOUNT_EVENT_GUID_EVIDENCE_DIGEST;
  readonly whatsapp: typeof CHANNEL_WHATSAPP_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST;
  readonly slack: typeof CHANNEL_SLACK_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST;
}> = Object.freeze({
  imessage: CHANNEL_CROSS_ACCOUNT_EVENT_GUID_EVIDENCE_DIGEST,
  whatsapp: CHANNEL_WHATSAPP_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST,
  slack: CHANNEL_SLACK_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST,
});

const crossAccountEvidenceDigestSchema = z.union([
  z.literal(CHANNEL_CROSS_ACCOUNT_EVENT_GUID_EVIDENCE_DIGEST),
  z.literal(CHANNEL_WHATSAPP_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST),
  z.literal(CHANNEL_SLACK_CROSS_ACCOUNT_EVENT_EVIDENCE_DIGEST),
]);

const identifierSchema = z.string().trim().min(1).max(500);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const claimIdentifierSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));

export const channelAliasKindSchema = z.enum(["phone", "email", "opaque"]);
export const channelAliasPurposeSchema = z.enum(["owner_alias", "studio_endpoint"]);
export const channelAliasProofSourceSchema = z.enum([
  "provider_account_login",
  "provider_addressed_handle",
  "owner_verified_identity",
  "legacy_local_identifier",
]);
export const channelAliasRoutingEligibilitySchema = z.enum(["none", "inbound", "outbound", "bidirectional"]);
export const channelAliasStatusSchema = z.enum(["active", "quarantined", "invalidated"]);

export const channelConnectionAliasInputSchema = z
  .object({
    normalizedValue: z.string().trim().min(1).max(500),
    kind: channelAliasKindSchema,
    purpose: channelAliasPurposeSchema,
    proofSource: channelAliasProofSourceSchema,
    routingEligibility: channelAliasRoutingEligibilitySchema,
    status: channelAliasStatusSchema,
    verificationRevision: z.number().int().positive(),
  })
  .strict();

export const maskedChannelConnectionAliasSchema = z
  .object({
    kind: channelAliasKindSchema,
    maskedValue: z.string().trim().min(1).max(500),
    purpose: channelAliasPurposeSchema,
    status: channelAliasStatusSchema,
    routingEligibility: channelAliasRoutingEligibilitySchema,
  })
  .strict();

function inferLegacyAliasKind(value: string): z.infer<typeof channelAliasKindSchema> {
  if (value.includes("@")) return "email";
  if (/^\+?[0-9() .-]+$/u.test(value)) return "phone";
  return "opaque";
}

/**
 * Compatibility registration accepts the legacy singular identifier while
 * producing the normalized alias-set shape used by new callers. Alias rows
 * remain connection-scoped on the server; callers cannot nominate a foreign
 * connection id on an alias fact.
 */
export const channelConnectionRegistrationSchema = z
  .object({
    hostId: identifierSchema,
    provider: identifierSchema,
    providerAccountId: identifierSchema,
    accountMode: z.enum(["personal", "dedicated"]).default("dedicated"),
    localIdentifier: z.string().trim().min(1).max(500).optional(),
    name: z.string().trim().min(1).max(160),
    aliases: z.array(channelConnectionAliasInputSchema).max(32).optional(),
  })
  .strict()
  .transform((registration) => ({
    ...registration,
    aliases:
      registration.aliases ??
      (registration.localIdentifier === undefined
        ? []
        : [
            {
              normalizedValue: registration.localIdentifier,
              kind: inferLegacyAliasKind(registration.localIdentifier),
              purpose:
                registration.accountMode === "personal" ? ("owner_alias" as const) : ("studio_endpoint" as const),
              proofSource: "legacy_local_identifier" as const,
              routingEligibility: "bidirectional" as const,
              status: "active" as const,
              verificationRevision: 1,
            },
          ]),
  }));

/** Cross-account fencing is recorded proven, with its evidence. */
export const channelCrossAccountFencingSchema = z
  .object({
    state: z.literal("enabled_proven"),
    revision: z.number().int().positive(),
    evidenceDigest: digestSchema,
    provenAt: z.string().datetime({ offset: true }),
  })
  .strict();

const channelClaimBaseSchema = z.object({
  studioId: identifierSchema,
  provider: identifierSchema,
  // Direct and group identities are account-scoped until live two-Mac proof
  // permits a separate cross-account enforcement contract.
  providerAccountScopeDigest: digestSchema,
  providerIdentityDigest: digestSchema,
  connectionId: identifierSchema,
  hostId: identifierSchema,
  fencingRevision: z.number().int().positive(),
  status: z.enum(["claimed", "released"]),
});

export const channelRouteClaimSchema = channelClaimBaseSchema
  .extend({ routeKind: z.enum(["direct", "group", "unknown"]) })
  .strict();

export const channelEventClaimSchema = channelClaimBaseSchema
  .extend({ direction: z.enum(["inbound", "outbound"]) })
  .strict();

export const channelGlobalEventClaimSchema = channelClaimBaseSchema
  .omit({ providerAccountScopeDigest: true })
  .extend({ direction: z.enum(["inbound", "outbound"]) })
  .strict();

const channelClaimReferenceSchema = z
  .object({
    id: claimIdentifierSchema,
    revision: z.number().int().positive(),
  })
  .strict();

export const channelClaimSnapshotSchema = z
  .object({
    providerAccountScopeDigest: digestSchema,
    route: channelClaimReferenceSchema,
    event: channelClaimReferenceSchema,
    crossAccount: z
      .object({
        state: z.literal("enabled_proven"),
        revision: z.number().int().positive(),
        evidenceDigest: crossAccountEvidenceDigestSchema,
      })
      .strict(),
  })
  .strict();

export type ChannelClaimSnapshot = z.infer<typeof channelClaimSnapshotSchema>;

export const channelTurnFencingSchema = z
  .object({
    providerAccountScopeDigest: digestSchema,
    routeClaimId: claimIdentifierSchema,
    routeClaimRevision: z.number().int().positive(),
    eventClaimId: claimIdentifierSchema,
    eventClaimRevision: z.number().int().positive(),
    crossAccountFencing: z.literal("enabled_proven"),
    crossAccountFencingRevision: z.number().int().positive(),
    crossAccountEvidenceDigest: crossAccountEvidenceDigestSchema,
  })
  .strict();

export type ChannelTurnFencing = z.infer<typeof channelTurnFencingSchema>;

export function assertChannelClaimTransition(input: {
  readonly machine: "route" | "event";
  readonly currentStatus: "claimed" | "released";
  readonly currentRevision: number;
  readonly expectedRevision: number;
  readonly nextRevision: number;
  readonly nextStatus: "claimed" | "released";
}): void {
  if (input.currentRevision !== input.expectedRevision || input.nextRevision !== input.currentRevision + 1) {
    throw new Error("stale_channel_fencing_revision");
  }
  if (input.machine === "event" && input.currentStatus === "released" && input.nextStatus === "claimed") {
    throw new Error("invalid_channel_event_claim_transition");
  }
}

/**
 * A setup operation's states. `awaiting_human_action` waits on a person
 * (sign in to Messages, grant Full Disk Access, sign in a provider); hosts
 * report it as the `human_action` phase. Before migration 0177 the database
 * called it `awaiting_macos_action`.
 */
export const CHANNEL_SETUP_STATES = [
  "discovering",
  "classifying",
  "awaiting_owner_decision",
  "awaiting_human_action",
  "applying",
  "verifying",
  "ready",
  "repair_required",
  "failed",
  "cancelled",
] as const;

export type ChannelSetupState = (typeof CHANNEL_SETUP_STATES)[number];

export const channelSetupStateSchema = z.enum(CHANNEL_SETUP_STATES);

/** What a person must do while setup is `awaiting_human_action`. */
export const CHANNEL_SETUP_REQUIRED_ACTIONS = ["messages_access", "full_disk_access", "provider_sign_in"] as const;

export type ChannelSetupRequiredAction = (typeof CHANNEL_SETUP_REQUIRED_ACTIONS)[number];

export const channelSetupRequiredActionSchema = z.enum(CHANNEL_SETUP_REQUIRED_ACTIONS);

/**
 * Reads a host's reported required action. Host releases before 0177 send
 * `automation_access` for a provider sign-in (it was never used for macOS
 * Automation), so the server keeps accepting it under its real name.
 */
export function parseChannelSetupRequiredAction(value: unknown): ChannelSetupRequiredAction | undefined {
  if (value === "automation_access") return "provider_sign_in";
  const parsed = channelSetupRequiredActionSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export const channelSetupOperationSchema = z
  .object({
    id: identifierSchema,
    connectionId: identifierSchema.optional(),
    state: channelSetupStateSchema,
    revision: z.number().int().positive(),
    attempt: z.number().int().positive(),
    resumeTokenDigest: digestSchema.optional(),
    requiredAction: channelSetupRequiredActionSchema.optional(),
    failureCode: identifierSchema.optional(),
  })
  .strict();

export const CHANNEL_HOST_LIFECYCLE_STATES = [
  "installing",
  "healthy",
  "checking",
  "updating",
  "restarting",
  "qualifying",
  "rolling_back",
  "action_required",
  "degraded",
  "offline",
] as const;

export type ChannelHostLifecycleState = (typeof CHANNEL_HOST_LIFECYCLE_STATES)[number];

/**
 * What a host observes about itself. A host reports one of these from any
 * state, because it reports what it sees: its health recovering, a person
 * fixing access, or the host starting again after an update it abandoned.
 */
export const CHANNEL_HOST_OBSERVED_STATES = [
  "healthy",
  "checking",
  "action_required",
  "degraded",
  "offline",
] as const satisfies readonly ChannelHostLifecycleState[];

/**
 * The update steps the host's own maintenance updater reported. That updater
 * was removed when Zo Feed for Mac took over updates through Sparkle, so the
 * server refuses them and nothing enters them any more. They stay in the
 * table because older rows may still hold one: every state moves to any
 * observed state, so such a row leaves on the host's next health report.
 */
export const CHANNEL_HOST_RETIRED_UPDATE_STATES = [
  "updating",
  "restarting",
  "qualifying",
  "rolling_back",
] as const satisfies readonly ChannelHostLifecycleState[];

/** A host in one of these carries a `failure_code` naming why. */
export const CHANNEL_HOST_LIFECYCLE_FAILURE_STATES = [
  "action_required",
  "degraded",
] as const satisfies readonly ChannelHostLifecycleState[];

export const channelHostLifecycleStateSchema = z.enum(CHANNEL_HOST_LIFECYCLE_STATES);

/** Location-neutral runtime identity used only by the provisional v2 harness. */
export const channelRuntimeInstanceSchema = z
  .object({
    studioId: identifierSchema,
    connectionId: identifierSchema,
    hostId: identifierSchema,
    hostInstanceId: identifierSchema,
    adapterId: identifierSchema,
    adapterContractVersion: z.number().int().positive(),
    executionLocation: z.enum(["local", "remote", "managed"]),
    registrationRevision: z.number().int().positive(),
    status: z.enum(["registering", "active", "quarantined", "retired"]),
  })
  .strict();

export type ChannelRuntimeInstance = z.infer<typeof channelRuntimeInstanceSchema>;

export const channelConnectionConsentV2Schema = z
  .object({
    contract: z.literal("channel-connection-consent/v2"),
    id: identifierSchema,
    studioId: identifierSchema,
    connectionId: identifierSchema,
    adapterId: identifierSchema,
    revision: z.number().int().positive(),
    capabilityIds: z.array(identifierSchema).max(64),
    grantedByPrincipalId: identifierSchema,
    grantedAt: z.iso.datetime({ offset: true }),
    supersedesConsentId: identifierSchema.optional(),
  })
  .strict()
  .refine((consent) => new Set(consent.capabilityIds).size === consent.capabilityIds.length, "duplicate_capability");

export const channelQualificationProjectionV2Schema = z
  .object({
    contract: z.literal("channel-qualification/v2"),
    connectionId: identifierSchema,
    hostInstanceId: identifierSchema,
    adapter: z
      .object({
        status: z.enum(["qualified", "degraded", "unavailable"]),
        revision: z.number().int().positive(),
      })
      .strict(),
    runtime: z
      .object({
        status: z.enum(["qualified", "degraded", "unavailable"]),
        revision: z.number().int().positive(),
      })
      .strict(),
    settlement: z
      .object({
        status: z.enum(["qualified", "degraded", "unavailable"]),
        revision: z.number().int().positive(),
      })
      .strict(),
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .strict();

export type ChannelConnectionConsentV2 = z.infer<typeof channelConnectionConsentV2Schema>;
export type ChannelQualificationProjectionV2 = z.infer<typeof channelQualificationProjectionV2Schema>;

/** The setup machine's transitions; the 0036 database trigger enforces the same table. */
export const CHANNEL_SETUP_TRANSITIONS: Readonly<Record<ChannelSetupState, readonly ChannelSetupState[]>> = {
  discovering: ["classifying", "awaiting_human_action", "failed", "cancelled"],
  classifying: ["awaiting_owner_decision", "applying", "failed", "cancelled"],
  awaiting_owner_decision: ["applying", "cancelled"],
  awaiting_human_action: ["discovering", "applying", "failed", "cancelled"],
  applying: ["verifying", "repair_required", "failed"],
  verifying: ["ready", "repair_required", "failed"],
  ready: ["repair_required"],
  repair_required: ["discovering", "applying", "failed", "cancelled"],
  failed: ["discovering", "cancelled"],
  cancelled: [],
};

/**
 * The host lifecycle's transitions; the 0180 database trigger enforces the
 * same table. Hosts report what they observe, so every state may move to any
 * observed state (`CHANNEL_HOST_OBSERVED_STATES`): a host whose channel
 * recovers goes from `degraded` to `healthy`. The server only enters observed
 * states now. The moves into `installing` and the retired update steps
 * (`CHANNEL_HOST_RETIRED_UPDATE_STATES`) stay so the table keeps matching the
 * 0180 trigger; no writer takes them.
 */
export const CHANNEL_HOST_LIFECYCLE_TRANSITIONS: Readonly<
  Record<ChannelHostLifecycleState, readonly ChannelHostLifecycleState[]>
> = {
  installing: ["healthy", "checking", "action_required", "degraded", "offline"],
  healthy: ["checking", "action_required", "degraded", "offline"],
  checking: ["healthy", "updating", "action_required", "degraded", "offline"],
  updating: ["healthy", "checking", "restarting", "rolling_back", "action_required", "degraded", "offline"],
  restarting: ["healthy", "checking", "qualifying", "rolling_back", "action_required", "degraded", "offline"],
  qualifying: ["healthy", "checking", "rolling_back", "action_required", "degraded", "offline"],
  rolling_back: ["healthy", "checking", "restarting", "action_required", "degraded", "offline"],
  action_required: ["healthy", "checking", "installing", "degraded", "offline"],
  degraded: ["healthy", "checking", "rolling_back", "action_required", "offline"],
  offline: ["healthy", "checking", "installing", "action_required", "degraded"],
};

export function assertChannelStateTransition(input: {
  readonly currentState: string;
  readonly currentRevision: number;
  readonly expectedRevision: number;
  readonly nextState: string;
  readonly machine: "setup" | "lifecycle";
}): void {
  if (input.currentRevision !== input.expectedRevision) {
    throw new Error("stale_channel_revision");
  }
  const current =
    input.machine === "setup"
      ? channelSetupStateSchema.safeParse(input.currentState)
      : channelHostLifecycleStateSchema.safeParse(input.currentState);
  const next =
    input.machine === "setup"
      ? channelSetupStateSchema.safeParse(input.nextState)
      : channelHostLifecycleStateSchema.safeParse(input.nextState);
  if (!current.success || !next.success) {
    throw new Error("unknown_channel_state");
  }
  if (current.data === next.data) return;
  const transitions =
    input.machine === "setup"
      ? CHANNEL_SETUP_TRANSITIONS[current.data as ChannelSetupState]
      : CHANNEL_HOST_LIFECYCLE_TRANSITIONS[current.data as ChannelHostLifecycleState];
  if (!(transitions as readonly string[]).includes(next.data)) {
    throw new Error("invalid_channel_state_transition");
  }
}

/** Stable UTF-16 ordinal order for runtime qualification reports. */
export function canonicalizeRuntimeReports<T extends { readonly runtimeId: string }>(
  reports: readonly T[],
): readonly T[] {
  return [...reports].sort((left, right) =>
    left.runtimeId < right.runtimeId ? -1 : left.runtimeId > right.runtimeId ? 1 : 0,
  );
}
