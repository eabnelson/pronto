"use client";
import { listenForHints } from "./live-hints";

/**
 * Widgets on screen read again when something in the workspace changes. The
 * app's one hint stream (live-hints) says when; a hint does not say which
 * Widget, so every Widget on screen reads again. Answers made straight on the
 * workspace's server (an agent) are not hinted, and the coordinator's own
 * checks pick those up.
 */
type Invalidate = () => void;
const listeners = new Map<string, Set<Invalidate>>();
let stop: (() => void) | undefined;

export function subscribeToWidgetChanges(id: string, invalidate: Invalidate) {
  if (typeof window === "undefined") return () => {};
  if (!stop)
    stop = listenForHints((hint) => {
      if (hint.type !== "feed") return;
      for (const set of [...listeners.values()]) for (const each of [...set]) each();
    });
  const current = listeners.get(id) ?? new Set<Invalidate>();
  listeners.set(id, current);
  current.add(invalidate);
  return () => {
    if (!current.delete(invalidate) || current.size) return;
    listeners.delete(id);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}
