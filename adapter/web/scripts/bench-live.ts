// From starting a write to parsing the recipient's delta after a live hint.
// Loopback only. No deployed Cloud, browser rendering or device scheduling.
import assert from "node:assert/strict";
process.env.ZO_FEED_LOCAL = "1";
const { default: app } = await import("../src/server-app");
const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch, idleTimeout: 60 });
const studioId = "wsp_local";
const signal = AbortSignal.timeout(60_000);

async function action(as: string, actionId: string, input: object, known: object = {}) {
  const response = await fetch(new URL("/api/studio/actions", http.url), {
    signal,
    method: "POST",
    headers: { "content-type": "application/json", "x-studio-four-content": "1" },
    body: JSON.stringify({ studioId, as, actionId, input, ...known }),
  });
  const result = await response.json();
  assert(response.ok && result.ok, "Action failed in local fixture");
  return result;
}

try {
  const response = await fetch(new URL("/api/live/events?workspace=" + studioId, http.url), { signal });
  assert(response.ok && response.body, "Expected a live stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  async function until(marker: string) {
    while (!buffer.includes(marker)) {
      const { done, value } = await reader.read();
      assert(!done, "Live stream closed early");
      buffer += decoder.decode(value, { stream: true });
    }
    buffer = buffer.slice(buffer.indexOf(marker) + marker.length);
  }
  await until(": connected\n\n");
  const space = "home";
  const input = { scopeId: space, postFilter: "posts", mode: "latest" };
  const read = (known: object) => action("usr_sam", "studio.state.read", input, known);
  let page = await read({ knownPosts: [] });
  const times: number[] = [];
  for (let i = -35; i < 100; i++) {
    const known = {
      knownDigest: page.digest,
      knownPosts: page.value.data.postVersions,
      knownDirectory: page.value.data.directoryVersion,
    };
    const text = "Sample " + i;
    const write = { clientId: crypto.randomUUID(), text, destinationId: space };
    const start = performance.now();
    const [sent, received] = await Promise.all([
      action("usr_alex", "studio.post.create", write),
      until('data: {"type":"feed"}\n\n').then(() => read(known)),
    ]);
    const elapsed = performance.now() - start;
    page = received;
    const delta = page.value.data.posts.filter(Boolean);
    assert.equal(delta.length, 1);
    assert.equal(delta[0].id, sent.value.data.id);
    assert.equal(delta[0].text, text);
    assert.equal(delta[0].clientId, undefined);
    if (i >= 0) times.push(elapsed);
  }
  await reader.cancel();
  times.sort((a, b) => a - b);
  console.log({ delivered: times.length, medianMs: (times[49]! + times[50]!) / 2, p95Ms: times[94] });
} finally {
  await http.stop(true);
}
// Skip the fixture's idle timers after all checks have finished.
process.exit(0);
export {};
