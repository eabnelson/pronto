import { workspaceProtocol } from "@zo-feed/contracts/feed";
import { liveListPage } from "./live-list";
/**
 * The workspace server as a Zo Function (Node 22).
 *
 * Two ways in, one set of actions:
 * - HTTP, on a public Website route, for the apps. The caller is the person
 *   named by the Zo ID token in `Authorization`; the server checks the token's
 *   signature, issuer, audience and expiry itself.
 * - Direct invocation, for agents. Zo's run record says who called.
 *
 * It never receives a Zo access token and never logs a token. So it cannot ask
 * Zo what a person may see: the app that signed them in asks, and sends which
 * agents Zo showed them. Someone who called this route without the app could
 * name agents Zo hides from them; what they could then do is tag one, which
 * every member could do before agents were shown per person.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { migrateAccess } from "./access";
import { zoAgents } from "./agents";
import { createServer, type Caller, type Server } from "./core";
import { migrate, zoDb, zoInvoke, type ZoClient } from "./db";
import { zoDirectory, zoGroups } from "./directory";
import { answer } from "./envelope";
import { zoFiles, type FileStore } from "./files";
import { handleMcpRequest } from "./mcp";
import { catchUp, copyFeed, filesToMove, moveFiles, stillToMove, untouchedSinceCopy } from "./move";
import { zoTags } from "./tags";

declare const __ZO_FEED_CONFIG__: {
  workspaceId: string;
  workspaceName: string;
  databaseId: string;
  ownersGroupId: string;
  /** The Knowledge folder that holds the files of Posts. Without it, Posts carry no files. */
  uploadsFolderId?: string;
  /** An earlier setup's protected database, copied into `databaseId` before anyone is served. */
  movingFrom?: string;
  /** The group that may use and view this Function. An agent given a place in a Space is added to it. */
  agentsGroupId?: string;
  /** The sign-in clients whose ID tokens this server accepts. */
  clientIds: string[];
  version: string;
  /** The app's server template this was made from, so an app with a newer one can offer an update. */
  template?: string;
};
const CONFIG = __ZO_FEED_CONFIG__;
const ISSUER = "https://auth.zo.computer";

type Context = { runId: string; zo: ZoClient };

let readyServer: Server | null = null;
// Bounded single-flight cold-start migration: concurrent cold requests share one
// migrate(db) run, while a stalled start times out and clears so it never wedges the isolate.
let startingServer: Promise<Server> | null = null;
const runZo = new AsyncLocalStorage<ZoClient>();
const zo: ZoClient = { request: (method, path, body) => runZo.getStore()!.request(method, path, body) };
const db = zoDb(zo, CONFIG.databaseId);
const files: FileStore | null = CONFIG.uploadsFolderId ? zoFiles(zo, CONFIG.uploadsFolderId) : null;
/** Set once no file is left to move, so `/health` stops asking. */
let settled = false;
/** Set once the server has started, so `/health` never waits on a start or a copy. */
let live = false;
let publicOrigin: string | undefined;
function serverFor(origin?: string): Promise<Server> {
  if (origin && !publicOrigin) publicOrigin = origin;
  if (readyServer) return Promise.resolve(readyServer);
  if (!startingServer) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Server startup timed out.")), 30_000);
    });
    const work = migrate(db)
      // An earlier install's rows come over before anyone is served, so nobody sees an empty feed.
      .then(() => (CONFIG.movingFrom ? copyFeed(zoDb(zo, CONFIG.movingFrom), db, CONFIG.movingFrom) : false))
      .then(() =>
        createServer({
          db,
          directory: zoDirectory(zo, CONFIG),
          config: {
            workspaceId: CONFIG.workspaceId,
            agentsGroupId: CONFIG.agentsGroupId,
            functionId: process.env.ZO_RESOURCE_ID,
            get publicOrigin() {
              return publicOrigin;
            },
          },
          agents: zoAgents(zo),
          groups: zoGroups(zo),
          tags: zoTags(zo, CONFIG.workspaceId),
          ...(files ? { files } : {}),
        }),
      )
      .then((server) => {
        live = true;
        readyServer = server;
        return server;
      });
    // Prevent an unhandled rejection if `timeout` settles before `work` rejects.
    void work.catch(() => undefined);
    const raced = Promise.race([work, timeout]);
    startingServer = raced;
    void raced
      .catch(() => undefined)
      .finally(() => {
        if (timer) clearTimeout(timer);
        if (startingServer === raced) startingServer = null;
      });
  }
  return startingServer;
}

const bytes = (value: string) =>
  Uint8Array.from(
    atob(
      value
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(value.length / 4) * 4, "="),
    ),
    (c) => c.charCodeAt(0),
  );
const json = (value: string) => JSON.parse(new TextDecoder().decode(bytes(value))) as Record<string, unknown>;

let keys: { at: number; set: (JsonWebKey & { kid?: string })[] } | null = null;
async function signingKeys(refresh = false) {
  if (!keys || refresh || Date.now() - keys.at > 3_600_000) {
    const meta = (await (await fetch(`${ISSUER}/.well-known/oauth-authorization-server`)).json()) as {
      jwks_uri: string;
    };
    const set = (await (await fetch(meta.jwks_uri)).json()) as { keys?: (JsonWebKey & { kid?: string })[] };
    keys = { at: Date.now(), set: set.keys ?? [] };
  }
  return keys.set;
}

/** The person a Zo ID token names, or null when the token is not one this server accepts. */
async function personFrom(token: string): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: Record<string, unknown>, claims: Record<string, unknown>;
  try {
    header = json(parts[0]!);
    claims = json(parts[1]!);
  } catch {
    return null;
  }
  if (header.alg !== "ES256" || claims.iss !== ISSUER) return null;
  if (typeof claims.aud !== "string" || !CONFIG.clientIds.includes(claims.aud)) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  const find = (set: (JsonWebKey & { kid?: string })[]) =>
    set.find((key) => key.kid === header.kid) ?? (set.length === 1 && header.kid === undefined ? set[0] : undefined);
  const jwk = find(await signingKeys()) ?? find(await signingKeys(true));
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    bytes(parts[2]!),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  return valid ? claims.sub.replace(/^user:/, "") : null;
}

/**
 * Records a failure in the run's logs: the action and what went wrong, never
 * what anyone wrote. A Zo refusal carries its request id; Postgres its code.
 */
function reporter(ctx: Context) {
  return (actionId: string, error: unknown) => {
    const failure = error as { name?: string; code?: string; sqlstate?: string; message?: string };
    const entry = {
      event: "action_failed",
      action: actionId,
      kind: failure?.name ?? typeof error,
      code: failure?.sqlstate ?? failure?.code ?? null,
      error: String(failure?.message ?? error).slice(0, 500),
    };
    console.error(JSON.stringify(entry));
    try {
      ctx.zo.log?.(entry);
    } catch {
      // Logging must never be why a request fails.
    }
  };
}

/**
 * Whether a move from an earlier install is unfinished. Only an install that
 * moved has anything to ask, and the answer is given up on quickly, so
 * `/health` stays quick even while the database wakes.
 */
async function stillMoving(): Promise<boolean> {
  if (settled || !files || !CONFIG.movingFrom) return false;
  try {
    const pending = await Promise.race([
      stillToMove(db, CONFIG.movingFrom),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000)),
    ]);
    if (pending === false && live) settled = true;
    return pending ?? false;
  } catch {
    return false;
  }
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

/** HTTP: the apps' and external/local agents' way in. */
export default function handler(request: Request, ctx: Context): Promise<Response> {
  const started = Date.now();
  return runZo.run(ctx.zo, handleRequest, request, ctx).then((response) => {
    const headers = new Headers(response.headers);
    if (!headers.has("server-timing")) {
      headers.set("server-timing", `app;dur=${Math.max(0, Date.now() - started)}`);
    }
    return new Response(response.body, { status: response.status, headers });
  });
}

async function handleRequest(request: Request, ctx: Context): Promise<Response> {
  const started = Date.now();
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const origin = url.origin;
  try {
    // Anyone can read this, so it names no workspace: a caller asks whether this is the server for one it already knows.
    if (request.method === "GET" && path.endsWith("/health"))
      return reply(200, {
        service: "zo-feed",
        version: CONFIG.version,
        protocol: workspaceProtocol,
        serves: url.searchParams.get("workspace") === CONFIG.workspaceId,
        // The sign-in clients this server takes tokens from. An app that is not among them asks an owner to add it.
        clients: CONFIG.clientIds,
        template: CONFIG.template ?? null,
        // Its database and files belong to the workspace, not to whoever set it up.
        shared: true,
        // Files an earlier install kept are still to be moved; an owner's app finishes it.
        moving: await stillMoving(),
      });
    const auth = request.headers.get("authorization") ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";

    // Connected local & external agents: poll pending mentions, complete turns, or speak Streamable HTTP MCP.
    if (path.endsWith("/agent/poll") && request.method === "POST") {
      const server = await serverFor(origin);
      const agent = bearer ? await server.authenticateExternalAgent(bearer) : null;
      if (!agent) return reply(401, { ok: false, message: "Invalid or revoked agent token." });
      const body = (await request.json().catch(() => ({}))) as {
        machineName?: string;
        model?: string;
        cwd?: string;
        claim?: boolean;
        hourly?: boolean;
      };
      const polled = await server.pollExternalAgent(agent.id, body);
      if (!polled) return reply(404, { ok: false, message: "Agent no longer exists." });
      return reply(200, {
        ok: true,
        workspaceId: CONFIG.workspaceId,
        workspaceName: CONFIG.workspaceName,
        hourly: body.hourly === true,
        agent: {
          id: polled.agent.id,
          name: polled.agent.display_name,
          runtime: polled.agent.runtime,
          model: polled.agent.model,
          machineName: polled.agent.machine_name,
          cwd: polled.agent.cwd,
          accessMode: polled.agent.access_mode,
          createdBy: polled.agent.created_by,
          paused: polled.agent.paused,
        },
        turns: polled.turns,
      });
    }
    if (path.endsWith("/agent/turn") && request.method === "POST") {
      const server = await serverFor(origin);
      const agent = bearer ? await server.authenticateExternalAgent(bearer) : null;
      if (!agent) return reply(401, { ok: false, message: "Invalid or revoked agent token." });
      const body = (await request.json().catch(() => ({}))) as {
        turnId?: string;
        status?: "answered" | "failed";
        text?: string;
        reason?: string;
        recap?: string;
        attachments?: Array<{ name: string; mimeType: string; dataBase64?: string; url?: string }>;
      };
      const result = await server.completeExternalAgentTurn(agent.id, {
        turnId: String(body.turnId ?? ""),
        status: body.status === "failed" ? "failed" : "answered",
        ...(typeof body.text === "string" ? { text: body.text } : {}),
        ...(typeof body.reason === "string" ? { reason: body.reason } : {}),
        ...(typeof body.recap === "string" ? { recap: body.recap } : {}),
        ...(Array.isArray(body.attachments) ? { attachments: body.attachments } : {}),
      });
      return reply(200, result);
    }

    // Channel relays (iMessage, WhatsApp): heartbeat, poll outbound queue, ingest tagged messages, ack deliveries.
    if (path.endsWith("/channels/poll") && request.method === "POST") {
      const server = await serverFor(origin);
      const channel = bearer ? await server.authenticateChannel(bearer) : null;
      if (!channel) return reply(401, { ok: false, message: "Invalid or revoked channel token." });
      const body = (await request.json().catch(() => ({}))) as {
        hourly?: boolean;
        hostName?: string | null;
        whatsappQr?: string | null;
        teamName?: string | null;
        ownerHandles?: Array<{
          handle: string;
          displayName?: string | null;
          firstName?: string | null;
          lastName?: string | null;
          phone?: string | null;
          email?: string | null;
          avatarUrl?: string | null;
        }>;
      };
      const polled = await server.pollChannel(channel, body);
      if (!polled) return reply(404, { ok: false, message: "Channel no longer exists." });
      return reply(200, {
        ok: true,
        workspaceId: CONFIG.workspaceId,
        workspaceName: CONFIG.workspaceName,
        // Keep the relay checking until a Zo agent's answer is ready to send.
        hourly: body.hourly === true && !polled.waiting,
        channel: {
          id: polled.channel.id,
          kind: polled.channel.kind,
          name: polled.channel.name,
          triggerTag: polled.channel.trigger_tag,
          dmWithoutTag: polled.channel.dm_without_tag,
          paused: polled.channel.paused,
        },
        outbox: polled.outbox,
      });
    }
    if (path.endsWith("/channels/ingest") && request.method === "POST") {
      const server = await serverFor(origin);
      const channel = bearer ? await server.authenticateChannel(bearer) : null;
      if (!channel) return reply(401, { ok: false, message: "Invalid or revoked channel token." });
      const body = (await request.json().catch(() => null)) as Parameters<typeof server.ingestChannelMessage>[1] | null;
      if (!body || typeof body.externalChatId !== "string" || !body.sender?.handle) {
        return reply(400, { ok: false, message: "Missing externalChatId or sender.handle." });
      }
      const result = await server.ingestChannelMessage(channel.id, body);
      return reply(200, result);
    }
    if (path.endsWith("/channels/ack") && request.method === "POST") {
      const server = await serverFor(origin);
      const channel = bearer ? await server.authenticateChannel(bearer) : null;
      if (!channel) return reply(401, { ok: false, message: "Invalid or revoked channel token." });
      const body = (await request.json().catch(() => ({}))) as {
        results?: Array<{ id: string; status: "sent" | "failed"; error?: string }>;
      };
      const result = await server.ackChannelOutbox(channel.id, Array.isArray(body.results) ? body.results : []);
      return reply(200, result);
    }
    if (path.endsWith("/channels/slack/events") && request.method === "POST") {
      const channelId = url.searchParams.get("channel") ?? "";
      if (!channelId) return reply(400, { ok: false, message: "Missing ?channel=<id> query parameter." });
      const server = await serverFor(origin);
      const rawBody = await request.text();
      const handled = await server.handleSlackEvent(channelId, rawBody, {
        timestamp: request.headers.get("x-slack-request-timestamp"),
        signature: request.headers.get("x-slack-signature"),
      });
      return reply(handled.status, handled.body);
    }
    if (path.endsWith("/channels/notify") && request.method === "POST") {
      const server = await serverFor(origin);
      const caller = bearer.startsWith("zfagent_")
        ? await server
            .authenticateExternalAgent(bearer)
            .then((agent) => (agent ? ({ kind: "agent" as const, id: agent.id, via: { kind: "agent", label: agent.runtime } }) : null))
        : bearer
          ? await personFrom(bearer).then((id) => (id ? ({ kind: "person" as const, id, via: { kind: "http", label: "Notify" } }) : null))
          : null;
      if (!caller) return reply(401, { ok: false, message: "Provide Authorization: Bearer <owner or agent token>." });
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const result = await server.handle(caller, "cloud.channel.notify", body);
      return reply(200, result);
    }
    if (path === "/live-list") {
      if (request.method === "GET") return liveListPage();
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const server = await serverFor(origin);
      const result = await server.liveList(await request.json().catch(() => null));
      return result ? reply(200, result) : reply(404, { ok: false });
    }
    if (request.method === "GET" && path.includes("/sites/")) {
      const slug = path.slice(path.lastIndexOf("/sites/") + 7).replace(/[^a-z0-9-]/giu, "");
      if (!slug) return new Response("Not found", { status: 404 });
      const server = await serverFor(origin);
      const site = await server.readSpaceSite(slug);
      if (!site) return new Response("Not found", { status: 404 });
      return new Response(site.html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=60",
          "content-security-policy": "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https:;",
        },
      });
    }

    if (path.endsWith("/mcp")) {
      if (request.method === "GET" || request.method === "DELETE") return new Response(null, { status: 405 });
      if (request.method !== "POST") return reply(405, { ok: false, message: "Method not allowed." });
      const server = await serverFor(origin);
      const actor = bearer.startsWith("zfagent_")
        ? await server.authenticateExternalAgent(bearer).then((agent) => (agent ? ({ kind: "agent", agent } as const) : null))
        : bearer
          ? await personFrom(bearer).then((id) => (id ? ({ kind: "person", id } as const) : null))
          : null;
      if (!actor) return reply(401, { ok: false, message: "Provide Authorization: Bearer <agent or owner token>." });
      const headerBound = request.headers.get("x-pronto-bound-space")?.trim() || null;
      const serverBound =
        actor.kind === "agent" ? await server.activeGuestBoundSpace(actor.agent.id, headerBound) : null;
      // A relay can confirm which guest turn it is serving. A header alone
      // must never grant a person or agent access to a Space.
      if (headerBound && headerBound !== serverBound)
        return reply(403, { ok: false, message: "This Space does not match the active guest turn." });
      const body = await request.json().catch(() => ({}));
      const mcp = await handleMcpRequest(server, actor, body, { boundSpaceId: serverBound });
      if (mcp.status === 202) return new Response(null, { status: 202 });
      return reply(mcp.status, mcp.body);
    }

    // An owner's app moves an earlier install's files into the workspace's folder, a few at a time.
    if (request.method === "POST" && path.endsWith("/move")) {
      const owner = bearer ? await personFrom(bearer) : null;
      if (!owner) return reply(401, { ok: false, message: "Sign in with Zo again." });
      await serverFor(origin);
      const directory = zoDirectory(zo, CONFIG);
      if (!(await directory.groupMembers(CONFIG.ownersGroupId)).has(owner))
        return reply(403, { ok: false, message: "Only a Cloud owner can do this." });
      const from = CONFIG.movingFrom;
      // The old server is gone by now: rows it took while the Website was moving come over first.
      const caughtUp = from
        ? await catchUp(zoDb(zo, from), db, from).then(
            () => true,
            (error: unknown) => {
              reporter(ctx)("move.catch_up", error);
              return false;
            },
          )
        : true;
      if (caughtUp) {
        const pending = await migrateAccess(db, directory, started + 30_000);
        if (pending) return reply(200, { ok: true, left: pending, copiedFrom: [] });
      }
      const filesLeft =
        caughtUp && files
          ? await moveFiles(db, files, {
              // Inside the Function's minute, after whatever starting the server and catching up took.
              budgetMs: Math.max(5_000, 30_000 - (Date.now() - started)),
            })
          : files
            ? await filesToMove(db)
            : 0;
      const left = filesLeft + (caughtUp ? 0 : 1);
      if (!left) settled = true;
      // Setup removes the earlier database only when the server says it is safe to.
      const removable = from && (await untouchedSinceCopy(zoDb(zo, from), db, from).catch(() => false)) ? [from] : [];
      return reply(200, { ok: true, left, copiedFrom: removable });
    }
    // The apps watch this count, as someone signed in, and read again when it moves.
    if (request.method === "GET" && path.endsWith("/changes")) {
      const server = await serverFor(origin);
      const reader = bearer
        ? ((await personFrom(bearer)) ?? (await server.authenticateExternalAgent(bearer))?.id ?? null)
        : null;
      if (!reader) return reply(401, { ok: false, message: "Sign in with Zo again." });
      return reply(200, await server.watchChanges(url.searchParams.get("after"), request.signal));
    }
    if (request.method !== "POST" || !path.endsWith("/actions"))
      return reply(404, { ok: false, message: "Not found." });
    const server = await serverFor(origin);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    let caller: Caller | null = null;
    if (bearer.startsWith("zfagent_")) {
      const agent = await server.authenticateExternalAgent(bearer);
      if (agent) caller = { kind: "agent", id: agent.id, via: { kind: "agent", label: agent.runtime } };
    } else if (bearer) {
      const person = await personFrom(bearer);
      if (person) {
        // The app asks Zo, as the person, which agents they can see. Without that answer they are shown none.
        const seen = Array.isArray(body.agentIds) ? body.agentIds.filter((id) => typeof id === "string") : [];
        caller = { kind: "person", id: person, via: { kind: "web", label: null }, agents: new Set(seen) };
      }
    }
    if (!caller)
      return reply(401, {
        ok: false,
        error: { code: "signed_out", message: "Sign in with Zo again." },
        message: "Sign in with Zo again.",
      });
    const result = await answer(server, caller, body, CONFIG.workspaceId, reporter(ctx));
    if (result.ok) return reply(200, result);
    const { status, ...rest } = result;
    return reply(status, rest);
  } catch (error) {
    reporter(ctx)("request", error);
    const message = "The Cloud's server could not answer. Try again.";
    return reply(500, { ok: false, error: { code: "execution_failed", message }, message });
  }
}

type Run = { started_by?: { type?: string; kind?: string; id?: string } | null };

const AUTOMATION_CALLER_TYPES = new Set(["function", "workflow", "schedule", "service_account"]);
const AUTOMATION_ALLOWED_ACTIONS = new Set([
  "cloud.channel.notify",
  "cloud.channel.notification.list",
  "cloud.channel.notification.upsert",
]);

/** Direct invocation: Zo's record of this run says who is calling. */
type Invocation = { action?: string; input?: unknown } | null;
export function invoke(input: Invocation, ctx: Context) {
  return runZo.run(ctx.zo, handleInvocation, input, ctx);
}

async function handleInvocation(input: Invocation, ctx: Context) {
  const server = await serverFor();
  const run = await zoInvoke<Run>(ctx.zo, "zo.function.get_run", {
    function_id: process.env.ZO_RESOURCE_ID,
    run_id: ctx.runId,
  });
  const by = run.started_by;
  const type = by?.type ?? by?.kind ?? "";
  let caller: Caller;
  if (by?.id && (type === "user" || type === "agent")) {
    caller =
      type === "user"
        ? { kind: "person", id: by.id, via: { kind: "zo", label: "Zo" } }
        : { kind: "agent", id: by.id, via: { kind: "agent", label: null } };
  } else if (by?.id && AUTOMATION_CALLER_TYPES.has(type)) {
    const action = typeof input?.action === "string" ? input.action : "";
    if (!AUTOMATION_ALLOWED_ACTIONS.has(action)) {
      return {
        ok: false,
        result: {
          code: "caller_not_supported",
          message: "Zo Cloud automations can only call channel notification actions.",
          caller: type,
        },
      };
    }
    caller = { kind: "agent", id: by.id, via: { kind: "zo_automation", label: `${type}:${by.id}` } };
  } else {
    return {
      ok: false,
      result: { code: "caller_not_supported", message: "Only people and agents can use the feed.", caller: type },
    };
  }
  const result = await answer(
    server,
    caller,
    { actionId: input?.action, input: input?.input },
    CONFIG.workspaceId,
    reporter(ctx),
  );
  if (!result.ok) return { ok: false, result: { ...result.error } };
  return { ok: true, result: "unchanged" in result ? null : result.value.data };
}
