/**
 * Zo Feed runs the Zo install (pronto-zo-reset ticket 06): Add contact → Agent →
 * Zo signs the Owner in to Zo in their browser (ADR 0069), lets them pick a Zo agent,
 * and installs it as an Agent Contact. These are the names the server, the web
 * app and the iOS app share (ADR 0060: one state machine, the same state names
 * on every client). The server's API is `POST /api/studio/zo-setup`.
 */

/** Where one installation stands. The server persists these; each waiting one has a deadline. */
export const ZO_INSTALLATION_STATES = [
  "signing_in",
  "choosing",
  "installing",
  "verifying",
  "ready",
  "repairing",
  "failed",
  "removing",
  "removed",
] as const;
export type ZoInstallationState = (typeof ZO_INSTALLATION_STATES)[number];

/** The step a job is on, or the step that failed. */
export const ZO_SETUP_STEPS = ["sign_in", "choose", "check", "prepare", "deploy", "verify", "remove"] as const;
export type ZoSetupStep = (typeof ZO_SETUP_STEPS)[number];

/** Why a Zo sign-in is open: a new install, or a repair or removal of an existing one. */
export type ZoSignInPurpose = "install" | "repair" | "remove";

/** Which Zo agent answers: the Owner's own default agent, another existing one, or a new one. */
export type ZoAgentChoice =
  { kind: "default" } | { kind: "existing"; zoAgentId: string } | { kind: "new"; name: string; model: string };

/** The Zo Feed Agent Contact an installation belongs to. */
export interface ZoSetupAgent {
  agentId: string;
  contactId: string | null;
  name: string;
}

/**
 * One installation as its Owner sees it. `signing_in` covers every open Zo
 * sign-in: a new install's, and a repair's or removal's (`purpose`), while it
 * waits for the Owner to approve Zo Feed on Zo's page. `signInUrl` is that page;
 * Zo sends the Owner back to `redirectUri`, which the iOS app catches. The
 * other states are the installation's own.
 */
export type ZoSetupView =
  | {
      state: "signing_in";
      id: string;
      purpose: ZoSignInPurpose;
      signInUrl: string;
      redirectUri: string;
      expiresAt: string;
      agent: ZoSetupAgent | null;
    }
  | { state: "choosing"; id: string; expiresAt: string }
  | { state: "installing" | "verifying" | "repairing" | "removing"; id: string; agent: ZoSetupAgent; step: ZoSetupStep }
  | { state: "ready"; id: string; agent: ZoSetupAgent; zoAgentName: string | null; workspaceName: string | null }
  | {
      state: "failed";
      id: string;
      agent: ZoSetupAgent | null;
      step: ZoSetupStep;
      reason: string;
      /** `start_again`: nothing was made, so setup starts over; `repair`: try again in place. */
      retry: "start_again" | "repair";
    }
  | { state: "removed"; id: string; agent: ZoSetupAgent };

/** A Zo agent the Owner can connect, from `zo.agent.list` and their own `default_agent_id`. */
export interface ZoAgentOption {
  id: string;
  name: string;
  /** The Owner's own default agent, preselected: it acts with their Zo access. */
  isDefault: boolean;
  model: string | null;
  /** Already an Agent Contact here: setup offers Repair for it instead of a second install. */
  connected: { installationId: string; agentId: string; contactId: string | null; name: string } | null;
}

/** What the Owner chooses from once signed in. */
export interface ZoSetupOptions {
  workspaces: { id: string; name: string; canInstall: boolean; reason: string | null }[];
  /** The workspace `agents` are in. */
  workspaceId: string | null;
  agents: ZoAgentOption[];
  /** Zo's chat models, for a new agent, with Zo's own default first. */
  models: { id: string; label: string }[];
}

/**
 * The setup screen's states: one flow value on the web (`ZoSetupFlow` in zo-agent-setup.tsx) and one
 * Swift enum on iOS, with these names (ADR 0060). `picking` and `naming` are the two halves of the
 * server's `choosing`; `starting` and `error` are the screen's own.
 */
export const ZO_SETUP_FLOW_KINDS = [
  "starting",
  "signing_in",
  "picking",
  "naming",
  "installing",
  "verifying",
  "repairing",
  "removing",
  "ready",
  "failed",
  "removed",
  "error",
] as const;
export type ZoSetupFlowKind = (typeof ZO_SETUP_FLOW_KINDS)[number];

/** The one sentence below the picker (web and iOS say the same). */
export const ZO_AGENT_ACCESS_NOTE = "Whoever tags or messages this Agent can ask it to use that Zo agent’s access.";

/**
 * The one sentence under a job's progress, with the Agent's name. An install
 * or repair runs on Zo Feed's server, so its screen can close; a removal stays
 * open, since Delete contact deletes the Contact from the screen once Zo is
 * done. Web and iOS say the same.
 */
export function zoJobNote(job: "install" | "repair" | "remove", name: string): string {
  if (job === "remove") return "This takes a minute or two.";
  return job === "repair"
    ? "This usually takes 5 to 10 minutes. You can close this. Zo Feed finishes in the background."
    : `This usually takes 5 to 10 minutes. You can close this. ${name} will say hello in your Chat and post in Home when it’s ready.`;
}

/**
 * The sign-in step's two sentences, with what it is for ("connect one of your
 * Zo agents", "repair Scout") and when it ends. Zo preselects a service
 * account on its page, so the lead says to approve as You. Web and iOS say the same.
 */
export function zoSignInLead(what: string): string {
  return `To ${what}, continue to Zo and approve Zo Feed as You. Zo then brings you back to Zo Feed.`;
}
export function zoSignInWaiting(until: string): string {
  return `Waiting for you to approve Zo Feed on Zo · this sign-in works until ${until}.`;
}

/** The Zo path's detail in Add contact → Agent (`AGENT_SETUP_PATHS`), on web and iOS. */
export const ZO_SETUP_DETAIL = "Sign in to Zo and pick one of your Zo agents. Zo Feed connects it for you.";

/**
 * Edit contact for a Zo Agent that Zo Feed didn't install (one a main Zo agent
 * installed, or a setup link set up), in place of Copy setup instructions:
 * those aren't repaired, but set up again from scratch (pronto-zo-reset
 * ticket 08). Web and iOS say the same.
 */
export const ZO_REINSTALL_NOTE =
  "Zo Feed sets up Zo agents itself now. To set this one up again, delete its contact, then add it with Add contact → Agent → Zo.";

/** What each step shows while the job runs (web and iOS say the same). */
export const ZO_SETUP_STEP_LABELS: Readonly<Record<ZoSetupStep, string>> = {
  sign_in: "Signing in to Zo",
  choose: "Choosing a Zo agent",
  check: "Checking your Zo workspace",
  prepare: "Connecting Zo Feed in Zo",
  deploy: "Deploying Zo Feed’s Functions",
  verify: "Checking everything is connected",
  remove: "Removing Zo Feed from Zo",
};

/**
 * How often a client reads the setup while it waits. A read while signing in
 * asks only Zo Feed: the web screen sees the callback tab finish on its next
 * read, and reads at once when its window is focused again.
 */
export const ZO_SETUP_POLL_MS: Readonly<Record<"signing_in" | "job", number>> = { signing_in: 3_000, job: 3_000 };

/**
 * Where a Zo sign-in ended once Zo sent the Owner back to Zo Feed, for the
 * callback page and the iOS app (`finish_sign_in`).
 */
export const ZO_SIGN_IN_OUTCOMES = [
  "signed_in",
  "denied",
  "expired",
  "failed",
  "busy",
  "pending",
  "not_found",
  "wrong_account",
  "wrong_issuer",
  "signed_out",
] as const;
export type ZoSignInResult = (typeof ZO_SIGN_IN_OUTCOMES)[number];

/** What the callback page and the app say for each outcome (web and iOS say the same). */
export const ZO_SIGN_IN_RESULT_COPY: Readonly<Record<ZoSignInResult, { heading: string; description: string }>> = {
  signed_in: { heading: "Signed in to Zo", description: "Go back to Zo Feed to finish. You can close this tab." },
  pending: {
    heading: "Finishing your Zo sign-in",
    description: "Go back to Zo Feed. It carries on there. You can close this tab.",
  },
  denied: {
    heading: "Zo sign-in cancelled",
    description: "You didn’t approve Zo Feed on Zo, so nothing changed. You can close this tab.",
  },
  expired: {
    heading: "This sign-in expired",
    description: "Sign-ins last ten minutes. Go back to Zo Feed and try again.",
  },
  failed: {
    heading: "That didn’t work",
    description: "Zo didn’t finish signing you in, so nothing changed. Go back to Zo Feed and try again.",
  },
  busy: {
    heading: "Zo is busy",
    description: "Zo couldn’t finish the sign-in just now. Go back to Zo Feed and try again in a minute.",
  },
  not_found: {
    heading: "This sign-in isn’t open",
    description: "It may have finished already. Go back to Zo Feed to check.",
  },
  wrong_account: {
    heading: "Signed in as someone else",
    description:
      "This browser is signed in to Zo Feed as someone other than the person who started Zo setup, so nothing changed.",
  },
  wrong_issuer: {
    heading: "That didn’t come from Zo",
    description: "Zo Feed only accepts Zo’s own answer, so nothing changed. Go back to Zo Feed and try again.",
  },
  signed_out: {
    heading: "Sign in to Zo Feed first",
    description:
      "Zo sent you back to a browser that isn’t signed in to Zo Feed. Sign in here, then start Zo setup again.",
  },
};

/** The longest Zo Feed Agent name, as in Add contact. */
export const ZO_AGENT_NAME_MAX = 80;
