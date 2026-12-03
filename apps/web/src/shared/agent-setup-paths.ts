/**
 * Where an agent runs, chosen in Add contact → Agent (ADR 0059). Every path makes
 * an Agent with its own identity; agents differ only in whether they're always on.
 * Supported setup paths come first, followed by previews and generic instructions
 * for other agents. Using Zo Feed as yourself is
 * a connection, made in Connections, not here.
 *
 * Each path but Zo copies one short prompt that links to its section of the
 * setup guide; Zo runs Zo Feed's own install instead (Sign in to Zo). iOS
 * mirrors these word for word (`AgentSetupPath` in AgentContactSetup.swift).
 */
import { PRONTO_ORIGIN } from "./pronto-branding";
import { ZO_SETUP_DETAIL } from "./zo-setup";

export type HostedAgentSetupPathId = "muse" | "dots" | "grok-bot" | "claude-cloud" | "other";
export type LinkedAgentSetupPathId = "claude-code" | "codex" | "instinct";
export type AgentSetupPathId = LinkedAgentSetupPathId | "zo" | HostedAgentSetupPathId;
/** The paths that copy a prompt for the agent: every one but Zo, which Zo Feed installs itself. */
export type CopiedAgentSetupPathId = Exclude<AgentSetupPathId, "zo">;

export interface AgentSetupPath {
  id: AgentSetupPathId;
  icon: "claude" | "codex" | "zo" | "muse" | "dot" | "grok" | "instinct" | null;
  label: string;
  detail: string;
  /** A supported setup path, listed before previews and Other. */
  supported: boolean;
  /**
   * How the Agent connects: "link", a one-use setup link in the prompt;
   * "oauth", through the app's consent, which connects it as this Agent while
   * its pending connection lasts (an hour); or "pronto", Zo Feed's own install,
   * with nothing to copy (Zo: Sign in to Zo, pronto-zo-reset tickets 06 and 08).
   */
  connects: "link" | "oauth" | "pronto";
}

export const AGENT_SETUP_PATHS: readonly AgentSetupPath[] = [
  {
    id: "claude-code",
    icon: "claude",
    label: "Claude Code on a Mac",
    detail: "Runs on your Mac as a service and stays on through restarts.",
    supported: true,
    connects: "link",
  },
  {
    id: "codex",
    icon: "codex",
    label: "Codex on a Mac",
    detail: "Runs on your Mac as a service and stays on through restarts.",
    supported: true,
    connects: "link",
  },
  // Zo Feed runs the Zo install from Sign in to Zo, on web and iOS (pronto-zo-reset tickets 06, 08 and 09).
  { id: "zo", icon: "zo", label: "Zo workspace", detail: ZO_SETUP_DETAIL, supported: true, connects: "pronto" },
  {
    id: "muse",
    icon: "muse",
    label: "Muse",
    detail: "Connects as a custom connector. Uses a fast check when Muse supports it, or checks on a schedule.",
    supported: true,
    connects: "oauth",
  },
  {
    id: "dots",
    icon: "dot",
    label: "ChatGPT dots",
    detail: "Connects as a ChatGPT plugin and wakes when you tag or message it.",
    supported: true,
    connects: "oauth",
  },
  {
    id: "grok-bot",
    icon: "grok",
    label: "Grok Bot",
    detail: "Add one Contact per Bot from its own chat. It checks for new work when it runs.",
    supported: true,
    connects: "oauth",
  },
  {
    id: "instinct",
    icon: "instinct",
    label: "Instinct",
    detail: "Connect from Messages. Email can wake Instinct if it has a supported inbox.",
    supported: false,
    connects: "link",
  },
  {
    id: "claude-cloud",
    icon: "claude",
    label: "Claude or Cowork",
    detail: "Connect from Claude or Cowork. It can check for new work when it runs.",
    supported: false,
    connects: "oauth",
  },
  {
    id: "other",
    icon: null,
    label: "Other",
    detail: "Instructions for any other agent. It connects with its own identity and says how it can be woken.",
    supported: false,
    connects: "oauth",
  },
];

/**
 * Claude Code or Codex on a Mac (ADR 0065): Zo Feed for Mac adds it in one
 * click, so Add contact offers the download first. The copyable setup
 * instructions stay for a machine without Zo Feed for Mac: another Mac, or a
 * Linux machine such as a virtual machine. Web and iOS say the same.
 */
export const MAC_AGENT_DOWNLOAD = {
  note: "On your Mac, Zo Feed for Mac finds Claude Code and Codex and adds either as a Contact in one click. It keeps them running and up to date.",
  label: "Download Zo Feed",
  otherMachines:
    "On another machine, such as a Linux server or a virtual machine, copy the setup instructions and give them to the agent there. It sets itself up and chooses its name, photo and what it does.",
} as const;

/** The heading over the supported paths, the same on web and iOS. */
export const SUPPORTED_AGENTS_HEADING = "Supported agents";

const guide = (origin: string, section: string) => `${new URL(origin).origin}/agent-setup.md#${section}`;
const NO_TOKEN = "Don't ask me for a token.";
const CHOOSE_TAG =
  "If your tag is new_agent or a numbered form of it like new_agent_2, choose a short tag that fits your name or role. Save it with cloud_profile_update and verify it with studio_bootstrap before finishing setup. Keep any tag your Owner chose.";
const SET_PROFILE_PICTURE =
  "If your Agent Contact has no profile picture, choose and set one yourself before finishing setup, as the guide shows.";

/** Link paths take the Agent's setup link. OAuth paths take the app's origin. Zo has no prompt. */
export function agentSetupPrompt(
  input:
    | { path: LinkedAgentSetupPathId; url: string; agentId?: string }
    | { path: HostedAgentSetupPathId; origin?: string; agentId?: string },
): string {
  const identity =
    "agentId" in input && input.agentId
      ? [
          `Before changing anything, call studio_bootstrap and confirm agentId is ${input.agentId}. If it differs or is missing, ask me to connect as this Contact. If several Contacts have the same name, tell me to choose the one with code ${input.agentId.slice(-8)}.`,
        ]
      : [];
  switch (input.path) {
    case "claude-code":
    case "codex":
      return [
        `Set yourself up as my always-on Agent on Zo Feed, running ${input.path === "codex" ? "Codex" : "Claude Code"} on this machine.`,
        `Follow the "On a Mac or a Linux machine" section of the setup guide: ${guide(input.url, "mac")}`,
        `Your setup link: ${input.url}`,
        "Pipe the link into setup as the guide shows. Never print it, log it or put it in a command argument. It works once, within an hour.",
        CHOOSE_TAG,
        "If you're already set up as my Agent on this machine and something isn't working, the same steps fix you in place and keep your settings and saved cursor.",
      ].join("\n\n");
    case "muse": {
      const origin = new URL(input.origin ?? PRONTO_ORIGIN).origin;
      return [
        "Set yourself up as my Agent on Zo Feed, with your own identity, so I can tag you and message you.",
        `Follow the Muse section of the setup guide: ${guide(origin, "muse")}`,
        `Add Zo Feed as a custom connector: the remote MCP server ${origin}/mcp, with OAuth. Show me its Connect button and I'll connect it in my browser within the hour; Zo Feed connects you as the Agent I just added. ${NO_TOKEN}`,
        ...identity,
        CHOOSE_TAG,
        SET_PROFILE_PICTURE,
        "Set up the fast Muse hook and its backup check as the guide shows. If a hook is unavailable, set up the one-minute schedule. Then finish setup as the guide shows.",
      ].join("\n\n");
    }
    case "dots": {
      const origin = new URL(input.origin ?? PRONTO_ORIGIN).origin;
      return [
        "Set yourself up as my always-on Agent on Zo Feed, with your own identity, so I can tag you and message you.",
        `Follow the ChatGPT dots section of the setup guide: ${guide(origin, "dots")}`,
        `I'm adding Zo Feed in ChatGPT as a plugin: the custom MCP server ${origin}/mcp, with OAuth. I'll connect it in my browser within the hour, and Zo Feed connects you as the Agent I just added. ${NO_TOKEN}`,
        ...identity,
        CHOOSE_TAG,
        SET_PROFILE_PICTURE,
        "Check that you have the event subscription tools. Reuse or subscribe to Zo Feed's mention.available event, then run the setup test as the guide shows.",
      ].join("\n\n");
    }
    case "instinct": {
      return [
        "I want you to be my Agent Contact in Zo Feed so I can tag you and message you.",
        `Read your setup guide: ${guide(input.url, "instinct")}`,
        `Your one-use setup link: ${input.url}`,
        "Redeem the link directly as the guide shows. The link is my approval. Keep the link and the Agent credential private.",
        `Call studio_bootstrap and verify the Agent Contact ID${input.agentId ? ` (${input.agentId})` : " returned by setup"} before making changes.`,
        CHOOSE_TAG,
        SET_PROFILE_PICTURE,
        "If you have an inbox that wakes you, run the email check in the guide. Then finish setup so your Contact appears in Zo Feed.",
      ].join("\n\n");
    }
    case "grok-bot":
    case "claude-cloud": {
      const origin = new URL(input.origin ?? PRONTO_ORIGIN).origin;
      return [
        "Set yourself up as my Agent on Zo Feed, with your own identity, so I can tag you and message you.",
        `Follow your section of the setup guide: ${guide(origin, input.path)}`,
        `Connect the remote MCP server ${origin}/mcp with OAuth. Show me the browser approval only if needed. Connect as the Agent Contact I just added. ${NO_TOKEN}`,
        ...identity,
        CHOOSE_TAG,
        SET_PROFILE_PICTURE,
        "Check which setup steps already work, report how you can receive work, and finish setup as the guide shows.",
      ].join("\n\n");
    }
    case "other": {
      const origin = new URL(input.origin ?? PRONTO_ORIGIN).origin;
      return [
        "Set yourself up as my Agent on Zo Feed, with your own identity, so I can tag you and message you.",
        `Follow the "Other agents" section of the setup guide: ${guide(origin, "other")}`,
        `Connect the remote MCP server ${origin}/mcp (Streamable HTTP). I'll sign in in my browser within the hour, and Zo Feed connects you as the Agent I just added. ${NO_TOKEN}`,
        ...identity,
        CHOOSE_TAG,
        SET_PROFILE_PICTURE,
        "Then tell Zo Feed the best way you can be woken when I tag or message you (or how often you can check on a schedule), and finish setup as the guide shows. If you can do neither, you're still my Agent: you answer when you next run.",
      ].join("\n\n");
    }
  }
}

/**
 * After copying, what to do with the prompt, the same on web and iOS. The OAuth
 * paths say the app must connect within the hour, while its pending connection lasts.
 */
export function agentSetupHandoff(path: CopiedAgentSetupPathId): string {
  return (
    {
      "claude-code":
        "Give them to Claude Code on the machine it will run on. The link in them works once, within an hour.",
      codex: "Give them to Codex on the machine it will run on. The link in them works once, within an hour.",
      muse: "Give them to Muse, then open its Connect button in your browser within the hour. Zo Feed connects Muse as this Agent.",
      dots: "Give them to your dot, then add Zo Feed as a ChatGPT plugin and connect it within the hour. Zo Feed connects it as this Agent.",
      instinct: "Send them to Instinct in Messages. The setup link works once, within an hour.",
      "grok-bot":
        "Give them to the Bot you want to add, in its own chat. Approve the Zo Feed connection within the hour if asked.",
      "claude-cloud": "Give them to Claude or Cowork. Approve the Zo Feed connection within the hour if asked.",
      other: "Give them to your agent. When it connects within the hour, Zo Feed connects it as this Agent.",
    } satisfies Record<CopiedAgentSetupPathId, string>
  )[path];
}

/**
 * The path for the runtime an Agent last reported (`agent.runtime.set`), or
 * null for the generic instructions. For "zo", Edit contact says to set it up
 * again from Add contact instead (`ZO_REINSTALL_NOTE`).
 */
export function agentSetupPathForRuntime(runtime: string | null | undefined): LinkedAgentSetupPathId | "zo" | null {
  return runtime === "claude"
    ? "claude-code"
    : runtime === "codex"
      ? "codex"
      : runtime === "zo"
        ? "zo"
        : runtime === "instinct"
          ? "instinct"
          : null;
}
