import { zoInvoke, type ZoClient } from "./db";

/** What became of one message sent to an agent. */
export type AgentOutcome =
  | { state: "running" }
  /** The turn finished: `text` is what the agent wrote, which may be nothing. */
  | { state: "completed"; turnId: string; text: string }
  | { state: "failed"; turnId: string | null; reason: string };

/**
 * Talks to the workspace's agents. The server sends with its own identity, so
 * a session it started is one it can read.
 */
export interface AgentRunner {
  /** Sends a message, in the session given or a new one. Returns once Zo has recorded it, not once it is read. */
  send(agentId: string, text: string, sessionId: string | null): Promise<{ sessionId: string; messageId: string }>;
  /** Match the queued message. Older channel deliveries only recorded their single-use session. */
  outcome(sessionId: string, settledTurnIds: readonly string[], messageId?: string | null): Promise<AgentOutcome>;
}

type HistoryItem = {
  seq?: number;
  kind?: string;
  turn_id?: string | null;
  outcome?: string | null;
  reason?: string | null;
  updates?:
    | {
        sessionUpdate?: string;
        content?: { type?: string; text?: string } | null;
        _meta?: { zo?: { messageId?: string } };
      }[]
    | null;
};

/** The agent's words in one history row: its message, never its reasoning or tool calls. */
const said = (item: HistoryItem) =>
  (item.updates ?? [])
    .filter((update) => update.sessionUpdate === "agent_message_chunk")
    .map((update) => update.content?.text ?? "")
    .join("");

/** Reads the oldest unsettled turn out of a session's history rows, given in any order. */
export function outcomeFrom(items: readonly HistoryItem[], settledTurnIds: readonly string[]): AgentOutcome {
  const rows = [...items].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const settled = new Set(settledTurnIds);
  const turnId = rows.find((row) => row.turn_id && !settled.has(row.turn_id))?.turn_id;
  if (!turnId) return { state: "running" };
  const mine = rows.filter((row) => row.turn_id === turnId);
  const ended = mine.find((row) => row.kind === "turn_ended");
  if (!ended) return { state: "running" };
  if (ended.outcome !== "completed")
    return { state: "failed", turnId, reason: ended.reason ?? ended.outcome ?? "failed" };
  // An agent may talk before it uses a tool; its answer is the last thing it said.
  const text =
    mine
      .filter((row) => row.kind === "response")
      .map(said)
      .filter((value) => value.trim())
      .at(-1) ?? "";
  return { state: "completed", turnId, text: text.trim() };
}

export function zoAgents(zo: ZoClient): AgentRunner {
  return {
    async send(agentId, text, sessionId) {
      const sent = await zoInvoke<{ session_id: string; message_id: string }>(zo, "zo.agent.send", {
        agent_id: agentId,
        content: [{ type: "text", text }],
        // Wait behind a running turn instead of joining it, so each tag gets its own answer.
        priority: "queue",
        ...(sessionId ? { session_id: sessionId } : {}),
      });
      return { sessionId: sent.session_id, messageId: sent.message_id };
    },
    async outcome(sessionId, settledTurnIds, messageId) {
      // Zo returns newest first and may split a turn across pages. Match
      // the input before posting an answer, even if a later turn ended first.
      const rows: HistoryItem[] = [];
      const settled = new Set(settledTurnIds);
      let cursor: string | null = null;
      do {
        const history: { items: HistoryItem[]; next_cursor: string | null } = await zoInvoke(
          zo,
          "zo.agent_session.history",
          { session_id: sessionId },
          { limit: 100, ...(cursor ? { cursor } : {}) },
        );
        if (!messageId) return outcomeFrom(history.items, settledTurnIds);
        for (const item of history.items) {
          if (!item.turn_id) continue;
          if (settled.has(item.turn_id)) return { state: "running" };
          if (item.kind === "input" && item.updates?.some((u) => u._meta?.zo?.messageId === messageId)) {
            return outcomeFrom(
              rows.filter((row) => row.turn_id === item.turn_id),
              [],
            );
          }
          if (item.kind === "response" || item.kind === "turn_ended") rows.push(item);
        }
        cursor = history.next_cursor;
      } while (cursor);
      return { state: "running" };
    },
  };
}
