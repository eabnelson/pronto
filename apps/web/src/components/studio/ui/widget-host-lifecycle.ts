/**
 * The custom Widget host's lifecycle as one value (ADR 0060). iOS mirrors these
 * state names, failures and copy word for word (`WidgetHostState`,
 * `WidgetHostFailure` and `WidgetHostCopy` in WidgetHost.swift).
 *
 * A Widget in the feed starts `compact` (its preview). Opening it mounts a
 * runtime, which moves through the states below. Minimizing only hides the
 * runtime, so a minimized Widget keeps its state until it is evicted.
 */
export const WIDGET_PRESENTATIONS = ["compact", "inline", "minimized"] as const;
export type WidgetPresentation = (typeof WIDGET_PRESENTATIONS)[number];

export const WIDGET_HOST_STATES = ["activated", "waitingForSlot", "starting", "ready", "evicted", "error"] as const;
export type WidgetHostStateName = (typeof WIDGET_HOST_STATES)[number];

export const WIDGET_HOST_COPY = {
  paused: "This Widget is paused while other Widgets are in use.",
  minimizeNotSaved: "Your latest changes could not be saved. Finish your draft or try minimizing again.",
  updateWaiting: "A new Widget version is ready. Finish your pending save or draft before loading it.",
} as const;

export const WIDGET_FAILURE_MESSAGES = {
  signedOut: "Sign in to use this Widget.",
  accessChanged: "Access has changed. Ask the Space owner for access.",
  unavailable: "This Widget is unavailable. Try again.",
  unreachable: "Couldn't open this Widget. Try again.",
  notPublished: "This Widget hasn't been published yet.",
  startTimedOut: "This Widget didn't finish starting. Try again.",
  crashed: "This Widget encountered a problem. Try again.",
  accountChanged: "Your account changed. Reopen this Widget.",
  renewalNeedsReload: "This older Widget needs to reload to renew access. Save any unsaved work, then try again.",
  draftNotSaved: "Your latest draft could not be saved. Return to it or discard the unsaved changes and restart.",
} as const;
export type WidgetFailure = keyof typeof WIDGET_FAILURE_MESSAGES;

/** Failures a successful grant renewal clears; a crash or unsaved draft stays until the person acts. */
export const WIDGET_RENEWAL_FAILURES = [
  "signedOut",
  "accessChanged",
  "unavailable",
  "unreachable",
  "renewalNeedsReload",
] as const satisfies readonly WidgetFailure[];

export type WidgetFrame = { src: string } | { srcDoc: string };
type Running = { kind: "starting"; frame: WidgetFrame | null } | { kind: "ready"; frame: WidgetFrame };
export type WidgetHostState =
  | { kind: "activated" }
  | { kind: "waitingForSlot" }
  | Running
  | { kind: "evicted" }
  /** `resume` is the running frame kept under the error, if any. */
  | { kind: "error"; failure: WidgetFailure; unsaved: boolean; resume: Running | null };

export type WidgetHostEvent =
  | { type: "waitForSlot" }
  | { type: "slotGranted" }
  | { type: "frameLoaded"; frame: WidgetFrame }
  | { type: "ready" }
  | { type: "evict" }
  /** An evicted Widget is visible again, or was reopened or expanded. */
  | { type: "resume" }
  | { type: "fail"; failure: WidgetFailure; unsaved?: boolean; dropFrame?: boolean }
  | { type: "renewed" }
  /** "Return to Widget" after an unsaved checkpoint. */
  | { type: "dismiss" };

export class WidgetHostFailureError extends Error {
  constructor(readonly failure: WidgetFailure) {
    super(WIDGET_FAILURE_MESSAGES[failure]);
  }
}

/** One mapping from a refused request to its failure, shared with iOS. */
export function widgetFailureForStatus(status: number): WidgetFailure {
  if (status === 401) return "signedOut";
  if (status === 403) return "accessChanged";
  return "unavailable";
}

/** Anything that isn't a mapped refusal (network errors, timeouts) means the Widget couldn't be reached. */
export function widgetFailure(error: unknown): WidgetFailure {
  return error instanceof WidgetHostFailureError ? error.failure : "unreachable";
}

function running(state: WidgetHostState): Running | null {
  if (state.kind === "starting" || state.kind === "ready") return state;
  return state.kind === "error" ? state.resume : null;
}

/** A failure keeps the running frame under it; a start that has no frame yet has nothing to return to. */
function resumable(state: WidgetHostState): Running | null {
  const current = running(state);
  return current?.frame ? current : null;
}

export function widgetFrame(state: WidgetHostState) {
  return running(state)?.frame ?? null;
}
/** The frame, even under an error, finished starting, so it may hold unsaved changes to checkpoint. */
export function widgetFrameIsReady(state: WidgetHostState) {
  return running(state)?.kind === "ready";
}

/**
 * The only way the host's lifecycle changes. An event that doesn't apply to the
 * current state is a stale result (for example a late message from a replaced
 * frame) and leaves the state unchanged.
 */
export function widgetHostTransition(state: WidgetHostState, event: WidgetHostEvent): WidgetHostState {
  switch (event.type) {
    case "waitForSlot":
      return state.kind === "activated" ? { kind: "waitingForSlot" } : state;
    case "slotGranted":
      return state.kind === "activated" || state.kind === "waitingForSlot" ? { kind: "starting", frame: null } : state;
    case "frameLoaded":
      return state.kind === "starting" ? { kind: "starting", frame: event.frame } : state;
    case "ready": {
      const current = running(state);
      return current?.frame ? (state.kind === "ready" ? state : { kind: "ready", frame: current.frame }) : state;
    }
    case "evict":
      return state.kind === "starting" || state.kind === "ready" || (state.kind === "error" && state.resume)
        ? { kind: "evicted" }
        : state;
    case "resume":
      return state.kind === "evicted" ? { kind: "activated" } : state;
    case "fail":
      return {
        kind: "error",
        failure: event.failure,
        unsaved: event.unsaved ?? false,
        resume: event.dropFrame ? null : resumable(state),
      };
    case "renewed":
      return state.kind === "error" &&
        state.resume &&
        (WIDGET_RENEWAL_FAILURES as readonly WidgetFailure[]).includes(state.failure)
        ? state.resume
        : state;
    case "dismiss":
      return state.kind === "error" ? (state.resume ?? { kind: "activated" }) : state;
  }
}
