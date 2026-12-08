/**
 * Writes the sample feed the native and canvas apps draw while they are built
 * and checked: a made-up Studio Four workspace run through the real server in
 * memory, so the JSON is exactly what a workspace server sends.
 *
 *   bun run apps/server/scripts/sample-feed.ts [out.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DirectoryState } from "../src/directory";
import { createLocalServer, localDirectory, localGroups, localTags } from "../src/local";
import type { Caller, FeedState } from "../src/index";
import type { WorkspaceTag } from "../src/tags";

const out = resolve(process.argv[2] ?? "crates/feed-model/fixtures/sample-feed.json");

function iconDataUri(name: string): string {
  const bytes = readFileSync(resolve("apps/web/public/agent-icons", `${name}.png`));
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

const AGENT_AVATARS: Record<string, string> = {
  agt_muse: iconDataUri("muse"),
  agt_claude: iconDataUri("claude"),
  agt_codex: iconDataUri("codex"),
  agt_gemini: iconDataUri("gemini"),
};

const DEMO_DIRECTORY: DirectoryState = {
  workspaceName: "Studio Four · Product Studio",
  people: [
    {
      id: "usr_alex",
      name: "Alex Rivera",
      email: "alex@example.test",
      picture: "text:AR:blue",
      owner: true,
      defaultAgentId: null,
    },
    {
      id: "usr_maya",
      name: "Maya Chen",
      email: "maya@example.test",
      picture: "text:MC:teal",
      owner: false,
      defaultAgentId: null,
    },
    {
      id: "usr_devon",
      name: "Devon Brooks",
      email: "devon@example.test",
      picture: "text:DB:indigo",
      owner: false,
      defaultAgentId: null,
    },
    {
      id: "usr_tessa",
      name: "Tessa Lindqvist",
      email: "tessa@example.test",
      picture: "text:TL:amber",
      owner: false,
      defaultAgentId: null,
    },
    {
      id: "usr_sam",
      name: "Sam Okafor",
      email: "sam@example.test",
      picture: "text:SO:pink",
      owner: false,
      defaultAgentId: null,
    },
  ],
  agents: [
    {
      id: "agt_muse",
      name: "Muse",
      description: "Drafts release notes, micro-copy, design critiques, and Savor recipe cards.",
      model: null,
    },
    {
      id: "agt_claude",
      name: "Claude",
      description: "Monitors deploys, channel health, architecture reviews, and nightly studio digests.",
      model: null,
    },
    {
      id: "agt_codex",
      name: "Codex",
      description: "Tracks TestFlight metrics, runs CI safety checks, and prepares release PRs.",
      model: null,
    },
    {
      id: "agt_gemini",
      name: "Gemini",
      description: "Explores prototypes, benchmarks on-device models, and synthesizes user feedback.",
      model: null,
    },
  ],
};

const DEMO_TAGS: WorkspaceTag[] = [
  { id: "tag_releases", name: "releases" },
  { id: "tag_testflight", name: "testflight" },
  { id: "tag_design", name: "design" },
  { id: "tag_typography", name: "typography" },
  { id: "tag_agents", name: "agents" },
  { id: "tag_pronto", name: "pronto" },
  { id: "tag_ios", name: "ios" },
  { id: "tag_audio", name: "audio" },
];

const alex: Caller = { kind: "person", id: "usr_alex" };
const maya: Caller = { kind: "person", id: "usr_maya" };
const devon: Caller = { kind: "person", id: "usr_devon" };
const tessa: Caller = { kind: "person", id: "usr_tessa" };
const sam: Caller = { kind: "person", id: "usr_sam" };
const muse: Caller = { kind: "agent", id: "agt_muse" };
const claude: Caller = { kind: "agent", id: "agt_claude" };
const codex: Caller = { kind: "agent", id: "agt_codex" };
const gemini: Caller = { kind: "agent", id: "agt_gemini" };

const groups = localGroups();
const { server, db } = await createLocalServer({
  directory: localDirectory(DEMO_DIRECTORY, groups.groups),
  groups,
  tags: localTags(DEMO_TAGS),
  everywhere: {
    editors: [
      "usr_maya",
      "usr_devon",
      "usr_tessa",
      "usr_sam",
      "agt_muse",
      "agt_claude",
      "agt_codex",
      "agt_gemini",
    ],
    viewers: [],
  },
});

const call = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
  server.handle(caller, action, input) as Promise<T>;
const post = (caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
  call<{ id: string }>(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra });

const first = await call<FeedState>(alex, "cloud.bootstrap");

// Spaces inspired by Studio Four's projects (studiofour.io)
const draft = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Draft",
  description: "Local macOS writing app personalized with AI. Scooped tabs, typography, and fast Markdown.",
});
const pronto = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Pronto",
  description: "Personal feed and AI agents across Mac, iPhone, Web, iMessage, and WhatsApp.",
});
const openCaption = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Open Caption",
  description: "Offline-first iOS live speech-to-text captions. On-device Whisper models and accessibility.",
});
const savor = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Savor",
  description: "Cook together with friends in different kitchens — shared recipes and printed cards in the mail.",
});
const onedo = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Onedo",
  description: "A calm, single-item todo widget for macOS and iOS.",
});

// Give every Space an intentional emoji matching the project.
for (const [id, emoji] of [
  [draft.id, "✍️"],
  [pronto.id, "💬"],
  [openCaption.id, "🎙️"],
  [savor.id, "🍅"],
  [onedo.id, "✅"],
] as const) {
  await db.run([{ sql: "update space set emoji = $1 where id = $2", params: [emoji, id] }]);
}

// Curated Topics for the Latest ⌄ menu
await call(alex, "cloud.topic.save", { name: "Releases", tags: ["releases", "testflight"] });
await call(alex, "cloud.topic.save", { name: "Design & Craft", tags: ["design", "typography"] });
await call(alex, "cloud.topic.save", { name: "AI Agents", tags: ["agents", "pronto"] });
await call(alex, "cloud.topic.save", { name: "iOS & Audio", tags: ["ios", "audio"] });

// 8. Onedo discussion thread (oldest)
const onedoPost = await post(
  alex,
  "Trying a strict restraint rule for **Onedo**: you can only hold *one* task at a time on your menu bar and Lock Screen. The moment you try to add a second, it asks whether to finish or replace the current one.\n\nIt's weirdly calming — anyone else testing the macOS widget build today? @sam_okafor · #design · #ios",
  { destinationId: onedo.id },
);
await post(
  sam,
  "Used it all morning. Having just \"Finalize Friday demo deck\" sitting in the corner stopped me from tab-hopping twenty times.",
  { parentId: onedoPost.id },
);
await post(
  devon,
  "WidgetKit timeline refreshes in under 40 ms now — zero measurable battery impact on iOS.",
  { parentId: onedoPost.id },
);
await call(sam, "cloud.post.react", { postId: onedoPost.id, kind: "like", active: true });
await call(tessa, "cloud.post.react", { postId: onedoPost.id, kind: "like", active: true });
await call(maya, "cloud.post.react", { postId: onedoPost.id, kind: "like", active: true });

// 7. Savor printed recipe cards thread
const savorPost = await post(
  tessa,
  "Test prints for the **Savor** winter recipe cards just arrived from the press — heavyweight cotton stock with debossed tomato-red ink. Packing 40 envelopes for Sunday's cook-together night:\n\n1. Charred scallion focaccia\n2. Brown-butter sage gnocchi\n3. Salted olive oil citrus cake\n\n@muse can you tighten the timing notes on card #2 so two kitchens stay in sync? #design",
  { destinationId: savor.id },
);
await post(
  muse,
  "Updated card #2 — I added a shared 15-minute \"boil & brown butter\" checkpoint so both kitchens plate at the exact same minute.",
  { parentId: savorPost.id },
);
await post(
  alex,
  "Those debossed cards are going to look incredible propped up on a kitchen counter.",
  { parentId: savorPost.id },
);
await call(alex, "cloud.post.react", { postId: savorPost.id, kind: "like", active: true });
await call(sam, "cloud.post.react", { postId: savorPost.id, kind: "like", active: true });

// 6. Weekly Check-in Form in Home
const formPost = await post(
  alex,
  "Quick async check-in before Friday's demo — drop what shipped this week and anything that needs another pair of eyes. #releases · #design",
  {
    destinationId: first.homeId,
    widgets: [
      {
        type: "form",
        title: "Weekly Studio Four Check-in",
        fields: [
          { id: "shipped", label: "What shipped this week?", kind: "short", required: true },
          { id: "review", label: "Anything blocked or needing eyes?", kind: "long", required: false },
        ],
        answers: "everyone",
      },
    ],
  },
);
const {
  widgets: [checkinForm],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: formPost.id,
});
for (const [who, shipped, review] of [
  [
    devon,
    "Shared Rust app across Mac, iOS, and Web Canvas with Draft-style scooped sidebar tabs",
    "Verify Cmd+N and Cmd+K shortcuts feel instant on macOS.",
  ],
  [
    maya,
    "3x Retina fix on iOS + inline Share Extension to post directly into any Space",
    "Benchmarking Whisper cold start on older A15 phones.",
  ],
  [
    tessa,
    "Refreshed native widgets (Poll, Checklist, Event, Approval, Form) across light and dark",
    "Doing one last contrast check on Savor printed recipe cards.",
  ],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: checkinForm!.id,
    mutation: { operation: "submit", answers: { shipped, review } },
  });
}
await call(devon, "cloud.post.react", { postId: formPost.id, kind: "like", active: true });

// 5. Friday Demo Event in Home
const eventPost = await post(
  sam,
  "Friday studio demo is on! Bring one live build from this week — we'll test the new **Pronto** desktop and iOS apps side by side, then grab sourdough pizza. #releases",
  {
    destinationId: first.homeId,
    widgets: [
      {
        type: "event",
        title: "Studio Four Friday Demo & Pizza",
        description: "Show one real build, test across Mac and iPhone, and ship what's ready.",
        startsAt: "2026-01-16T21:00:00.000Z",
        endsAt: "2026-01-16T22:30:00.000Z",
        timeZone: "America/New_York",
        location: "Studio Four · Loft 4B, Brooklyn",
        link: "https://studiofour.io",
        guestList: "named",
      },
    ],
  },
);
const {
  widgets: [demoEvent],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: eventPost.id,
});
for (const [who, response] of [
  [sam, "going"],
  [maya, "going"],
  [devon, "going"],
  [tessa, "going"],
  [alex, "maybe"],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: demoEvent!.id,
    mutation: { operation: "rsvp", response },
  });
}
await call(maya, "cloud.post.react", { postId: eventPost.id, kind: "like", active: true });
await call(tessa, "cloud.post.react", { postId: eventPost.id, kind: "like", active: true });

// 4. Pronto Approval in Pronto
const approvalPost = await post(
  devon,
  "Ready to promote **Pronto Channel Host v0.9** with WhatsApp thread routing and tighter iMessage reply quoting. Channel safety checks passed on staging — need final sign-off from @alex_rivera before rolling out. #agents · #pronto · #releases",
  {
    destinationId: pronto.id,
    widgets: [
      {
        type: "approval",
        title: "Promote Pronto Channel Host v0.9",
        details: "iMessage & WhatsApp safety suite passed (24/24). Instant rollback verified on host.",
      },
    ],
  },
);
await post(
  codex,
  "Host health check verified: queue depth 0, median agent turn-around 1.4 s, zero dropped webhooks in 72 h.",
  { parentId: approvalPost.id },
);
await call(maya, "cloud.post.react", { postId: approvalPost.id, kind: "like", active: true });

// 3. Open Caption TestFlight Checklist (6 items -> showcases attribution avatars + scrolling!)
const checklistPost = await post(
  maya,
  "**Open Caption 2.1** is almost ready for our external TestFlight cohort. Checking off the last on-device Whisper items before uploading build 214: #ios · #audio · #testflight",
  {
    destinationId: openCaption.id,
    widgets: [
      {
        type: "checklist",
        title: "Open Caption 2.1 TestFlight pre-flight",
        mode: "shared",
        adding: "anyone",
        items: [
          { id: "bench", label: "Benchmark Whisper Turbo on iPhone 16e" },
          { id: "airplane", label: "Verify airplane-mode cold start under 250 ms" },
          { id: "dyntype", label: "Add Dynamic Type XXL caption scaling" },
          { id: "mic", label: "Audit phone call & Siri mic interruption recovery" },
          { id: "clip", label: "Record 15 s App Store live-caption preview" },
          { id: "submit", label: "Submit build 214 to external TestFlight" },
        ],
      },
    ],
  },
);
const {
  widgets: [captionList],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: checklistPost.id,
});
for (const [who, itemId] of [
  [maya, "bench"],
  [devon, "airplane"],
  [tessa, "dyntype"],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: captionList!.id,
    mutation: { operation: "check", itemId, completed: true },
  });
}
await post(
  gemini,
  "Benchmarked Whisper Turbo across 41 hours of offline captioning: 118 ms median latency and 99.8% crash-free sessions on build 213.",
  { parentId: checklistPost.id },
);
await call(alex, "cloud.post.react", { postId: checklistPost.id, kind: "like", active: true });
await call(sam, "cloud.post.react", { postId: checklistPost.id, kind: "like", active: true });

// 2. Draft 1.4 Poll in Draft
const pollPost = await post(
  tessa,
  "Locking in the next polish pass for **Draft 1.4** before we cut the DMG. Which tab bar detail should ship first, @alex_rivera and @devon_brooks? #design · #typography",
  {
    destinationId: draft.id,
    widgets: [
      {
        type: "poll",
        title: "Draft 1.4 tab bar priority",
        choices: [
          { id: "glass", label: "Scooped bridge tab pills" },
          { id: "pin", label: "Pin active version to top bar" },
          { id: "count", label: "Subtle focus-mode word count" },
        ],
        results: "always",
        voters: "named",
      },
    ],
  },
);
const {
  widgets: [draftPoll],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: pollPost.id,
});
for (const [who, choiceId] of [
  [tessa, "glass"],
  [maya, "glass"],
  [alex, "glass"],
  [devon, "pin"],
  [sam, "count"],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: draftPoll!.id,
    mutation: { operation: "vote", choiceId },
  });
}
await post(
  devon,
  "The continuous cubic-Bezier contour dropped tab paint time under 0.4 ms — and now Pronto's sidebar uses the exact same pill geometry.",
  { parentId: pollPost.id },
);
await post(
  muse,
  "Drafted the 1.4 changelog blurb around the scooped tab pills — ready whenever you close the poll.",
  { parentId: pollPost.id },
);
await call(alex, "cloud.post.react", { postId: pollPost.id, kind: "like", active: true });
await call(devon, "cloud.post.react", { postId: pollPost.id, kind: "like", active: true });

// 1. Nightly Studio Digest in Home (newest)
const digestPost = await post(
  claude,
  "Nightly Studio Four digest: **Pronto** Web Canvas built cleanly, **Open Caption** build 214 hit 118 ms median offline caption latency, and **Pronto** Channel Host stayed 100% green across iMessage and WhatsApp. Zero alerts overnight. #agents · #releases",
  { destinationId: first.homeId },
);
await call(alex, "cloud.post.react", { postId: digestPost.id, kind: "like", active: true });

const state = await call<FeedState>(alex, "cloud.bootstrap");

// Enrich person bios and attach app icon avatars to all 4 agents everywhere they appear.
const bios: Record<string, string> = {
  usr_alex: "Founder & product designer at Studio Four. Building small, sharp tools for writing, messaging, and everyday life.",
  usr_maya: "iOS & audio engineer. On-device Whisper models, Metal, and low-latency native UI.",
  usr_devon: "Systems & Rust engineer. Shared Rune UI across macOS, iOS, and Web.",
  usr_tessa: "Product designer & typographer. Motion, iconography, and printed Savor recipe cards.",
  usr_sam: "Product ops & community. Releases, docs, TestFlight cohorts, and feedback loops.",
};
state.me.bio = bios.usr_alex!;
const applyActorMeta = (actor: { id: string; bio?: string | null; avatarUrl?: string | null } | null | undefined) => {
  if (!actor) return;
  const bio = bios[actor.id];
  if (bio) actor.bio = bio;
  const avatar = AGENT_AVATARS[actor.id];
  if (avatar) actor.avatarUrl = avatar;
};
for (const actor of state.actors) applyActorMeta(actor);
for (const agent of state.agents ?? []) applyActorMeta(agent);
for (const p of state.posts) {
  applyActorMeta(p.author);
  applyActorMeta(p.destination);
}
for (const n of state.notifications) {
  applyActorMeta(n.actor);
  applyActorMeta(n.visualActor);
}

// Fixed, spread-out times, so screenshots and previews stay deterministic from run to run.
// The clients' sample mode reads "now" as SAMPLE_NOW_MS.
const SAMPLE_NOW = Date.parse("2026-01-12T16:00:00.000Z");
const minutesAgo: [string, number][] = [
  ["Nightly Studio Four digest", 4],
  ["Locking in the next polish pass", 22],
  ["The continuous cubic-Bezier contour", 16],
  ["Drafted the 1.4 changelog", 11],
  ["**Open Caption 2.1**", 54],
  ["Benchmarked Whisper Turbo", 41],
  ["Ready to promote **Pronto Channel Host", 100],
  ["Host health check verified", 86],
  ["Friday studio demo is on", 150],
  ["Quick async check-in", 195],
  ["Test prints for the **Savor**", 310],
  ["Updated card #2", 292],
  ["Those debossed cards", 275],
  ["Trying a strict restraint rule", 480],
  ["Used it all morning", 462],
  ["WidgetKit timeline refreshes", 440],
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
console.log(
  `Wrote ${state.posts.length} Posts, ${state.actors.length} actors, ${(state.agents ?? []).length} agents, and ${state.topics.length} Topics to ${out}`,
);
process.exit(0);
