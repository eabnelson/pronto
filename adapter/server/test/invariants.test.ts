import { describe, expect, test } from "bun:test";
import { createDecipheriv } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import {
  groupFeedPosts,
  sanitizeExternalText,
  sanitizePostText,
  type CloudPost,
} from "@zo-feed/contracts";
import { answer, createServer, type Caller, type FeedState } from "../src/index";
import { migrate, SqlError, type Db, type Statement } from "../src/db";
import { localAgents, localDirectory, localFiles, localGroups, localTags, LOCAL_WORKSPACE_ID } from "../src/local";
import { allowedPushRelay, sealPushNote, type SealedPushNote } from "../src/push";

const SRC_DIR = join(import.meta.dir, "../src");
const alex: Caller = { kind: "person", id: "usr_alex" };
const sam: Caller = { kind: "person", id: "usr_sam" };

function listTs(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .sort();
}

describe("server static invariants", () => {
  test("no un-allowlisted module-level Promise caches", () => {
    const allowed = new Set(["function.ts"]);
    const bad: string[] = [];
    for (const file of listTs(SRC_DIR)) {
      const text = readFileSync(join(SRC_DIR, file), "utf8");
      for (const line of text.split("\n")) {
        if (/^(export\s+)?(let|const)\s+\w+.*Promise</.test(line) && !allowed.has(file)) {
          bad.push(`${file}: ${line.trim()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test("outbound fetch is restricted to audited modules", () => {
    const allowed = new Set(["channels.ts", "core.ts", "files.ts", "function.ts", "live-list.ts", "live.ts", "push.ts"]);
    const bad: string[] = [];
    for (const file of listTs(SRC_DIR)) {
      const text = readFileSync(join(SRC_DIR, file), "utf8");
      if (/\bfetch\(/.test(text) && !allowed.has(file)) bad.push(file);
    }
    expect(bad).toEqual([]);
  });
});

describe("text hygiene & conversation stacking", () => {
  test("strips BiDi overrides, tag smuggling, and blank fillers while preserving valid emoji", () => {
    expect(sanitizePostText("hello \u202Eevil\u202C world")).toBe("hello evil world");
    expect(sanitizePostText("flag 🇺🇸 family 👨‍👩‍👧‍👦 tag\u{E0041}ok")).toBe("flag 🇺🇸 family 👨‍👩‍👧‍👦 tagok");
    expect(sanitizeExternalText("\u2800Name\u2066")).toBe("Name");
  });

  test("groups author runs and keeps immediate parent context when replies collapse", () => {
    const mk = (id: string, authorId: string, parentId: string | null, at: string): CloudPost => ({
      id,
      author: {
        id: authorId,
        kind: "person",
        name: authorId,
        handle: authorId,
        bio: "",
        visibility: "public",
        spaceId: null,
        ownerId: "usr_alex",
        avatarUrl: null,
      },
      destination: {
        id: "home",
        kind: "space",
        name: "Home",
        handle: "home",
        bio: "",
        visibility: "public",
        spaceId: null,
        ownerId: "usr_alex",
        avatarUrl: null,
        canPost: true,
      },
      text: id,
      createdAt: at,
      rootId: "root",
      parentId,
      revision: 1,
      liked: false,
      likes: 0,
      replies: 0,
      artifacts: [],
      references: [],
      tags: [],
      workspaceTags: [],
      workId: null,
      workState: null,
      can: { edit: false, delete: false, move: false },
    });
    const threads = groupFeedPosts([
      mk("root", "u1", null, "2026-01-01T00:00:00Z"),
      mk("run1", "u1", "root", "2026-01-01T00:01:00Z"),
      mk("r1", "u2", "run1", "2026-01-01T00:02:00Z"),
      mk("r2", "u3", "r1", "2026-01-01T00:03:00Z"),
      mk("r3", "u4", "r2", "2026-01-01T00:04:00Z"),
      mk("r4", "u2", "r3", "2026-01-01T00:05:00Z"),
    ]);
    expect(threads).toHaveLength(1);
    expect(threads[0]!.run.map((p) => p.id)).toEqual(["run1"]);
    expect(threads[0]!.replies.map((p) => p.id)).toEqual(["r3", "r4"]);
    expect(threads[0]!.behind).toEqual({ count: 2, actorIds: ["u3", "u2"] });
  });
});

describe("sealed push & DB hot-path budgets", () => {
  test("seals AES-256-GCM notes, enforces relay allowlist, and prunes gone handles", async () => {
    expect(allowedPushRelay("https://pronto.ooo")).toBe("https://pronto.ooo");
    expect(allowedPushRelay("https://pronto.ooo/extra")).toBeNull();
    expect(allowedPushRelay("http://127.0.0.1:8080")).toBeNull();
    expect(allowedPushRelay("http://127.0.0.1:8080", { allowInsecureLocal: true })).toBe("http://127.0.0.1:8080");
    expect(allowedPushRelay("https://evil.example.test")).toBeNull();
    expect(allowedPushRelay("https://user:pass@pronto.ooo")).toBeNull();

    const sealKey = "0123456789abcdef".repeat(4);
    const note: SealedPushNote = {
      v: 1,
      kind: "mention",
      workspaceId: LOCAL_WORKSPACE_ID,
      actorName: "Alex Rivera",
      text: "x".repeat(4000),
      time: 1_700_000_000_000,
    };
    const sealed = sealPushNote(note, sealKey);
    const raw = Buffer.from(sealed, "base64url");
    expect(raw.byteLength).toBeLessThan(2400);
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(sealKey, "hex"), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(raw.byteLength - 16));
    const plain = JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]).toString("utf8"));
    expect(plain.workspaceId).toBe(LOCAL_WORKSPACE_ID);
    expect(plain.text.endsWith("…")).toBe(true);

    // End-to-end registration, test push, gone-handle pruning, and seen cursor update.
    const pg = new PGlite();
    const wrap = (onTx?: () => void): Db => ({
      async run(statements) {
        onTx?.();
        try {
          return await pg.transaction(async (tx) => {
            const out: unknown[] = [];
            for (const { sql, params } of statements) {
              const res = await tx.query<{ data?: unknown }>(sql, [...(params ?? [])]);
              const v = res.rows[0]?.data;
              out.push(typeof v === "string" ? JSON.parse(v) : (v ?? null));
            }
            return out;
          });
        } catch (error) {
          const e = error as { code?: string; message?: string; constraint?: string };
          if (typeof e.code === "string" && e.code.length === 5) {
            throw new SqlError(e.code, e.message ?? "", e.constraint ?? null);
          }
          throw error;
        }
      },
      async migrate(statements) {
        await this.run(statements);
      },
    });
    const db = wrap();
    await migrate(db);
    const relayCalls: string[] = [];
    const server = createServer({
      config: { workspaceId: LOCAL_WORKSPACE_ID },
      db,
      directory: localDirectory(),
      groups: localGroups(),
      files: localFiles(),
      agents: localAgents(),
      tags: localTags(),
      pushFetch: (async (url) => {
        relayCalls.push(String(url));
        return new Response(JSON.stringify({ gone: ["handle_dead_0000000000"], failed: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    await server.handle(alex, "cloud.bootstrap", {});
    await server.handle(alex, "cloud.push.register", {
      deviceId: "ios_dev_1",
      relayUrl: "https://pronto.ooo",
      handle: "handle_dead_0000000000",
      sealKey,
      level: "all",
    });
    // Another member registering the same deviceId must not hijack or overwrite Alex's registration.
    await server.handle(sam, "cloud.push.register", {
      deviceId: "ios_dev_1",
      relayUrl: "https://pronto.ooo",
      handle: "handle_sam_00000000000",
      sealKey,
      level: "all",
    });
    await server.handle(alex, "cloud.push.test", { deviceId: "ios_dev_1" });
    expect(relayCalls).toEqual(["https://pronto.ooo/api/push/send"]);
    // Gone handle returned by relay for Alex must be pruned immediately while Sam's stays intact.
    const remaining = await pg.query<{ actor_id: string }>(`select actor_id from push_target`);
    expect(remaining.rows.map((r) => r.actor_id)).toEqual(["usr_sam"]);

    const seen = (await server.handle(alex, "cloud.seen.update", { seenActivityAt: Date.now() })) as { updated: boolean };
    expect(seen.updated).toBe(true);
  });

  test("hot paths stay within transaction budgets and use indexes under Postgres EXPLAIN", async () => {
    const pg = new PGlite();
    let txCount = 0;
    const db: Db = {
      async run(statements: readonly Statement[]) {
        txCount += 1;
        try {
          return await pg.transaction(async (tx) => {
            const out: unknown[] = [];
            for (const { sql, params } of statements) {
              const res = await tx.query<{ data?: unknown }>(sql, [...(params ?? [])]);
              const v = res.rows[0]?.data;
              out.push(typeof v === "string" ? JSON.parse(v) : (v ?? null));
            }
            return out;
          });
        } catch (error) {
          const e = error as { code?: string; message?: string; constraint?: string };
          if (typeof e.code === "string" && e.code.length === 5) {
            throw new SqlError(e.code, e.message ?? "", e.constraint ?? null);
          }
          throw error;
        }
      },
      async migrate(statements) {
        await this.run(statements);
      },
    };
    await migrate(db);
    const server = createServer({
      config: { workspaceId: LOCAL_WORKSPACE_ID },
      db,
      directory: localDirectory(),
      groups: localGroups(),
      files: localFiles(),
      agents: localAgents(),
      tags: localTags(),
    });
    const boot = (await server.handle(alex, "cloud.bootstrap", {})) as FeedState;

    // Seed enough posts & notifications for Postgres to prefer indexes over seq scans.
    await pg.query(
      `insert into post (id, space_id, author_id, author_kind, root_id, parent_id, text, created_at)
       select 'post_seed_' || g, $1, 'usr_alex', 'person', 'post_seed_' || g, null, 'Seed ' || g,
              now() - (g || ' seconds')::interval
       from generate_series(1, 300) g`,
      [boot.homeId],
    );
    await pg.query(
      `insert into notification (id, recipient_id, kind, actor_id, space_id, post_id, created_at)
       select 'ntf_seed_' || g,
              case when g % 5 = 0 then 'usr_alex' else 'usr_other_' || (g % 10) end,
              'post.reply', 'usr_sam', $1, 'post_seed_' || g,
              now() - (g || ' seconds')::interval
       from generate_series(1, 250) g`,
      [boot.homeId],
    );
    await pg.query(`analyze`);

    // 1. Hot-path DB round-trip budgets.
    txCount = 0;
    const read = await answer(server, alex, { actionId: "cloud.state.read", input: { mode: "latest" } }, LOCAL_WORKSPACE_ID);
    expect(read.ok).toBe(true);
    expect(txCount).toBeLessThanOrEqual(3);
    const digest = read.ok ? read.digest : undefined;
    expect(typeof digest).toBe("string");

    txCount = 0;
    const quiet = await answer(
      server,
      alex,
      { actionId: "cloud.state.read", input: { mode: "latest" }, knownDigest: digest },
      LOCAL_WORKSPACE_ID,
    );
    expect(quiet.ok && "unchanged" in quiet && quiet.unchanged).toBe(true);
    expect(txCount).toBeLessThanOrEqual(1);

    txCount = 0;
    const created = (await server.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Budget check post",
    })) as { id: string };
    expect(txCount).toBeLessThanOrEqual(4);

    txCount = 0;
    await server.handle(alex, "cloud.post.thread.read", { postId: created.id });
    expect(txCount).toBeLessThanOrEqual(2);

    // 2. EXPLAIN index checks on hot growing tables.
    const plans: Array<{ name: string; sql: string; params: unknown[]; table: string }> = [
      {
        name: "latest feed by created_at",
        sql: `select id from post order by created_at desc, id desc limit 40`,
        params: [],
        table: "post",
      },
      {
        name: "thread replies by root_id",
        sql: `select id from post where root_id = $1 order by created_at asc, id asc`,
        params: ["post_seed_1"],
        table: "post",
      },
      {
        name: "notifications by recipient",
        sql: `select id from notification where recipient_id = $1 order by created_at desc, id desc limit 40`,
        params: ["usr_alex"],
        table: "notification",
      },
    ];
    for (const check of plans) {
      const res = await pg.query<{ "QUERY PLAN": Array<{ Plan: unknown }> }>(
        `explain (format json) ${check.sql}`,
        check.params,
      );
      const planJson = JSON.stringify(res.rows[0]?.["QUERY PLAN"]);
      expect(planJson.includes(`"Node Type":"Seq Scan","Relation Name":"${check.table}"`)).toBe(false);
    }
    void sam;
  });
});
