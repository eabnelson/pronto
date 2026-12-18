import { zoAgentContent } from "@zo-feed/contracts/zo";
import { zoInvoke, type ZoClient } from "./db";

/** What became of one message sent to an agent. */
export type AgentOutcome =
  | { state: "running" }
  /** The turn finished: `text` is what the agent wrote, which may be nothing. */
  | { state: "completed"; turnId: string; text: string; sessionModel?: string; repliedAt?: string }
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

type TranscriptItem = Pick<HistoryItem, "turn_id" | "kind" | "outcome" | "reason"> & {
  message_id?: string | null;
  text?: string;
  time?: string;
};

type HistoryPage = {
  items: HistoryItem[];
  next_cursor: string | null;
  session?: { model?: string | null };
  view?: TranscriptItem[];
};

/** Only the final message of a completed turn belongs in the feed. */
function transcriptOutcome(
  turnId: string,
  view: TranscriptItem[],
  raw: HistoryItem[],
  model: string | null | undefined,
): AgentOutcome {
  const mine = view.filter((item) => item.turn_id === turnId);
  const ended = mine.find((item) => item.kind === "turn_ended")
    ?? raw.find((item) => item.turn_id === turnId && item.kind === "turn_ended");
  if (!ended) return { state: "running" };
  if (ended.outcome !== "completed") {
    return { state: "failed", turnId, reason: ended.reason ?? ended.outcome ?? "failed" };
  }
  const replies = mine.filter((item) => item.kind === "reply" && typeof item.text === "string");
  const final = replies.at(-1);
  // A page can end in the middle of a message. Never join distinct messages
  // (for example progress before a tool call), or infer identity from null.
  const parts = final?.message_id ? replies.filter((r) => r.message_id === final.message_id) : replies.slice(-1);
  const time = Date.parse(parts[0]?.time ?? "");
  const sessionModel = model?.trim();
  return {
    state: "completed",
    turnId,
    text: parts.map((r) => r.text).join("").trim(),
    ...(sessionModel && sessionModel.length <= 160 && !/\p{C}/u.test(sessionModel) ? { sessionModel } : {}),
    ...(Number.isFinite(time) ? { repliedAt: new Date(time).toISOString() } : {}),
  };
}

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
        content: zoAgentContent(text),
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
      const view: TranscriptItem[] = [];
      const settled = new Set(settledTurnIds);
      let cursor: string | null = null;
      do {
        const history: HistoryPage = await zoInvoke(
          zo,
          "zo.agent_session.history",
          { session_id: sessionId },
          { limit: 100, ...(cursor ? { cursor } : {}) },
        );
        if (!messageId) return outcomeFrom(history.items, settledTurnIds);
        // Pages arrive newest first, but each page's view is oldest first.
        const page = history.view ?? [];
        view.unshift(...page.filter((item) => item.kind === "reply" || item.kind === "turn_ended"));
        rows.push(...history.items.filter((item) => item.kind === "response" || item.kind === "turn_ended"));
        const turn = page.find((item) => item.kind === "prompt" && item.message_id === messageId)?.turn_id
          ?? history.items.find((item) => item.kind === "input" &&
            item.updates?.some((u) => u._meta?.zo?.messageId === messageId))?.turn_id;
        if (turn && !settled.has(turn)) {
          if (view.some((item) => item.turn_id === turn)) {
            return transcriptOutcome(turn, view, rows, history.session?.model);
          }
          return outcomeFrom(rows.filter((row) => row.turn_id === turn), []);
        }
        if (history.items.some((item) => item.turn_id && settled.has(item.turn_id))) return { state: "running" };
        cursor = history.next_cursor;
      } while (cursor);
      return { state: "running" };
    },
  };
}
