import {
  agentConfigPath,
  loadThreadSessions,
  saveAgentConfig,
  saveThreadSession,
  type AgentConfig,
} from "./config";
import { runAgentTurn, type TurnAttachment } from "./runtimes";

export type PollTurn = {
  turnId: string;
  postId: string;
  rootId: string;
  spaceId: string;
  spaceName: string;
  askedBy: string;
  prompt: string;
  createdAt: string;
  isFollowUp: boolean;
  guestMode?: boolean;
  boundSpaceId?: string | null;
  channelId?: string | null;
  channelKind?: "imessage" | "whatsapp" | "slack" | null;
  channelChatTitle?: string | null;
  inboundAttachments?: TurnAttachment[];
};

export type PollResponse = {
  ok: boolean;
  workspaceId: string;
  workspaceName: string;
  agent: {
    id: string;
    name: string;
    runtime: string;
    model: string | null;
    machineName: string | null;
    cwd: string | null;
    accessMode: "full" | "contained";
    paused: boolean;
  };
  turns: PollTurn[];
};

const ACTIVE_POLL_MS = 3_000;
const IDLE_POLL_MS = 5_000;

export async function pollOnce(config: AgentConfig, claim = true): Promise<PollResponse> {
  const url = `${config.endpoint.replace(/\/+$/u, "")}/agent/poll`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      machineName: config.machineName,
      model: config.model ?? undefined,
      cwd: config.cwd,
      claim,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => null)) as PollResponse | { ok: false; message?: string } | null;
  if (!response.ok || !body || !body.ok) {
    const msg = (body as { message?: string } | null)?.message || `HTTP ${response.status}`;
    throw Object.assign(new Error(`Poll failed: ${msg}`), { status: response.status });
  }
  return body;
}

export async function completeTurn(
  config: AgentConfig,
  payload: {
    turnId: string;
    status: "answered" | "failed";
    text?: string;
    reason?: string;
    recap?: string;
    attachments?: TurnAttachment[];
  },
): Promise<{ ok: boolean; postId: string | null }> {
  const url = `${config.endpoint.replace(/\/+$/u, "")}/agent/turn`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json().catch(() => null)) as { ok: boolean; postId: string | null } | null;
  if (!response.ok || !body) throw new Error(`Turn submit failed: HTTP ${response.status}`);
  return body;
}

export async function runLoop(initialConfig: AgentConfig, cliEntryPath: string): Promise<void> {
  let config = { ...initialConfig };
  const configPath = agentConfigPath(config.id);
  const controller = new AbortController();
  const inFlight = new Set<string>();
  const threadLocks = new Map<string, Promise<void>>();
  let stopping = false;

  const stop = (sig: string) => {
    if (stopping) return;
    stopping = true;
    log(config, `Received ${sig}, draining ${inFlight.size} active turn(s)...`);
    controller.abort();
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));

  log(
    config,
    `Started ${config.runtime} agent "${config.name}" (${config.id}) on ${config.machineName} in ${config.cwd} -> ${config.endpoint}`,
  );

  const handleTurn = async (turn: PollTurn) => {
    const previous = threadLocks.get(turn.rootId) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(async () => {
        if (stopping) return;
        const sessions = loadThreadSessions(config.id);
        const existingSession = turn.isFollowUp && !turn.guestMode ? (sessions[turn.rootId] ?? null) : null;
        log(
          config,
          `Running turn ${turn.turnId} in #${turn.spaceName}${turn.guestMode ? " [guest-contained]" : ""} (thread ${turn.rootId.slice(0, 8)}${existingSession ? ", resuming" : ""})`,
        );
        try {
          const out = await runAgentTurn(config, {
            prompt: turn.prompt,
            rootId: turn.rootId,
            sessionId: existingSession,
            signal: controller.signal,
            cliEntryPath,
            configPath,
            guestMode: Boolean(turn.guestMode),
            boundSpaceId: turn.boundSpaceId ?? null,
            inboundAttachments: turn.inboundAttachments ?? [],
          });
          if (out.sessionId && !turn.guestMode) saveThreadSession(config.id, turn.rootId, out.sessionId);
          const posted = await completeTurn(config, {
            turnId: turn.turnId,
            status: "answered",
            text: out.text,
            ...(out.attachments && out.attachments.length ? { attachments: out.attachments } : {}),
          });
          log(config, `Answered turn ${turn.turnId}${posted.postId ? ` -> post ${posted.postId}` : " (no reply)"}`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message === "model_interrupted") {
            log(config, `Turn ${turn.turnId} interrupted during shutdown.`);
            return;
          }
          log(config, `Turn ${turn.turnId} failed: ${message}`);
          await completeTurn(config, {
            turnId: turn.turnId,
            status: "failed",
            reason: message.slice(0, 180),
          }).catch((submitErr) => log(config, `Failed to report failure: ${String(submitErr)}`));
        } finally {
          inFlight.delete(turn.turnId);
        }
      });
    threadLocks.set(turn.rootId, run);
    await run;
    if (threadLocks.get(turn.rootId) === run) threadLocks.delete(turn.rootId);
  };

  let lastActivityAt = Date.now();
  while (!stopping) {
    try {
      const polled = await pollOnce(config, true);
      // Sync remote settings changed from Web / Mac / iOS.
      let changed = false;
      if (polled.agent.model && polled.agent.model !== config.model) {
        config.model = polled.agent.model;
        changed = true;
      }
      if (polled.agent.cwd && polled.agent.cwd !== config.cwd) {
        config.cwd = polled.agent.cwd;
        changed = true;
      }
      if (polled.agent.accessMode && polled.agent.accessMode !== config.accessMode) {
        config.accessMode = polled.agent.accessMode;
        changed = true;
      }
      if (polled.agent.name && polled.agent.name !== config.name) {
        config.name = polled.agent.name;
        changed = true;
      }
      if (changed) saveAgentConfig(config);

      for (const turn of polled.turns) {
        if (inFlight.has(turn.turnId)) continue;
        inFlight.add(turn.turnId);
        lastActivityAt = Date.now();
        void handleTurn(turn);
      }
    } catch (error) {
      const status = (error as { status?: number }).status;
      log(config, error instanceof Error ? error.message : String(error));
      if (status === 401 || status === 404) {
        log(config, "Agent token was revoked or agent removed. Exiting.");
        break;
      }
      await sleep(10_000, controller.signal);
      continue;
    }

    const waitMs = inFlight.size > 0 || Date.now() - lastActivityAt < 60_000 ? ACTIVE_POLL_MS : IDLE_POLL_MS;
    await sleep(waitMs, controller.signal);
  }

  await Promise.allSettled([...threadLocks.values()]);
  log(config, "Stopped cleanly.");
}

function log(config: AgentConfig, message: string) {
  console.log(`[${new Date().toISOString()}] [${config.runtime}:${config.name}] ${message}`);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
