import { PGlite } from "@electric-sql/pglite";
import type { AgentOutcome, AgentRunner } from "./agents";
import { createServer, type Server } from "./core";
import { migrate, SqlError, type Db, type Statement } from "./db";
import type { Directory, DirectoryState, GroupAdmin } from "./directory";

/**
 * The workspace server on this computer: Postgres in memory and a made-up
 * workspace. For tests and for trying the screens without Zo; nothing leaves
 * the process and nothing is kept between runs.
 */
export function localDb(): Db {
  const pg = new PGlite();
  const run = async (statements: readonly Statement[]) => {
    try {
      return await pg.transaction(async (tx) => {
        const out: unknown[] = [];
        for (const { sql, params } of statements) {
          const result = await tx.query<{ data?: unknown }>(sql, [...(params ?? [])]);
          const value = result.rows[0]?.data;
          out.push(typeof value === "string" ? JSON.parse(value) : (value ?? null));
        }
        return out;
      });
    } catch (error) {
      const pgError = error as { code?: string; message?: string; constraint?: string };
      if (typeof pgError.code === "string" && pgError.code.length === 5)
        throw new SqlError(pgError.code, pgError.message ?? "", pgError.constraint ?? null);
      throw error;
    }
  };
  return { run, migrate: async (statements) => void (await run(statements)) };
}

/** A sample workspace of made-up people and agents. */
export const SAMPLE_WORKSPACE: DirectoryState = {
  workspaceName: "Sample workspace",
  people: [
    {
      id: "usr_alex",
      name: "Alex Rivera",
      email: "alex@example.test",
      picture: null,
      owner: true,
      defaultAgentId: null,
    },
    { id: "usr_sam", name: "Sam Okafor", email: "sam@example.test", picture: null, owner: false, defaultAgentId: null },
    { id: "usr_jo", name: "Jo Lindqvist", email: "jo@example.test", picture: null, owner: false, defaultAgentId: null },
  ],
  agents: [
    { id: "agt_scout", name: "Scout", description: "Finds things out and reports back.", model: null },
    { id: "agt_ledger", name: "Ledger", description: "Keeps the numbers straight.", model: null },
  ],
};

export function localDirectory(
  state: DirectoryState = SAMPLE_WORKSPACE,
  groups: Record<string, string[]> = {},
): Directory {
  return {
    load: async () => state,
    groupMembers: async (groupId) => new Set(groups[groupId] ?? []),
    forgetGroup: () => {},
  };
}

/** Stand-in Zo groups, kept in `groups`: the same record a `localDirectory` reads. */
export function localGroups(groups: Record<string, string[]> = {}): GroupAdmin & { groups: Record<string, string[]> } {
  return {
    groups,
    async create(name) {
      const id = `grp_${Object.keys(groups).length + 1}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
      groups[id] = [];
      return id;
    },
    async add(groupId, member) {
      if (!groups[groupId]) throw new Error("no such group");
      if (!groups[groupId].includes(member.id)) groups[groupId].push(member.id);
    },
    async remove(groupId, member) {
      if (!groups[groupId]) throw new Error("no such group");
      groups[groupId] = groups[groupId].filter((id) => id !== member.id);
    },
    async retire(groupId) {
      delete groups[groupId];
    },
  };
}

/**
 * Stand-in agents: each message is answered by `reply`, once `delayMs` has
 * passed. `reply` returns the agent's words, or throws to fail the turn.
 * `sent` keeps what each agent was sent, for tests to read.
 */
export function localAgents(
  reply: (agentId: string, text: string) => string = (_agent, text) =>
    `Here is what I can add (a sample agent's answer). You sent ${text.length} characters.`,
  delayMs = 0,
): AgentRunner & { sent: { agentId: string; sessionId: string; text: string }[] } {
  const sessions = new Map<string, { turnId: string; at: number; agentId: string; text: string }[]>();
  const sent: { agentId: string; sessionId: string; text: string }[] = [];
  return {
    sent,
    async send(agentId, text, sessionId) {
      const id = sessionId ?? `ses_${crypto.randomUUID()}`;
      const turns = sessions.get(id) ?? [];
      const turnId = `turn_${crypto.randomUUID()}`;
      turns.push({ turnId, at: Date.now(), agentId, text });
      sessions.set(id, turns);
      sent.push({ agentId, sessionId: id, text });
      return { sessionId: id, messageId: `msg_${turnId}` };
    },
    async outcome(sessionId, settledTurnIds): Promise<AgentOutcome> {
      const turn = (sessions.get(sessionId) ?? []).find((candidate) => !settledTurnIds.includes(candidate.turnId));
      if (!turn || Date.now() - turn.at < delayMs) return { state: "running" };
      try {
        return { state: "completed", turnId: turn.turnId, text: reply(turn.agentId, turn.text) };
      } catch (error) {
        return { state: "failed", turnId: turn.turnId, reason: error instanceof Error ? error.message : "failed" };
      }
    },
  };
}

export const LOCAL_WORKSPACE_ID = "wsp_local";

export async function createLocalServer(
  options: { directory?: Directory; agents?: AgentRunner; groups?: GroupAdmin } = {},
): Promise<{ server: Server; db: Db }> {
  const db = localDb();
  await migrate(db);
  const groups = localGroups();
  const server = createServer({
    db,
    directory: options.directory ?? localDirectory(SAMPLE_WORKSPACE, groups.groups),
    config: { workspaceId: LOCAL_WORKSPACE_ID },
    agents: options.agents ?? localAgents(undefined, 4000),
    groups: options.groups ?? groups,
  });
  return { server, db };
}
