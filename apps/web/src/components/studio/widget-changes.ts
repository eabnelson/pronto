"use client";
import { onPollWake, pollingPaused } from "./poll-activity";

type Invalidate = () => void;
const listeners = new Map<string, Set<Invalidate>>();
let source: EventSource | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let stopWake: (() => void) | undefined;

function connect() {
  source?.close();
  source = undefined;
  // Like the feed's checks (poll-activity): no stream in a hidden tab or after ten
  // minutes without input, so a tab left open lets the database sleep.
  if (pollingPaused() || !listeners.size) return;
  const params = new URLSearchParams(
    [...listeners.keys()]
      .slice(0, 32)
      .sort()
      .map((id) => ["id", id]),
  );
  const stream = new EventSource(`/api/widgets/changes?${params}`);
  source = stream;
  stream.onerror = () => {
    if (source !== stream) return;
    // The server ends each stream after 45 seconds and EventSource reconnects by
    // itself. With nobody here, it rests until they return (wake, below).
    if (pollingPaused()) {
      stream.close();
      source = undefined;
      return;
    }
    if (stream.readyState !== EventSource.CLOSED) return;
    // EventSource retries an interrupted connection, but a failed HTTP response closes it.
    clearTimeout(timer);
    timer = setTimeout(connect, 10_000);
  };
  stream.onmessage = (message) => {
    if (source !== stream) return;
    let ids: unknown;
    try {
      ids = JSON.parse(message.data);
    } catch {
      return;
    }
    if (Array.isArray(ids))
      for (const id of ids) {
        if (typeof id === "string") for (const invalidate of listeners.get(id) ?? []) invalidate();
      }
  };
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(connect, 30);
}

export function subscribeToWidgetChanges(id: string, invalidate: Invalidate) {
  if (typeof EventSource === "undefined") return () => {};
  if (!listeners.size) {
    document.addEventListener("visibilitychange", schedule);
    // Back from being away: the new stream's first message names every Widget, so each is read again.
    stopWake = onPollWake(() => {
      if (!source) schedule();
    });
  }
  const current = listeners.get(id) ?? new Set<Invalidate>();
  if (!listeners.has(id)) {
    listeners.set(id, current);
    schedule();
  }
  current.add(invalidate);
  return () => {
    if (!current.delete(invalidate) || current.size) return;
    listeners.delete(id);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", schedule);
      stopWake?.();
      stopWake = undefined;
      source?.close();
      source = undefined;
    }
    schedule();
  };
}
