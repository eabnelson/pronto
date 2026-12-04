import { PGlite } from "@electric-sql/pglite";
import { createServer, type Server } from "./core";
import { migrate, SqlError, type Db, type Statement } from "./db";
import type { Directory, DirectoryState } from "./directory";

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
  };
}

export const LOCAL_WORKSPACE_ID = "wsp_local";

export async function createLocalServer(options: { directory?: Directory } = {}): Promise<{ server: Server; db: Db }> {
  const db = localDb();
  await migrate(db);
  const server = createServer({
    db,
    directory: options.directory ?? localDirectory(),
    config: { workspaceId: LOCAL_WORKSPACE_ID },
  });
  return { server, db };
}
