import { ZO_INVOKE_PATH, zoInvocation } from "@zo-feed/contracts/zo";
import { MIGRATION_TABLE, MIGRATIONS } from "./schema";

/**
 * One SQL statement. A statement that answers returns exactly one row with one
 * text column named `data` holding JSON, so every database behind `Db` hands
 * back the same values whatever its driver does with timestamps and bigints.
 */
export type Statement = { sql: string; params?: readonly unknown[] };

export interface Db {
  /** Runs the statements in one transaction; all commit or none do. Returns each statement's parsed `data`, or null. */
  run(statements: readonly Statement[]): Promise<unknown[]>;
  /** Runs schema changes in one transaction. */
  migrate(statements: readonly Statement[]): Promise<void>;
}

const WRITES = /^\s*(insert|update|delete)\b/i;
const WITH_WRITES = /^\s*with\b[\s\S]*\b(insert|update|delete)\b/i;

/**
 * Counts every change made through this database, by anyone: a person in the
 * app, an agent calling the Function by itself, or the server on its own. The
 * apps watch the count and read again when it moves.
 */
export function markChanges(db: Db, committed: (mark: string) => void, column: "mark" | "typing_mark" = "mark"): Db {
  return {
    migrate: (statements) => db.migrate(statements),
    async run(statements) {
      if (!statements.some(({ sql }) => WRITES.test(sql) || WITH_WRITES.test(sql))) return db.run(statements);
      const out = await db.run([
        ...statements,
        {
          sql: `update feed_revision set ${column} = nextval('change_mark') where singleton
              returning to_json(mark::text || ':' || typing_mark::text)::text as data`,
        },
      ]);
      const mark = out[statements.length];
      if (typeof mark === "string") committed(mark);
      return out.slice(0, statements.length);
    },
  };
}

/** Postgres refused a statement. `constraint` names the rule a write broke, when there is one. */
export class SqlError extends Error {
  override readonly name = "SqlError";
  constructor(
    readonly sqlstate: string,
    message: string,
    readonly constraint: string | null = null,
  ) {
    super(message);
  }
}

const MIGRATION_LOCK_SQL = `select 'true'::text as data from (select pg_advisory_xact_lock(7419882311)) _lock`;

/** Applies the migrations that have not run yet. Safe to call concurrently on every start. */
export async function migrate(db: Db): Promise<string[]> {
  const readApplied = async (): Promise<string[]> => {
    const [list] = (await db.run([{ sql: `select coalesce(json_agg(name), '[]')::text as data from migration` }])) as [
      string[],
    ];
    return list;
  };
  let applied: string[];
  try {
    applied = await readApplied();
  } catch (error) {
    // 42P01: the table does not exist yet, so nothing has been applied.
    if (!(error instanceof SqlError) || error.sqlstate !== "42P01") throw error;
    await db.migrate([{ sql: MIGRATION_LOCK_SQL }, { sql: MIGRATION_TABLE }]);
    applied = await readApplied();
  }
  const done: string[] = [];
  for (const migration of MIGRATIONS) {
    if (applied.includes(migration.name)) continue;
    try {
      await db.migrate([
        { sql: MIGRATION_LOCK_SQL },
        ...migration.statements.map((sql) => ({ sql })),
        { sql: `insert into migration (name) values ($1)`, params: [migration.name] },
      ]);
      done.push(migration.name);
      applied.push(migration.name);
    } catch (error) {
      // Another overlapping starter may have applied this migration while we waited on the lock.
      if (
        error instanceof SqlError &&
        (error.sqlstate === "42P07" ||
          error.sqlstate === "42701" ||
          error.sqlstate === "42P16" ||
          error.sqlstate === "23505")
      ) {
        applied = await readApplied();
        if (applied.includes(migration.name)) continue;
      }
      throw error;
    }
  }
  return done;
}

/** What `context.zo` gives a Zo Function: an authenticated call to Zo's API as the Function itself. */
export interface ZoClient {
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  /** Writes one custom log under the Function's run. */
  log?(attributes: object): void;
}

export async function zoInvoke<T>(zo: ZoClient, action: string, input: unknown, query?: unknown): Promise<T> {
  const answer = (await zo.request("POST", ZO_INVOKE_PATH, zoInvocation(action, input, query))) as { result?: T };
  return answer.result as T;
}

type ZoSqlResult = {
  results: { columns?: { name: string }[]; rows?: unknown[] }[] | null;
  error?: { sqlstate?: string; code?: string; message?: string; constraint?: string | null } | null;
};

function dataOf(result: { columns?: { name: string }[]; rows?: unknown[] }): unknown {
  const row = result.rows?.[0];
  if (row === undefined || row === null) return null;
  let value: unknown;
  if (Array.isArray(row)) {
    const index = (result.columns ?? []).findIndex((column) => column.name === "data");
    value = row[index < 0 ? 0 : index];
  } else value = (row as Record<string, unknown>).data;
  return typeof value === "string" ? JSON.parse(value) : (value ?? null);
}

/** The workspace's Zo database, reached through Zo's API as the Function. */
export function zoDb(zo: ZoClient, databaseId: string): Db {
  const call = async (action: string, statements: readonly Statement[]) => {
    const result = await zoInvoke<ZoSqlResult>(zo, action, {
      database_id: databaseId,
      statements: statements.map(({ sql, params }) => ({ sql, params: params ?? [] })),
      max_rows: 1,
    });
    if (result.error || !result.results)
      throw new SqlError(
        result.error?.sqlstate ?? result.error?.code ?? "XX000",
        result.error?.message ?? "The database refused a statement.",
        result.error?.constraint ?? null,
      );
    return result.results.map(dataOf);
  };
  return {
    run: (statements) => call("zo.database.execute", statements),
    migrate: async (statements) => void (await call("zo.database.migrate", statements)),
  };
}
