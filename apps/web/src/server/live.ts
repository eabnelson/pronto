import "server-only";

/**
 * Hints to open apps that something in a workspace changed, so they read
 * again at once instead of waiting for their next check. A hint says only
 * that: what changed is read through the usual actions, as the person.
 *
 * The hub lives in this process. It hears every change made through this
 * app; a change made straight on the workspace's server (an agent posting by
 * itself) or through another copy of this app is not heard here, and the
 * apps' slower checks pick those up.
 */
export type LiveHint = { type: "feed" };
type Listener = (hint: LiveHint) => void;

const globals = globalThis as { zoFeedLive?: Map<string, Set<Listener>> };
const hub = (globals.zoFeedLive ??= new Map());

export function publish(workspaceId: string, hint: LiveHint = { type: "feed" }): void {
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

/** Reads change nothing, so they send no hint. The same test the workspace's server uses for a read. */
const READ = /\.(read|list|search|get|bootstrap|people|suggest_space|target|grants)$/;
/** Whether an action changes what others see. A draft and an upload are their author's alone until posted. */
export const changes = (actionId: unknown): boolean =>
  typeof actionId === "string" &&
  !READ.test(actionId) &&
  !/^((studio|cloud)\.(draft|feed)|artifact\.upload)\./.test(actionId);
