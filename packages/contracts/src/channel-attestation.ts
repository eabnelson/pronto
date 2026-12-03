import { z } from "zod";

export const CHANNEL_EVENT_ATTESTATION_MAX_AGE_MS = 5 * 60_000;
export const CHANNEL_EVENT_ATTESTATION_MAX_FUTURE_SKEW_MS = 30_000;
export const MESSAGES_EVENT_CAPABILITY_VERSION = 2;
export const MESSAGES_EVENT_CAPABILITY_MIN_SUPPORTED_VERSION = 2;
export const MESSAGES_EVENT_CAPABILITY_MAX_SUPPORTED_VERSION = MESSAGES_EVENT_CAPABILITY_VERSION;

export function supportsMessagesEventCapabilityVersion(version: number | undefined): boolean {
  return (
    typeof version === "number" &&
    Number.isSafeInteger(version) &&
    version >= MESSAGES_EVENT_CAPABILITY_MIN_SUPPORTED_VERSION &&
    version <= MESSAGES_EVENT_CAPABILITY_MAX_SUPPORTED_VERSION
  );
}

export const channelEventAttestationSchema = z
  .object({
    keyRevision: z.number().int().positive(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{22,86}$/u),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
    issuedAt: z.iso.datetime({ offset: true }),
  })
  .strict();

export type ChannelEventAttestation = z.infer<typeof channelEventAttestationSchema>;

export const channelEventAttestationV2Schema = channelEventAttestationSchema
  .extend({
    contract: z.literal("channel-event-attestation/v2"),
    hostInstanceId: z.string().min(1).max(160),
    envelopeVersion: z.literal(2),
    evidenceVersion: z.number().int().positive(),
  })
  .strict();

export type ChannelEventAttestationV2 = z.infer<typeof channelEventAttestationV2Schema>;

export const channelSenderEvidenceSchema = z.discriminatedUnion("classification", [
  z
    .object({
      identifier: z.string().min(1).max(500),
      classification: z.literal("positive_local_alias"),
      sourceField: z.enum(["message.destination_caller_id", "whatsapp.linked_account", "slack.linked_member"]),
      assurance: z.literal("local_account_observation"),
    })
    .strict(),
  z
    .object({
      identifier: z.string().min(1).max(500),
      classification: z.literal("transport_asserted_sender"),
      sourceField: z.enum(["message.sender", "whatsapp.sender_jid", "slack.sender_member"]),
      assurance: z.literal("remote_alias_only"),
    })
    .strict(),
]);

export type ChannelSenderEvidence = z.infer<typeof channelSenderEvidenceSchema>;

export const channelHostKeyRotationProofSchema = z
  .object({
    currentKeyRevision: z.number().int().positive(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{22,86}$/u),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
  })
  .strict();

export type ChannelHostKeyRotationProof = z.infer<typeof channelHostKeyRotationProofSchema>;

/** Provisional push-provider proof. Raw request bytes never enter this record. */
export const channelProviderRequestAttestationSchema = z
  .object({
    provider: z.string().min(1).max(160),
    keyId: z.string().min(1).max(160),
    requestId: z.string().min(1).max(512),
    issuedAt: z.iso.datetime({ offset: true }),
    originalBytesDigest: z.string().regex(/^[a-f0-9]{64}$/u),
    signature: z.string().min(32).max(1024),
  })
  .strict();

export type ChannelProviderRequestAttestation = z.infer<typeof channelProviderRequestAttestationSchema>;

export function canonicalChannelProviderRequestAttestation(input: {
  readonly provider: string;
  readonly keyId: string;
  readonly requestId: string;
  readonly issuedAt: string;
  readonly originalBytesDigest: string;
}): string {
  return JSON.stringify(
    canonical({
      domain: "studio-four.channel-provider-request.provisional-v2",
      ...input,
    }),
  );
}

export function canonicalChannelEventAttestation(
  event: unknown,
  keyRevision: number,
  nonce: string,
  issuedAt: string,
): string {
  return JSON.stringify(
    canonical({
      domain: "studio-four.channel-event.v1",
      event,
      keyRevision,
      nonce,
      issuedAt,
    }),
  );
}

export function canonicalChannelEventAttestationV2(input: {
  readonly envelope: unknown;
  readonly hostInstanceId: string;
  readonly envelopeVersion: 2;
  readonly evidenceVersion: number;
  readonly keyRevision: number;
  readonly nonce: string;
  readonly issuedAt: string;
}): string {
  return JSON.stringify(
    canonical({
      domain: "studio-four.channel-event.v2",
      ...input,
    }),
  );
}

export interface ChannelEventAttestationPayloadInput {
  readonly connectionId: string;
  readonly eventId: string;
  readonly providerEventId: string;
  readonly providerRowId: number;
  readonly providerConversationId: string;
  readonly bindingId: string;
  readonly bindingHandle: string;
  readonly bindingRevision: number;
  readonly senderIssuer: string;
  readonly senderSubject: string;
  readonly senderOrigin?: "participant" | "local_user";
  readonly providerService: "imessage" | "sms" | "rcs" | "whatsapp" | "slack";
  readonly messagesCapabilityVersion?: number;
  readonly destinationIdentifier: string;
  readonly observedAccountId?: string;
  readonly observedAccountLogin?: string;
  readonly senderEvidence?: ChannelSenderEvidence;
  readonly conversationKind?: "direct" | "group";
  readonly conversationLabel?: string;
  readonly participantIdentifiers?: readonly {
    readonly issuer: string;
    readonly subject: string;
  }[];
  readonly messageSizeBytes: number;
  readonly contentDigest: string;
  readonly audience?:
    | { readonly kind: "current_user" }
    | {
        readonly kind: "participants";
        readonly identifiers: readonly {
          readonly issuer: string;
          readonly subject: string;
        }[];
      };
  readonly directRootSelectionToken?: string;
  readonly activation?: { readonly kind: "none" } | { readonly kind: "text_tag"; readonly marker: string };
}

export function channelEventAttestationPayload(
  input: ChannelEventAttestationPayloadInput,
): Readonly<Record<string, unknown>> {
  return {
    connectionId: input.connectionId,
    eventId: input.eventId,
    providerEventId: input.providerEventId,
    providerRowId: input.providerRowId,
    providerConversationId: input.providerConversationId,
    bindingId: input.bindingId,
    bindingHandle: input.bindingHandle,
    bindingRevision: input.bindingRevision,
    senderIssuer: input.senderIssuer,
    senderSubject: input.senderSubject,
    senderOrigin: input.senderOrigin ?? "participant",
    providerService: input.providerService,
    ...(input.messagesCapabilityVersion === undefined
      ? {}
      : {
          messagesCapabilityVersion: input.messagesCapabilityVersion,
        }),
    destinationIdentifier: input.destinationIdentifier,
    ...(input.observedAccountId === undefined
      ? {}
      : {
          observedAccountId: input.observedAccountId,
        }),
    ...(input.observedAccountLogin === undefined
      ? {}
      : {
          observedAccountLogin: input.observedAccountLogin,
        }),
    ...(input.senderEvidence === undefined
      ? {}
      : {
          senderEvidence: input.senderEvidence,
        }),
    ...(input.conversationKind === undefined
      ? {}
      : {
          conversationKind: input.conversationKind,
        }),
    ...(input.conversationLabel === undefined
      ? {}
      : {
          conversationLabel: input.conversationLabel,
        }),
    ...(input.participantIdentifiers === undefined
      ? {}
      : {
          participantIdentifiers: input.participantIdentifiers,
        }),
    messageSizeBytes: input.messageSizeBytes,
    contentDigest: input.contentDigest,
    audience: input.audience ?? { kind: "current_user" },
    ...(input.directRootSelectionToken === undefined
      ? {}
      : {
          directRootSelectionToken: input.directRootSelectionToken,
        }),
    ...(input.activation === undefined ? {} : { activation: input.activation }),
  };
}

export interface ChannelHostKeyRotation {
  readonly hostId: string;
  readonly currentKeyRevision: number;
  readonly newPublicKey: string;
  readonly nonce: string;
}

export function canonicalChannelHostKeyRotation(input: ChannelHostKeyRotation): string {
  return JSON.stringify(
    canonical({
      domain: "studio-four.channel-host-key-rotation.v1",
      ...input,
    }),
  );
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value;
  throw new Error("channel_host_attestation_invalid");
}
