import { ACTION_IDLE, actionTransition, type ActionState } from "./action-state";
import type { AuthFlowState } from "./auth-flow-state";

/**
 * The sign-in form as one value (ADR 0060), named from the shared
 * `AUTH_FLOW_STATES`: `entry` while the person types a phone or email,
 * `pending` once a link or code is on its way, and `success` once a code is
 * verified and the page is leaving. `request` is the form's request in flight
 * or the reason the last one failed.
 */
export type IdentifierSignInFlow =
  | { state: Extract<AuthFlowState, "entry">; request: ActionState }
  | { state: Extract<AuthFlowState, "pending">; via: "email"; to: string; request: ActionState }
  | { state: Extract<AuthFlowState, "pending">; via: "phone"; to: string; resendAt: number; request: ActionState }
  /** Signed in with the code texted to `to`. */
  | { state: Extract<AuthFlowState, "success">; to: string };

export type IdentifierSignInEvent =
  /** A send, resend or verify starts. */
  | { type: "request" }
  | { type: "email-sent"; to: string }
  | { type: "code-sent"; to: string; at: number }
  | { type: "verified" }
  | { type: "failed"; message: string }
  /** The person typed, so the last error no longer applies. */
  | { type: "edit" }
  /** Use a different phone or email. */
  | { type: "reset" };

export const IDENTIFIER_SIGN_IN_START: IdentifierSignInFlow = { state: "entry", request: ACTION_IDLE };

/** Resending a code waits this long after the last one. */
export const RESEND_WAIT_MS = 60_000;

/** The only way the sign-in form's state changes. */
export function identifierSignInTransition(
  flow: IdentifierSignInFlow,
  event: IdentifierSignInEvent,
): IdentifierSignInFlow {
  if (flow.state === "success") throw new Error(`invalid_sign_in_transition: ${event.type} after success`);
  switch (event.type) {
    case "request":
      return { ...flow, request: actionTransition(flow.request, { type: "start" }) };
    case "failed":
      return { ...flow, request: actionTransition(flow.request, { type: "fail", message: event.message }) };
    case "edit":
      return { ...flow, request: actionTransition(flow.request, { type: "dismiss" }) };
    case "email-sent":
      return {
        state: "pending",
        via: "email",
        to: event.to,
        request: actionTransition(flow.request, { type: "succeed" }),
      };
    case "code-sent":
      return {
        state: "pending",
        via: "phone",
        to: event.to,
        resendAt: event.at + RESEND_WAIT_MS,
        request: actionTransition(flow.request, { type: "succeed" }),
      };
    case "verified":
      if (flow.state !== "pending" || flow.via !== "phone")
        throw new Error(`invalid_sign_in_transition: verified from ${flow.state}`);
      return { state: "success", to: flow.to };
    case "reset":
      return IDENTIFIER_SIGN_IN_START;
  }
}

/**
 * Phone sign-in in Settings as one value, named from `AUTH_FLOW_STATES`.
 * Reading the account counts as `retry` until it answers: running while it
 * reads, failed with Try again. `already-authorized` is a number that was
 * already linked; `success` is one linked here.
 */
export type PhoneLoginFlow =
  | { state: Extract<AuthFlowState, "retry">; request: ActionState }
  | { state: Extract<AuthFlowState, "entry">; request: ActionState }
  | { state: Extract<AuthFlowState, "pending">; to: string; request: ActionState }
  | { state: Extract<AuthFlowState, "already-authorized">; phone: string }
  | { state: Extract<AuthFlowState, "success">; phone: string };

export type PhoneLoginEvent =
  | { type: "request" }
  | { type: "loaded"; phone: string | null }
  | { type: "code-sent"; to: string }
  | { type: "verified" }
  | { type: "failed"; message: string }
  /** Start again with another number. */
  | { type: "reset" };

export const PHONE_LOGIN_START: PhoneLoginFlow = { state: "retry", request: { kind: "running", queued: 0 } };

/** The only way the Settings phone sign-in state changes. */
export function phoneLoginTransition(flow: PhoneLoginFlow, event: PhoneLoginEvent): PhoneLoginFlow {
  if (flow.state === "already-authorized" || flow.state === "success")
    throw new Error(`invalid_phone_login_transition: ${event.type} from ${flow.state}`);
  switch (event.type) {
    case "request":
      return { ...flow, request: actionTransition(flow.request, { type: "start" }) };
    case "failed":
      return { ...flow, request: actionTransition(flow.request, { type: "fail", message: event.message }) };
    case "loaded":
      if (flow.state !== "retry") throw new Error(`invalid_phone_login_transition: loaded from ${flow.state}`);
      return event.phone
        ? { state: "already-authorized", phone: event.phone }
        : { state: "entry", request: ACTION_IDLE };
    case "code-sent":
      return { state: "pending", to: event.to, request: actionTransition(flow.request, { type: "succeed" }) };
    case "verified":
      if (flow.state !== "pending") throw new Error(`invalid_phone_login_transition: verified from ${flow.state}`);
      return { state: "success", phone: flow.to };
    case "reset":
      if (flow.state !== "pending") throw new Error(`invalid_phone_login_transition: reset from ${flow.state}`);
      return { state: "entry", request: ACTION_IDLE };
  }
}
