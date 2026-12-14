// Run with bun --no-env-file adapter/server/scripts/bench-refresh.ts
import { answer, type Caller } from "../src/index";
import { createLocalServer, LOCAL_WORKSPACE_ID } from "../src/local";

const { db, server } = await createLocalServer();
const person: Caller = { kind: "person", id: "usr_alex" };
const { id } = (await server.handle(person, "studio.post.create", {
  clientId: crypto.randomUUID(),
  text: "A project update",
})) as { id: string };
await db.run([
  {
    sql: `insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text)
        select gen_random_uuid()::text, 'home', $1, 'person', $2, $2, 'Sample reply ' || i
        from generate_series(1, 499) i`,
    params: [person.id, id],
  },
]);

async function bench(label: string, size: number, actionId: string, input: object, changed = false) {
  const read = (known: object) => answer(server, person, { actionId, input, ...known }, LOCAL_WORKSPACE_ID);
  const first = await read({ knownPosts: [] });
  if (!first.ok || !first.digest || !("value" in first)) throw Error("Expected a full read");
  const data = first.value.data as {
    posts?: unknown[];
    replies?: unknown[];
    postVersions: string[];
    directoryVersion?: string;
  };
  const count = data.posts?.length ?? 1 + (data.replies?.length ?? 0);
  if (count !== size) throw Error(`Expected ${size} posts, got ${count}`);
  const known = { knownDigest: first.digest, knownPosts: data.postVersions, knownDirectory: data.directoryVersion };
  // Repeat the same delta against the previous page, excluding the cost of the write.
  if (changed) await server.handle(person, "studio.post.create", { text: "Another update" });
  const times: number[] = [];
  for (let i = 0; i < 120; i++) {
    const start = performance.now();
    const reply = await read(known);
    if (i >= 20) times.push(performance.now() - start);
    if (!reply.ok) throw Error("Read failed");
    if (changed) {
      if (!("value" in reply) || (reply.value.data as { posts: unknown[] }).posts.filter(Boolean).length !== 1)
        throw Error("Expected a single new post");
    } else if (!("unchanged" in reply) || reply.digest !== first.digest) throw Error("Changed page");
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ label, size, medianMs: (times[49]! + times[50]!) / 2, p95Ms: times[94] }));
}

// Measure the delta first so both versions have run the same number of full SQL queries at warmup.
await bench("One new post", 30, "studio.state.read", { mode: "latest" }, true);
await bench("Feed", 30, "studio.state.read", { mode: "latest" });
await bench("History", 240, "studio.state.read", { mode: "latest", historyWindow: 240 });
await bench("Thread", 500, "studio.post.thread.read", { postId: id });
