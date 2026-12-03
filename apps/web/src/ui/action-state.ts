/**
 * Where one action is (ADR 0060). Each action a screen offers keeps its own
 * state, so one action's work never blocks another and its error never
 * replaces another's. An action that isn't listed is idle.
 */
export const ACTION_STATES = ["idle", "running", "failed"] as const;

export type ActionState =
  | { kind: "idle" }
  | {
      kind: "running";
      /** More runs of the same action waiting their turn behind this one. */
      queued: number;
    }
  | { kind: "failed"; message: string };

export type ActionEvent =
  /** A run starts, or joins the queue when one is already running. */
  | { type: "start" }
  | { type: "succeed" }
  /** A run failed, or something outside a run reports a problem with this action. */
  | { type: "fail"; message: string }
  /** The person dismissed the error. */
  | { type: "dismiss" };

export const ACTION_IDLE: ActionState = { kind: "idle" };

/** The only way an action's state changes. */
export function actionTransition(state: ActionState, event: ActionEvent): ActionState {
  switch (event.type) {
    case "start":
      // Starting again clears this action's own earlier error, and no other.
      return state.kind === "running" ? { kind: "running", queued: state.queued + 1 } : { kind: "running", queued: 0 };
    case "succeed":
      if (state.kind !== "running") throw new Error(`invalid_action_transition: succeed from ${state.kind}`);
      return state.queued > 0 ? { kind: "running", queued: state.queued - 1 } : ACTION_IDLE;
    case "fail":
      // The next queued run starts at once and would clear the error, as a
      // new start does; the person sees how the last one ends.
      if (state.kind === "running" && state.queued > 0) return { kind: "running", queued: state.queued - 1 };
      return { kind: "failed", message: event.message };
    case "dismiss":
      return state.kind === "failed" ? ACTION_IDLE : state;
  }
}
