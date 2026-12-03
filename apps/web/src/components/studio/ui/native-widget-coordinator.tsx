"use client";
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { NativeWidgetSnapshot } from "@zo-feed/contracts";
import { onPollWake, pollingPaused } from "../poll-activity";
import { useStudioActions, type StudioActions } from "../use-studio-actions";
import { subscribeToWidgetChanges } from "../widget-changes";

type Listener = {
  id: string;
  studioId: string;
  visible: boolean;
  update: (snapshot: NativeWidgetSnapshot | null) => void;
};
type Coordinator = {
  observe: (snapshot: NativeWidgetSnapshot, node: Element, update: Listener["update"]) => () => void;
  publish: (snapshot: NativeWidgetSnapshot) => void;
};
const Context = createContext<Coordinator | null>(null);
export const useNativeWidgetCoordinator = () => useContext(Context);
/** One account-scoped coordinator serves visible cards, including older feed pages. */
export function NativeWidgetCoordinator({
  studioId,
  children,
  feedIds = [],
  shareActions,
}: {
  studioId: string;
  children: ReactNode;
  feedIds?: string[];
  shareActions?: StudioActions;
}) {
  const studioActions = useStudioActions(studioId);
  const actions = shareActions ?? studioActions,
    listeners = useRef(new Set<Listener>()),
    activity = useRef(0),
    feed = useRef(new Set(feedIds)),
    invalidate = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    feed.current = new Set(feedIds);
  }, [feedIds]);
  const value = useMemo<Coordinator>(
    () => ({
      publish: (snapshot) => {
        listeners.current.forEach((l) => {
          if (l.id === snapshot.artifactId && l.studioId === snapshot.studioId) l.update(snapshot);
        });
      },
      observe: (snapshot, node, update) => {
        const listener: Listener = {
          id: snapshot.artifactId,
          studioId: snapshot.studioId,
          visible: true,
          update,
        };
        listeners.current.add(listener);
        let stopChanges = subscribeToWidgetChanges(listener.id, () => invalidate.current(listener.id));
        const observer =
          typeof IntersectionObserver === "undefined"
            ? null
            : new IntersectionObserver((entries) => {
                const visible = entries[0]?.isIntersecting ?? false;
                if (listener.visible === visible) return;
                listener.visible = visible;
                if (visible) {
                  stopChanges = subscribeToWidgetChanges(listener.id, () => invalidate.current(listener.id));
                } else stopChanges();
              });
        observer?.observe(node);
        return () => {
          stopChanges();
          observer?.disconnect();
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );
  useEffect(() => {
    activity.current = Date.now();
    let disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined,
      busy = false,
      backoff = 0;
    const touch = () => {
      activity.current = Date.now();
    };
    const pending = new Set<string>();
    const tick = async () => {
      if (disposed || busy || pollingPaused()) return;
      busy = true;
      const changed = new Set(pending);
      pending.clear();
      try {
        const studios = new Map<string, Set<string>>();
        for (const l of listeners.current)
          if (l.visible && (changed.size ? changed.has(l.id) : !feed.current.has(l.id))) {
            const ids = studios.get(l.studioId) ?? new Set<string>();
            ids.add(l.id);
            studios.set(l.studioId, ids);
          }
        for (const [owner, ids] of studios)
          for (let offset = 0; offset < ids.size; offset += 20) {
            const batch = [...ids].slice(offset, offset + 20),
              result = await actions("studio.widget.read", { artifactIds: batch }, undefined, owner);
            if (!disposed) {
              const snapshots = result.data as NativeWidgetSnapshot[];
              for (const snapshot of snapshots) value.publish(snapshot);
              for (const l of listeners.current)
                if (l.studioId === owner && batch.includes(l.id) && !snapshots.some((s) => s.artifactId === l.id))
                  l.update(null);
            }
          }
        backoff = 0;
      } catch (error) {
        const retry = error && typeof error === "object" && "retryAfter" in error ? Number(error.retryAfter) || 0 : 0;
        backoff = Math.max(retry, Math.min(300000, backoff ? backoff * 2 : 10000));
      } finally {
        busy = false;
        if (!disposed && !document.hidden) {
          clearTimeout(timer);
          timer = setTimeout(
            () => void tick(),
            Math.max(backoff, pending.size ? 80 : Date.now() - activity.current < 30000 ? 5000 : 30000),
          );
        }
      }
    };
    invalidate.current = (id) => {
      pending.add(id);
      if (busy || backoff) return;
      clearTimeout(timer);
      timer = setTimeout(() => void tick(), 80);
    };
    // Hidden or idle tabs stop checking until the person returns.
    const stop = onPollWake((wake) => {
      touch();
      if (wake !== "return") return;
      clearTimeout(timer);
      void tick();
    });
    timer = setTimeout(() => void tick(), 5000);
    return () => {
      disposed = true;
      invalidate.current = () => {};
      clearTimeout(timer);
      stop();
    };
  }, [actions, value]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
