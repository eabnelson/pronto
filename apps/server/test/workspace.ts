import type { Db, Statement } from "../src/db";
import { createLocalServer, localDb } from "../src/local";

// Boot Postgres once. Each workspace still runs all migrations in a fresh
// schema, including tests that keep two workspaces open during a copy.
const postgres = localDb();
let next = 0;

export async function testDb(): Promise<Db> {
  const schema = `workspace_${++next}`;
  await postgres.migrate([{ sql: `create schema ${schema}` }]);
  // SET LOCAL expires with the transaction, even on failure.
  const run = async (statements: readonly Statement[]) =>
    (await postgres.run([{ sql: `set local search_path to ${schema}` }, ...statements])).slice(1);
  return { run, migrate: async (statements) => void (await run(statements)) };
}

export async function testWorkspace(options?: Parameters<typeof createLocalServer>[0]) {
  return createLocalServer(options, await testDb());
}
