/**
 * MCP SEP-3415 Events Extension (`io.modelcontextprotocol/events`) primitives:
 * event descriptors, cursor encoding, subscription filtering, SSRF-safe webhook
 * URL validation, and HMAC-SHA256 signed webhook delivery.
 */

export const MCP_EVENTS_EXTENSION = "io.modelcontextprotocol/events";
export const DEFAULT_POLL_INTERVAL_MS = 3_000;
export const DEFAULT_WEBHOOK_TTL_MS = 3_600_000; // 1 hour
export const MIN_WEBHOOK_TTL_MS = 60_000; // 1 minute
export const MAX_WEBHOOK_TTL_MS = 86_400_000; // 24 hours
export const MAX_EVENT_LOG_RETENTION = 2_000;

export type McpEventName = "pronto.mention" | "pronto.post.created" | "pronto.widget.responded";

export type McpEventDescriptor = {
  name: McpEventName;
  description: string;
  delivery: readonly ("webhook" | "push" | "poll")[];
  inputSchema: Record<string, unknown>;
  payloadSchema: Record<string, unknown>;
};

export const MCP_EVENTS: readonly McpEventDescriptor[] = [
  {
    name: "pronto.mention",
    description:
      "Fires when this agent is @mentioned in a Post, replied to in a thread, or receives an inbound channel turn.",
    delivery: ["webhook", "poll"],
    inputSchema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Optional Space id to limit mentions to one Space." },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      required: ["turnId", "postId", "rootId", "spaceId", "askedBy", "prompt"],
      properties: {
        turnId: { type: "string" },
        postId: { type: "string" },
        rootId: { type: "string" },
        spaceId: { type: "string" },
        spaceName: { type: "string" },
        askedBy: { type: "string" },
        prompt: { type: "string" },
        guestMode: { type: "boolean" },
        channelKind: { type: ["string", "null"] },
      },
    },
  },
  {
    name: "pronto.post.created",
    description: "Fires when a new Post or reply is created in a Space you can read.",
    delivery: ["webhook", "poll"],
    inputSchema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Optional Space id to filter Posts." },
        tag: { type: "string", description: "Optional hashtag/tag id to filter Posts." },
        includeReplies: {
          type: "boolean",
          default: true,
          description: "Whether to include replies in threads (default true).",
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      required: ["postId", "rootId", "spaceId", "authorId", "authorKind", "text"],
      properties: {
        postId: { type: "string" },
        rootId: { type: "string" },
        parentId: { type: ["string", "null"] },
        spaceId: { type: "string" },
        authorId: { type: "string" },
        authorKind: { type: "string" },
        text: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "pronto.widget.responded",
    description: "Fires when someone votes, RSVPs, ticks a checklist, submits a form, or decides an approval widget.",
    delivery: ["webhook", "poll"],
    inputSchema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Optional Space id to filter widget responses." },
        widgetId: { type: "string", description: "Optional widget id to watch one specific widget." },
        operation: {
          type: "string",
          description: "Optional operation filter (vote, choose, submit, rsvp, check, add, decide).",
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      required: ["widgetId", "postId", "rootId", "spaceId", "widgetType", "operation", "actorId"],
      properties: {
        widgetId: { type: "string" },
        postId: { type: "string" },
        rootId: { type: "string" },
        spaceId: { type: "string" },
        widgetType: { type: "string" },
        operation: { type: "string" },
        actorId: { type: "string" },
        decision: { type: ["string", "null"] },
        note: { type: ["string", "null"] },
      },
    },
  },
] as const;

export const MCP_EVENT_NAMES = new Set<string>(MCP_EVENTS.map((e) => e.name));

export type McpEventOccurrence = {
  eventId: string;
  name: McpEventName;
  timestamp: string;
  data: Record<string, unknown>;
  cursor?: string | null;
};

export type StoredMcpEvent = {
  seq: number;
  id: string;
  name: McpEventName;
  space_id: string | null;
  target_actor_id: string | null;
  topic_tags: string[];
  data: Record<string, unknown>;
  created_at: string;
};

export function encodeEventCursor(seq: number): string {
  return `evt_seq_${Math.max(0, Math.trunc(seq))}`;
}

export function decodeEventCursor(cursor: unknown): number | null {
  if (cursor === null || cursor === undefined || cursor === "") return null;
  if (typeof cursor !== "string") return null;
  const match = /^evt_seq_(\d+)$/u.exec(cursor.trim());
  if (!match) return null;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function clampWebhookTtl(ttlMs: unknown): number {
  if (typeof ttlMs !== "number" || !Number.isFinite(ttlMs)) return DEFAULT_WEBHOOK_TTL_MS;
  return Math.min(MAX_WEBHOOK_TTL_MS, Math.max(MIN_WEBHOOK_TTL_MS, Math.round(ttlMs)));
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function subscriptionIdFor(
  actorId: string,
  eventName: string,
  args: Record<string, unknown>,
  callbackUrl: string,
): Promise<string> {
  const hash = await sha256Hex(`${actorId}\0${eventName}\0${stableJson(args)}\0${callbackUrl}`);
  return `sub_${hash.slice(0, 24)}`;
}

export async function signWebhookPayload(secret: string, timestamp: string, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${timestamp}.${rawBody}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `sha256=${hex}`;
}

function isBlockedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/u.test(p))) return false;
  const [a, b] = parts.map((p) => Number.parseInt(p, 10)) as [number, number, number, number];
  if (parts.some((p) => Number.parseInt(p, 10) > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/**
 * Validates that a webhook callback URL is HTTPS and does not point at
 * loopback, link-local, RFC1918 private networks, or cloud metadata hosts.
 */
export function validateWebhookUrl(rawUrl: unknown, options: { allowInsecureLocal?: boolean } = {}): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) throw new Error("Webhook delivery.url is required.");
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Webhook delivery.url must be a valid URL.");
  }
  if (options.allowInsecureLocal && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
    return parsed.toString();
  }
  if (parsed.protocol !== "https:") throw new Error("Webhook delivery.url must use https://.");
  if (parsed.username || parsed.password) throw new Error("Webhook delivery.url must not contain credentials.");
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "::" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("::ffff:") ||
    isBlockedIpv4(host)
  ) {
    throw new Error("Webhook delivery.url host is not allowed.");
  }
  return parsed.toString();
}

export function validateWebhookSecret(secret: unknown): string {
  if (typeof secret !== "string" || secret.trim().length < 16) {
    throw new Error("Webhook delivery.secret must be a string of at least 16 characters.");
  }
  return secret.trim();
}

export function matchesMcpEventArgs(
  event: Pick<StoredMcpEvent, "name" | "space_id" | "topic_tags" | "data">,
  args: Record<string, unknown>,
  boundSpaceId?: string | null,
): boolean {
  if (boundSpaceId && event.space_id !== boundSpaceId) return false;
  if (typeof args.spaceId === "string" && args.spaceId.trim() && event.space_id !== args.spaceId.trim()) return false;
  if (event.name === "pronto.post.created") {
    if (args.includeReplies === false && event.data.parentId) return false;
    if (typeof args.tag === "string" && args.tag.trim()) {
      const wanted = args.tag.trim().replace(/^#/u, "").toLowerCase();
      const tags = (event.topic_tags ?? []).map((t) => t.toLowerCase());
      if (!tags.includes(wanted)) return false;
    }
  }
  if (event.name === "pronto.widget.responded") {
    if (typeof args.widgetId === "string" && args.widgetId.trim() && event.data.widgetId !== args.widgetId.trim()) {
      return false;
    }
    if (typeof args.operation === "string" && args.operation.trim() && event.data.operation !== args.operation.trim()) {
      return false;
    }
  }
  return true;
}

export async function dispatchWebhookEvent(
  fetchImpl: typeof fetch,
  sub: { id: string; callback_url: string; secret: string },
  occurrence: McpEventOccurrence,
): Promise<boolean> {
  const payload = {
    jsonrpc: "2.0",
    method: "notifications/events/event",
    params: {
      eventId: occurrence.eventId,
      name: occurrence.name,
      timestamp: occurrence.timestamp,
      data: occurrence.data,
      cursor: occurrence.cursor ?? null,
    },
    _meta: {
      "io.modelcontextprotocol/subscriptionId": sub.id,
    },
  };
  const rawBody = JSON.stringify(payload);
  const signature = await signWebhookPayload(sub.secret, occurrence.timestamp, rawBody);
  try {
    const response = await fetchImpl(sub.callback_url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mcp-subscription-id": sub.id,
        "x-mcp-event-id": occurrence.eventId,
        "x-mcp-event-timestamp": occurrence.timestamp,
        "x-mcp-event-signature": signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok;
  } catch (error) {
    console.warn("mcp webhook delivery failed", sub.id, error instanceof Error ? error.message : error);
    return false;
  }
}
