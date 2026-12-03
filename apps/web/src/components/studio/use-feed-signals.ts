"use client";
import { useCallback, useEffect, useRef } from "react";
import type { CloudPost } from "@zo-feed/contracts";
import type { StudioActions } from "./use-studio-actions";

/** Visibility is batched and deduplicated per mounted reader, never per poll. */
export function useFeedSignals(actions: StudioActions, readerKey: string) {
  const pending = useRef(new Map<string, { kind: "seen"; targetId: string; revision: number }>());
  const sent = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const queue = pending.current,
      known = sent.current;
    queue.clear();
    known.clear();
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      queue.clear();
      known.clear();
    };
  }, [readerKey]);
  const seen = useCallback(
    (post: Pick<CloudPost, "id" | "revision">) => {
      const key = `${post.id}:${post.revision}`;
      if (sent.current.has(key) || pending.current.has(key)) return;
      pending.current.set(key, { kind: "seen", targetId: post.id, revision: post.revision });
      if (timer.current) return;
      const flush = () => {
        timer.current = undefined;
        const entries = [...pending.current.entries()].slice(0, 50);
        for (const [key] of entries) {
          pending.current.delete(key);
          sent.current.add(key);
        }
        void actions("studio.feed.update", { events: entries.map(([, event]) => event) }).catch(() => {
          for (const [key] of entries) sent.current.delete(key);
        });
        if (pending.current.size) timer.current = setTimeout(flush, 300);
      };
      timer.current = setTimeout(flush, 300);
    },
    [actions],
  );
  const open = useCallback(
    (artifactId: string) => {
      void actions("studio.feed.update", { events: [{ kind: "open", targetId: artifactId }] }).catch(() => {});
    },
    [actions],
  );
  return { seen, open };
}

export function usePostExposure(
  { id, revision }: Pick<CloudPost, "id" | "revision">,
  onSeen?: (post: Pick<CloudPost, "id" | "revision">) => void,
) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || !onSeen || typeof IntersectionObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = false;
    const schedule = () => {
      clearTimeout(timer);
      if (visible && document.visibilityState === "visible") timer = setTimeout(() => onSeen({ id, revision }), 1000);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5);
        schedule();
      },
      { threshold: 0.5 },
    );
    observer.observe(element);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [id, revision, onSeen]);
  return ref;
}
