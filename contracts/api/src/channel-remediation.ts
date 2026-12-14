export const CHANNEL_REMEDIATIONS = {
  grant_full_disk_access: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "Grant Full Disk Access to Zo Feed in System Settings. A denial seen while running doctor from another copy of the helper is attributed to that copy, not to the host.",
  },
  sign_in_messages: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Sign in to Messages on this Mac.",
  },
  sign_in_provider: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Sign in to one available agent runtime (Codex or Claude).",
  },
  owner_authorized_send_test: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Run the owner-authorized iMessage send test.",
  },
  owner_authorized_file_send_test: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Run the owner-authorized iMessage file-send test.",
  },
  select_account_role: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Choose whether this Messages account is personal or dedicated.",
  },
  expand_consent: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Review and approve the requested channel consent expansion.",
  },
  review_ambiguous_send: {
    actor: "owner",
    automaticAction: undefined,
    instruction: "Review the parked ambiguous iMessage delivery before continuing.",
  },
  restart_bridge: {
    actor: "host",
    automaticAction: "restart_launch_agent",
    instruction: "Restart the Zo Feed iMessage host.",
  },
  restart_launch_agent: {
    actor: "host",
    automaticAction: "restart_launch_agent",
    instruction: "Restart the Zo Feed iMessage host.",
  },
  install_qualified_bridge: {
    actor: "setup",
    automaticAction: undefined,
    instruction: "Install the qualified iMessage bridge by rerunning setup.",
  },
  upgrade_bridge: {
    actor: "setup",
    automaticAction: undefined,
    instruction: "Upgrade the managed iMessage bridge by rerunning setup.",
  },
  rerun_setup: {
    actor: "setup",
    automaticAction: undefined,
    instruction: "Rerun iMessage setup.",
  },
  reinstall_signed_host_executable: {
    actor: "setup",
    automaticAction: undefined,
    instruction:
      "Reinstall Zo Feed from pronto.ooo so its helper is signed again; an unsigned or differently signed copy loses Full Disk Access at every update.",
  },
  repair_messages_database: {
    actor: "setup",
    automaticAction: undefined,
    instruction: "Repair Messages access, then rerun setup.",
  },
  refresh_host_auth: {
    actor: "setup",
    automaticAction: undefined,
    instruction: "Refresh the channel host authentication.",
  },
  rerun_qualification: {
    actor: "host",
    automaticAction: undefined,
    instruction: "Rerun channel host qualification.",
  },
  check_for_updates: {
    actor: "host",
    automaticAction: undefined,
    instruction: "Check the channel host for signed updates.",
  },
  enable_studio_connection: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "Enable this device for a Studio and choose its @tag: ask your agent to invoke " +
      '`channel.settings.update` through the Zo Feed plugin with scope "studio_binding".',
  },
  review_binding_handle: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "Confirm this device's @tag through channel.settings.update " +
      '(scope "studio_binding", handle "@<tag>") so the binding is owner-reviewed.',
  },
  set_binding_rollout_live: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "Set this device's binding rollout to live through channel.settings.update " +
      '(scope "studio_binding", rollout { mode: "live" }).',
  },
  release_route_from_other_device: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "Another connected Mac holds this conversation route. Retire that device " +
      '(channel.settings.update status "retired") or message from a route this Mac owns.',
  },
  unlock_login_keychain: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "This process cannot read the login Keychain. Run from a logged-in macOS session with its Keychain unlocked, " +
      "or run `security unlock-keychain ~/Library/Keychains/login.keychain-db` interactively " +
      "and retry in the same SSH session. Restore Keychain access before signing in again " +
      "or replacing credentials. An SSH denial alone does not prove the background host has lost access.",
  },
  repair_host_credential_storage: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "The saved host credential is incomplete or malformed, not merely locked. " +
      "Preserve the existing Keychain items and Host Identity for storage recovery. " +
      "Do not delete credentials, re-enroll the device, or keep unlocking the Keychain. " +
      "Ask the maintainer to restore a verified complete credential for this same Host Identity.",
  },
  retry_host_credential_storage: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "Credential storage is busy or unavailable. Let the current renewal finish and retry doctor once. " +
      "If it persists, inspect the host log. Do not delete credentials or re-enroll; this is not evidence of an expired sign-in.",
  },
  inspect_stalled_turn: {
    actor: "owner",
    automaticAction: undefined,
    instruction:
      "A received request has not reached agent execution within its preparation deadline. " +
      "Inspect the channel_turn_preparation stage and channel_preparation_timeout in the host log. " +
      "Keep the journal and delivery fences intact; do not reset or replay ambiguous sends. " +
      "Install the current signed host update if this host predates bounded preparation.",
  },
} as const;

export type ChannelRemediationCode = keyof typeof CHANNEL_REMEDIATIONS;

export function channelRemediationDefinition(value: string | undefined) {
  return value !== undefined && value in CHANNEL_REMEDIATIONS
    ? CHANNEL_REMEDIATIONS[value as ChannelRemediationCode]
    : undefined;
}
