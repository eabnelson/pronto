"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ThreadPostEntry } from "@zo-feed/contracts";
import { threadHintId, useLiveHints } from "./live-hints";
import { pollBackoff, POLL_FAST_MS, startPolling } from "./poll-activity";
import { keepsContent } from "./read-failure";
import type { PageLoad } from "./ui/infinite-scroll";
export type ThreadPage = {
  post: ThreadPostEntry;
  parent?: ThreadPostEntry | null;
  ancestors?: ThreadPostEntry[];
  /** The conversation's first Post, when `replies` is the whole conversation. */
  root?: ThreadPostEntry | null;
  replies: ThreadPostEntry[];
  nextCursor: string | null;
};
/** The newest page also describes the focus and its ancestors, which can change between reads. */
function appendPage(previous: ThreadPage, next: ThreadPage): ThreadPage {
  const replies = new Map(previous.replies.map((entry) => [entry.id, entry]));
  for (const entry of next.replies) replies.set(entry.id, entry);
  for (const entry of [next.post, next.parent, next.root, ...(next.ancestors ?? [])]) {
    if (entry && replies.has(entry.id)) replies.set(entry.id, entry);
  }
  return { ...next, replies: [...replies.values()] };
}
/** What one read of the thread did. */
type ThreadRead = "changed" | "unchanged" | "superseded";
/**
 * An open thread (platform plan ticket 18). It reads at once when a hint says
 * the thread changed (live-hints), and keeps a slow check in case one was
 * lost. With no socket it backs off from five seconds to a minute and stops
 * while nobody is looking (poll-activity).
 *
 * `read` may answer a first page the server says is unchanged with the very
 * page it answered last (`===`): the thread's token covers every page
 * (posts/thread-token.ts), so the later pages are not read again.
 */
export function useThread(
  postId: string | null,
  read: (id: string, after?: string) => Promise<ThreadPage>,
  initialPages = 1,
) {
  const [loadedPages, setLoadedPages] = useState(1);
  const [state, setState] = useState<ThreadPage | null>(null);
  const [failure, setFailure] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const pending = useRef<{ id: string; version: number } | null>(null);
  /** Settles when the read `pending` names ends, so a load asked for meanwhile can wait for it. */
  const settled = useRef<Promise<void>>(Promise.resolve());
  const current = useRef(state);
  const pages = useRef(1);
  const request = useRef(0);
  /** The first page last read, so a first page answered unchanged needs nothing more. */
  const firstPage = useRef<ThreadPage | null>(null);
  /** Reads now, for a hint; set while a thread is open. */
  const hinted = useRef<() => void>(() => {});
  const rootId = state?.post.id === postId ? (state?.root?.id ?? state?.post.id ?? null) : null;
  useLiveHints(
    (hint) => {
      // A workspace-wide hint may be about this thread, and reading to find out is cheap.
      if (hint.type === "feed") hinted.current();
      if (hint.type === "thread" && rootId !== null && hint.rootId === threadHintId(rootId)) hinted.current();
    },
    rootId !== null ? { type: "thread", rootId: threadHintId(rootId) } : null,
  );
  const readThread = useCallback(
    async (id: string, append: boolean): Promise<ThreadRead> => {
      const version = ++request.current;
      pending.current = { id, version };
      let finish!: () => void;
      settled.current = new Promise<void>((done) => {
        finish = done;
      });
      const previous = current.current?.post.id === id ? current.current : null;
      try {
        let next = await read(id, append ? (previous?.nextCursor ?? undefined) : undefined);
        if (append && previous) next = appendPage(previous, next);
        else if (previous && next === firstPage.current) {
          // The server said the thread is as it was: every page shown is current.
          if (version !== request.current) return "superseded";
          setFailure(null);
          return "unchanged";
        } else {
          firstPage.current = next;
          let count = 1;
          const seeking = next.root && next.root.id !== id;
          const known = new Set(next.replies.map((reply) => reply.id));
          const cursors = new Set<string>();
          while (next.nextCursor && (count < pages.current || (seeking && !known.has(id)))) {
            if (version !== request.current) return "superseded";
            if (cursors.has(next.nextCursor)) throw new Error("The next page of replies is unavailable.");
            cursors.add(next.nextCursor);
            const older = await read(id, next.nextCursor);
            for (const reply of older.replies) known.add(reply.id);
            next = appendPage(next, older);
            count++;
          }
          if (version === request.current) pages.current = count;
        }
        if (version !== request.current) return "superseded";
        if (append) pages.current++;
        const changed = JSON.stringify(previous) !== JSON.stringify(next);
        current.current = next;
        setState(next);
        setLoadedPages(pages.current);
        setFailure(null);
        return changed ? "changed" : "unchanged";
      } catch (error) {
        if (version === request.current) {
          // No answer, so access is unchanged: the thread stays with a notice.
          // Any other failure may mean access ended, so nothing protected stays.
          if (!(keepsContent(error) && previous)) {
            current.current = null;
            setState(null);
          }
          setFailure({
            id,
            message: error instanceof Error ? error.message : "Thread unavailable",
          });
        }
        throw error;
      } finally {
        if (pending.current?.version === version) pending.current = null;
        finish();
      }
    },
    [read],
  );
  /** Waits for a read already running, so the one asked for now is not dropped. */
  const idle = useCallback(async (id: string) => {
    while (pending.current?.id === id) await settled.current;
  }, []);
  /** Reads the thread again, after any read already running. Resolves whether it changed. */
  const load = useCallback(async (): Promise<boolean> => {
    if (!postId) return false;
    await idle(postId);
    return (await readThread(postId, false)) === "changed";
  }, [postId, idle, readThread]);
  /** Appends the next replies, after any read already running. */
  const loadMore = useCallback(async (): Promise<PageLoad> => {
    if (!postId) return "nothing-to-load";
    await idle(postId);
    if (current.current?.post.id !== postId || !current.current.nextCursor) return "nothing-to-load";
    return (await readThread(postId, true)) === "superseded" ? "superseded" : "appended";
  }, [postId, idle, readThread]);
  useEffect(() => {
    pages.current = initialPages;
  }, [postId, initialPages]);
  useEffect(() => {
    if (!postId) return;
    // A quiet thread backs off, or keeps the slow check while hints arrive. A check skips while another read runs.
    // The socket coming up or going down starts over with a check, which catches up whatever was missed.
    const stop = startPolling({
      check: async () => (pending.current?.id === postId ? false : (await readThread(postId, false)) === "changed"),
      delay: (quiet) => {
        // An agent tagged in this thread is writing: keep looking so its reply shows when it lands.
        const thread = current.current;
        const awaited = thread
          ? [thread.post, ...(thread.ancestors ?? []), ...thread.replies].some(
              (entry) => "workState" in entry && entry.workState === "running",
            )
          : false;
        // Hints cover what people do in the app, not an agent posting by itself, so the usual checks stay.
        return awaited ? POLL_FAST_MS : pollBackoff(quiet);
      },
    });
    // Hints that land during a read are answered by one more read after it.
    let reading = false,
      again = false;
    const readNow = () => {
      if (reading) return void (again = true);
      reading = true;
      void (async () => {
        await idle(postId);
        await readThread(postId, false);
      })()
        .catch(() => {})
        .finally(() => {
          reading = false;
          if (again) {
            again = false;
            readNow();
          }
        });
    };
    hinted.current = readNow;
    return () => {
      hinted.current = () => {};
      request.current++;
      if (pending.current?.id === postId) pending.current = null;
      stop();
    };
  }, [postId, readThread, idle]);
  return {
    data: state?.post.id === postId ? state : null,
    pageCount: loadedPages,
    loading: !!postId && state?.post.id !== postId && failure?.id !== postId,
    error: failure?.id === postId ? failure.message : "",
    load,
    loadMore,
    invalidate() {
      request.current++;
      current.current = null;
      firstPage.current = null;
      setState(null);
    },
  };
}
