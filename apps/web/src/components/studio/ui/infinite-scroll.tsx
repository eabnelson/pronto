"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import s from "../studio-app.module.css";
import { LoadingPlaceholder } from "./loading-placeholder";

/**
 * What asking for the next page did. "superseded": a newer read replaced it
 * before it applied, so the same cursor may be tried again.
 */
export type PageLoad = "appended" | "superseded" | "nothing-to-load";

export function InfiniteScroll({
  cursor,
  enabled = true,
  onLoad,
}: {
  cursor: string;
  enabled?: boolean;
  onLoad: () => Promise<PageLoad | void>;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const attempted = useRef<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!enabled || pending.current || attempted.current === cursor) return;
    pending.current = true;
    attempted.current = cursor;
    setLoading(true);
    setFailure(null);
    try {
      if ((await onLoad()) === "superseded") attempted.current = null;
    } catch {
      setFailure(cursor);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }, [cursor, enabled, onLoad]);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !enabled || loading || failure === cursor) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void load();
      },
      {
        root: element.closest("[data-cloud-scroll]"),
        rootMargin: "0px 0px 400px 0px",
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [cursor, enabled, loading, failure, load]);
  return (
    <div ref={sentinel} className={loading ? undefined : s.loadMoreStatus}>
      {failure === cursor ? (
        <button
          className={s.button}
          onClick={() => {
            attempted.current = null;
            void load();
          }}
        >
          Couldn’t load older posts. Retry
        </button>
      ) : (
        <>
          {/* The live region stays mounted so the change in its text is announced. */}
          <span role="status" className={s.visuallyHidden}>
            {loading ? "Loading older posts…" : ""}
          </span>
          {loading && <LoadingPlaceholder count={1} announce={false} />}
        </>
      )}
    </div>
  );
}
