// Keep the fixture outside the client. No server port, Zo credentials or persistent data.
import assert from "node:assert/strict";
import { chatThread, feedCard, workspace } from "../../../clients/examples/thread";

process.env.ZO_FEED_LOCAL = "1";
const { default: app } = await import("../src/server-app");
const session = await (await app.request("/api/session")).json();
const sample = session.workspaces.find((w: { ready: boolean }) => w.ready);
assert(sample?.id === "wsp_local", "Expected the in-memory Cloud");

// Only the local gateway accepts simulated people. Real clients use their own sessions.
function asMember(as: string) {
  return workspace(sample.id, async (path, init) =>
    app.request(path, { ...init, body: JSON.stringify({ ...JSON.parse(String(init?.body)), as }) }),
  );
}
const feed = asMember("usr_alex");
const chat = asMember("usr_sam");
const viewer = asMember("usr_jo");

const space = (await feed.feed()).actors.find((actor) => actor.kind === "space" && actor.canPost);
assert(space, "Expected a writable sample Space");
const post = await feed.post(space.id, "What should we bring to the picnic?");
const message = (await chat.feed()).posts.find((item) => item.id === post.id);
assert(message, "The chat client should see the feed post");
const reply = await chat.reply(message.id, "I'll bring the lemonade.");

const card = (await feed.feed()).posts.find((item) => item.id === post.id);
const thread = await viewer.thread(post.id);
assert(card && card.replies === 1, "The feed should count the chat reply");
assert.equal(thread.root.id, card.id);
assert.equal(thread.replies[0]?.id, reply.id);
assert.equal(thread.replies[0]?.author.id, "usr_sam");
await assert.rejects(viewer.reply(post.id, "A read-only member cannot reply"), { cause: "not_found" });

console.log("\nFeed\n" + feedCard(card));
console.log("\nChat\n" + chatThread(thread.root, thread.replies));
console.log("\nA viewer could read the thread but could not reply.");
console.log("Edit clients/examples/thread.ts and run again with a fresh sample Cloud.");
// All requests are complete. Skip the local gateway's idle wait on exit.
process.exit(0);
