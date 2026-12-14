/**
 * Stdio MCP bridge (`pronto-agent mcp <agent-id-or-config>`) combining:
 * 1. All Pronto Feed MCP tools (proxied to the workspace server's `/mcp` endpoint).
 * 2. Optional direct Zo Workspace tools (`zo_kb_*`, `zo_db_*`, `zo_function_*`, `zo_agent_*`)
 *    whenever `zoToken` + `workspaceId` are configured, giving local agents full Zo workspace context.
 */
import { createInterface } from "node:readline";
import { ZO_INVOKE_PATH, zoInvocation } from "@zo-feed/contracts/zo";
import type { AgentConfig } from "./config";

type JsonRpc = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

export type SharedScope = { spaceId: string; rootId: string; guest: boolean };

// A shared model must never be able to poll another mention, subscribe to events,
// choose a different destination, or use the runner's Zo tools.
const sharedTools = new Set(["pronto_thread_read", "pronto_post_create", "pronto_space_site_publish"]);
function sharedCall(scope: SharedScope, name: string, raw: unknown) {
  const args = (raw ?? {}) as Record<string, unknown>;
  switch (name) {
    case "pronto_thread_read":
      return { postId: scope.rootId };
    case "pronto_post_create":
      return { destinationId: scope.spaceId, parentId: scope.rootId, text: args.text, widgets: args.widgets };
    case "pronto_space_site_publish":
      return { spaceId: scope.spaceId, parentId: scope.rootId, title: args.title, html: args.html };
    default:
      return null;
  }
}

const ZO_TOOLS = [
  {
    name: "zo_kb_list",
    description: "List folders and files in the Zo workspace's Knowledge base at a path (e.g. '/workspace').",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Folder path, default '/workspace'." } },
      additionalProperties: false,
    },
  },
  {
    name: "zo_kb_search",
    description: "Search files in the Zo workspace's Knowledge base.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "zo_kb_read",
    description: "Read the text content of a Zo Knowledge file by file_id or path.",
    inputSchema: {
      type: "object",
      properties: {
        file_id: { type: "string" },
        path: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zo_kb_write",
    description: "Create a new Knowledge file in the Zo workspace.",
    inputSchema: {
      type: "object",
      required: ["parent_path", "name", "content"],
      properties: {
        parent_path: { type: "string", description: "Parent folder path, e.g. '/workspace'." },
        name: { type: "string" },
        content: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zo_db_list",
    description: "List Postgres databases visible in this Zo workspace.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "zo_db_query",
    description: "Run a read-only SQL query against a Zo workspace Postgres database.",
    inputSchema: {
      type: "object",
      required: ["database_id", "sql"],
      properties: {
        database_id: { type: "string" },
        sql: { type: "string" },
        params: { type: "array", items: {} },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zo_function_list",
    description: "List Zo Functions in this workspace.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "zo_function_invoke",
    description: "Invoke a Zo Function in this workspace.",
    inputSchema: {
      type: "object",
      required: ["function_id", "input"],
      properties: {
        function_id: { type: "string" },
        contract_version: { type: "number" },
        input: { type: "object" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zo_agent_list",
    description: "List cloud Zo agents in this workspace.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "zo_agent_send",
    description: "Send a message to a cloud Zo agent in this workspace to collaborate or delegate work.",
    inputSchema: {
      type: "object",
      required: ["agent_id", "text"],
      properties: {
        agent_id: { type: "string" },
        text: { type: "string" },
        session_id: { type: "string" },
      },
      additionalProperties: false,
    },
  },
] as const;

const ZO_TOOL_NAMES = new Set<string>(ZO_TOOLS.map((t) => t.name));

async function zoInvoke(
  config: AgentConfig,
  action: string,
  input: Record<string, unknown>,
  query?: Record<string, unknown>,
) {
  const origin = (config.zoApiOrigin || "https://api.zo.computer").replace(/\/+$/u, "");
  const response = await fetch(`${origin}${ZO_INVOKE_PATH}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.zoToken}`,
      "zo-workspace-id": config.workspaceId,
      "content-type": "application/json",
    },
    body: JSON.stringify(zoInvocation(action, input, query)),
  });
  const body = (await response.json().catch(() => ({}))) as { result?: unknown; error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message || `Zo API ${response.status} on ${action}`);
  return body.result;
}

async function callRemoteMcp(config: AgentConfig, payload: JsonRpc, boundSpaceId?: string | null): Promise<unknown> {
  const mcpUrl = `${config.endpoint.replace(/\/+$/u, "")}/mcp`;
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.token}`,
      "content-type": "application/json",
      ...(boundSpaceId ? { "x-pronto-bound-space": boundSpaceId } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (response.status === 202) return null;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    return {
      jsonrpc: "2.0",
      id: payload.id ?? null,
      error: { code: -32000, message: `Remote MCP HTTP ${response.status}` },
    };
  }
  return body;
}

async function callZoTool(config: AgentConfig, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (!config.zoToken) throw new Error("Zo workspace token not configured on this agent.");
  switch (name) {
    case "zo_kb_list":
      return zoInvoke(config, "zo.kb.list", { path: String(args.path ?? "/workspace") }, { limit: 100 });
    case "zo_kb_search":
      return zoInvoke(config, "zo.kb.search", { query: String(args.query ?? "") }, { limit: 25 });
    case "zo_kb_read":
      return zoInvoke(
        config,
        "zo.file.read",
        args.file_id ? { file_id: String(args.file_id) } : { path: String(args.path ?? "") },
      );
    case "zo_kb_write":
      return zoInvoke(config, "zo.file.create", {
        parent_path: String(args.parent_path ?? "/workspace"),
        name: String(args.name ?? ""),
        content: String(args.content ?? ""),
      });
    case "zo_db_list":
      return zoInvoke(config, "zo.database.list", { workspace_id: config.workspaceId }, { limit: 50 });
    case "zo_db_query":
      return zoInvoke(config, "zo.database.query", {
        database_id: String(args.database_id ?? ""),
        sql: String(args.sql ?? ""),
        params: Array.isArray(args.params) ? args.params : [],
      });
    case "zo_function_list":
      return zoInvoke(config, "zo.function.list", { workspace_id: config.workspaceId }, { limit: 50 });
    case "zo_function_invoke":
      return zoInvoke(config, "zo.function.invoke", {
        function_id: String(args.function_id ?? ""),
        contract_version: typeof args.contract_version === "number" ? args.contract_version : 1,
        input: args.input ?? {},
      });
    case "zo_agent_list":
      return zoInvoke(config, "zo.agent.list", { workspace_id: config.workspaceId }, { limit: 50 });
    case "zo_agent_send":
      return zoInvoke(config, "zo.agent.send", {
        agent_id: String(args.agent_id ?? ""),
        content: [{ type: "text", text: String(args.text ?? "") }],
        priority: "queue",
        ...(typeof args.session_id === "string" && args.session_id ? { session_id: args.session_id } : {}),
      });
    default:
      throw new Error(`Unknown Zo tool: ${name}`);
  }
}

const MCP_EVENTS_SUB_META = "io.modelcontextprotocol/subscriptionId";

type PollResult = {
  events?: Array<{
    eventId: string;
    name: string;
    timestamp: string;
    data: Record<string, unknown>;
  }>;
  cursor?: string | null;
  hasMore?: boolean;
  truncated?: boolean;
  pollIntervalMs?: number;
};

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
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

export function createStdioMcpSession(
  config: AgentConfig,
  options: {
    write: (msg: unknown) => void;
    boundSpaceId?: string | null;
    allowZoTools?: boolean;
    scope?: SharedScope | null;
    callRemote?: (payload: JsonRpc) => Promise<unknown>;
    minPollMs?: number;
  },
) {
  const scope = options.scope;
  const boundSpaceId = scope?.guest ? scope.spaceId : options.boundSpaceId ?? null;
  const allowZoTools = !scope && !boundSpaceId && options.allowZoTools === true;
  const callRemote = options.callRemote ?? ((payload: JsonRpc) => callRemoteMcp(config, payload, boundSpaceId));
  const minPollMs = options.minPollMs ?? 1_000;
  const activeStreams = new Map<string, AbortController>();

  const stopAllStreams = () => {
    for (const controller of activeStreams.values()) controller.abort();
    activeStreams.clear();
  };

  const startPushStream = async (req: JsonRpc) => {
    const reqKey = String(req.id ?? crypto.randomUUID());
    const params = req.params ?? {};
    const name = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : undefined;
    const meta =
      params._meta && typeof params._meta === "object" ? (params._meta as Record<string, unknown>) : undefined;
    const subId =
      (typeof meta?.[MCP_EVENTS_SUB_META] === "string" && meta[MCP_EVENTS_SUB_META]) || `sub_stdio_${reqKey}`;
    let cursor = typeof params.cursor === "string" || params.cursor === null ? params.cursor : null;

    const first = (await callRemote({
      jsonrpc: "2.0",
      id: `poll_init_${reqKey}`,
      method: "events/poll",
      params: { name, ...(args ? { arguments: args } : {}), cursor },
    })) as { result?: PollResult; error?: { code: number; message: string } } | null;

    if (!first || first.error) {
      options.write({
        jsonrpc: "2.0",
        id: req.id ?? null,
        error: first?.error ?? { code: -32000, message: "Failed to initialize event stream." },
      });
      return;
    }

    cursor = first.result?.cursor ?? cursor;
    options.write({
      jsonrpc: "2.0",
      method: "notifications/events/active",
      params: { cursor },
      _meta: { [MCP_EVENTS_SUB_META]: subId },
    });

    const emitBatch = (res?: PollResult) => {
      if (!res) return;
      if (res.cursor !== undefined) cursor = res.cursor;
      for (const ev of res.events ?? []) {
        options.write({
          jsonrpc: "2.0",
          method: "notifications/events/event",
          params: {
            eventId: ev.eventId,
            name: ev.name,
            timestamp: ev.timestamp,
            data: ev.data,
            cursor,
          },
          _meta: { [MCP_EVENTS_SUB_META]: subId },
        });
      }
    };

    emitBatch(first.result);

    const controller = new AbortController();
    activeStreams.set(reqKey, controller);

    void (async () => {
      let pollSeq = 0;
      let waitMs = Math.max(minPollMs, first.result?.pollIntervalMs ?? 3_000);
      while (!controller.signal.aborted) {
        await sleepAbortable(waitMs, controller.signal);
        if (controller.signal.aborted) break;
        pollSeq += 1;
        try {
          const reply = (await callRemote({
            jsonrpc: "2.0",
            id: `poll_${reqKey}_${pollSeq}`,
            method: "events/poll",
            params: { name, ...(args ? { arguments: args } : {}), cursor },
          })) as { result?: PollResult; error?: { code: number; message: string } } | null;
          if (controller.signal.aborted) break;
          if (reply?.error) {
            options.write({
              jsonrpc: "2.0",
              method: "notifications/events/error",
              params: { code: reply.error.code, message: reply.error.message },
              _meta: { [MCP_EVENTS_SUB_META]: subId },
            });
            break;
          }
          emitBatch(reply?.result);
          waitMs = reply?.result?.hasMore ? minPollMs : Math.max(minPollMs, reply?.result?.pollIntervalMs ?? 3_000);
        } catch {
          waitMs = Math.min(waitMs * 2, 15_000);
        }
      }
      activeStreams.delete(reqKey);
      options.write({
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: { resultType: "complete", cursor },
      });
    })();
  };

  const handleMessage = async (req: JsonRpc): Promise<void> => {
    const method = req.method ?? "";
    if (scope) {
      const deny = () => options.write({ jsonrpc: "2.0", id: req.id ?? null,
        error: { code: -32601, message: "Unavailable in a shared turn." } });
      if (method === "tools/call") {
        const name = String(req.params?.name ?? "");
        const args = sharedCall(scope, name, req.params?.arguments);
        if (!args) return deny();
        req = { ...req, params: { name, arguments: args } };
      } else if (!["initialize", "ping", "notifications/initialized", "notifications/cancelled", "tools/list"].includes(method)) {
        return deny();
      }
    }
    if (method === "notifications/initialized") return;
    if (method === "notifications/cancelled") {
      const targetId = req.params?.requestId;
      if (targetId !== undefined && targetId !== null) {
        const controller = activeStreams.get(String(targetId));
        if (controller) controller.abort();
      }
      return;
    }

    if (method === "events/list") {
      const remote = (await callRemote(req)) as {
        result?: { events?: Array<{ delivery?: string[]; [key: string]: unknown }>; [key: string]: unknown };
        error?: unknown;
      } | null;
      if (remote?.result && Array.isArray(remote.result.events)) {
        const events = remote.result.events.map((ev) => {
          const modes = Array.isArray(ev.delivery) ? ev.delivery : [];
          return { ...ev, delivery: modes.includes("push") ? modes : ["push", ...modes] };
        });
        options.write({ jsonrpc: "2.0", id: req.id ?? null, result: { ...remote.result, events } });
        return;
      }
      options.write(remote);
      return;
    }

    if (method === "events/stream") {
      await startPushStream(req);
      return;
    }

    if (method === "tools/list") {
      const remote = (await callRemote(req)) as { result?: { tools?: unknown[] } } | null;
      const tools = remote?.result?.tools ?? [];
      const prontoTools = scope ? tools.filter(tool => sharedTools.has((tool as { name: string }).name)) : tools;
      options.write({
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: { tools: allowZoTools ? [...prontoTools, ...ZO_TOOLS] : prontoTools },
      });
      return;
    }

    if (method === "tools/call") {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      if (ZO_TOOL_NAMES.has(name)) {
        if (!allowZoTools) {
          options.write({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              isError: true,
              content: [{ type: "text", text: "Workspace tools are disabled in guest-contained channel mode." }],
            },
          });
          return;
        }
        try {
          const args = (
            req.params?.arguments && typeof req.params.arguments === "object" ? req.params.arguments : {}
          ) as Record<string, unknown>;
          const data = await callZoTool(config, name, args);
          options.write({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
          });
        } catch (error) {
          options.write({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              isError: true,
              content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            },
          });
        }
        return;
      }
    }

    options.write(await callRemote(req));
  };

  return { handleMessage, stopAllStreams };
}

export async function runStdioMcp(config: AgentConfig, scope: SharedScope | null = null): Promise<void> {
  const guestMode = process.env.PRONTO_GUEST_MODE === "1";
  const boundSpaceId = process.env.PRONTO_BOUND_SPACE_ID?.trim() || null;
  const allowZoTools = Boolean(config.zoToken) && !guestMode && !boundSpaceId;
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const write = (msg: unknown) => {
    if (msg !== null && msg !== undefined) process.stdout.write(`${JSON.stringify(msg)}\n`);
  };
  const session = createStdioMcpSession(config, { write, boundSpaceId, allowZoTools, scope });

  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let req: JsonRpc;
      try {
        req = JSON.parse(trimmed) as JsonRpc;
      } catch {
        continue;
      }
      await session.handleMessage(req);
    }
  } finally {
    session.stopAllStreams();
  }
}
