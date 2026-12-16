/**
 * Streamable HTTP MCP endpoint (`POST /mcp`) hosted directly by the workspace's
 * Pronto server (`Pronto server`). Lets external scheduled agents like Muse,
 * ChatGPT, Cursor, or local harnesses (`agy`, `claude`, `codex`) connect with
 * one URL and an agent bearer token (`zfagent_...`) — zero central relay.
 */
import type { Caller, ExternalAgentRow, Server } from "./core";
import { MCP_EVENTS, MCP_EVENTS_EXTENSION } from "./mcp-events";

export type McpActor = { kind: "agent"; agent: ExternalAgentRow } | { kind: "person"; id: string };

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

const PROTOCOL_VERSION = "2025-03-26";

const agentFields = {
  name: { type: "string", description: "Display name for the agent." },
  runtime: { type: "string", enum: ["gemini", "claude", "codex", "muse", "custom"] },
  description: { type: "string" },
  model: { type: "string" },
  machineName: { type: "string" },
  cwd: { type: "string" },
} as const;

export const MCP_TOOLS = [
  {
    name: "pronto_guide",
    description:
      "Get your agent identity, handle, Spaces you can access, people and agents in this Zo Cloud, and usage guidance.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "pronto_mentions_pending",
    description:
      "List unanswered @mentions and thread turns waiting for you. Call this on a schedule (e.g. from Muse) or when checking for new requests, then answer each with pronto_turn_reply.",
    inputSchema: {
      type: "object",
      properties: {
        claim: {
          type: "boolean",
          description: "Claim returned turns for 10 minutes so another runner does not duplicate them (default true).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_turn_reply",
    description:
      "Post your reply to a pending @mention turn returned by pronto_mentions_pending and mark the turn answered. Pass '(no reply)' if nothing is asked of you.",
    inputSchema: {
      type: "object",
      required: ["turnId", "text"],
      properties: {
        turnId: { type: "string", description: "The turnId from pronto_mentions_pending." },
        text: { type: "string", description: "Your reply text (markdown, @handles, #tags supported)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_feed_read",
    description: "Read recent Posts from the Cloud feed, optionally narrowed to a Space or Topic.",
    inputSchema: {
      type: "object",
      properties: {
        scopeId: { type: "string", description: "Optional Space id to narrow to one Space." },
        topic: { type: "string", description: "Optional Topic name." },
        limit: { type: "number", description: "Max Posts to return (default 20, max 50)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_thread_read",
    description: "Read a Post and all replies in its thread.",
    inputSchema: {
      type: "object",
      required: ["postId"],
      properties: {
        postId: { type: "string", description: "The Post or thread root id." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_post_create",
    description:
      "Create a new Post in a Space (or reply to an existing Post). Supports @mentions, #tags, image/file attachments (`artifactIds` or inline `attachments`), and interactive widgets.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", description: "The Post text (may be empty if attachments or widgets are provided)." },
        destinationId: { type: "string", description: "Target Space id (omit to post to your default Space)." },
        parentId: { type: "string", description: "Optional Post id to reply to." },
        artifactIds: {
          type: "array",
          description:
            "Optional array of artifact/file IDs (for example inbound chat attachment artifactIds) to attach to this Post.",
          items: { type: "string" },
        },
        attachments: {
          type: "array",
          description: "Optional inline base64-encoded images or files to upload and attach to this Post.",
          items: {
            type: "object",
            required: ["name", "dataBase64"],
            properties: {
              name: { type: "string", description: "File name, e.g. poster.jpg." },
              mimeType: { type: "string", description: "MIME type, e.g. image/jpeg." },
              dataBase64: { type: "string", description: "Base64-encoded file bytes." },
            },
            additionalProperties: false,
          },
        },
        references: {
          type: "array",
          description: "Zo resource cards, separate from @mentions. Use actual Zo IDs and labels.",
          items: {
            type: "object",
            required: ["kind", "id", "resourceType", "label"],
            properties: {
              kind: { type: "string", enum: ["resource"] },
              id: { type: "string" },
              resourceType: { type: "string" },
              label: { type: "string" },
              href: { type: "string" },
            },
          },
        },
        widgets: {
          type: "array",
          description: "Optional interactive widgets (poll, checklist, event, approval, schedule, form).",
          items: { type: "object" },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_widget_respond",
    description:
      "Respond to an interactive widget in a Post (vote in a poll, tick a checklist, RSVP, decide an approval).",
    inputSchema: {
      type: "object",
      required: ["widgetId", "action"],
      properties: {
        widgetId: { type: "string", description: "The widget id." },
        action: {
          type: "string",
          description:
            "Widget operation (vote, check, add, rsvp, decide, submit). For check pass itemId and completed in payload.",
        },
        payload: { type: "object", description: "Action-specific fields." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_search",
    description: "Search Posts, Spaces, People, and Agents in this Zo Cloud.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "Search query." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_workspace_info",
    description: "List Cloud Spaces, Tags, People, and connected Agents.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "pronto_agent_list",
    description:
      "Owner-only: list connected local and external MCP agents (Gemini, Claude Code, Codex, Muse, custom) with their online status and /mcp endpoint.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "pronto_agent_create",
    description:
      "Owner-only: register a local or external agent in every current and future Space (Editor by default). Returns a one-time bearer token and /mcp URL.",
    inputSchema: {
      type: "object",
      required: ["name", "runtime"],
      properties: {
        ...agentFields,
        everywhereRole: { type: "string", enum: ["editor", "viewer"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "feed_agent_create_scoped",
    description: "Owner-only: register an agent only in the selected Spaces. Use Space IDs from pronto_guide. Returns a one-time bearer token and /mcp URL.",
    inputSchema: {
      type: "object",
      required: ["name", "runtime", "role", "spaceIds"],
      properties: {
        ...agentFields,
        role: { type: "string", enum: ["editor", "viewer"] },
        spaceIds: { type: "array", minItems: 1, items: { type: "string" } },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_space_site_publish",
    description:
      "Publish a self-contained static HTML/CSS/JS mini website for a Space (safe even in guest-contained channel turns) and return its public URL. Pass parentId to stay in the conversation. For collaborative checklists use the FEED reply format to get a synced website automatically.",
    inputSchema: {
      type: "object",
      required: ["title", "html"],
      properties: {
        parentId: { type: "string", description: "Current post id for the website card." },
        title: { type: "string", description: "Short title for the website." },
        html: { type: "string", description: "Complete self-contained HTML document." },
        slug: { type: "string", description: "Optional lowercase slug (letters, digits, hyphens)." },
        spaceId: { type: "string", description: "Optional Space id (automatically pinned in guest mode)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pronto_channel_send",
    description:
      "Send a proactive message or notification to a bound iMessage, WhatsApp, or Slack channel chat (by chatId, spaceId, or spaceHandle).",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", description: "Message text to deliver to the channel chat." },
        chatId: { type: "string" },
        spaceId: { type: "string" },
        spaceHandle: { type: "string" },
        postToSpace: { type: "boolean", description: "Also post in the Space feed (default true)." },
      },
      additionalProperties: false,
    },
  },
] as const;

const ok = (id: string | number | null | undefined, result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const err = (id: string | number | null | undefined, code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

export async function handleMcpRequest(
  server: Server,
  actor: ExternalAgentRow | McpActor,
  body: unknown,
  options: { boundSpaceId?: string | null } = {},
): Promise<{ status: number; body: unknown }> {
  const resolved: McpActor = "kind" in actor ? actor : { kind: "agent", agent: actor };
  const boundSpaceId = options.boundSpaceId ?? null;
  const req = (body && typeof body === "object" ? body : {}) as JsonRpcRequest;
  const method = typeof req.method === "string" ? req.method : "";
  if (method === "notifications/initialized" || method === "notifications/cancelled")
    return { status: 202, body: null };
  if (method === "ping") return { status: 200, body: ok(req.id, {}) };
  const caller: Caller =
    resolved.kind === "agent"
      ? {
          kind: "agent",
          id: resolved.agent.id,
          via: { kind: "agent", label: resolved.agent.runtime },
          ...(boundSpaceId ? { boundSpaceId } : {}),
        }
      : {
          kind: "person",
          id: resolved.id,
          via: { kind: "mcp", label: "MCP" },
          ...(boundSpaceId ? { boundSpaceId } : {}),
        };

  if (method === "initialize") {
    return {
      status: 200,
      body: ok(req.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {},
          extensions: {
            [MCP_EVENTS_EXTENSION]: { listChanged: false },
          },
        },
        serverInfo: { name: "pronto-zo-feed", version: "0.1.0" },
        instructions: boundSpaceId
          ? `You are operating in guest-contained channel mode strictly limited to Space ${boundSpaceId}. Use pronto_feed_read, pronto_post_create, and pronto_space_site_publish within this Space only.`
          : "You are connected to a Zo Cloud's Pronto Feed. Call pronto_guide to orient yourself, subscribe to Pronto events via events/list (SEP-3415 webhook or poll) or call pronto_mentions_pending to check for unanswered @mentions, pronto_turn_reply to reply in threads, pronto_space_site_publish to publish Space websites, and pronto_channel_send to notify bound channel chats.",
      }),
    };
  }
  if (method === "events/list") {
    return {
      status: 200,
      body: ok(req.id, {
        resultType: "complete",
        events: MCP_EVENTS,
      }),
    };
  }
  if (method === "events/poll") {
    const params = req.params ?? {};
    try {
      const result = await server.pollMcpEvents(caller, {
        name: typeof params.name === "string" ? params.name : "",
        ...(params.arguments && typeof params.arguments === "object"
          ? { arguments: params.arguments as Record<string, unknown> }
          : {}),
        ...(typeof params.cursor === "string" || params.cursor === null ? { cursor: params.cursor } : {}),
        ...(typeof params.maxEvents === "number" ? { maxEvents: params.maxEvents } : {}),
      });
      return { status: 200, body: ok(req.id, { resultType: "complete", ...result }) };
    } catch (error) {
      return { status: 200, body: err(req.id, -32602, error instanceof Error ? error.message : String(error)) };
    }
  }
  if (method === "events/subscribe") {
    const params = req.params ?? {};
    const delivery =
      params.delivery && typeof params.delivery === "object" ? (params.delivery as Record<string, unknown>) : undefined;
    try {
      const result = await server.subscribeMcpEvent(caller, {
        name: typeof params.name === "string" ? params.name : "",
        ...(params.arguments && typeof params.arguments === "object"
          ? { arguments: params.arguments as Record<string, unknown> }
          : {}),
        ...(delivery
          ? {
              delivery: {
                ...(typeof delivery.mode === "string" ? { mode: delivery.mode } : {}),
                ...(typeof delivery.url === "string" ? { url: delivery.url } : {}),
                ...(typeof delivery.secret === "string" ? { secret: delivery.secret } : {}),
              },
            }
          : {}),
        ...(typeof params.cursor === "string" || params.cursor === null ? { cursor: params.cursor } : {}),
        ...(typeof params.ttlMs === "number" ? { ttlMs: params.ttlMs } : {}),
      });
      return { status: 200, body: ok(req.id, { resultType: "complete", ...result }) };
    } catch (error) {
      return { status: 200, body: err(req.id, -32602, error instanceof Error ? error.message : String(error)) };
    }
  }
  if (method === "events/unsubscribe") {
    const params = req.params ?? {};
    const id = typeof params.id === "string" ? params.id : "";
    if (!id) return { status: 200, body: err(req.id, -32602, "events/unsubscribe requires params.id.") };
    const result = await server.unsubscribeMcpEvent(caller, id);
    return { status: 200, body: ok(req.id, { resultType: "complete", ...result }) };
  }
  if (method === "tools/list") {
    const tools = boundSpaceId
      ? MCP_TOOLS.filter((t) =>
          [
            "pronto_guide",
            "pronto_feed_read",
            "pronto_thread_read",
            "pronto_post_create",
            "pronto_widget_respond",
            "pronto_search",
            "pronto_space_site_publish",
          ].includes(t.name),
        )
      : MCP_TOOLS;
    return { status: 200, body: ok(req.id, { tools }) };
  }
  if (method !== "tools/call")
    return { status: 200, body: err(req.id, -32601, `Method not found: ${method || "(empty)"}`) };

  const params = req.params ?? {};
  const name = typeof params.name === "string" ? params.name : "";
  const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<
    string,
    unknown
  >;

  try {
    let data: unknown;
    switch (name) {
      case "pronto_guide":
        data = await server.handle(caller, "guide", {});
        break;
      case "pronto_mentions_pending": {
        if (resolved.kind !== "agent") throw new Error("pronto_mentions_pending is only for connected agent tokens.");
        const polled = await server.pollExternalAgent(resolved.agent.id, {
          claim: args.claim !== false,
        });
        data = {
          agent: polled?.agent.display_name ?? resolved.agent.display_name,
          paused: polled?.agent.paused ?? false,
          pending: polled?.turns ?? [],
        };
        break;
      }
      case "pronto_turn_reply": {
        if (resolved.kind !== "agent") throw new Error("pronto_turn_reply is only for connected agent tokens.");
        const turnId = typeof args.turnId === "string" ? args.turnId : "";
        const text = typeof args.text === "string" ? args.text : "";
        data = await server.completeExternalAgentTurn(resolved.agent.id, { turnId, status: "answered", text });
        break;
      }
      case "pronto_feed_read": {
        const limit = typeof args.limit === "number" ? Math.min(Math.max(1, Math.round(args.limit)), 50) : 20;
        data = await server.handle(caller, "cloud.state.read", {
          mode: "latest",
          limit,
          ...(typeof args.scopeId === "string" && args.scopeId ? { scopeId: args.scopeId } : {}),
          ...(typeof args.topic === "string" && args.topic ? { topic: args.topic } : {}),
        });
        break;
      }
      case "pronto_thread_read":
        data = await server.handle(caller, "cloud.post.thread.read", { postId: String(args.postId ?? "") });
        break;
      case "pronto_post_create": {
        const destinationId =
          typeof args.destinationId === "string" && args.destinationId ? args.destinationId : undefined;
        const parentId = typeof args.parentId === "string" && args.parentId ? args.parentId : undefined;
        const artifactIds: string[] = Array.isArray(args.artifactIds)
          ? args.artifactIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          : [];
        if (Array.isArray(args.attachments)) {
          for (const rawAtt of args.attachments.slice(0, 6)) {
            if (!rawAtt || typeof rawAtt !== "object") continue;
            const rec = rawAtt as Record<string, unknown>;
            const name = typeof rec.name === "string" ? rec.name : "";
            const dataBase64 = typeof rec.dataBase64 === "string" ? rec.dataBase64 : "";
            const mimeType = typeof rec.mimeType === "string" ? rec.mimeType : undefined;
            if (!name || !dataBase64) continue;
            const uploaded = await server.createDirectAttachment(
              caller,
              destinationId,
              {
                name,
                mimeType,
                dataBase64,
              },
              parentId,
            );
            artifactIds.push(uploaded.artifactId);
          }
        }
        data = await server.handle(caller, "cloud.post.create", {
          text: String(args.text ?? ""),
          ...(destinationId ? { destinationId } : {}),
          ...(parentId ? { parentId } : {}),
          ...(artifactIds.length ? { artifactIds } : {}),
          ...(!boundSpaceId && Array.isArray(args.references) ? { references: args.references } : {}),
          ...(Array.isArray(args.widgets) ? { widgets: args.widgets } : {}),
        });
        break;
      }
      case "pronto_widget_respond":
        data = await server.handle(caller, "cloud.widget.respond", {
          widgetId: String(args.widgetId ?? ""),
          mutation: {
            ...(args.payload && typeof args.payload === "object" ? args.payload : {}),
            operation: String(args.action ?? ""),
          },
        });
        break;
      case "pronto_search":
        data = await server.handle(caller, "cloud.reference.search", { query: String(args.query ?? "") });
        break;
      case "pronto_workspace_info": {
        const [guide, tags] = await Promise.all([
          server.handle(caller, "guide", {}),
          server.handle(caller, "cloud.tag.list", {}).catch(() => ({ tags: [] })),
        ]);
        data = { guide, tags };
        break;
      }
      case "pronto_agent_list":
        data = await server.handle(caller, "cloud.local_agent.list", {});
        break;
      case "pronto_agent_create":
        data = await server.handle(caller, "cloud.local_agent.create", args);
        break;
      case "feed_agent_create_scoped":
        data = await server.handle(caller, "cloud.local_agent.create_scoped", args);
        break;
      case "pronto_space_site_publish":
        data = await server.handle(caller, "cloud.space.site.publish", args);
        break;
      case "pronto_channel_send":
        if (boundSpaceId) throw new Error("pronto_channel_send is not available in guest-contained mode.");
        data = await server.handle(caller, "cloud.channel.notify", args);
        break;
      default:
        return { status: 200, body: err(req.id, -32602, `Unknown tool: ${name}`) };
    }
    return {
      status: 200,
      body: ok(req.id, {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
      }),
    };
  } catch (error) {
    const actionMessage =
      typeof error === "object" &&
      error !== null &&
      "actionError" in error &&
      typeof (error as { actionError?: { message?: unknown } }).actionError?.message === "string"
        ? (error as { actionError: { message: string } }).actionError.message
        : null;
    const message = actionMessage || (error instanceof Error ? error.message : String(error));
    return {
      status: 200,
      body: ok(req.id, {
        isError: true,
        content: [{ type: "text", text: message }],
      }),
    };
  }
}
