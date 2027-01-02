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
// Bounded single-flight coalescing; every request carries a hard timeout and clears in finally.
const pending = new Map<string, Promise<string[]>>();

export function cachedAgents(personId: string, workspaceId: string): string[] | undefined {
  const last = kept.get(JSON.stringify([workspaceId, personId]));
  return last && Date.now() - last.at < KEPT_MS ? last.ids : undefined;
}

async function ask(accessToken: string, workspaceId: string): Promise<string[]> {
  const signal = AbortSignal.timeout(10_000);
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
      signal,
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
  const cached = cachedAgents(personId, workspaceId);
  if (cached) return cached;
  const key = JSON.stringify([workspaceId, personId]);
  const active = pending.get(key);
  if (active) return active;
  const request = ask(accessToken, workspaceId)
    .then((ids) => {
      kept.set(key, { at: Date.now(), ids });
      return ids;
    })
    .catch((error) => {
      console.error("agents not listed", error instanceof ZoError ? `${error.status} ${error.code}` : "failed");
      return kept.get(key)?.ids ?? [];
    })
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
