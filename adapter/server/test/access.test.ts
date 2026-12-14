import { expect, test } from "bun:test";
import { migrateAccess } from "../src/access";
import { createServer, type FeedState } from "../src/core";
import { migrate } from "../src/db";
import { localDirectory, LOCAL_WORKSPACE_ID } from "../src/local";
import { testDb } from "./workspace";

const owner = { kind: "person", id: "usr_alex" } as const;
const sam = { kind: "person", id: "usr_sam" } as const;
const scout = { kind: "agent", id: "agt_scout" } as const;
const config = { workspaceId: LOCAL_WORKSPACE_ID };

test("cutover resumes after an interrupted import and never restores a revoked grant", async () => {
  const db = await testDb();
  await migrate(db);
  await db.run([
    {
      sql: `insert into space(id,name,handle,created_by,editors_group_id,viewers_group_id)
          values ('s','Board','board','usr_alex','ed','view')`,
    },
    { sql: "insert into workspace_role(role,group_id) values ('viewer','all')" },
  ]);
  const directory = localDirectory(undefined, { ed: ["usr_sam"], view: ["usr_sam"], all: ["agt_scout"] });
  expect(await migrateAccess(db, directory, 0)).toBe(2);
  const unstable = {
    ...directory,
    groupMembers: async (id: string) => {
      if (id === "ed") throw new Error("directory unavailable");
      return directory.groupMembers(id);
    },
  };
  await expect(migrateAccess(db, unstable, Infinity)).rejects.toThrow("directory unavailable");
  expect(
    await db.run([{ sql: "select to_json(count(*))::text as data from space_access_import where space_id='s'" }]),
  ).toEqual([0]);
  await Promise.all([migrateAccess(db, directory, Infinity), migrateAccess(db, directory, Infinity)]);
  const noGroups = {
    ...directory,
    groupMembers: async () => {
      throw new Error("unexpected group lookup");
    },
  };
  const writer = createServer({ db, config, directory: noGroups });
  const reader = createServer({ db, config, directory: noGroups });
  const space = async (caller: typeof sam | typeof scout) => {
    const page = (await reader.handle(caller, "cloud.bootstrap")) as FeedState;
    return page.actors.find((a) => a.id === "s");
  };
  expect((await space(sam))?.canPost).toBe(true);
  expect((await space(scout))?.canPost).toBe(false);
  await writer.handle(owner, "cloud.space.access.set", { spaceId: "s", actorId: sam.id, role: null });
  await writer.handle(owner, "cloud.access.everywhere.set", { actorId: scout.id, role: null });
  expect(await migrateAccess(db, noGroups, Infinity)).toBe(0);
  expect(await space(sam)).toBeUndefined();
  expect(await space(scout)).toBeUndefined();
  expect(await db.run([{ sql: "select to_json(count(*))::text as data from space_access_import" }])).toEqual([2]);
});

test("a changing legacy group cannot be committed as an empty membership", async () => {
  const db = await testDb();
  await migrate(db);
  await db.run([{ sql: "insert into workspace_role(role,group_id) values ('editor','all')" }]);
  let read = 0;
  const directory = { ...localDirectory(), groupMembers: async () => new Set(read++ ? [] : [sam.id]) };
  await expect(migrateAccess(db, directory, Infinity)).rejects.toThrow("changed during import");
  expect(await migrateAccess(db, directory, 0)).toBe(1);
});

test("a cold feed with 100 Spaces needs no group reads after cutover", async () => {
  const db = await testDb();
  await migrate(db);
  await db.run([
    {
      sql: `insert into space(id, name, handle, created_by)
          select 's'||i, 'Board '||i, 's'||i, 'usr_alex' from generate_series(1,100) i`,
    },
    { sql: "insert into space_access(space_id, actor_id, role) select id,'usr_sam','viewer' from space" },
  ]);
  const directory = {
    ...localDirectory(),
    groupMembers: async () => {
      throw new Error("unexpected group lookup");
    },
  };
  const server = createServer({ db, config, directory });
  const state = (await server.handle(sam, "cloud.bootstrap")) as FeedState;
  expect(state.actors.filter((actor) => actor.kind === "space")).toHaveLength(100);
});
