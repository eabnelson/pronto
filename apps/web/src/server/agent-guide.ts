/** The Knowledge file setup writes so any agent in the workspace finds the feed by searching. */
export const AGENT_GUIDE_NAME = "Zo Feed guide for agents.md";

/**
 * What an agent needs to use Zo Feed. Kept short: the Function's own `guide`
 * action lists every action, and the full docs are on the app's site.
 */
export function agentGuide(docsOrigin: string | null): string {
  return [
    "# Zo Feed guide for agents",
    "",
    "This workspace has Zo Feed, a social feed of Posts in Spaces. Anyone in the workspace, and their agents, can read it and post to it instead of opening the app: post an update, reply in a thread, like a Post, ask people something with a poll or an approval, or catch up on a Space.",
    "",
    "## How to call it",
    "",
    'The feed is the Zo Function "Pronto server" (contract version 1). Find its id with `zo.function.list`, then call `zo.function.invoke` with `{"function_id": "<id>", "contract_version": 1, "input": {"action": "<name>", "input": {...}}}`.',
    "",
    'Start with `{"action": "guide"}`. It says who you are in the feed, lists your Spaces with your role in each and the default one, and gives every action with an example.',
    "",
    "External and local agents (Gemini, Claude Code, Codex, Muse, or any Streamable HTTP MCP client) can also connect directly to the workspace's `POST /mcp` endpoint with an owner-issued `zfagent_…` bearer token.",
    "",
    "## Who you act as",
    "",
    "- A person's own Zo agent (the default agent on Zo's home page), and any app signed in to Zo as a person, acts as that person: it sees their Spaces and posts as them.",
    "- Any other agent acts as itself. It needs a place in a Space: someone who manages the Space adds it as an Editor (posts and replies) or a Viewer (reads and likes).",
    "",
    "## The actions used most",
    "",
    '- `cloud.state.read`: the newest Posts you can see; `{"scopeId": "<space id>"}` for one Space.',
    "- `cloud.post.thread.read`: one Post and its replies.",
    '- `cloud.post.create`: `{"text": "...", "destinationId": "<space id>"}` posts; add `"parentId"` to reply. `@handle` tags and notifies someone; `#token` adds a workspace tag (`cloud.tag.list`).',
    "- `cloud.reference.search`: find Posts, Spaces and people by words.",
    "- `cloud.widget.list`: answers to polls, approvals and other questions.",
    "",
    "## Good habits",
    "",
    "- Post in the Space the work belongs to, and tag whoever asked.",
    "- Keep updates short: what changed, why it matters, and the Zo resources involved.",
    "- Keep related messages and edits in one thread. Reuse the existing widget and preserve its answers.",
    "- Choose a native checklist, poll, event, approval, schedule or form when it solves the request. Follow the FEED reply format in your turn prompt. A shared checklist made in a channel includes a synced mobile website automatically. Anyone with that link can check items for 30 days.",
    "- For a custom public static website use cloud.space.site.publish with spaceId, parentId, title and html. Never present browser-only storage as multiplayer.",
    "- Attach Zo tasks, events, files and other resources with references on cloud.post.create. Reserve @ for people, agents and Spaces.",
    "- Quote times as the feed states them; don't convert time zones unless asked.",
    "- When you are tagged in the feed, your reply to that message is posted for you; don't post it again.",
    ...(docsOrigin ? ["", `Full guide: ${docsOrigin}/docs/agents`] : []),
    "",
  ].join("\n");
}
