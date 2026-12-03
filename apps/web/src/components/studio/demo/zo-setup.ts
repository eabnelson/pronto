import type { ZoSetupOptions, ZoSetupStep, ZoSetupView, ZoSignInPurpose } from "../../../shared/zo-setup";

/**
 * Add contact → Agent → Zo in the demo (ticket 06, demo parity): the same
 * `/api/studio/zo-setup` answers as the server, from sample data. Zo
 * "approves" the sign-in on the next read, and each read moves the install one
 * step on. Nothing reaches Zo.
 */
type Row = {
  id: string;
  state: ZoSetupView["state"];
  purpose: ZoSignInPurpose;
  signingIn: boolean;
  step: ZoSetupStep;
  agent: { agentId: string; contactId: string | null; name: string } | null;
  zoAgentId: string | null;
  zoAgentName: string | null;
  previous: "ready" | "failed" | null;
  expiresAt: string;
};

const WORKSPACE = { id: "demo-wsp", name: "Aaron’s workspace" };
const AGENTS = [
  { id: "demo-zo-default", name: "Aaron’s agent", isDefault: true, model: "zo:openai/gpt-6-luna" },
  { id: "demo-zo-research", name: "Research", isDefault: false, model: "zo:anthropic/claude-sonnet-5-5" },
];
const MODELS = [
  { id: "zo:openai/gpt-6-luna", label: "GPT-6 Luna" },
  { id: "zo:anthropic/claude-sonnet-5-5", label: "Sonnet 5.5" },
];
const INSTALL: readonly ZoSetupStep[] = ["check", "prepare", "deploy", "verify"];
/** Where Continue to Zo goes in the demo, and the callback it names: Zo Feed's own pages. */
export const DEMO_SIGN_IN_URL = "/oauth/done?result=signed_in";
const DEMO_REDIRECT_URI = "https://pronto.ooo/api/oauth/callback";

export class DemoZoError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function createDemoZoSetup(input: {
  /** Makes the Agent Contact, as `cloud.agent.create` does in the demo. */
  createAgent: (name: string, photo: string | undefined) => { id: string; contactId: string | null };
  /** Shows the Agent as connected (an always-on Agent, woken by webhook), or not. */
  connect: (agentId: string, connected: boolean) => void;
}) {
  const rows = new Map<string, Row>();
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const find = (id: unknown) => {
    const row = typeof id === "string" ? rows.get(id) : undefined;
    if (!row) throw new DemoZoError("not_found", "That setup is unavailable.");
    return row;
  };
  const view = (row: Row): ZoSetupView => {
    // Continue to Zo opens Zo Feed's own "Signed in to Zo" page in the demo: nothing reaches Zo, and the next read approves.
    if (row.signingIn)
      return {
        state: "signing_in",
        id: row.id,
        purpose: row.purpose,
        signInUrl: DEMO_SIGN_IN_URL,
        redirectUri: DEMO_REDIRECT_URI,
        expiresAt: row.expiresAt,
        agent: row.agent,
      };
    switch (row.state) {
      case "choosing":
        return { state: "choosing", id: row.id, expiresAt: row.expiresAt };
      case "installing":
      case "verifying":
      case "repairing":
      case "removing":
        return { state: row.state, id: row.id, agent: row.agent!, step: row.step };
      case "ready":
        return {
          state: "ready",
          id: row.id,
          agent: row.agent!,
          zoAgentName: row.zoAgentName,
          workspaceName: WORKSPACE.name,
        };
      case "failed":
        return {
          state: "failed",
          id: row.id,
          agent: row.agent,
          step: row.step,
          reason: "The demo couldn’t finish this step.",
          retry: row.agent ? "repair" : "start_again",
        };
      case "removed":
        return { state: "removed", id: row.id, agent: row.agent! };
      default:
        throw new DemoZoError("not_found", "That setup is unavailable.");
    }
  };
  /** One read: the sign-in is approved, or the job takes its next step. */
  const advance = (row: Row) => {
    if (row.signingIn) {
      row.signingIn = false;
      if (row.purpose === "install") {
        row.state = "choosing";
        row.expiresAt = later(15);
      }
      row.step = row.purpose === "remove" ? "remove" : "check";
      return;
    }
    if (row.state === "removing") {
      row.state = "removed";
      input.connect(row.agent!.agentId, false);
      return;
    }
    if (!["installing", "verifying", "repairing"].includes(row.state)) return;
    const next = INSTALL[INSTALL.indexOf(row.step) + 1];
    if (next) {
      row.step = next;
      if (next === "verify" && row.state === "installing") row.state = "verifying";
      return;
    }
    row.state = "ready";
    input.connect(row.agent!.agentId, true);
  };
  const reopen = (row: Row, purpose: "repair" | "remove") => {
    if (row.state !== "ready" && row.state !== "failed")
      throw new DemoZoError("conflict", "This installation is busy. Wait for it to finish.");
    Object.assign(row, {
      previous: row.state,
      state: purpose === "repair" ? "repairing" : "removing",
      purpose,
      signingIn: true,
      expiresAt: later(10),
    });
    return view(row);
  };

  return {
    handle(body: Record<string, unknown>): { setup?: ZoSetupView | null; options?: ZoSetupOptions } {
      switch (body.op) {
        case "start": {
          if (typeof body.replaces === "string") rows.delete(body.replaces);
          const row: Row = {
            id: `demo-zo-${crypto.randomUUID()}`,
            state: "signing_in",
            purpose: "install",
            signingIn: true,
            step: "sign_in",
            agent: null,
            zoAgentId: null,
            zoAgentName: null,
            previous: null,
            expiresAt: later(10),
          };
          rows.set(row.id, row);
          return { setup: view(row) };
        }
        case "read": {
          const row = find(body.setupId);
          advance(row);
          return { setup: view(row) };
        }
        // The iOS app hands over Zo's redirect; in the demo it approves at once.
        case "finish_sign_in": {
          const row = find(body.setupId);
          if (row.signingIn) advance(row);
          return { setup: view(row) };
        }
        case "options": {
          find(body.setupId);
          const connected = new Map(
            [...rows.values()]
              .filter((row) => row.zoAgentId && row.state !== "removed")
              .map((row) => [row.zoAgentId!, row]),
          );
          return {
            options: {
              workspaces: [{ ...WORKSPACE, canInstall: true, reason: null }],
              workspaceId: WORKSPACE.id,
              models: MODELS,
              agents: AGENTS.map((agent) => ({
                ...agent,
                connected: connected.has(agent.id)
                  ? {
                      installationId: connected.get(agent.id)!.id,
                      agentId: connected.get(agent.id)!.agent!.agentId,
                      contactId: connected.get(agent.id)!.agent!.contactId,
                      name: connected.get(agent.id)!.agent!.name,
                    }
                  : null,
              })),
            },
          };
        }
        case "choose": {
          const row = find(body.setupId);
          if (row.state !== "choosing") throw new DemoZoError("conflict", "Setup has moved on.");
          const agent = body.agent as { kind: string; zoAgentId?: string; name?: string };
          const profile = body.profile as { name: string; photo?: string };
          const zoAgentId =
            agent.kind === "default"
              ? AGENTS[0]!.id
              : agent.kind === "existing"
                ? agent.zoAgentId!
                : `demo-zo-new-${crypto.randomUUID().slice(0, 8)}`;
          const taken = [...rows.values()].find((other) => other.zoAgentId === zoAgentId && other.state !== "removed");
          if (taken)
            throw new DemoZoError(
              "conflict",
              `This Zo agent is already connected as ${taken.agent!.name}. Repair it instead.`,
              {
                connected: {
                  installationId: taken.id,
                  agentId: taken.agent!.agentId,
                  contactId: taken.agent!.contactId,
                  name: taken.agent!.name,
                },
              },
            );
          const made = input.createAgent(profile.name.trim() || "Zo", profile.photo);
          Object.assign(row, {
            state: "installing",
            step: "check",
            zoAgentId,
            agent: { agentId: made.id, contactId: made.contactId, name: profile.name.trim() || "Zo" },
            zoAgentName:
              agent.kind === "new"
                ? (agent.name ?? "New agent")
                : (AGENTS.find((item) => item.id === zoAgentId)?.name ?? null),
          });
          return { setup: view(row) };
        }
        case "repair": {
          const row = find(body.setupId);
          if (typeof body.fromSetupId === "string") {
            rows.delete(body.fromSetupId);
            if (row.state !== "ready" && row.state !== "failed")
              throw new DemoZoError("conflict", "This installation is busy.");
            Object.assign(row, {
              previous: row.state,
              state: "repairing",
              purpose: "repair",
              signingIn: false,
              step: "check",
            });
            return { setup: view(row) };
          }
          return { setup: reopen(row, "repair") };
        }
        case "remove":
          return { setup: reopen(find(body.setupId), "remove") };
        case "cancel": {
          const row = find(body.setupId);
          if (row.state === "signing_in" || row.state === "choosing" || (row.state === "failed" && !row.agent)) {
            rows.delete(row.id);
            return { setup: null };
          }
          if (row.signingIn && row.previous) {
            Object.assign(row, { state: row.previous, signingIn: false, previous: null });
            return { setup: view(row) };
          }
          throw new DemoZoError("conflict", "There’s nothing to cancel.");
        }
        case "installation": {
          const found = [...rows.values()].reverse().find((row) => row.agent?.agentId === body.agentId);
          return { setup: found ? view(found) : null };
        }
        default:
          throw new DemoZoError("invalid_input", "That request isn’t one Zo setup understands.");
      }
    },
  };
}
