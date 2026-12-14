import type { Db } from "./db";
import type { Directory } from "./directory";

export type Members = { editors: Set<string>; viewers: Set<string> };
type Legacy = { id: string; editors: string | null; viewers: string | null };
export type Access = { pending: Legacy[]; roles: [string, string, "editor" | "viewer"][] };

// Read permissions afresh on every action. A revocation on another
// Function instance must take effect on the next request. External agents retain their FK.
const PENDING_SQL = `with legacy as (
  select id, editors_group_id as editors, viewers_group_id as viewers from space
    where editors_group_id is not null or viewers_group_id is not null
  union all
  select '*', max(group_id) filter (where role='editor'), max(group_id) filter (where role='viewer')
    from workspace_role having count(*) > 0
)
select coalesce(json_agg(l), '[]') from legacy l
where not exists (select 1 from space_access_import i where i.space_id=l.id)`;

export const ACCESS_JSON = `json_build_object(
  'pending', (${PENDING_SQL}),
  'roles', coalesce((select json_agg(json_build_array(space_id, actor_id, role)) from (
    select space_id, actor_id, role from space_access
    union all select space_id, agent_id, role from external_agent_access
  ) grants), '[]')
)`;

async function snapshot(directory: Directory, scope: Legacy) {
  const read = async (group: string | null) => {
    if (!group) return [];
    directory.forgetGroup(group);
    return [...(await directory.groupMembers(group))].sort();
  };
  const [editors, viewers] = await Promise.all([read(scope.editors), read(scope.viewers)]);
  return { id: scope.id, editors, viewers };
}

// The snapshot and its effective grants commit together. Only the first importer may insert
// grants, including if a second instance finishes after someone has already revoked access.
async function importScope(db: Db, directory: Directory, scope: Legacy) {
  const first = await snapshot(directory, scope);
  const checked = await snapshot(directory, scope);
  if (JSON.stringify(first) !== JSON.stringify(checked))
    throw new Error("Space membership changed during import. Retry the update.");
  await db.run([
    {
      sql: `with saved as (
      insert into space_access_import(space_id, editors, viewers) values ($1, $2::text[], $3::text[])
      on conflict do nothing returning *
    )
    insert into space_access(space_id, actor_id, role)
    select space_id, actor_id, case when actor_id = any(editors) then 'editor' else 'viewer' end
    from saved cross join lateral unnest(editors || viewers) as members(actor_id)
    on conflict do nothing`,
      params: [scope.id, first.editors, first.viewers],
    },
  ]);
}

// Setup can resume across several Function runs. Reads also finish any outstanding work
// if the owner leaves setup after connecting the new deployment.
async function importGroups(db: Db, directory: Directory, pending: Legacy[], deadline = Infinity) {
  for (let i = 0; i < pending.length; i += 4) {
    if (Date.now() >= deadline) return pending.length - i;
    await Promise.all(pending.slice(i, i + 4).map((scope) => importScope(db, directory, scope)));
  }
  return 0;
}

export async function migrateAccess(db: Db, directory: Directory, deadline: number): Promise<number> {
  const [pending] = (await db.run([{ sql: `select (${PENDING_SQL})::text as data` }])) as [Legacy[]];
  return importGroups(db, directory, pending, deadline);
}

export async function memberships(db: Db, directory: Directory, initial: Access): Promise<Map<string, Members>> {
  let access = initial;
  if (access.pending.length) {
    await importGroups(db, directory, access.pending);
    [access] = (await db.run([{ sql: `select ${ACCESS_JSON}::text as data` }])) as [Access];
    if (access.pending.length) throw new Error("Space membership import is incomplete.");
  }
  const bySpace = new Map<string, Members>();
  for (const [id, actor, role] of access.roles) {
    let members = bySpace.get(id);
    if (!members) {
      members = { editors: new Set(), viewers: new Set() };
      bySpace.set(id, members);
    }
    (role === "editor" ? members.editors : members.viewers).add(actor);
  }
  return bySpace;
}
