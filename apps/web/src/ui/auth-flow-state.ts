export const AUTH_FLOW_STATES = [
  "entry",
  "pending",
  "denied",
  "expired",
  "retry",
  "already-authorized",
  "success",
  "return-to-client",
] as const;

export type AuthFlowState = (typeof AUTH_FLOW_STATES)[number];

export const AUTH_FLOW_RESULT_STATES = AUTH_FLOW_STATES.filter(
  (state): state is Exclude<AuthFlowState, "entry"> => state !== "entry",
);

export function isAuthFlowResultState(value: string): value is Exclude<AuthFlowState, "entry"> {
  return AUTH_FLOW_RESULT_STATES.includes(value as Exclude<AuthFlowState, "entry">);
}

export function resolveAuthFlowResultState(state: string | undefined): Exclude<AuthFlowState, "entry"> | undefined {
  if (state === undefined || state === "entry") return undefined;
  return isAuthFlowResultState(state) ? state : "retry";
}

const AUTH_FLOW_COPY: Record<
  AuthFlowState,
  {
    readonly heading: string;
    readonly description: string;
    readonly actionLabel: string;
  }
> = {
  entry: {
    heading: "Continue to Zo Feed",
    description: "Use your email to receive a five-minute sign-in link.",
    actionLabel: "Send link",
  },
  pending: {
    heading: "Check your email",
    description: "The link expires in five minutes and can be used once.",
    actionLabel: "Open my email app",
  },
  denied: {
    heading: "Authorization denied",
    description: "Nothing was shared with the requesting client.",
    actionLabel: "Return safely",
  },
  expired: {
    heading: "This request expired",
    description: "Start again to receive a fresh, single-use request.",
    actionLabel: "Start again",
  },
  retry: {
    heading: "Try again",
    description: "The request could not finish. No authorization was granted.",
    actionLabel: "Retry",
  },
  "already-authorized": {
    heading: "Already authorized",
    description: "This client already has the coarse access you approved.",
    actionLabel: "Review authorization",
  },
  success: {
    heading: "Authorization complete",
    description: "Zo Feed confirmed the request.",
    actionLabel: "Continue",
  },
  "return-to-client": {
    heading: "Return to your agent",
    description: "You may close this window and continue in the requesting client.",
    actionLabel: "Close this window",
  },
};

export function getAuthFlowCopy(state: AuthFlowState) {
  return AUTH_FLOW_COPY[state];
}
