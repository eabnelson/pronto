/**
 * Moving a feed into what the workspace owns.
 *
 * An earlier setup kept the feed's database and files in a protected database
 * and folder, which belong to the person who set Zo Feed up and stop working
 * if they leave the workspace. Zo can neither copy a database nor move a file
 * out of a protected folder, so the server copies its own rows into the
 * workspace's database before it serves anyone, then carries files across a
 * few at a time when an owner's app asks it to.
 */
import { migrate, type Db } from "./db";
import type { FileStore } from "./files";

/** Tables in the original protected install, parents before children. */
const TABLES: { name: string; order: string; where?: string; depth?: true }[] = [
  { name: "space", order: "t.id" },
  // A reply needs its parent first, so Posts come over a thread level at a time.
  { name: "post", order: "tree.depth, t.id", depth: true },
  { name: "post_like", order: "t.post_id, t.actor_id" },
  { name: "topic", order: "t.id" },
  { name: "agent_turn", order: "t.id" },
  // An upload whose bytes never arrived is left behind: it can only be finished in the old folder.
  {
    name: "file",
    order: "(t.preview_of is not null), t.id",
    where: `t.store_file_id is not null
      and (t.preview_of is null or exists (select 1 from file o where o.id = t.preview_of and o.store_file_id is not null))`,
  },
  { name: "workspace_role", order: "t.role" },
  { name: "space_access", order: "t.space_id, t.actor_id" },
  { name: "space_access_import", order: "t.space_id" },
  { name: "notification", order: "t.id" },
  { name: "notification_space", order: "t.person_id, t.space_id" },
  { name: "notification_off", order: "t.person_id, t.kind" },
  { name: "widget", order: "t.id" },
  { name: "widget_answer", order: "t.widget_id, t.owner, t.key" },
];

const TREE = `with recursive tree (id, depth) as (
  select id, 0 from post where parent_id is null
  union all select p.id, tree.depth + 1 from post p join tree on p.parent_id = tree.id
)`;

function rowsOf(table: (typeof TABLES)[number]) {
  const where = table.where ? `where ${table.where}` : "";
  const join = table.depth ? "join tree on tree.id = t.id" : "";
  return `${table.depth ? TREE : ""}
    select coalesce(json_agg(x.r order by x.n), '[]')::text as data from (
      select to_jsonb(t) as r, row_number() over (order by ${table.order}) as n
      from ${table.name} t ${join} ${where}
      order by ${table.order} offset $1::int limit $2::int
    ) x`;
}

function countOf(table: (typeof TABLES)[number]) {
  return `select to_json(count(*))::text as data from ${table.name} t ${table.where ? `where ${table.where}` : ""}`;
}

const FIRST_PAGE = 200;

/** A database's change count, which moves with every write to the feed. */
const MARK = `select to_json(last_value::text || ':' || is_called::text)::text as data from change_mark`;

/**
 * Copies every row from an earlier database into this one, once, before this
 * server serves anyone. The earlier database is first brought up to this
 * server's schema, as its own server would have done. A copy cut short (a
 * Function has a minute) carries on from the last whole table, and two
 * instances copying at once leave each row as the first wrote it. Returns
 * whether this call finished the copy.
 */
export async function copyFeed(from: Db, to: Db, sourceId: string): Promise<boolean> {
  const steps = async () =>
    (
      (await to.run([
        {
          sql: `select json_build_object(
                  'moved', exists (select 1 from moved_in where source_id = $1),
                  'started', exists (select 1 from moving where source_id = $1),
                  'held', exists (select 1 from space),
                  'done', coalesce((select json_agg(step) from moving where source_id = $1), '[]'))::text as data`,
          params: [sourceId],
        },
      ])) as [{ moved: boolean; started: boolean; held: boolean; done: string[] }]
    )[0];
  const at = await steps();
  if (at.moved) return false;
  // Rows already here would hide missing ones from the check below, and could stand in for ones that differ.
  if (!at.started && at.held) throw new Error("This database already holds a feed, so nothing is copied into it.");
  await migrate(from);
  const [startMark] = (await from.run([{ sql: MARK }])) as [string];
  await to.run([
    {
      sql: `insert into moving (source_id, step, value) values ($1, 'mark', $2) on conflict do nothing`,
      params: [sourceId, startMark],
    },
  ]);
  for (const table of TABLES) {
    if (at.done.includes(`table:${table.name}`)) continue;
    // The old server still serves while this copies. A row written meanwhile makes the count come up short;
    // the table is then copied again. One written after the table is done is brought over by `catchUp`.
    for (let attempt = 1; ; attempt++) {
      await copyTable(from, to, table, false);
      const [[had], [has]] = await Promise.all([
        from.run([{ sql: countOf(table) }]),
        to.run([{ sql: countOf(table) }]),
      ]);
      if (Number(has) >= Number(had)) break;
      if (attempt === 3) throw new Error(`Not every row of ${table.name} was copied.`);
    }
    await to.run([
      {
        sql: `insert into moving (source_id, step, value) values ($1, $2, 'done') on conflict do nothing`,
        params: [sourceId, `table:${table.name}`],
      },
    ]);
  }
  const [lastValue] = (await from.run([
    { sql: `select to_json(last_value::text)::text as data from change_mark` },
  ])) as [string];
  await to.run([
    // The apps' change count carries on past the old one, so they read again; it never goes back.
    {
      sql: `select null::text as data
            from setval('change_mark', greatest((select last_value from change_mark), $1::bigint + 1))`,
      params: [lastValue],
    },
    // The count when the copy began: anything written to the old database since then moves it.
    {
      sql: `insert into moved_in (source_id, mark)
            select source_id, value from moving where source_id = $1 and step = 'mark'
            on conflict do nothing`,
      params: [sourceId],
    },
  ]);
  return true;
}

/** Copies one table's rows that aren't here yet, a page at a time. */
async function copyTable(from: Db, to: Db, table: (typeof TABLES)[number], lenient: boolean) {
  let offset = 0;
  let size = FIRST_PAGE;
  for (;;) {
    const [rows] = (await from.run([{ sql: rowsOf(table), params: [offset, size] }])) as [unknown[] | null];
    // Zo leaves out an answer that is too big: ask for fewer rows at a time.
    if (rows === null) {
      if (size === 1) throw new Error(`A row of ${table.name} is too big to copy.`);
      size = Math.max(1, Math.floor(size / 2));
      continue;
    }
    const insert = (batch: unknown[]) =>
      to.run([
        {
          sql: `insert into ${table.name} select * from jsonb_populate_recordset(null::${table.name}, $1::jsonb)
                on conflict do nothing`,
          params: [JSON.stringify(batch)],
        },
      ]);
    if (rows.length) {
      if (!lenient) await insert(rows);
      else
        await insert(rows).catch(async () => {
          // A late row can point at something deleted here meanwhile; it alone is left out.
          for (const row of rows) await insert([row]).catch(() => undefined);
        });
    }
    offset += rows.length;
    if (rows.length < size) break;
  }
}

/**
 * Brings over rows written to the earlier database while the Website was
 * moving to this server: new Posts, likes and the like. It runs once the old
 * server is gone, so nothing more arrives there, and only adds rows, so
 * nothing already changed here is overwritten. A change to a row that was
 * already copied isn't carried; the earlier database is then kept (see
 * `untouchedSinceCopy`), so nothing is lost for good. Carries on from the
 * last whole table when cut short.
 */
export async function catchUp(from: Db, to: Db, sourceId: string): Promise<void> {
  const [done] = (await to.run([
    {
      sql: `select coalesce(json_agg(step), '[]')::text as data from moving where source_id = $1`,
      params: [sourceId],
    },
  ])) as [string[]];
  if (done.includes("caught_up")) return;
  for (const table of TABLES) {
    if (done.includes(`catchup:${table.name}`)) continue;
    await copyTable(from, to, table, true);
    await to.run([
      {
        sql: `insert into moving (source_id, step, value) values ($1, $2, 'done') on conflict do nothing`,
        params: [sourceId, `catchup:${table.name}`],
      },
    ]);
  }
  await to.run([
    {
      sql: `insert into moving (source_id, step, value) values ($1, 'caught_up', 'done') on conflict do nothing`,
      params: [sourceId],
    },
  ]);
}

/** Whether a move still has work: rows to catch up from `sourceId`, or files kept elsewhere. */
export async function stillToMove(db: Db, sourceId: string | undefined): Promise<boolean> {
  const [pending] = (await db.run([
    {
      sql: `select to_json(
              ($1::text is not null and not exists (select 1 from moving where source_id = $1 and step = 'caught_up'))
              or exists (select 1 from file where store_file_id is not null and store_folder_id is null))::text as data`,
      params: [sourceId ?? null],
    },
  ])) as [boolean];
  return pending;
}

/**
 * Whether an earlier database can go: every row of it was copied, and nothing
 * has been written to it since the copy began.
 */
export async function untouchedSinceCopy(from: Db, to: Db, sourceId: string): Promise<boolean> {
  const [recorded] = (await to.run([
    { sql: `select to_json(mark)::text as data from moved_in where source_id = $1`, params: [sourceId] },
  ])) as [string | null];
  if (!recorded) return false;
  // Protected installs predate relays and MCP. If a newer server has
  // written these tables, the legacy copy did not carry all its data.
  const [now, extra] = await from.run([
    { sql: MARK },
    {
      sql: `select to_json(exists(select 1 from external_agent)
              or exists(select 1 from channel) or exists(select 1 from channel_contact)
              or exists(select 1 from space_site) or exists(select 1 from mcp_event)
              or exists(select 1 from mcp_event_subscription)
              or exists(select 1 from push_target)
              or exists(select 1 from actor_seen))::text as data`,
    },
  ]);
  return now === recorded && extra === false;
}

/** How many files are still kept outside the store's folder. */
export async function filesToMove(db: Db): Promise<number> {
  const [left] = (await db.run([
    {
      sql: `select to_json(count(*))::text as data from file where store_file_id is not null and store_folder_id is null`,
    },
  ])) as [number];
  return Number(left);
}

type Moving = { id: string; store_file_id: string; mime_type: string; size: number | string };

/**
 * Carries files kept elsewhere into the store's folder, oldest first, until
 * none are left or `budgetMs` has passed. Each keeps its id in the feed; only
 * where its bytes live changes, and the old copy is removed. Returns how many
 * are left.
 */
export async function moveFiles(
  db: Db,
  files: FileStore,
  options: { budgetMs: number; now?: () => number },
): Promise<number> {
  const now = options.now ?? Date.now;
  const until = now() + options.budgetMs;
  const skipped = new Set<string>();
  while (now() < until) {
    const [batch] = (await db.run([
      {
        sql: `select coalesce(json_agg(json_build_object('id', id, 'store_file_id', store_file_id,
                'mime_type', mime_type, 'size', size)), '[]')::text as data
              from (select id, store_file_id, mime_type, size from file
                    where store_file_id is not null and store_folder_id is null and not (id = any($1::text[]))
                    order by created_at, id limit 5) moving`,
        params: [[...skipped]],
      },
    ])) as [Moving[]];
    if (!batch.length) break;
    for (const file of batch) {
      if (now() >= until) break;
      try {
        await moveOne(db, files, file);
      } catch (error) {
        // Tried again on the next call; one file that can't move doesn't hold up the rest.
        skipped.add(file.id);
        console.error("file not moved", error instanceof Error ? error.message : error);
      }
    }
  }
  return filesToMove(db);
}

async function moveOne(db: Db, files: FileStore, file: Moving) {
  let bytes: Uint8Array;
  try {
    bytes = await files.read(file.store_file_id);
  } catch (error) {
    // Gone from the old folder: nothing to carry. The feed shows it as unavailable, as before.
    if (!/not_found/iu.test(`${(error as { code?: unknown })?.code} ${(error as Error)?.message}`)) throw error;
    await db.run([
      {
        sql: `update file set store_folder_id = $2 where id = $1 and store_folder_id is null`,
        params: [file.id, files.place],
      },
    ]);
    return;
  }
  const saved = await files.write({ id: crypto.randomUUID(), size: bytes.length, mimeType: file.mime_type }, bytes);
  const [moved] = (await db.run([
    {
      sql: `with moved as (update file set store_file_id = $3, store_folder_id = $4
              where id = $1 and store_file_id = $2 and store_folder_id is null returning id)
            select to_json(exists (select 1 from moved))::text as data`,
      params: [file.id, file.store_file_id, saved.fileId, files.place],
    },
  ])) as [boolean];
  // Someone moved or removed it meanwhile: the copy just made is the one to drop.
  await files.remove(moved ? file.store_file_id : saved.fileId).catch(() => undefined);
}
