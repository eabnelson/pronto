import { describe, expect, spyOn, test } from "bun:test";
import type { AgentConfig } from "../src/config";
import { createStdioMcpSession } from "../src/mcp-stdio";

const TEST_CONFIG: AgentConfig = {
  id: "ext_test_agent",
  name: "Test Agent",
  runtime: "claude",
  endpoint: "https://workspace.example.test",
  token: "zfagent_test_token_1234567890",
  workspaceId: "ws_test",
  workspaceName: "Test Workspace",
  machineName: "alex-mac",
  cwd: "/Users/alex/project",
  accessMode: "full",
};

test("zo_agent_send queues a follow-up and reports an oversized message without retrying", async () => {
  const out: unknown[] = [];
  const session = createStdioMcpSession(
    { ...TEST_CONFIG, zoToken: "example", zoApiOrigin: "https://api.example.test" },
    { allowZoTools: true, write: (msg) => out.push(msg) },
  );
  const error = { code: "payload_too_large", message: "Send less text.", details: { pointer: "/content" } };
  const request = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error }, { status: 413 }));
  try {
    await session.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "zo_agent_send", arguments: { agent_id: "agt_scout", session_id: "session", text: "Hello" } },
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      action: "zo.agent.send",
      input: {
        agent_id: "agt_scout",
        session_id: "session",
        priority: "queue",
        content: [{ type: "text", text: "Hello" }],
      },
      options: { version: 1 },
    });
    expect(out).toEqual([
      { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: error.message }] } },
    ]);
  } finally {
    request.mockRestore();
  }
});

test("zo_agent_send preserves Unicode across blocks and rejects excessive text before sending", async () => {
  const out: unknown[] = [];
  const session = createStdioMcpSession(
    { ...TEST_CONFIG, zoToken: "example", zoApiOrigin: "https://api.example.test" },
    { allowZoTools: true, write: (msg) => out.push(msg) },
  );
  const request = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ result: {} }));
  const send = (text: string) => session.handleMessage({
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "zo_agent_send", arguments: { agent_id: "agt_scout", text } },
  });
  try {
    const text = "x".repeat(99_999) + "🌲end";
    await send(text);
    const blocks = JSON.parse(String(request.mock.calls[0]?.[1]?.body)).input.content;
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe("x".repeat(99_999));
    expect(blocks[1].text).toBe("🌲end");
    await send("🌲".repeat(300_000));
    expect(request).toHaveBeenCalledTimes(1);
    expect(out.at(-1)).toMatchObject({ result: { isError: true } });
  } finally {
    request.mockRestore();
  }
});

describe("stdio MCP SEP-3415 push bridge", () => {
  test("events/list augments remote delivery modes with push", async () => {
    const out: unknown[] = [];
    const session = createStdioMcpSession(TEST_CONFIG, {
      write: (msg) => out.push(msg),
      callRemote: async () => ({
        jsonrpc: "2.0",
        id: 1,
        result: {
          resultType: "complete",
          events: [{ name: "pronto.mention", delivery: ["webhook", "poll"] }],
        },
      }),
    });

    await session.handleMessage({ jsonrpc: "2.0", id: 1, method: "events/list" });
    expect(out).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        result: {
          resultType: "complete",
          events: [{ name: "pronto.mention", delivery: ["push", "webhook", "poll"] }],
        },
      },
    ]);
  });

  test("events/stream emits active, pushes polled events, and completes cleanly on cancel", async () => {
    const out: Array<Record<string, unknown>> = [];
    let pollCount = 0;
    const session = createStdioMcpSession(TEST_CONFIG, {
      write: (msg) => out.push(msg as Record<string, unknown>),
      minPollMs: 10,
      callRemote: async (payload) => {
        if (payload.method === "events/poll") {
          pollCount += 1;
          if (pollCount === 1) {
            return {
              jsonrpc: "2.0",
              id: payload.id,
              result: { events: [], cursor: "evt_seq_1", hasMore: false, pollIntervalMs: 10 },
            };
          }
          if (pollCount === 2) {
            return {
              jsonrpc: "2.0",
              id: payload.id,
              result: {
                events: [
                  {
                    eventId: "evt_123",
                    name: "pronto.mention",
                    timestamp: "2026-12-08T20:00:00.000Z",
                    data: { turnId: "trn_1", prompt: "hello" },
                  },
                ],
                cursor: "evt_seq_2",
                hasMore: false,
                pollIntervalMs: 10,
              },
            };
          }
          return {
            jsonrpc: "2.0",
            id: payload.id,
            result: { events: [], cursor: "evt_seq_2", hasMore: false, pollIntervalMs: 50 },
          };
        }
        return null;
      },
    });

    await session.handleMessage({
      jsonrpc: "2.0",
      id: 42,
      method: "events/stream",
      params: {
        name: "pronto.mention",
        _meta: { "io.modelcontextprotocol/subscriptionId": "sub_opencode_1" },
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 60));

    await session.handleMessage({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: 42 },
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(out[0]).toEqual({
      jsonrpc: "2.0",
      method: "notifications/events/active",
      params: { cursor: "evt_seq_1" },
      _meta: { "io.modelcontextprotocol/subscriptionId": "sub_opencode_1" },
    });
    expect(out[1]).toEqual({
      jsonrpc: "2.0",
      method: "notifications/events/event",
      params: {
        eventId: "evt_123",
        name: "pronto.mention",
        timestamp: "2026-12-08T20:00:00.000Z",
        data: { turnId: "trn_1", prompt: "hello" },
        cursor: "evt_seq_2",
      },
      _meta: { "io.modelcontextprotocol/subscriptionId": "sub_opencode_1" },
    });
    expect(out.at(-1)).toEqual({
      jsonrpc: "2.0",
      id: 42,
      result: { resultType: "complete", cursor: "evt_seq_2" },
    });
  });
});
