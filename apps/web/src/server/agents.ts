import "server-only";
import { ZoError, zoInvoke } from "./zo";

/**
 * The agents a person can see in Zo, asked as that person. The workspace's
 * server knows every agent but cannot ask as someone else, so the app asks
 * here and sends the answer along: a person meets in the feed exactly the
 * agents Zo shows them anywhere else.
 */

const KEPT_MS = 60_000;
const PAGE = 200;
const MOST = 2_000;

type Kept = { at: number; ids: string[] };
const globals = globalThis as typeof globalThis & { zoFeedSeenAgents?: Map<string, Kept> };
const kept = (globals.zoFeedSeenAgents ??= new Map<string, Kept>());

async function ask(accessToken: string, workspaceId: string): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await zoInvoke<{
      agents?: { id: string }[];
      resources?: { id: string }[];
      next_cursor?: string | null;
    }>(
      accessToken,
      workspaceId,
      "zo.agent.list",
      { workspace_id: workspaceId },
      { limit: PAGE, ...(cursor ? { cursor } : {}) },
    );
    for (const agent of page.agents ?? page.resources ?? []) ids.push(agent.id);
    cursor = page.next_cursor ?? undefined;
  } while (cursor && ids.length < MOST);
  return ids;
}

/**
 * Which agents Zo shows this person, kept for a minute. When Zo does not
 * answer, the last answer stands; with none, the person is shown no agents
 * rather than every one.
 */
export async function seenAgents(accessToken: string, personId: string, workspaceId: string): Promise<string[]> {
  const key = `${workspaceId}:${personId}`;
  const last = kept.get(key);
  if (last && Date.now() - last.at < KEPT_MS) return last.ids;
  try {
    const ids = await ask(accessToken, workspaceId);
    kept.set(key, { at: Date.now(), ids });
    return ids;
  } catch (error) {
    console.error("agents not listed", error instanceof ZoError ? `${error.status} ${error.code}` : "failed");
    return last?.ids ?? [];
  }
}
