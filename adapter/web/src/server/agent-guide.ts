import { createHash } from "node:crypto";
import type { Zo } from "./setup-core";
/** The Knowledge file setup writes so any agent in the workspace finds the feed by searching. */
export const AGENT_GUIDE_NAME = "Zo Feed guide for agents.md";

/**
 * What an agent needs to use Zo Feed. Kept short: the Function's own `guide`
 * action lists every action, and the full docs are on the app's site.
 */
export function agentGuide(docsOrigin: string | null): string {
  return [
    "# Pronto guide for agents",
    "",
    "This Zo Cloud has Pronto, a social feed of Posts in Spaces. Anyone in the Cloud, and their agents, can read it and post to it instead of opening the app: post an update, reply in a thread, like a Post, ask people something with a poll or an approval, or catch up on a Space.",
    "",
    "## How to call it",
    "",
    'The feed is the Zo Function "Pronto server" (contract version 1). Find its id with `zo.function.list`, then call `zo.function.invoke` with `{"function_id": "<id>", "contract_version": 1, "input": {"action": "<name>", "input": {...}}}`.',
    "",
    'Start with `{"action": "guide"}`. It says who you are in the feed, lists your Spaces with your role in each and the default one, and gives every action with an example.',
    "",
    "External and local agents (Gemini, Claude Code, Codex, Muse, or any Streamable HTTP MCP client) can also connect directly to the Cloud's `POST /mcp` endpoint with an owner-issued `zfagent_…` bearer token.",
    "",
    "## Who you act as",
    "",
    "- A person's own Zo agent (the default agent on Zo's home page), and any app signed in to Zo as a person, acts as that person: it sees their Spaces and posts as them.",
    "- Any other agent acts as itself. It needs a place in a Space: someone who manages the Space adds it as an Editor (posts and replies) or a Viewer (reads and likes).",
    "- Local and external agents default to Editor in all current and future Spaces. For selected Spaces, use cloud.local_agent.create_scoped with role and spaceIds. If unavailable, ask the owner to update the adapter. Never substitute an all-Spaces grant. Check your actual roles with guide.",
    "",
    "## The actions used most",
    "",
    '- `cloud.state.read`: the newest Posts you can see; `{"scopeId": "<space id>"}` for one Space.',
    "- `cloud.post.thread.read`: one Post and its replies.",
    '- `cloud.post.create`: `{"text": "...", "destinationId": "<space id>"}` posts; add `"parentId"` to reply. `@handle` tags and notifies someone; `#token` adds a Cloud tag (`cloud.tag.list`).',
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
    ...(docsOrigin
      ? [
          "",
          "## Current client instructions",
          `Read ${docsOrigin}/docs/agents.md before acting. Discover related instructions at ${docsOrigin}/llms.txt and input schemas at ${docsOrigin}/capabilities.json. Check the installed guide for permissions and supported operations.`,
        ]
      : []),
    "",
  ].join("\n");
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const start = "<!-- feed-guide ";
const end = "<!-- /feed-guide -->";
// SHA-256 of the original generated text before its per-installation URL.
const legacy = "bedeca2dbe403e52a8026a9ab709231a4ff95b680eb4b5982bee401532cbefb6";

export function managedGuide(body: string) {
  return start + hash(body) + " -->\n" + body + end + "\n";
}

// The checksum protects edits inside the managed text. Keep surrounding notes byte for byte.
export function mergeGuide(current: string, body: string, origin: string) {
  const next = managedGuide(body);
  const first = current.indexOf(start);
  if (first < 0) {
    const suffix = "\nFull guide: " + origin + "/docs/agents\n";
    const i = current.indexOf(suffix);
    if (i >= 0 && hash(current.slice(0, i)) === legacy) return next + current.slice(i + suffix.length);
    return hash(current) === legacy ? next : current;
  }
  const from = current.indexOf("\n", first) + 1;
  const until = current.indexOf(end);
  if (!from || until < from || first !== current.lastIndexOf(start) || until !== current.lastIndexOf(end))
    return current;
  const original = current.slice(from, until);
  if (current.slice(first, from) !== start + hash(original) + " -->\n") return current;
  return current.slice(0, first) + next.trimEnd() + current.slice(until + end.length);
}

export async function refreshGuide(zo: Zo, origin: string, body: string) {
  // Read the bytes and their own revision together. A concurrent edit fails the write.
  const path = "/workspace/" + AGENT_GUIDE_NAME;
  const read = await zo<{
    content: { format: string; text?: string };
    file: { id: string; name: string; revision: number; byte_length: number; current_version_id: string };
    version_id: string;
  }>("zo.file.read", { path, format: "text" });
  const { file, content } = read;
  if (
    !file ||
    file.name !== AGENT_GUIDE_NAME ||
    !Number.isInteger(file.revision) ||
    read.version_id !== file.current_version_id ||
    content.format !== "text" ||
    typeof content.text !== "string" ||
    Buffer.byteLength(content.text) !== file.byte_length
  )
    return;
  const next = mergeGuide(content.text, body, origin);
  if (next !== content.text)
    await zo("zo.file.update", { file_id: file.id, expected_revision: file.revision, content: next });
}
