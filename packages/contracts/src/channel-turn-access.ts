/**
 * What a channel's runtimes on a Mac may do (ADR 0079). Every setup that
 * attaches Codex or Claude Code to a channel (iMessage, WhatsApp, Slack)
 * returns this as `runtimeAccess`, and the Owner must see `disclosure`.
 */
export const CHANNEL_RUNTIME_ACCESS = {
  mode: "full-host",
  disclosure:
    "This channel's agent runs on this Mac with full access to it: your files, apps, browser sessions, accounts and installed tools. Everyone who can message this channel, including anyone added to a connected group, can ask it to use them. Zo Feed permissions limit Studio data, not what the agent can do on this computer.",
} as const;

export type ChannelRuntimeAccess = typeof CHANNEL_RUNTIME_ACCESS;
