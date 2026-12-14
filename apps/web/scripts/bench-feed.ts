// In-memory fixture only. Compare the same authenticated page with and without deltas.
process.env.ZO_FEED_LOCAL = "1";
const { default: app } = await import("../src/server-app");
const session = await (await app.request("/api/session")).json();
const studioId = session.workspaces[0].id;
async function action(actionId: string, input: object, known: object = {}) {
  const response = await app.request("/api/studio/actions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-studio-four-content": "1" },
    body: JSON.stringify({ studioId, actionId, input, ...known }),
  });
  const text = await response.text();
  const result = JSON.parse(text);
  if (!result.ok) throw new Error(actionId + " failed in fixture");
  return { data: result.value?.data, bytes: Buffer.byteLength(text) };
}
const read = (known: object = {}) => action("studio.state.read", { mode: "latest" }, known);
const destinationId = (await read()).data.actors.find(
  (a: { kind: string; canPost: boolean }) => a.kind === "space" && a.canPost,
).id;
const post = (index: number) =>
  action("studio.post.create", { text: "Sample update " + index, clientId: crypto.randomUUID(), destinationId });
for (let i = 0; i < 30; i++) await post(i);
const previous = (await read({ knownPosts: [] })).data;
await post(30);
const timings: number[] = [];
const full = await read();
const postOnly = await read({ knownPosts: previous.postVersions });
let bytes = 0;
for (let i = 0; i < 20; i++) {
  const start = performance.now();
  const delta = await read({ knownPosts: previous.postVersions, knownDirectory: previous.directoryVersion });
  timings.push(performance.now() - start);
  bytes = delta.bytes;
  if (delta.data.posts.filter(Boolean).length !== 1) throw new Error("Expected one changed post");
}
timings.sort((a, b) => a - b);
if (bytes >= postOnly.bytes || postOnly.bytes >= full.bytes) throw new Error("Expected directory and post reuse");
console.log({
  fullBytes: full.bytes,
  postsOnlyBytes: postOnly.bytes,
  deltaBytes: bytes,
  medianMs: timings[10],
  p95Ms: timings[18],
});
export {};
