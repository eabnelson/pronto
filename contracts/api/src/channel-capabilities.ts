import { z } from "zod";

export const CHANNEL_CAPABILITY_IDS = [
  "textDelivery",
  "history",
  "attachments",
  "deliveryReceipts",
  "cursor",
  "roster",
  "edits",
  "deletes",
  "reactions",
  "structuredActivation",
] as const;

export type ChannelCapabilityId = (typeof CHANNEL_CAPABILITY_IDS)[number];
export type ChannelCapabilityState = "available" | "unavailable";
export type ChannelCapabilitySet = Readonly<Partial<Record<ChannelCapabilityId, ChannelCapabilityState>>>;

export const channelCapabilityIdSchema = z.enum(CHANNEL_CAPABILITY_IDS);
const capabilityStateSchema = z.enum(["available", "unavailable"]);
export const channelCapabilitySetSchema = z.partialRecord(channelCapabilityIdSchema, capabilityStateSchema.optional());

export const channelProviderPolicyExtensionSchema = z
  .object({
    provider: z.string().min(1).max(160),
    evidenceSchemaVersion: z.number().int().positive(),
    assurance: z.enum(["remote_alias_only", "verified_sender", "local_account_observation"]),
    capabilityNarrowing: channelCapabilitySetSchema,
  })
  .strict();

export type ChannelProviderPolicyExtension = z.infer<typeof channelProviderPolicyExtensionSchema>;

export type ChannelIdentityAssurance = ChannelProviderPolicyExtension["assurance"];

const ASSURANCE_RANK: Readonly<Record<ChannelIdentityAssurance, number>> = {
  remote_alias_only: 0,
  verified_sender: 1,
  local_account_observation: 2,
};

export function assertProviderAssuranceNarrowing(
  maximum: ChannelIdentityAssurance,
  proposed: ChannelIdentityAssurance,
): void {
  if (ASSURANCE_RANK[proposed] > ASSURANCE_RANK[maximum]) {
    throw new Error("provider_extension_broadened_assurance");
  }
}

/** Provider extensions can remove a capability but can never add authority. */
export function assertMonotonicCapabilityNarrowing(
  baseline: ChannelCapabilitySet,
  narrowed: ChannelCapabilitySet,
): void {
  for (const capability of CHANNEL_CAPABILITY_IDS) {
    if (baseline[capability] !== "available" && narrowed[capability] === "available")
      throw new Error("provider_extension_broadened_capability");
  }
}

export function intersectChannelCapabilities(...sets: readonly ChannelCapabilitySet[]): ChannelCapabilitySet {
  const result: Partial<Record<ChannelCapabilityId, ChannelCapabilityState>> = {};
  for (const capability of CHANNEL_CAPABILITY_IDS) {
    result[capability] = sets.every((set) => set[capability] === "available") ? "available" : "unavailable";
  }
  return result;
}
