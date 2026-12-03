/**
 * What a person copies from Connections to hand to an AI app (web and iOS say
 * the same): connect this Studio as a plugin, the hosted MCP server, signed in
 * as them. The app follows the guide; nobody pastes a token.
 */
export function pluginSetupInstructions(origin = "https://pronto.ooo"): string {
  const base = new URL(origin).origin;
  return [
    "Set up Zo Feed for me as a plugin in this app, so you can read and write in my Studio as me.",
    `Follow ${base}/s4-setup.md: connect the remote MCP server ${base}/mcp (Streamable HTTP), as a custom connector or MCP server. I'll sign in with my Zo Feed account in the browser; don't ask me for a token.`,
    "When it's connected, call studio_bootstrap and tell me which Studio you're in.",
  ].join("\n\n");
}

/**
 * What Connections says about the plugin (ADR 0059), the same on web and iOS:
 * an app connected here acts as you; an agent with its own identity is a Contact.
 */
export const PLUGIN_SECTION_COPY =
  "Connect ChatGPT, Claude, Claude Code, Codex and other AI apps to use your Studio as you, with your access. What they write shows as yours “via” the app. They aren’t Contacts: to add an agent with its own identity, use Add contact → Agent.";

/** How each app adds the plugin, shown on Connections. */
export function pluginSetupSteps(
  origin = "https://pronto.ooo",
): readonly { readonly app: string; readonly how: string }[] {
  const mcp = `${new URL(origin).origin}/mcp`;
  return [
    { app: "ChatGPT and Claude", how: `Add a custom connector with ${mcp}, then sign in.` },
    { app: "Claude Code", how: `claude mcp add --transport http --scope user pronto ${mcp}` },
    { app: "Codex", how: `codex mcp add pronto --url ${mcp}` },
    {
      app: "Zo workspace",
      how: `Ask your main Zo agent to follow ${new URL(origin).origin}/agent-setup.md#zo-plugin. Sign in as yourself and choose which Zo Agents can use Zo Feed.`,
    },
  ];
}
