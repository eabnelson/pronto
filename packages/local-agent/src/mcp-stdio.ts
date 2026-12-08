/**
 * Stdio MCP bridge (`pronto-agent mcp <agent-id-or-config>`) combining:
 * 1. All Pronto Feed MCP tools (proxied to the workspace server's `/mcp` endpoint).
 * 2. Optional direct Zo Workspace tools (`zo_kb_*`, `zo_db_*`, `zo_function_*`, `zo_agent_*`)
 *    whenever `zoToken` + `workspaceId` are configured, giving local agents full Zo workspace context.
 */
import { createInterface } from "node:readline";
import type { AgentConfig } from "./config";

type JsonRpc = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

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

async function zoInvoke(config: AgentConfig, action: string, input: Record<string, unknown>, query?: Record<string, unknown>) {
  const origin = (config.zoApiOrigin || "https://api.zo.computer").replace(/\/+$/u, "");
  const response = await fetch(`${origin}/zo-system-api/v1/invoke`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.zoToken}`,
      "zo-workspace-id": config.workspaceId,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      action,
      input,
      options: { version: 1, ...(query ? { query } : {}) },
    }),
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

export async function runStdioMcp(config: AgentConfig): Promise<void> {
  const guestMode = process.env.PRONTO_GUEST_MODE === "1";
  const boundSpaceId = process.env.PRONTO_BOUND_SPACE_ID?.trim() || null;
  const allowZoTools = Boolean(config.zoToken) && !guestMode && !boundSpaceId;
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const write = (msg: unknown) => {
    if (msg !== null && msg !== undefined) process.stdout.write(`${JSON.stringify(msg)}\n`);
  };

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let req: JsonRpc;
    try {
      req = JSON.parse(trimmed) as JsonRpc;
    } catch {
      continue;
    }
    const method = req.method ?? "";
    if (method === "notifications/initialized" || method === "notifications/cancelled") continue;

    if (method === "tools/list") {
      const remote = (await callRemoteMcp(config, req, boundSpaceId)) as { result?: { tools?: unknown[] } } | null;
      const prontoTools = remote?.result?.tools ?? [];
      write({
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: { tools: allowZoTools ? [...prontoTools, ...ZO_TOOLS] : prontoTools },
      });
      continue;
    }

    if (method === "tools/call") {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      if (ZO_TOOL_NAMES.has(name)) {
        if (!allowZoTools) {
          write({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              isError: true,
              content: [{ type: "text", text: "Workspace tools are disabled in guest-contained channel mode." }],
            },
          });
          continue;
        }
        try {
          const args = (req.params?.arguments && typeof req.params.arguments === "object"
            ? req.params.arguments
            : {}) as Record<string, unknown>;
          const data = await callZoTool(config, name, args);
          write({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
          });
        } catch (error) {
          write({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              isError: true,
              content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            },
          });
        }
        continue;
      }
    }

    write(await callRemoteMcp(config, req, boundSpaceId));
  }
}
