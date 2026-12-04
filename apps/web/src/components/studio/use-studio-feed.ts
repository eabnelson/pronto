"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CloudFeedState } from "@zo-feed/contracts";
import { useLiveHints } from "./live-hints";
import { mergePolledPage } from "./merge-polled-page";
import { pollBackoff, POLL_FAST_MS, serverStateIsFresh, startPolling } from "./poll-activity";
import { keepsContent, ServerUnreachableError } from "./read-failure";
import type { PageLoad } from "./ui/infinite-scroll";

export type FeedPage = { state: CloudFeedState | null; digest?: string | undefined };
export type FeedReader = (input: Record<string, unknown>, digest?: string) => Promise<FeedPage>;
type Options = {
  studioId: string;
  principalId?: string;
  input: Record<string, unknown>;
  navigation?: { key: string; pages: number; ready: boolean };
  seed?: { state: CloudFeedState; digest?: string | undefined; input: Record<string, unknown> };
  refreshKey?: number;
  onState?: (state: CloudFeedState | null) => void;
};
type Snapshot = {
  key: string;
  state: CloudFeedState | null;
  pages: number;
  digest?: string | undefined;
  error: string;
  revision: number;
};

function mergeParents(first: CloudFeedState, second: CloudFeedState) {
  const deletedPostRoots = [
    ...new Map(
      [...(second.deletedPostRoots ?? []), ...(first.deletedPostRoots ?? [])].map((post) => [post.id, post]),
    ).values(),
  ];
  const removed = new Set(deletedPostRoots.map((post) => post.id));
  const postParents = [
    ...new Map([...(second.postParents ?? []), ...(first.postParents ?? [])].map((post) => [post.id, post])).values(),
  ].filter((post) => !removed.has(post.id));
  return { postParents, deletedPostRoots };
}

function audience(state: CloudFeedState) {
  return JSON.stringify([
    state.me?.id,
    state.actors
      .filter((actor) => actor.kind === "space")
      .map((actor) => [actor.id, actor.visibility, actor.canPost])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
}

/** The main feed and extra columns use the same authorized read protocol. */
export async function readStudioFeed(
  studioId: string,
  input: Record<string, unknown>,
  knownDigest?: string,
  request: typeof fetch = fetch,
): Promise<FeedPage> {
  type Answer = {
    ok?: boolean;
    unchanged?: boolean;
    digest?: string;
    value?: { data?: CloudFeedState };
    error?: string | { message?: string; code?: string };
  };
  let result: Answer;
  try {
    const response = await request("/api/studio/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-studio-four-content": "1",
      },
      body: JSON.stringify({
        actionId: "studio.state.read",
        studioId,
        input,
        idempotencyKey: crypto.randomUUID(),
        ...(knownDigest ? { knownDigest } : {}),
      }),
    });
    if (response.status === 429) throw new ServerUnreachableError();
    result = (await response.json()) as Answer;
  } catch (error) {
    // No answer from the server: offline, a gateway page instead of JSON, or rate limited.
    throw error instanceof ServerUnreachableError ? error : new ServerUnreachableError();
  }
  if (!result.ok)
    throw new Error(
      typeof result.error === "string"
        ? result.error
        : (result.error?.message ?? result.error?.code ?? "The feed could not be loaded."),
    );
  if (result.unchanged) return { state: null, digest: result.digest };
  if (!result.value?.data) throw new Error("The feed could not be loaded.");
  return {
    state: result.value.data,
    digest: result.digest,
  };
}

/** Owns query identity, pages, cache, request ordering and quiet polling. */
export function useStudioFeed(options: Options, adapter?: FeedReader) {
  const { studioId, navigation, seed, refreshKey = 0, onState } = options;
  const inputKey = JSON.stringify(options.input);
  const input = useMemo(() => JSON.parse(inputKey) as Record<string, unknown>, [inputKey]);
  const matchesSeed =
    seed !== undefined &&
    !input.topic &&
    Object.entries(seed.input).every(([name, value]) => (input[name] ?? null) === (value ?? null)) &&
    Object.entries(input).every(([name, value]) => (seed.input[name] ?? null) === (value ?? null));
  const cacheKey = `${studioId}:${options.principalId ?? ""}:${inputKey}`;
  const key = `${navigation?.key ?? "feed"}:${cacheKey}`;
  const ready = navigation?.ready ?? true;
  const restoredPages = navigation?.pages ?? 1;
  const http = useCallback<FeedReader>((query, digest) => readStudioFeed(studioId, query, digest), [studioId]);
  const read = adapter ?? http;
  const [snapshot, setSnapshot] = useState<Snapshot>(() => ({
    key: matchesSeed ? key : "",
    state: seed?.state ?? null,
    pages: 1,
    digest: seed?.digest,
    error: "",
    revision: 0,
  }));
  const current = useRef(snapshot);
  const cache = useRef(new Map<string, Snapshot>());
  const sequence = useRef(0);
  const pending = useRef<number | null>(null);
  /** Settles when the read `pending` names ends, so a page asked for meanwhile can wait for it. */
  const settled = useRef<Promise<void>>(Promise.resolve());
  const begin = useCallback((version: number) => {
    let finish!: () => void;
    pending.current = version;
    settled.current = new Promise<void>((done) => {
      finish = done;
    });
    return () => {
      if (pending.current === version) pending.current = null;
      finish();
    };
  }, []);
  const pages = useRef(1);
  const lastActivity = useRef(0);
  const lastFullRefresh = useRef(0);
  const firstView = useRef(true);
  const invalidate = useCallback(() => {
    sequence.current++;
    pending.current = null;
  }, []);
  const commit = useCallback(
    (next: Snapshot) => {
      current.current = next;
      setSnapshot(next);
      onState?.(next.state);
    },
    [onState],
  );
  const remember = useCallback(
    (next: Snapshot) => {
      cache.current.delete(cacheKey);
      cache.current.set(cacheKey, next);
      if (cache.current.size > 12) cache.current.delete(cache.current.keys().next().value!);
      commit(next);
    },
    [cacheKey, commit],
  );
  const fail = useCallback(
    (error: unknown) => {
      const shown = current.current;
      if (keepsContent(error) && shown.key === key && shown.state) {
        // No answer, so access is unchanged: the feed stays with a notice until a read succeeds.
        commit({ ...shown, error: error instanceof Error ? error.message : "The feed could not be loaded." });
        return;
      }
      cache.current.delete(cacheKey);
      // A failed authorized read must not leave old protected Posts on screen.
      commit({
        key,
        state: null,
        pages: 1,
        error: error instanceof Error ? error.message : "The feed could not be loaded.",
        revision: current.current.revision + 1,
      });
      pages.current = 1;
    },
    [cacheKey, key, commit],
  );
  const refresh = useCallback(
    async (background = false) => {
      const version = ++sequence.current;
      const finish = begin(version);
      if (!background) lastActivity.current = Date.now();
      lastFullRefresh.current = Date.now();
      try {
        const first = await read(input);
        if (!first.state) throw new Error("The feed could not be loaded.");
        let next = first.state;
        let count = 1;
        while (count < pages.current && next.nextCursor) {
          if (version !== sequence.current) return;
          const older = await read({ ...input, before: next.nextCursor });
          if (!older.state) throw new Error("The feed could not be loaded.");
          const known = new Set(next.posts.map((post) => post.id));
          next = {
            ...next,
            posts: [...next.posts, ...older.state.posts.filter((post) => !known.has(post.id))],
            ...mergeParents(next, older.state),
            nextCursor: older.state.nextCursor,
          };
          count++;
        }
        if (version !== sequence.current) return;
        pages.current = count;
        remember({
          key,
          state: next,
          pages: count,
          digest: first.digest,
          error: "",
          revision: current.current.revision + 1,
        });
      } catch (error) {
        if (version === sequence.current) fail(error);
        throw error;
      } finally {
        finish();
      }
    },
    [read, input, remember, key, fail, begin],
  );
  /** Appends the next page. Asked for while another read runs, it waits for that read rather than being dropped. */
  const loadMore = useCallback(async (): Promise<PageLoad> => {
    while (pending.current !== null) await settled.current;
    const previous = current.current;
    if (previous.key !== key || !previous.state?.nextCursor) return "nothing-to-load";
    const version = ++sequence.current;
    const finish = begin(version);
    try {
      const older = await read({ ...input, before: previous.state.nextCursor });
      if (version !== sequence.current) return "superseded";
      if (!older.state) throw new Error("The feed could not be loaded.");
      // The reader's Spaces changed: every page reloads instead, and the cursor may be tried again.
      if (audience(previous.state) !== audience(older.state)) {
        await refresh(true);
        return "superseded";
      }
      const known = new Set(previous.state.posts.map((post) => post.id));
      pages.current = previous.pages + 1;
      remember({
        ...previous,
        pages: pages.current,
        state: {
          ...previous.state,
          posts: [...previous.state.posts, ...older.state.posts.filter((post) => !known.has(post.id))],
          ...mergeParents(previous.state, older.state),
          nextCursor: older.state.nextCursor,
        },
        error: "",
      });
      return "appended";
    } catch (error) {
      if (version === sequence.current) fail(error);
      throw error;
    } finally {
      finish();
    }
  }, [read, input, key, remember, fail, refresh, begin]);
  /** A quiet check skips while another read runs; the next one comes soon. */
  const poll = useCallback(async () => {
    if (pending.current !== null) return false;
    const previous = current.current;
    if (previous.key !== key || !previous.state) {
      await refresh(true);
      return true;
    }
    const version = ++sequence.current;
    const finish = begin(version);
    try {
      const first = await read(
        { ...input, ...(previous.state.feedSignalsBefore ? { signalsBefore: previous.state.feedSignalsBefore } : {}) },
        previous.digest,
      );
      if (version !== sequence.current) return false;
      if (first.state && audience(previous.state) !== audience(first.state)) {
        await refresh(true);
        return true;
      }
      const ranked = input.mode === "for-you" && !input.scopeId && (input.postFilter ?? "all") === "all";
      const next = first.state ? mergePolledPage(previous.state, first.state, ranked) : previous.state;
      remember({
        ...previous,
        state: next ? { ...next, ...mergeParents(next, previous.state) } : next,
        digest: first.digest,
        error: "",
        revision: previous.revision + Number(first.state !== null),
      });
      return first.state !== null;
    } catch (error) {
      if (version === sequence.current) fail(error);
      throw error;
    } finally {
      finish();
    }
  }, [read, input, key, refresh, remember, fail, begin]);

  // A hint that the workspace changed reads the feed now instead of at the next check.
  const hintedPoll = useRef(poll);
  useEffect(() => {
    hintedPoll.current = poll;
  });
  useLiveHints((hint) => {
    if (hint.type === "feed" && ready) void hintedPoll.current().catch(() => {});
  });

  useEffect(() => {
    if (!ready) return;
    pages.current = restoredPages;
    lastActivity.current = Date.now();
    const seeded = firstView.current && matchesSeed && seed !== undefined;
    if (seeded)
      cache.current.set(cacheKey, {
        key,
        state: seed.state,
        pages: 1,
        digest: seed.digest,
        error: "",
        revision: 0,
      });
    firstView.current = false;
    const known = cache.current.get(cacheKey);
    // The server read the seed for this page load moments ago, so the first check can wait for the
    // timer. A cached feed returned to, or a seed from an older render, is checked at once.
    const fresh = seeded && serverStateIsFresh();
    let closed = false;
    void Promise.resolve()
      .then(async () => {
        if (closed) return;
        if (known && known.pages === restoredPages) {
          commit({ ...known, key });
          if (!fresh) await poll();
        } else await refresh();
      })
      .catch(() => {});
    const stop = startPolling({
      wait: true,
      check: () => {
        const check =
          pages.current > 1 && Date.now() - lastFullRefresh.current > 5 * 60_000
            ? refresh(true).then(() => false)
            : poll();
        return check.then((changed) => {
          if (changed) lastActivity.current = Date.now();
          return changed;
        });
      },
      delay: (quiet) => {
        const state = current.current.state;
        // Queued work can wait hours for a Mac, so only running work keeps checks fast.
        const working = state?.posts.some((post) => post.workState === "running" || post.workState === "classifying");
        const hasNative = state?.posts
          .slice(0, 30)
          .some((post) => post.artifacts?.some((artifact) => artifact.kind === "native_widget"));
        return working || Date.now() - lastActivity.current < 30_000
          ? POLL_FAST_MS
          : hasNative
            ? 30_000
            : pollBackoff(quiet);
      },
      onWake: (wake) => {
        lastActivity.current = Date.now();
        if (wake === "return" && pages.current > 1) lastFullRefresh.current = 0;
      },
    });
    return () => {
      closed = true;
      invalidate();
      stop();
    };
    // Seed and restored pages apply on navigation, not on every response.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key, cacheKey, input, read, commit, poll, refresh, invalidate]);
  const invalidation = useRef(refreshKey);
  useEffect(() => {
    if (invalidation.current === refreshKey) return;
    invalidation.current = refreshKey;
    if (ready) void refresh(true).catch(() => {});
  }, [refreshKey, refresh, ready]);
  const dismissError = useCallback(() => commit({ ...current.current, error: "" }), [commit]);
  return {
    state: snapshot.state,
    snapshot,
    pages: snapshot.pages,
    revision: snapshot.revision,
    error: snapshot.error,
    loaded: snapshot.key === key && snapshot.state !== null,
    loadedKey: snapshot.key.split(`:${studioId}:`)[0] ?? "",
    refresh,
    loadMore,
    dismissError,
    discardAfterDeletion() {
      invalidate();
      cache.current.clear();
      commit({ ...current.current, state: null, digest: undefined });
    },
  };
}
