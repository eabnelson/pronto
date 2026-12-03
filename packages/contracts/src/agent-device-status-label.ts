/**
 * What a Device says about an Agent it runs, in the same words on web, iOS and
 * Zo Feed for Mac (ADR 0065). These are the states only the Device knows; while
 * the Agent is connected its status is `cloudAgentStatusLabel`, as everywhere
 * else. `apps/ios/scripts/generate-status-words.ts` writes them into the
 * shared Swift package (`AgentDeviceStatusLabel.swift` in ProntoKit), and
 * `check:ios` fails when the Swift copy drifts.
 */
export const AGENT_DEVICE_STATUS_LABELS = {
  /** Connected to its listener: what `cloudAgentStatusLabel` says of a connected listener. */
  running: "Always on",
  starting: "Starting…",
  /** The run in progress finishes, then it starts again with its new settings. */
  restarting: "Restarting after this run",
  /** Stopped by its Owner until they start it again. */
  paused: "Paused",
  /** Its Agent Credential was revoked or replaced. */
  accessRemoved: "Access removed",
  cliMissing: "CLI not found",
  cliSignedOut: "CLI signed out",
  needsAttention: "Needs attention",
} as const;

export type AgentDeviceStatus = keyof typeof AGENT_DEVICE_STATUS_LABELS;

/**
 * The status for an Agent's lifecycle state on its Device
 * (`packages/agent-delivery/src/lifecycle.mjs`) and why it is there.
 */
export function agentDeviceStatus(state: string, reason?: string | null): AgentDeviceStatus {
  switch (state) {
    case "running":
      return "running";
    case "starting":
      return "starting";
    case "draining":
      return "restarting";
    case "stopped":
      return "paused";
    case "revoked":
      return "accessRemoved";
    default:
      return reason === "runtime_command_missing" ? "cliMissing" : "needsAttention";
  }
}
