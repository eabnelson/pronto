import type { ActionId } from "./definitions";

export interface ActionNextStep {
  readonly action: ActionId;
  readonly input?: Record<string, unknown>;
}

export type ActionNextSteps = readonly [] | readonly [ActionNextStep] | readonly [ActionNextStep, ActionNextStep];

export type ActionErrorCode =
  | "not_found"
  | "invalid_input"
  | "conflict"
  | "duplicate_client_id"
  | "newer_post"
  | "newer_message"
  | "lease_lost"
  | "mention_not_leased"
  | "mention_leased"
  | "mention_expired"
  | "mention_waiting"
  | "mention_already_asked"
  | "mention_ask_unavailable"
  | "mention_ask_no_answerer"
  /** Taking back a question its Mention still waits on. */
  | "question_waiting"
  | "revision_conflict"
  | "awaiting_approval"
  | "user_action_required"
  | "idempotency_required"
  /** An uploaded photo or movie still had its location, and it couldn't be removed, so it wasn't stored. */
  | "location_not_removed"
  | "execution_failed";

export interface ActionError {
  readonly code: ActionErrorCode;
  readonly message: string;
  readonly approvalId?: string;
  /** Where the Person can review an approval request in the browser. */
  readonly approvalPath?: string;
  /** The same page as an absolute link, for an assistant to show the Person; set by the MCP adapter. */
  readonly approvalUrl?: string;
  readonly currentVersionId?: string;
  readonly currentRevision?: number;
  readonly leaseUntil?: string;
  readonly next?: ActionNextSteps;
  readonly retryableAfterReconcile?: true;
  readonly remediation?: string;
  /** The Contact that already has the phone number or email being added, so a client can offer to open it. */
  readonly existingPersonId?: string;
  readonly coordination?: ActionCoordinationStatus;
  /**
   * For `invalid_input` from the contract's own validation: each field that is
   * missing, invalid or not part of the input, and what it expects. Never the
   * submitted values (`invalidInputError`).
   */
  readonly issues?: readonly ActionInputIssue[];
}

/**
 * One field an action's input got wrong, named from the contract's own
 * validation: where it is and what the contract expects there. It never
 * carries the submitted value, so a credential or private text pasted into the
 * wrong field is never echoed back.
 */
export interface ActionInputIssue {
  /** The field, like `payload.timing.kind` or `body.parts[0].kind`; empty for the input itself. */
  readonly path: string;
  readonly problem: "missing" | "invalid" | "unexpected";
  /** What the contract expects there, in plain words, when the contract says. */
  readonly expected?: string;
}

export interface ActionCoordinationStatus {
  readonly operationId?: string;
  readonly state: "armed" | "pending" | "not_required";
  readonly outcome: "committed" | "unapplied" | "unknown" | "aborted";
  readonly retryWithSameIdempotencyKey: true;
}

export type ActionResult<T = unknown> =
  /** `postId`: the Post that came with a change in a Space (ADR 0032). */
  | { readonly ok: true; readonly value: T; readonly postId?: string }
  | { readonly ok: false; readonly error: ActionError };

export function postRevisionConflict(postId: string, currentRevision: number) {
  return {
    ...safeActionError("revision_conflict"),
    code: "revision_conflict",
    currentRevision,
    next: [{ action: "cloud.post.read", input: { postId } }],
  } as const satisfies ActionError;
}

export function safeActionError(code: ActionErrorCode): ActionError {
  switch (code) {
    case "not_found":
      return { code, message: "Resource unavailable" };
    case "invalid_input":
      return { code, message: "The request did not match the action contract" };
    case "conflict":
      return {
        code,
        message: "The resource changed before this action completed",
        retryableAfterReconcile: true,
        remediation: "Read the current version, reconcile your intended change, then retry with its version ID.",
      };
    case "duplicate_client_id":
      return { code, message: "This clientId already belongs to a different Post. Use a new clientId for a new Post." };
    case "revision_conflict":
      return {
        code,
        message: "This Post changed since you read it.",
        retryableAfterReconcile: true,
        remediation: "Read the current Post before retrying your edit.",
      };
    case "newer_post":
      return { code, message: "Someone posted since you read this thread." };
    case "lease_lost":
      return { code, message: "This Mention's lease has ended or another holder has it. Stop work on it." };
    case "mention_not_leased":
      return {
        code,
        message:
          "Nobody holds this Mention's lease. Open it with agent_mention_open, then retry with the same mentionId.",
      };
    case "mention_leased":
      return { code, message: "Another holder is working on this Mention. Wait until its lease expires." };
    case "mention_expired":
      return {
        code,
        message:
          "This Mention expired before it was answered, so nothing more can be done with it. If it still matters, post on your own initiative.",
      };
    case "mention_waiting":
      return {
        code,
        message:
          "This Mention is waiting on the answer to your question. End your run: it comes back to you with the answer.",
      };
    case "mention_already_asked":
      return {
        code,
        message:
          "You already asked a question on this Mention. Wait for the answer: end your run, and it comes back to you.",
      };
    case "mention_ask_unavailable":
      return {
        code,
        message: "You can't ask and wait here. Put the question in your reply: their next message comes to you.",
      };
    case "mention_ask_no_answerer":
      return {
        code,
        message: "None of the people you tagged can see this thread. Tag someone who can, or ask without a tag.",
      };
    case "question_waiting":
      return {
        code,
        message:
          "This question is still waiting for its answer. Wait for the answer, or give up the wait first with agent_mention_fail (no leaseEpoch needed), then try again.",
      };
    case "newer_message":
      return { code, message: "A new message arrived since you read this Chat." };
    case "awaiting_approval":
      return { code, message: "This action is waiting for approval" };
    case "user_action_required":
      return { code, message: "A user must complete an external connection step" };
    case "idempotency_required":
      return { code, message: "This action requires an idempotency key" };
    case "location_not_removed":
      return {
        code,
        message: "The file's location couldn't be removed, so it wasn't stored",
        remediation: "Remove the location from the file, or export it again, then upload it again.",
      };
    case "execution_failed":
      return { code, message: "The action could not be completed" };
  }
}

/**
 * Thrown by a handler that refuses an input it can name precisely. Carries
 * the full action error so the dispatcher stays generic and the remediation
 * text lives at the throw site.
 */
export class ActionInputError extends Error {
  override readonly name = "ActionInputError";
  constructor(readonly actionError: ActionError) {
    super(actionError.code);
  }
}

/**
 * A refusal the person can read and act on: `invalid_input` with a short,
 * plain message that says what happened and, where there is one, what to do.
 * It never carries an id, a submitted value or internal text.
 */
export function actionRefused(message: string, remediation?: string, next?: ActionNextSteps): ActionInputError {
  return new ActionInputError({
    code: "invalid_input",
    message,
    ...(remediation === undefined ? {} : { remediation }),
    ...(next === undefined ? {} : { next }),
  });
}

/**
 * `not_found` for something that is missing or that the caller may not see.
 * The message names what kind of thing it is, never which one, and reads the
 * same whether it was deleted or was never visible to this caller.
 */
export function actionNotFound(
  message: string = safeActionError("not_found").message,
  next?: ActionNextSteps,
): ActionInputError {
  return new ActionInputError({ code: "not_found", message, ...(next === undefined ? {} : { next }) });
}

/**
 * Whether an error means "missing, or not yours to see": a `not_found`
 * refusal, or the older `resource_unavailable` that some modules outside the
 * action handlers still throw.
 */
export function isNotFoundError(error: unknown): boolean {
  if (error instanceof ActionInputError) return error.actionError.code === "not_found";
  return error instanceof Error && error.message === "resource_unavailable";
}
