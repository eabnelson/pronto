/**
 * Writes the sample feed the native and canvas apps draw while they are built
 * and checked: a made-up workspace run through the real server in memory, so
 * the JSON is exactly what a workspace server sends.
 *
 *   bun run apps/server/scripts/sample-feed.ts [out.json]
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createLocalServer, SAMPLE_EVERYWHERE } from "../src/local";
import type { Caller, FeedState } from "../src/index";

const out = resolve(process.argv[2] ?? "crates/feed-model/fixtures/sample-feed.json");
const alex: Caller = { kind: "person", id: "usr_alex" };
const sam: Caller = { kind: "person", id: "usr_sam" };
const scout: Caller = { kind: "agent", id: "agt_scout" };

const { server } = await createLocalServer({ everywhere: SAMPLE_EVERYWHERE });
const call = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
  server.handle(caller, action, input) as Promise<T>;
const post = (caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
  call<{ id: string }>(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra });

const first = await call<FeedState>(alex, "cloud.bootstrap");
const launch = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Launch",
  description: "Everything about the January launch.",
});
const design = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Design",
  description: "Work in progress, critiques and the design system.",
});

const kickoff = await post(
  alex,
  "Kickoff for the **January launch** is Monday. Agenda:\n\n1. Scope and dates\n2. Who owns what\n3. Open questions\n\n@sam_okafor can you bring the onboarding numbers? #launch",
  { destinationId: launch.id },
);
await post(sam, "Will do. Sign-up time is down from 4 minutes to 90 seconds since the new flow.", {
  parentId: kickoff.id,
});
await post(scout, "I pulled last quarter's activation rates into a table for the meeting.", {
  parentId: kickoff.id,
});
await call(sam, "cloud.post.react", { postId: kickoff.id, kind: "like", active: true });
const review = await post(sam, "Which day works for the launch review?", {
  destinationId: launch.id,
  widgets: [
    {
      type: "poll",
      title: "Launch review day",
      choices: [
        { id: "tue", label: "Tuesday" },
        { id: "wed", label: "Wednesday" },
        { id: "thu", label: "Thursday" },
      ],
      results: "always",
      voters: "named",
    },
  ],
});
const {
  widgets: [poll],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: review.id,
});
for (const [who, choiceId] of [
  [sam, "wed"],
  [scout, "wed"],
  [alex, "thu"],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: poll!.id,
    mutation: { operation: "vote", choiceId },
  });
}
await post(alex, "New type scale is in. Headings get a little more room, and body text is 15 points on phones.", {
  destinationId: design.id,
});
await post(scout, "Nightly report: 3 Websites deployed, 1 schedule failed and was retried. Nothing needs attention.", {
  destinationId: first.homeId,
});

const state = await call<FeedState>(alex, "cloud.bootstrap");
// Fixed, spread-out times, so screenshots of the sample stay the same from run to run.
// The clients' sample mode reads "now" as SAMPLE_NOW.
const SAMPLE_NOW = Date.parse("2026-01-12T16:00:00.000Z");
const minutesAgo: [string, number][] = [
  ["Kickoff", 190],
  ["Will do", 172],
  ["I pulled", 151],
  ["Which day", 96],
  ["New type scale", 38],
  ["Nightly report", 4],
];
const timeOf = new Map<string, string>();
for (const p of state.posts) {
  const ago = minutesAgo.find(([start]) => p.text.startsWith(start))?.[1] ?? 0;
  p.createdAt = new Date(SAMPLE_NOW - ago * 60_000).toISOString();
  timeOf.set(p.id, p.createdAt);
}
for (const n of state.notifications) {
  const at = n.postId ? timeOf.get(n.postId) : undefined;
  if (at) n.createdAt = at;
}
writeFileSync(out, `${JSON.stringify(state, null, 2)}\n`);
console.log(`Wrote ${state.posts.length} Posts and ${state.actors.length} actors to ${out}`);
process.exit(0);
