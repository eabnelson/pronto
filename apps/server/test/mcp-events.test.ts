import { describe, expect, test } from "bun:test";
import { createServer, type Caller } from "../src/core";
import { migrate } from "../src/db";
import { handleMcpRequest } from "../src/mcp";
import { MCP_EVENTS_EXTENSION, signWebhookPayload, validateWebhookUrl } from "../src/mcp-events";
import { localDirectory, localGroups, localTags, LOCAL_WORKSPACE_ID } from "../src/local";
import { testDb } from "./workspace";

const alex: Caller = { kind: "person", id: "usr_alex" };

async function makeTestServer(options?: {
  webhookFetch?: typeof fetch;
  allowInsecureWebhookLocal?: boolean;
}) {
  const db = await testDb();
  await migrate(db);
  const directory = localDirectory();
  const server = createServer({
    db,
    directory,
    config: { workspaceId: LOCAL_WORKSPACE_ID, tagsTtlMs: 0 },
    groups: localGroups(),
    tags: localTags(),
    ...(options?.webhookFetch ? { webhookFetch: options.webhookFetch } : {}),
    ...(options?.allowInsecureWebhookLocal ? { allowInsecureWebhookLocal: options.allowInsecureWebhookLocal } : {}),
  });
  await server.handle(alex, "cloud.bootstrap", {});
  const created = (await server.handle(alex, "cloud.local_agent.create", {
    name: "Muse",
    runtime: "muse",
    everywhereRole: "editor",
  })) as { agent: { id: string; name: string }; token: string };
  const agent = await server.authenticateExternalAgent(created.token);
  if (!agent) throw new Error("Failed to authenticate created external agent");
  return { server, agent };
}

describe("MCP SEP-3415 events extension", () => {
  test("advertises io.modelcontextprotocol/events in initialize and lists events", async () => {
    const { server, agent } = await makeTestServer();
    const init = await handleMcpRequest(server, agent, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(init.status).toBe(200);
    const initBody = init.body as {
      result: { capabilities: { extensions?: Record<string, unknown> } };
    };
    expect(initBody.result.capabilities.extensions?.[MCP_EVENTS_EXTENSION]).toEqual({ listChanged: false });

    const list = await handleMcpRequest(server, agent, { jsonrpc: "2.0", id: 2, method: "events/list" });
    const listBody = list.body as {
      result: { resultType: string; events: Array<{ name: string; delivery: string[] }> };
    };
    expect(listBody.result.resultType).toBe("complete");
    expect(listBody.result.events.map((e) => e.name)).toEqual([
      "pronto.mention",
      "pronto.post.created",
      "pronto.widget.responded",
    ]);
    for (const ev of listBody.result.events) {
      expect(ev.delivery).toEqual(["webhook", "poll"]);
    }
  });

  test("poll delivers post.created, mention, and widget.responded with cursor resumption", async () => {
    const { server, agent } = await makeTestServer();

    // Initial poll without cursor establishes current tip cursor.
    const initial = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 1,
      method: "events/poll",
      params: { name: "pronto.mention" },
    })) as { body: { result: { events: unknown[]; cursor: string; pollIntervalMs: number } } };
    expect(initial.body.result.events).toEqual([]);
    const mentionCursor = initial.body.result.cursor;
    expect(mentionCursor).toMatch(/^evt_seq_\d+$/);

    const postInit = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 2,
      method: "events/poll",
      params: { name: "pronto.post.created" },
    })) as { body: { result: { cursor: string } } };
    const postCursor = postInit.body.result.cursor;

    const widgetInit = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 3,
      method: "events/poll",
      params: { name: "pronto.widget.responded" },
    })) as { body: { result: { cursor: string } } };
    const widgetCursor = widgetInit.body.result.cursor;

    // Create a post mentioning @muse and a follow-up approval widget from @muse tagged for @alex_rivera.
    const createdPost = (await server.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Hey @muse please ship this",
    })) as { id: string };

    const approvalPost = (await server.handle(
      { kind: "agent", id: agent.id },
      "cloud.post.create",
      {
        clientId: crypto.randomUUID(),
        text: "Ready to deploy @alex_rivera",
        widgets: [{ type: "approval", title: "Ship release?" }],
      },
    )) as { id: string };

    // Read state to get the persisted widget id.
    const state = (await server.handle(alex, "cloud.state.read", { mode: "latest" })) as {
      posts: Array<{ id: string; artifacts?: Array<{ id: string; kind: string }> }>;
    };
    const widgetId = state.posts
      .find((p) => p.id === approvalPost.id)
      ?.artifacts?.find((a) => a.kind === "native_widget")?.id;
    expect(widgetId).toBeTruthy();

    await server.handle(alex, "cloud.widget.respond", {
      widgetId,
      mutation: { operation: "decide", decision: "approved", note: "LGTM" },
    });

    const mentions = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 4,
      method: "events/poll",
      params: { name: "pronto.mention", cursor: mentionCursor },
    })) as { body: { result: { events: Array<{ name: string; data: Record<string, unknown> }>; cursor: string } } };
    expect(mentions.body.result.events.map((e) => e.data.postId)).toEqual([createdPost.id, approvalPost.id]);

    const posts = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 5,
      method: "events/poll",
      params: { name: "pronto.post.created", cursor: postCursor },
    })) as { body: { result: { events: Array<{ name: string; data: Record<string, unknown> }> } } };
    expect(posts.body.result.events.map((e) => e.data.postId)).toEqual([createdPost.id, approvalPost.id]);

    const widgets = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 6,
      method: "events/poll",
      params: { name: "pronto.widget.responded", cursor: widgetCursor },
    })) as { body: { result: { events: Array<{ name: string; data: Record<string, unknown> }> } } };
    expect(widgets.body.result.events.length).toBe(1);
    expect(widgets.body.result.events[0]!.data.decision).toBe("approved");
    expect(widgets.body.result.events[0]!.data.note).toBe("LGTM");

    // Re-polling with the advanced cursor yields no duplicates.
    const again = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 7,
      method: "events/poll",
      params: { name: "pronto.mention", cursor: mentions.body.result.cursor },
    })) as { body: { result: { events: unknown[] } } };
    expect(again.body.result.events).toEqual([]);
  });

  test("webhook subscribe validates SSRF URLs, delivers HMAC-signed events, refreshes idempotently, and unsubscribes", async () => {
    expect(() => validateWebhookUrl("http://example.com/hook")).toThrow();
    expect(() => validateWebhookUrl("https://localhost/hook")).toThrow();
    expect(() => validateWebhookUrl("https://127.0.0.1/hook")).toThrow();
    expect(() => validateWebhookUrl("https://169.254.169.254/latest/meta-data")).toThrow();
    expect(() => validateWebhookUrl("https://10.0.0.5/hook")).toThrow();
    expect(validateWebhookUrl("https://hooks.example.test/pronto")).toBe("https://hooks.example.test/pronto");

    const delivered: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const webhookFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      delivered.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const { server, agent } = await makeTestServer({ webhookFetch });
    const secret = "whsec_test_secret_1234567890abcdef";
    const subParams = {
      name: "pronto.mention",
      delivery: { mode: "webhook", url: "https://hooks.example.test/pronto", secret },
      ttlMs: 120_000,
    };

    const sub1 = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 1,
      method: "events/subscribe",
      params: subParams,
    })) as { body: { result: { id: string; expiresAt: string; ttlMs: number } } };
    expect(sub1.body.result.id).toMatch(/^sub_[0-9a-f]{24}$/);
    expect(sub1.body.result.ttlMs).toBe(120_000);

    // Idempotent TTL refresh yields the exact same subscription id.
    const sub2 = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 2,
      method: "events/subscribe",
      params: subParams,
    })) as { body: { result: { id: string } } };
    expect(sub2.body.result.id).toBe(sub1.body.result.id);

    // Trigger a mention -> signed webhook POST fires.
    await server.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Wake up @muse!",
    });
    expect(delivered.length).toBe(1);
    const req = delivered[0]!;
    expect(req.url).toBe("https://hooks.example.test/pronto");
    expect(req.headers["x-mcp-subscription-id"]).toBe(sub1.body.result.id);
    const parsed = JSON.parse(req.body) as {
      method: string;
      params: { name: string; timestamp: string; data: { prompt: string } };
      _meta: Record<string, string>;
    };
    expect(parsed.method).toBe("notifications/events/event");
    expect(parsed.params.name).toBe("pronto.mention");
    expect(parsed._meta["io.modelcontextprotocol/subscriptionId"]).toBe(sub1.body.result.id);
    const expectedSig = await signWebhookPayload(secret, parsed.params.timestamp, req.body);
    expect(req.headers["x-mcp-event-signature"]).toBe(expectedSig);

    // Unsubscribe -> subsequent mentions do not fire webhooks.
    const unsub = (await handleMcpRequest(server, agent, {
      jsonrpc: "2.0",
      id: 3,
      method: "events/unsubscribe",
      params: { id: sub1.body.result.id },
    })) as { body: { result: { removed: boolean } } };
    expect(unsub.body.result.removed).toBe(true);

    await server.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Second ping @muse",
    });
    expect(delivered.length).toBe(1);
  });
});
