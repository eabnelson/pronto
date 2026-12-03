"use client";

/**
 * When open views check the server. Fast while an agent works, else backing
 * off to a minute, and not at all in a hidden tab or after ten minutes
 * without input, so a tab left open lets the database sleep. Views check
 * again as soon as the person returns. iOS follows the same rules (PollPolicy).
 */
export const POLL_FAST_MS = 5_000;
export const POLL_MAX_MS = 60_000;
export const IDLE_AFTER_MS = 10 * 60_000;

/** The wait after `quiet` checks in a row found nothing new. */
export function pollBackoff(quiet: number) {
  return Math.min(POLL_MAX_MS, POLL_FAST_MS * 2 ** quiet);
}

/** "return": back from a hidden tab or from being away. "input": ordinary use. */
export type PollWake = "return" | "input";

const listeners = new Set<(wake: PollWake) => void>();
let lastInput = Date.now();
let lastNotice = 0;

function away() {
  return Date.now() - lastInput > IDLE_AFTER_MS;
}

function shown() {
  return !document.hidden && document.visibilityState === "visible";
}

function emit(wake: PollWake) {
  for (const listener of [...listeners]) listener(wake);
}

if (typeof window !== "undefined") {
  const input = () => {
    const returning = away();
    lastInput = Date.now();
    // Ordinary input is only news to the back-off every few seconds.
    if (!returning && lastInput - lastNotice <= 5_000) return;
    lastNotice = lastInput;
    emit(returning ? "return" : "input");
  };
  // Focus and pointer movement show someone is here without asking for news.
  const here = () => {
    const returning = away();
    lastInput = Date.now();
    if (returning && shown()) emit("return");
  };
  for (const name of ["pointerdown", "keydown", "wheel", "touchstart"])
    window.addEventListener(name, input, { capture: true, passive: true });
  window.addEventListener("pointermove", here, { capture: true, passive: true });
  window.addEventListener("focus", here);
  document.addEventListener("visibilitychange", () => {
    if (!shown()) return;
    lastInput = Date.now();
    emit("return");
  });
}

/** Whether checks should wait: the tab is hidden or nobody has touched it lately. */
export function pollingPaused() {
  return !shown() || away();
}

/**
 * Whether the state this page was server-rendered with is still fresh enough to
 * show without asking again: only on the document's own load, within one fast
 * check of its start. Later mounts can be handed an old render (Back restores
 * one from the router's cache), and `performance.now()` keeps counting from the
 * document's load, so those ask at once.
 */
export function serverStateIsFresh() {
  return typeof performance !== "undefined" && performance.now() < POLL_FAST_MS;
}

/** Calls back when the person returns or uses the page; returns an unsubscribe. */
export function onPollWake(listener: (wake: PollWake) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Runs `check` on these rules until the returned stop is called. `check`
 * resolves whether anything changed; a failure counts as nothing new.
 * `delay` picks the wait after `quiet` checks in a row found nothing new.
 * The first check runs at once unless `wait` is set.
 */
export function startPolling(options: {
  check: () => Promise<boolean>;
  delay?: (quiet: number) => number;
  onWake?: (wake: PollWake) => void;
  wait?: boolean;
}) {
  const { check, delay = pollBackoff, onWake, wait = false } = options;
  let closed = false;
  let quiet = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(tick, delay(quiet));
  };
  const tick = () => {
    if (closed || pollingPaused()) return;
    void check()
      .catch(() => false)
      .then((changed) => {
        quiet = changed ? 0 : Math.min(quiet + 1, 4);
      })
      .finally(schedule);
  };
  const stop = onPollWake((wake) => {
    const wasQuiet = quiet > 1;
    quiet = 0;
    onWake?.(wake);
    if (wake === "return") {
      clearTimeout(timer);
      tick();
    } else if (wasQuiet) schedule();
  });
  if (wait) schedule();
  else tick();
  return () => {
    closed = true;
    clearTimeout(timer);
    stop();
  };
}
