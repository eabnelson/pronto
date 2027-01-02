/**
 * Hints to open apps that something in a workspace changed, so they read
 * again at once instead of waiting for their next check. A hint says only
 * that: what changed is read through the usual actions, as the person.
 *
 * The hub lives in this process. It hears every change made through this
 * copy of the app at once. For the rest (an agent posting by itself, or a
 * person reached through another copy of this app) it watches the workspace
 * server's change count while anyone here is listening, and passes a hint on
 * when the count moves.
 */
export type LiveHint = { type: "feed" | "typing" };
type Listener = (hint: LiveHint) => void;

const globals = globalThis as { zoFeedLive?: Map<string, Set<Listener>> };
const hub = (globals.zoFeedLive ??= new Map());

export function publish(workspaceId: string, hint: LiveHint = { type: "feed" }): void {
  const active = watched.get(workspaceId);
  if (active) active.delay = WATCH_MS;
  for (const listener of [...(hub.get(workspaceId) ?? [])]) {
    try {
      listener(hint);
    } catch {
      // One closed stream must not keep the others from hearing.
    }
  }
}

/** Hears a workspace's hints until the returned stop is called. */
export function subscribe(workspaceId: string, listener: Listener): () => void {
  const listeners = hub.get(workspaceId) ?? new Set<Listener>();
  hub.set(workspaceId, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) hub.delete(workspaceId);
  };
}

/** How often a watched workspace's change count is read while someone here is listening. */
export const WATCH_MS = 2_000;
const IDLE_MS = 8_000;

type Watch = {
  host: string;
  /** Sign-ins of people listening here, newest last: the count is read as one of them. */
  tokens: Map<symbol, string>;
  mark: string | null;
  delay: number;
  pending: AbortController | null;
  timer: ReturnType<typeof setTimeout> | null;
};
const watched = ((globals as { zoFeedWatch?: Map<string, Watch> }).zoFeedWatch ??= new Map());

/**
 * Watches a workspace's change count for as long as the returned stop is not
 * called, reading it as the person whose sign-in `idToken` is. Several
 * listeners share one watch; it stops when the last one goes.
 */
export function watch(workspaceId: string, host: string, idToken: string): () => void {
  const key = Symbol(workspaceId);
  let entry = watched.get(workspaceId);
  if (!entry || entry.host !== host) {
    if (entry?.timer) clearTimeout(entry.timer);
    entry?.pending?.abort();
    entry = { host, tokens: new Map(), mark: null, delay: WATCH_MS, pending: null, timer: null };
    watched.set(workspaceId, entry);
  }
  const current = entry;
  current.tokens.set(key, idToken);
  const tick = async () => {
    current.timer = null;
    const token = [...current.tokens.values()].at(-1);
    if (!token || watched.get(workspaceId) !== current) return;
    const pending = new AbortController();
    current.pending = pending;
    let live = false;
    try {
      const after = current.mark === null ? "" : `?after=${encodeURIComponent(current.mark)}`;
      const response = await fetch(`https://${current.host}/changes${after}`, {
        headers: { authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.any([pending.signal, AbortSignal.timeout(10_000)]),
      });
      if (response.status === 401) {
        // That sign-in has ended; its stream will be opened again with a fresh one.
        for (const [id, value] of current.tokens) if (value === token) current.tokens.delete(id);
      } else if (response.ok) {
        const { mark, live: supported } = (await response.json()) as { mark?: unknown; live?: unknown };
        if (typeof mark === "string" && !pending.signal.aborted) {
          live = supported === true;
          // Reconcile the first mark too. It can include a remote write
          // between opening the stream and receiving the initial cursor.
          if (mark !== current.mark) {
            const typingOnly = mark.includes(":") && current.mark?.split(":")[0] === mark.split(":")[0];
            publish(workspaceId, { type: typingOnly ? "typing" : "feed" });
          } else current.delay = Math.min(IDLE_MS, current.delay + WATCH_MS);
          current.mark = mark;
        }
      }
    } catch {
      // A slow or missing answer is tried again on the next tick.
    }
    current.pending = null;
    // Older servers and saturated instances return immediately. Keep adaptive polling for them.
    if (current.tokens.size && watched.get(workspaceId) === current)
      current.timer = setTimeout(tick, live ? 100 : current.delay);
  };
  if (!current.timer && !current.pending) void tick();
  return () => {
    current.tokens.delete(key);
    if (current.tokens.size === 0) {
      if (current.timer) clearTimeout(current.timer);
      current.pending?.abort();
      current.timer = null;
      if (watched.get(workspaceId) === current) watched.delete(workspaceId);
    }
  };
}

/** Reads change nothing, so they send no hint. The same test the workspace's server uses for a read. */
const READ = /\.(read|list|search|get|bootstrap|people|suggest_space|target|grants)$/;
/** Whether an action changes what others see. Drafts, uploads, push devices, and read cursors are private. */
export const changes = (actionId: unknown): boolean =>
  typeof actionId === "string" &&
  !READ.test(actionId) &&
  !/^((studio|cloud)\.(draft|feed|push|seen)|artifact\.upload)\./.test(actionId);
