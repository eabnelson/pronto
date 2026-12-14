import type { LiveDataRecord, LiveDataStore } from "./delivery";
import { hashAppDataValue } from "./data-operations";
import { mutateWidgetData } from "./postgres-participation";
import type { WidgetDataMutationRequest } from "./widget-data";

/** Driver-neutral query seam shared by the Live Worker and canonical actions. */
export interface AppDataClient {
  query<Row>(sql: string, values?: readonly unknown[]): Promise<{ rows: Row[]; rowCount: number | null }>;
}

interface RecordRow {
  readonly id: string;
  readonly value: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly created_at: string | Date;
  readonly updated_at: string | Date;
}

interface MutationReplayRow {
  readonly operation: "update" | "delete";
  readonly collection: string;
  readonly record_id: string;
  readonly request_hash: string | null;
  readonly response: unknown;
}

export function createPostgresLiveDataStore(
  client: AppDataClient,
  options: {
    readonly transaction?: "existing";
    readonly authorizeMutation?: (input: WidgetDataMutationRequest) => Promise<boolean>;
  } = {},
): LiveDataStore {
  const transact = <T>(work: () => Promise<T>): Promise<T> =>
    options.transaction === "existing" ? work() : inTransaction(client, work);
  return {
    revision: async (input) =>
      (
        await client.query<{ revision: string }>(
          "select revision::text from app_data_state where artifact_id=$1 and studio_id=$2",
          [input.artifactId, input.studioId],
        )
      ).rows[0]?.revision ?? "0",
    mutate: async (input) =>
      mutateWidgetData(
        client,
        input,
        async () => (await options.authorizeMutation?.(input)) ?? false,
        options.transaction !== "existing",
      ),
    list: async (input) => {
      const result = await client.query<RecordRow>(
        `select id, value, revision, created_at, updated_at
         from app_data_record
         where studio_id = $1 and artifact_id = $2 and collection = $3
           and deleted_at is null and owner_principal_id is not distinct from $4
           and exists(select 1 from artifact a where a.id=app_data_record.artifact_id and a.kind='app' and a.deleted_at is null)
         order by created_at, id limit 10000`,
        [input.studioId, input.artifactId, input.collection, input.ownerPrincipalId ?? null],
      );
      return result.rows.map(recordFromRow);
    },
    append: async (input) =>
      await transact(async () => {
        await lockApp(client, input.artifactId);
        await lockCollection(client, input.artifactId, input.collection);
        const existing = await client.query<
          RecordRow & {
            request_collection: string;
            request_hash: string | null;
            response: unknown;
            owner_principal_id: string | null;
          }
        >(
          `select record.id, record.value, record.revision,
                request.collection as request_collection,
                request.request_hash,
                request.response,
                record.owner_principal_id,
                record.created_at, record.updated_at
         from app_data_idempotency request
         join app_data_record record
           on record.artifact_id = request.artifact_id and record.id = request.record_id
         where request.studio_id = $1 and request.artifact_id = $2 and request.key = $3`,
          [input.studioId, input.artifactId, input.idempotencyKey],
        );
        if (existing.rows[0] !== undefined) {
          if (
            existing.rows[0].request_collection !== input.collection ||
            (existing.rows[0].owner_principal_id ?? null) !== (input.ownerPrincipalId ?? null) ||
            existing.rows[0].request_hash !== input.requestHash
          ) {
            throw new Error("app_data_idempotency_conflict");
          }
          if (existing.rows[0].response !== null && existing.rows[0].response !== undefined) {
            const original = mutationRecord(existing.rows[0].response);
            if (original === null) throw new Error("app_data_replay_unavailable");
            return original;
          }
          // Old writers didn't retain a snapshot. Never reveal subsequent edits
          // to someone who can append but cannot read this collection.
          if (
            existing.rows[0].revision !== 1 ||
            (await hashAppDataValue(existing.rows[0].value)) !== input.requestHash
          ) {
            throw new Error("app_data_idempotency_conflict");
          }
          return recordFromRow(existing.rows[0]);
        }
        await enforceWriteRate(client, input.studioId, input.artifactId, input.clientHash);
        const count = await client.query<{ count: string }>(
          `select count(*)::text as count from app_data_record
         where studio_id = $1 and artifact_id = $2 and collection = $3
           and deleted_at is null and owner_principal_id is not distinct from $4`,
          [input.studioId, input.artifactId, input.collection, input.ownerPrincipalId ?? null],
        );
        if (Number(count.rows[0]?.count ?? 0) >= input.maxRecords) throw new Error("app_data_quota_exceeded");
        const id = crypto.randomUUID();
        const created = await client.query<RecordRow>(
          `insert into app_data_record
           (id, studio_id, artifact_id, collection, value, revision,
            created_at, updated_at, owner_principal_id)
         values ($1, $2, $3, $4, $5::jsonb, 1, now(), now(), $6)
         returning id, value, revision, created_at, updated_at`,
          [
            id,
            input.studioId,
            input.artifactId,
            input.collection,
            JSON.stringify(input.value),
            input.ownerPrincipalId ?? null,
          ],
        );
        const row = created.rows[0];
        if (row === undefined) throw new Error("app_data_write_failed");
        await client.query(
          `insert into app_data_idempotency
           (studio_id, artifact_id, key, record_id, collection, request_hash, response, created_at)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, now())`,
          [
            input.studioId,
            input.artifactId,
            input.idempotencyKey,
            id,
            input.collection,
            input.requestHash,
            JSON.stringify({ record: recordFromRow(row) }),
          ],
        );
        await recordSpaceActivity(client, input, "append");
        return recordFromRow(row);
      }),
    update: async (input) =>
      await transact(async () => {
        await lockApp(client, input.artifactId);
        await lockMutationKey(client, input.artifactId, input.idempotencyKey);
        const replay = await readMutationReplay(client, input, "update", input.requestHash);
        if (replay !== undefined) {
          return mutationRecord(replay.response);
        }
        await enforceWriteRate(client, input.studioId, input.artifactId, input.clientHash);
        const result = await client.query<RecordRow>(
          `update app_data_record
         set value = $5::jsonb, revision = revision + 1, updated_at = now(),
             attributed_principal_id = null, write_policy_hash = null
         where studio_id = $1 and artifact_id = $2 and collection = $3
           and id = $4 and deleted_at is null and owner_principal_id is not distinct from $6
         returning id, value, revision, created_at, updated_at`,
          [
            input.studioId,
            input.artifactId,
            input.collection,
            input.recordId,
            JSON.stringify(input.value),
            input.ownerPrincipalId ?? null,
          ],
        );
        const record = result.rows[0] === undefined ? null : recordFromRow(result.rows[0]);
        await writeMutationReplay(client, input, "update", { record }, input.requestHash);
        if (record !== null) await recordSpaceActivity(client, input, "update");
        return record;
      }),
    delete: async (input) =>
      await transact(async () => {
        await lockApp(client, input.artifactId);
        await lockMutationKey(client, input.artifactId, input.idempotencyKey);
        const replay = await readMutationReplay(client, input, "delete");
        if (replay !== undefined) {
          return mutationDeleted(replay.response);
        }
        await enforceWriteRate(client, input.studioId, input.artifactId, input.clientHash);
        const result = await client.query(
          `update app_data_record set deleted_at = now(), updated_at = now()
         where studio_id = $1 and artifact_id = $2 and collection = $3
           and id = $4 and deleted_at is null and owner_principal_id is not distinct from $5`,
          [input.studioId, input.artifactId, input.collection, input.recordId, input.ownerPrincipalId ?? null],
        );
        const deleted = result.rowCount === 1;
        await writeMutationReplay(client, input, "delete", { deleted });
        if (deleted) await recordSpaceActivity(client, input, "delete");
        return deleted;
      }),
  };
}

/**
 * Leaves one outbox row per write, in the write's transaction, for the
 * control plane to sum into the Space's activity Post (ADR 0032). Only what
 * changed is named: never record values. Replays never reach here.
 */
async function recordSpaceActivity(
  client: AppDataClient,
  input: {
    readonly studioId: string;
    readonly artifactId: string;
    readonly collection: string;
    readonly principalId?: string;
    readonly ownerPrincipalId?: string;
  },
  operation: "append" | "update" | "delete",
): Promise<void> {
  if (input.ownerPrincipalId !== undefined) return;
  await client.query(
    `insert into space_activity_outbox (studio_id, artifact_id, collection, operation, principal_id)
     values ($1, $2, $3, $4, $5)`,
    [input.studioId, input.artifactId, input.collection, operation, input.principalId ?? null],
  );
}

async function lockApp(client: AppDataClient, artifactId: string): Promise<void> {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`app-data-state:${artifactId}`]);
  if (
    !(await client.query("select 1 from artifact where id=$1 and kind='app' and deleted_at is null", [artifactId])).rows
      .length
  )
    throw new Error("app_data_unavailable");
}

async function lockCollection(client: AppDataClient, artifactId: string, collection: string): Promise<void> {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`app-data:${artifactId}:${collection}`]);
}

async function lockMutationKey(client: AppDataClient, artifactId: string, key: string): Promise<void> {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `app-data-mutation:${artifactId}:${key}`,
  ]);
}

async function readMutationReplay(
  client: AppDataClient,
  input: {
    readonly studioId: string;
    readonly artifactId: string;
    readonly collection: string;
    readonly recordId: string;
    readonly idempotencyKey: string;
    readonly ownerPrincipalId?: string;
  },
  operation: "update" | "delete",
  requestHash?: string,
): Promise<MutationReplayRow | undefined> {
  const row = (
    await client.query<MutationReplayRow & { owner_principal_id: string | null }>(
      `select operation, collection, record_id, request_hash, response,
       (select owner_principal_id from app_data_record r where r.artifact_id=$2 and r.id=record_id) as owner_principal_id
     from app_data_mutation_idempotency
     where studio_id = $1 and artifact_id = $2 and key = $3`,
      [input.studioId, input.artifactId, input.idempotencyKey],
    )
  ).rows[0];
  if (
    row !== undefined &&
    (row.operation !== operation ||
      row.collection !== input.collection ||
      (row.owner_principal_id ?? null) !== (input.ownerPrincipalId ?? null) ||
      row.record_id !== input.recordId ||
      row.request_hash !== (requestHash ?? null))
  )
    throw new Error("app_data_idempotency_conflict");
  return row;
}

async function writeMutationReplay(
  client: AppDataClient,
  input: {
    readonly studioId: string;
    readonly artifactId: string;
    readonly collection: string;
    readonly recordId: string;
    readonly idempotencyKey: string;
  },
  operation: "update" | "delete",
  response: Readonly<Record<string, unknown>>,
  requestHash?: string,
): Promise<void> {
  await client.query(
    `insert into app_data_mutation_idempotency
       (studio_id, artifact_id, key, operation, collection, record_id,
        request_hash, response, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, now())`,
    [
      input.studioId,
      input.artifactId,
      input.idempotencyKey,
      operation,
      input.collection,
      input.recordId,
      requestHash ?? null,
      JSON.stringify(response),
    ],
  );
}

function mutationRecord(value: unknown): LiveDataRecord | null {
  if (typeof value !== "object" || value === null || !("record" in value)) {
    throw new Error("app_data_replay_unavailable");
  }
  const record = Reflect.get(value, "record");
  if (record === null) return null;
  if (typeof record !== "object") throw new Error("app_data_replay_unavailable");
  return record as LiveDataRecord;
}

function mutationDeleted(value: unknown): boolean {
  if (typeof value !== "object" || value === null) throw new Error("app_data_replay_unavailable");
  const deleted = Reflect.get(value, "deleted");
  if (typeof deleted !== "boolean") throw new Error("app_data_replay_unavailable");
  return deleted;
}

async function enforceWriteRate(
  client: AppDataClient,
  studioId: string,
  artifactId: string,
  clientHash: string,
): Promise<void> {
  const result = await client.query<{ writes: number }>(
    `insert into app_data_rate_limit
       (studio_id, artifact_id, client_hash, window_started_at, writes)
     values ($1, $2, $3, now(), 1)
     on conflict (artifact_id, client_hash) do update set
       studio_id = excluded.studio_id,
       window_started_at = case
         when app_data_rate_limit.window_started_at <= now() - interval '1 minute'
         then now() else app_data_rate_limit.window_started_at end,
       writes = case
         when app_data_rate_limit.window_started_at <= now() - interval '1 minute'
         then 1 else app_data_rate_limit.writes + 1 end
     returning writes`,
    [studioId, artifactId, clientHash],
  );
  if ((result.rows[0]?.writes ?? 61) > 60) throw new Error("app_data_rate_limited");
}

async function inTransaction<T>(client: AppDataClient, work: () => Promise<T>): Promise<T> {
  await client.query("begin");
  try {
    const result = await work();
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

function recordFromRow(row: RecordRow): LiveDataRecord {
  return {
    id: row.id,
    value: row.value,
    revision: row.revision,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
