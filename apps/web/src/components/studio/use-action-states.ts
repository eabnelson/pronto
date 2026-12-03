"use client";
import { useCallback, useRef, useState } from "react";
import { ACTION_IDLE, actionTransition, type ActionEvent, type ActionState } from "../../ui/action-state";

/** How a `run` call ended: it ran, it failed (and its action says why), or the same action was still running. */
export type RunOutcome = "done" | "failed" | "busy";

/**
 * Per-action busy and error state (ADR 0060, state machines ticket 23). Each
 * key is one action; unrelated actions run side by side and keep their own
 * errors. A second run of the same action either tells the person it's still
 * running (`onBusy`) or, with `queue`, waits its turn, as an Undo does.
 */
export function useActionStates<K extends string>({
  onBusy,
  fallback = "Please try again.",
}: {
  onBusy?: (key: K) => void;
  /** The error shown when a failure has no message of its own. */
  fallback?: string;
} = {}) {
  // The ref answers at once, so a second press before the next render is still
  // seen as running; the state renders it.
  const current = useRef(new Map<K, ActionState>());
  const [states, setStates] = useState<ReadonlyMap<K, ActionState>>(() => new Map());
  const queues = useRef(new Map<K, Promise<unknown>>());

  const apply = useCallback((key: K, event: ActionEvent) => {
    const next = actionTransition(current.current.get(key) ?? ACTION_IDLE, event);
    if (next.kind === "idle") current.current.delete(key);
    else current.current.set(key, next);
    setStates(new Map(current.current));
  }, []);

  const perform = useCallback(
    async (key: K, work: () => Promise<void>): Promise<"done" | "failed"> => {
      try {
        await work();
        apply(key, { type: "succeed" });
        return "done";
      } catch (error) {
        apply(key, { type: "fail", message: error instanceof Error && error.message ? error.message : fallback });
        return "failed";
      }
    },
    [apply, fallback],
  );

  const run = useCallback(
    async (key: K, work: () => Promise<void>, { queue = false } = {}): Promise<RunOutcome> => {
      if (!queue && current.current.get(key)?.kind === "running") {
        onBusy?.(key);
        return "busy";
      }
      apply(key, { type: "start" });
      if (!queue) return perform(key, work);
      const turn = (queues.current.get(key) ?? Promise.resolve()).then(() => perform(key, work));
      queues.current.set(key, turn);
      return turn;
    },
    [apply, perform, onBusy],
  );

  const report = useCallback((key: K, message: string) => apply(key, { type: "fail", message }), [apply]);
  const dismiss = useCallback(
    (key: K) => {
      if (current.current.get(key)?.kind === "failed") apply(key, { type: "dismiss" });
    },
    [apply],
  );
  const dismissAll = useCallback(() => {
    for (const [key, state] of current.current) if (state.kind === "failed") apply(key, { type: "dismiss" });
  }, [apply]);

  const busy = (key: K) => states.get(key)?.kind === "running";
  const errorOf = (key: K) => {
    const state = states.get(key);
    return state?.kind === "failed" ? state.message : "";
  };
  /** Every action's error, oldest first. */
  const errors = [...states].flatMap(([key, state]) =>
    state.kind === "failed" ? [{ key, message: state.message }] : [],
  );
  return { run, busy, error: errorOf, errors, report, dismiss, dismissAll };
}
