/**
 * A channel's status in Connections, in the same words on web, iOS and Zo Feed
 * for Mac. `apps/ios/scripts/generate-status-words.ts` writes them into the
 * shared Swift package (`ChannelStatusLabel.swift` in ProntoKit), and
 * `check:ios` fails when the Swift copy drifts.
 */
export const CHANNEL_STATUS_LABELS = {
  /** On and answering: the word that pairs with "Not on yet" and Turn On. */
  active: "On",
  needsAttention: "Needs attention",
  /** Paused on its Device by its Owner (ADR 0065): it stops answering there until it is started again. */
  paused: "Paused",
} as const;

/** A channel connection's status ("active", or anything else) as Connections shows it. */
export function channelStatusLabel(status: string): string {
  return status === "active" ? CHANNEL_STATUS_LABELS.active : CHANNEL_STATUS_LABELS.needsAttention;
}
