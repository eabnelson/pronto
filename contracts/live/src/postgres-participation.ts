import type { AppDataClient } from "./postgres-data";
import { isValidAppDataValue } from "./data-values";
import type { LiveDataRecord } from "./delivery";
import type { WidgetDataMutationRequest, WidgetWritePolicy } from "./widget-data";

export class WidgetDataError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly currentRevision?: number,
  ) {
    super(code);
  }
}

const digest = async (value: unknown) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableJSON(value)))), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
function stableJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(",")}]`;
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${JSON.stringify(k)}:${stableJSON(v)}`)
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export const widgetPolicyHash = (policy: WidgetWritePolicy) => digest(policy);
interface Row {
  id: string;
  value: Record<string, unknown>;
  revision: number;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | null;
}
const record = (row: Row): LiveDataRecord => ({
  id: row.id,
  value: row.value,
  revision: row.revision,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
});

/** One effect transaction for runtime and canonical calls. Authority is rechecked after locking. */
export async function mutateWidgetData(
  client: AppDataClient,
  input: WidgetDataMutationRequest,
  authorize: () => Promise<boolean>,
  transaction = true,
): Promise<{ record: LiveDataRecord | null; revision: string }> {
  if (transaction) await client.query("begin");
  try {
    await client.query("select id from studio where id=$1 for share", [input.studioId]);
    const currentVersion = (
      await client.query<{ version: string }>(
        `select coalesce(p.current_version_id,a.current_version_id) as version
      from artifact a left join artifact_publication p on p.artifact_id=a.id and p.studio_id=a.studio_id and p.status='published'
      where a.id=$1 and a.studio_id=$2 and a.kind='app' and a.deleted_at is null for share of a`,
        [input.artifactId, input.studioId],
      )
    ).rows[0];
    if (!currentVersion || currentVersion.version !== input.versionId || !(await authorize()))
      throw new WidgetDataError("unavailable", 403);
    if (input.guest && input.collection.audience !== "public") throw new WidgetDataError("unavailable", 403);
    const policy = input.collection.writePolicy;
    if (!policy) throw new WidgetDataError("unsupported_mutation", 400);
    await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`app-data-state:${input.artifactId}`]);
    await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      `app-data:${input.artifactId}:${input.collection.name}`,
    ]);
    const policyHash = await widgetPolicyHash(policy);
    const unsafe = (
      await client.query(
        `select id from app_data_record where artifact_id=$1 and studio_id=$2 and collection=$3
      and deleted_at is null and write_policy_hash is distinct from $4
      and ($5::boolean=false or owner_principal_id=$6) limit 1`,
        [
          input.artifactId,
          input.studioId,
          input.collection.name,
          policyHash,
          input.collection.audience === "personal",
          input.principalId,
        ],
      )
    ).rowCount;
    if (unsafe) throw new WidgetDataError("collection_migration_required", 409);
    const key = await digest(["widget-mutation-v1", input.principalId, input.idempotencyKey]);
    const hash = await digest([input.collection.name, policyHash, input.mutation]);
    const replay = (
      await client.query<{ request_hash: string; response: { record: LiveDataRecord | null; revision: string } }>(
        "select request_hash,response from app_data_mutation_idempotency where artifact_id=$1 and studio_id=$2 and key=$3",
        [input.artifactId, input.studioId, key],
      )
    ).rows[0];
    if (replay) {
      if (replay.request_hash !== hash) throw new WidgetDataError("idempotency_key_conflict", 409);
      if (transaction) await client.query("commit");
      return replay.response;
    }
    const mutation = input.mutation;
    const protectedFields = [
      policy.principalField,
      policy.nameField,
      ...(policy.kind === "shared" ? [policy.claimField, policy.claimNameField] : []),
    ].filter((name): name is string => name !== undefined);
    if (protectedFields.some((name) => Object.hasOwn(mutation.value, name)))
      throw new WidgetDataError("protected_identity_field", 400);
    let id = mutation.recordId;
    if (policy.kind === "participant") {
      if (mutation.operation !== "upsert" && mutation.operation !== "delete")
        throw new WidgetDataError("participant_upsert_required", 400);
      const targets = policy.targetFields.map((name) => mutation.value[name]);
      if (targets.some((value) => typeof value !== "string" || !value || value.length > 160))
        throw new WidgetDataError("invalid_target", 400);
      id = `participant-${await digest([input.artifactId, input.collection.name, input.principalId, targets])}`;
      const migrated = (
        await client.query<{ id: string }>(
          `select id from app_data_record where artifact_id=$1 and studio_id=$2 and collection=$3
        and attributed_principal_id=$4 and write_policy_hash=$5 and value @> $6::jsonb
        and owner_principal_id is not distinct from $7 and deleted_at is null`,
          [
            input.artifactId,
            input.studioId,
            input.collection.name,
            input.principalId,
            policyHash,
            JSON.stringify(Object.fromEntries(policy.targetFields.map((name, index) => [name, targets[index]]))),
            input.collection.audience === "personal" ? input.principalId : null,
          ],
        )
      ).rows;
      if (migrated.length > 1) throw new WidgetDataError("collection_migration_required", 409);
      id = migrated[0]?.id ?? id;
      if (mutation.recordId && mutation.recordId !== id) throw new WidgetDataError("record_ownership", 403);
    } else if (mutation.operation === "upsert") throw new WidgetDataError("unsupported_mutation", 400);
    if (!id) throw new WidgetDataError("record_id_required", 400);
    const owner = input.collection.audience === "personal" ? input.principalId : null;
    const existing = (
      await client.query<Row>(
        `select id,value,revision,created_at,updated_at,deleted_at from app_data_record
      where studio_id=$1 and artifact_id=$2 and collection=$3 and id=$4 and owner_principal_id is not distinct from $5 for update`,
        [input.studioId, input.artifactId, input.collection.name, id, owner],
      )
    ).rows[0];
    const live = existing && !existing.deleted_at ? existing : undefined;
    const expected = live?.revision ?? 0;
    if (expected !== mutation.expectedRevision) throw new WidgetDataError("revision_conflict", 409, expected);
    const operation =
      mutation.operation === "upsert"
        ? live
          ? "update"
          : "append"
        : mutation.operation === "claim" || mutation.operation === "release"
          ? "update"
          : mutation.operation;
    if (!input.collection.operations.includes(operation)) throw new WidgetDataError("operation_unavailable", 403);
    if (mutation.operation === "append" && live) throw new WidgetDataError("revision_conflict", 409, live.revision);
    if ((operation === "update" || operation === "delete") && !live)
      throw new WidgetDataError("record_unavailable", 404);
    let value: Record<string, unknown> = { ...mutation.value };
    if (policy.kind === "shared" && (mutation.operation === "claim" || mutation.operation === "release")) {
      if (!policy.claimField || !live || Object.keys(value).length) throw new WidgetDataError("invalid_claim", 400);
      const holder = live.value[policy.claimField];
      if (mutation.operation === "claim" && holder && holder !== input.principalId)
        throw new WidgetDataError("already_claimed", 409, expected);
      if (mutation.operation === "release" && holder !== input.principalId)
        throw new WidgetDataError("claim_ownership", 403);
      value = { ...live.value, [policy.claimField]: mutation.operation === "claim" ? input.principalId : "" };
      if (policy.claimNameField)
        value[policy.claimNameField] = mutation.operation === "claim" ? input.principalName : "";
    } else if (policy.kind === "shared") {
      if (policy.claimField) value[policy.claimField] = live?.value[policy.claimField] ?? "";
      if (policy.claimNameField) value[policy.claimNameField] = live?.value[policy.claimNameField] ?? "";
      if (
        (operation === "update" || operation === "delete") &&
        policy.claimField &&
        live?.value[policy.claimField] &&
        live.value[policy.claimField] !== input.principalId
      )
        throw new WidgetDataError("claim_ownership", 403);
    }
    if (policy.principalField) value[policy.principalField] = input.principalId;
    if (policy.nameField) value[policy.nameField] = input.principalName;
    if (operation !== "delete" && !isValidAppDataValue(value, input.collection.fields))
      throw new WidgetDataError("invalid_record", 400);
    const rate = (
      await client.query<{ writes: number }>(
        `insert into app_data_rate_limit(studio_id,artifact_id,client_hash,window_started_at,writes)
      values($1,$2,$3,now(),1) on conflict(artifact_id,client_hash) do update set
      writes=case when app_data_rate_limit.window_started_at<=now()-interval '1 minute' then 1 else app_data_rate_limit.writes+1 end,
      window_started_at=case when app_data_rate_limit.window_started_at<=now()-interval '1 minute' then now() else app_data_rate_limit.window_started_at end returning writes`,
        [input.studioId, input.artifactId, input.clientHash],
      )
    ).rows[0];
    if (!rate || rate.writes > 60) throw new WidgetDataError("limit_exceeded", 429);
    if (!live && operation !== "delete") {
      const count =
        (
          await client.query<{ count: number }>(
            `select count(*)::int as count from app_data_record where artifact_id=$1 and studio_id=$2 and collection=$3 and owner_principal_id is not distinct from $4 and deleted_at is null`,
            [input.artifactId, input.studioId, input.collection.name, owner],
          )
        ).rows[0]?.count ?? 0;
      if (count >= input.collection.maxRecords) throw new WidgetDataError("limit_exceeded", 429);
    }
    let saved: LiveDataRecord | null = null;
    if (operation === "delete") {
      await client.query(
        "update app_data_record set deleted_at=now(),revision=revision+1,updated_at=now() where artifact_id=$1 and id=$2",
        [input.artifactId, id],
      );
    } else {
      const row = (
        await client.query<Row>(
          `insert into app_data_record(id,studio_id,artifact_id,collection,value,owner_principal_id,revision,attributed_principal_id,write_policy_hash,created_at,updated_at)
        values($1,$2,$3,$4,$5::jsonb,$6,1,$7,$8,now(),now()) on conflict(artifact_id,id) do update
        set value=excluded.value,revision=app_data_record.revision+1,updated_at=now(),deleted_at=null
        ,attributed_principal_id=excluded.attributed_principal_id,write_policy_hash=excluded.write_policy_hash
        where app_data_record.collection=excluded.collection and app_data_record.owner_principal_id is not distinct from excluded.owner_principal_id
        returning id,value,revision,created_at,updated_at,deleted_at`,
          [
            id,
            input.studioId,
            input.artifactId,
            input.collection.name,
            JSON.stringify(value),
            owner,
            input.guest ? null : input.principalId,
            policyHash,
          ],
        )
      ).rows[0];
      if (!row) throw new WidgetDataError("record_id_conflict", 409);
      saved = record(row);
    }
    const revision =
      (
        await client.query<{ revision: string }>(
          "select revision::text from app_data_state where artifact_id=$1 and studio_id=$2",
          [input.artifactId, input.studioId],
        )
      ).rows[0]?.revision ?? "0";
    const response = { record: saved, revision };
    if (transaction && input.collection.audience !== "personal") {
      await client.query(
        `insert into space_activity_outbox(studio_id,artifact_id,collection,operation,principal_id)
        values($1,$2,$3,$4,$5)`,
        [input.studioId, input.artifactId, input.collection.name, operation, input.guest ? null : input.principalId],
      );
    }
    await client.query(
      `insert into app_data_mutation_idempotency(studio_id,artifact_id,key,operation,collection,record_id,request_hash,response,created_at)
      values($1,$2,$3,'update',$4,$5,$6,$7::jsonb,now())`,
      [input.studioId, input.artifactId, key, input.collection.name, id, hash, JSON.stringify(response)],
    );
    if (transaction) await client.query("commit");
    return response;
  } catch (error) {
    if (transaction) await client.query("rollback");
    throw error;
  }
}
