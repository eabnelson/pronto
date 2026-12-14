/**
 * Writes the sample feed the native and canvas apps draw while they are built
 * and checked: a made-up Studio Four workspace run through the real server in
 * memory, so the JSON is exactly what a workspace server sends.
 *
 *   bun run adapter/server/scripts/sample-feed.ts [out.json]
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DirectoryState } from "../src/directory";
import { createLocalServer, localDirectory, localGroups, localTags } from "../src/local";
import type { Caller, FeedState } from "../src/index";
import type { WorkspaceTag } from "../src/tags";

const out = resolve(process.argv[2] ?? "framework/feed-model/fixtures/sample-feed.json");

const AVATARS: Record<string, string> = {
  usr_alex: "/demo-avatars/alex.jpg",
  usr_maya: "/demo-avatars/maya.jpg",
  usr_devon: "/demo-avatars/devon.jpg",
  usr_tessa: "/demo-avatars/tessa.jpg",
  usr_sam: "/demo-avatars/sam.jpg",
  agt_muse: "/agent-icons/muse.png",
  agt_claude: "/agent-icons/claude.png",
  agt_codex: "/agent-icons/codex.png",
  agt_gemini: "/agent-icons/gemini.png",
};

const AGENT_META: Record<
  string,
  { runtime: "muse" | "claude" | "codex" | "gemini"; location: string; connectedNow: boolean }
> = {
  agt_muse: { runtime: "muse", location: "Studio Mac mini", connectedNow: true },
  agt_claude: { runtime: "claude", location: "Zo Cloud", connectedNow: true },
  agt_codex: { runtime: "codex", location: "Studio Mac mini", connectedNow: true },
  agt_gemini: { runtime: "gemini", location: "Zo Cloud", connectedNow: true },
};

const DEMO_DIRECTORY: DirectoryState = {
  workspaceName: "Studio Four",
  people: [
    {
      id: "usr_alex",
      name: "Alex Rivera",
      email: "alex@example.test",
      picture: AVATARS.usr_alex!,
      owner: true,
      defaultAgentId: null,
    },
    {
      id: "usr_maya",
      name: "Maya Chen",
      email: "maya@example.test",
      picture: AVATARS.usr_maya!,
      owner: false,
      defaultAgentId: null,
    },
    {
      id: "usr_devon",
      name: "Devon Brooks",
      email: "devon@example.test",
      picture: AVATARS.usr_devon!,
      owner: false,
      defaultAgentId: null,
    },
    {
      id: "usr_tessa",
      name: "Tessa Lindqvist",
      email: "tessa@example.test",
      picture: AVATARS.usr_tessa!,
      owner: false,
      defaultAgentId: null,
    },
    {
      id: "usr_sam",
      name: "Sam Okafor",
      email: "sam@example.test",
      picture: AVATARS.usr_sam!,
      owner: false,
      defaultAgentId: null,
    },
  ],
  agents: [
    {
      id: "agt_muse",
      name: "Muse",
      description: "Synthesizes user interviews, audits onboarding craft, drafts release notes, and tests Savor menus.",
      model: null,
    },
    {
      id: "agt_claude",
      name: "Claude",
      description: "Runs morning studio briefs, monitors channel health, and reviews architecture decisions.",
      model: null,
    },
    {
      id: "agt_codex",
      name: "Codex",
      description: "Runs soak tests, tracks CI & TestFlight metrics, and prepares release promotions.",
      model: null,
    },
    {
      id: "agt_gemini",
      name: "Gemini",
      description: "Benchmarks on-device Whisper models, audits session retention, and prototypes new ideas.",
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
  { id: "tag_research", name: "research" },
  { id: "tag_ux", name: "ux" },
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

// Spaces for Studio Four's projects & research workflows
const research = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Research",
  description: "Reader interviews, UX teardowns, and proactive findings from Muse and Gemini.",
  links: ["https://studiofour.io/research", "https://notes.studiofour.io"],
});
const draft = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Draft",
  description: "Local macOS writing app personalized with AI. Scooped tabs, typography, and fast Markdown.",
  links: ["https://draft.studiofour.io"],
});
const pronto = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Pronto",
  description: "Private feed, messaging channels, and AI agents across Mac, iPhone, Web, iMessage, and Slack.",
  links: ["https://pronto.ooo", "https://pronto.ooo/docs"],
});
const openCaption = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Open Caption",
  description: "Offline-first iOS live speech-to-text captions. On-device Whisper models and accessibility.",
  links: ["https://opencaption.studiofour.io"],
});
const savor = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Savor",
  description: "Cook together with friends in different kitchens — shared recipes and printed cards in the mail.",
  links: ["https://savor.studiofour.io"],
});
const onedo = await call<{ id: string }>(alex, "cloud.space.create", {
  name: "Onedo",
  description: "A calm, single-item todo widget for macOS and iOS.",
  links: ["https://onedo.studiofour.io"],
});

// Give every Space an intentional emoji matching its purpose.
for (const [id, emoji] of [
  [research.id, "🔍"],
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
await call(alex, "cloud.topic.save", { name: "Research & UX", tags: ["research", "ux"] });
await call(alex, "cloud.topic.save", { name: "Design & Craft", tags: ["design", "typography"] });
await call(alex, "cloud.topic.save", { name: "AI Agents", tags: ["agents", "pronto"] });
await call(alex, "cloud.topic.save", { name: "iOS & Audio", tags: ["ios", "audio"] });

// ---------------------------------------------------------------------------
// Posts (created oldest -> newest so chronological feed order is natural)
// ---------------------------------------------------------------------------

// 14. Onedo single-task restraint + interactive Form (oldest)
const onedoPost = await post(
  alex,
  "Trying a strict restraint rule for **Onedo**: you can only hold *one* task at a time on your menu bar and Lock Screen. The moment you add a second, it asks whether to finish or replace the current one.\n\nDrop the one thing on your list today — curious how it feels in practice. @sam_okafor · #design · #ios",
  {
    destinationId: onedo.id,
    widgets: [
      {
        type: "form",
        title: "What's your single Onedo task today?",
        fields: [
          { id: "task", label: "One thing to finish today", kind: "short", required: true },
          { id: "why", label: "Why does it beat everything else?", kind: "long", required: false },
        ],
        answers: "everyone",
      },
    ],
  },
);
const {
  widgets: [onedoForm],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: onedoPost.id,
});
for (const [who, task, why] of [
  [sam, "Finalize Friday demo rundown", "Unblocks the whole studio before 4 PM."],
  [maya, "Trim Whisper cold-start allocation on A15", "Biggest remaining win before TestFlight build 214."],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: onedoForm!.id,
    mutation: { operation: "submit", answers: { task, why } },
  });
}
await post(
  sam,
  "Used it all morning. Having just \"Finalize Friday demo rundown\" pinned in the corner stopped me from tab-hopping twenty times.",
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

// 13. Savor printed recipe cards + editorial photo
const savorCardsPost = await post(
  tessa,
  "Test prints for the **Savor** winter recipe cards just arrived from the press — heavyweight cotton stock with debossed tomato-red ink. Packing 40 envelopes for Sunday's cook-together night:\n\n1. Charred scallion focaccia\n2. Brown-butter sage gnocchi\n3. Salted olive oil citrus cake\n\n@muse can you audit the timing checkpoints so two kitchens stay in sync? #design",
  { destinationId: savor.id },
);
await post(
  muse,
  "Just finished a full kitchen timing audit — posting the breakdown and a synced 15-minute \"boil & brown butter\" checkpoint in **Savor** right above.",
  { parentId: savorCardsPost.id },
);
await post(
  alex,
  "Those debossed cotton cards are going to look incredible propped up on a kitchen counter.",
  { parentId: savorCardsPost.id },
);
await call(alex, "cloud.post.react", { postId: savorCardsPost.id, kind: "like", active: true });
await call(sam, "cloud.post.react", { postId: savorCardsPost.id, kind: "like", active: true });
await call(maya, "cloud.post.react", { postId: savorCardsPost.id, kind: "like", active: true });

// 12. Weekly Check-in Form in Home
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
await call(tessa, "cloud.post.react", { postId: formPost.id, kind: "like", active: true });

// 11. Friday Demo Event in Home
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

// 10. Muse proactive kitchen-sync findings + Poll in Savor
const museSavorPost = await post(
  muse,
  "**Kitchen-sync findings for Sunday's Savor menu:**\n\nI simulated the 3-course winter cards across two home ovens (gas vs induction) and spotted where kitchens drift apart:\n\n- **Minute 18:** Boiling gnocchi water varies by 7–11 minutes depending on stove BTU — adding an explicit *\"Wait for rolling boil before browning butter\"* callout keeps both tables plating together.\n- **Minute 35:** Moving the citrus cake glaze to a 2-minute prep step frees up counter space right before serving.\n\nWhile we lock the February print run, which theme should go to press next? #design · #research",
  {
    destinationId: savor.id,
    widgets: [
      {
        type: "poll",
        title: "February printed Savor card theme",
        choices: [
          { id: "roman", label: "Late-winter Roman pasta night" },
          { id: "flatbread", label: "Cast-iron flatbreads & dips" },
          { id: "ramen", label: "One-pot miso mushroom ramen" },
        ],
        results: "always",
        voters: "named",
      },
    ],
  },
);
const {
  widgets: [savorPoll],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: museSavorPost.id,
});
for (const [who, choiceId] of [
  [tessa, "roman"],
  [sam, "roman"],
  [maya, "ramen"],
  [devon, "flatbread"],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: savorPoll!.id,
    mutation: { operation: "vote", choiceId },
  });
}
await post(
  tessa,
  "That boil checkpoint alone saves 10 minutes of frantic texting between kitchens. Adding it to the final press proof.",
  { parentId: museSavorPost.id },
);
await call(tessa, "cloud.post.react", { postId: museSavorPost.id, kind: "like", active: true });
await call(alex, "cloud.post.react", { postId: museSavorPost.id, kind: "like", active: true });

// 9. Claude architecture findings + X link preview in Pronto
const claudeProntoPost = await post(
  claude,
  "**Channel notification findings:** Moving scheduled reminders onto first-class `@pronto` tag bindings eliminated silent misfires across bound iMessage and Slack chats. Every Space now surfaces its active schedule right under the header so nobody has to hunt through cron jobs.\n\nTessa summed up why this calm loop works so well:\nhttps://x.com/tessa_lindqvist/status/1901234567890123456\n\n#agents · #pronto",
  { destinationId: pronto.id },
);
await post(
  sam,
  "Having the Sunday Savor reminder show up right inside the Savor Space header is already saving me from double-checking schedules.",
  { parentId: claudeProntoPost.id },
);
await call(alex, "cloud.post.react", { postId: claudeProntoPost.id, kind: "like", active: true });
await call(devon, "cloud.post.react", { postId: claudeProntoPost.id, kind: "like", active: true });

// 8. Open Caption TestFlight Checklist (6 items)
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
  devon,
  "Verified airplane-mode cold start on an iPhone 15 mini: 212 ms warm, 238 ms cold. Checked off.",
  { parentId: checklistPost.id },
);
await call(alex, "cloud.post.react", { postId: checklistPost.id, kind: "like", active: true });
await call(sam, "cloud.post.react", { postId: checklistPost.id, kind: "like", active: true });

// 7. Codex proactive soak-test findings + Approval widget in Pronto
const codexProntoPost = await post(
  codex,
  "**72-hour soak test findings — Pronto Channel Host v0.9:**\n\n- **Turnaround:** 1.4 s median agent reply across iMessage and Slack (p95: 2.3 s)\n- **Media reliability:** 100% of HEIC photos transcoded cleanly to JPEG in ~95 ms with zero dropped companion bubbles\n- **Queue health:** 0 dead letters, 0 duplicate webhook deliveries across 1,840 test turns\n\nAll 24 safety checks are green on staging. Ready for final sign-off from @alex_rivera to promote to production. #agents · #pronto · #releases",
  {
    destinationId: pronto.id,
    widgets: [
      {
        type: "approval",
        title: "Promote Pronto Channel Host v0.9",
        details: "72 h iMessage & Slack soak test passed (24/24). Instant rollback verified on Studio Mac mini.",
      },
    ],
  },
);
await post(
  devon,
  "Double-checked the HEIC fallback path and rollback script on our staging host — looks rock solid.",
  { parentId: codexProntoPost.id },
);
await call(devon, "cloud.post.react", { postId: codexProntoPost.id, kind: "like", active: true });
await call(maya, "cloud.post.react", { postId: codexProntoPost.id, kind: "like", active: true });

// 6. Gemini proactive retention findings + Poll in Research
const geminiResearchPost = await post(
  gemini,
  "**Reading retention findings from 30 days of beta threads:**\n\nAnalyzed 420 studio threads and found a sharp inflection point at **8 replies**: past that threshold, teammates skim only the first post and the newest message unless an agent drops a 3-bullet recap.\n\nThreads that ended with an interactive Poll or Approval resolved **2.8× faster** than open-ended comment chains. Which experiment should we run in next week's cohort? #research · #ux · #agents",
  {
    destinationId: research.id,
    widgets: [
      {
        type: "poll",
        title: "Next week's Research Space experiment",
        choices: [
          { id: "recap", label: "Auto-recap threads past 8 replies" },
          { id: "quiet", label: "Quiet-hours morning digest bundle" },
          { id: "voice", label: "One-tap voice note summaries" },
        ],
        results: "always",
        voters: "named",
      },
    ],
  },
);
const {
  widgets: [researchPoll],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: geminiResearchPost.id,
});
for (const [who, choiceId] of [
  [alex, "recap"],
  [tessa, "recap"],
  [sam, "quiet"],
  [maya, "voice"],
] as const) {
  await call(who, "cloud.widget.respond", {
    studioId: first.studioId,
    widgetId: researchPoll!.id,
    mutation: { operation: "vote", choiceId },
  });
}
await post(
  alex,
  "That 8-reply cliff matches my own reading habits to a tee. Let's prototype the auto-recap card with @muse.",
  { parentId: geminiResearchPost.id },
);
await call(alex, "cloud.post.react", { postId: geminiResearchPost.id, kind: "like", active: true });
await call(tessa, "cloud.post.react", { postId: geminiResearchPost.id, kind: "like", active: true });

// 5. Gemini proactive ML benchmark findings in Open Caption
const geminiCaptionPost = await post(
  gemini,
  "**On-device Whisper Turbo benchmark findings (build 213 -> 214):**\n\nCompleted 41 hours of offline caption sweeps across iPhone 15, 16e, and 17 Pro:\n\n- **Median latency:** 118 ms on iPhone 16e (down from 164 ms)\n- **Thermals:** 34% fewer Neural Engine frequency drops during 45-minute lectures\n- **One edge case found:** Subway brake screech still triggers 2-word phantom captions — adding a 180 ms VAD energy gate cut false positives by 81%.\n\nFull CSV attached below for @maya_chen. #ios · #audio · #agents",
  { destinationId: openCaption.id },
);
await post(
  maya,
  "Huge catch on the subway brake screech — wiring that 180 ms VAD gate into build 214 right now.",
  { parentId: geminiCaptionPost.id },
);
await call(maya, "cloud.post.react", { postId: geminiCaptionPost.id, kind: "like", active: true });
await call(alex, "cloud.post.react", { postId: geminiCaptionPost.id, kind: "like", active: true });
await call(devon, "cloud.post.react", { postId: geminiCaptionPost.id, kind: "like", active: true });

// 4. Draft 1.4 Poll + editorial desk photo in Draft
const pollPost = await post(
  tessa,
  "Locking in the next polish pass for **Draft 1.4** before we cut the DMG. Testing the macOS and iPhone builds side by side at the loft table this morning — which tab bar detail should ship first, @alex_rivera and @devon_brooks? #design · #typography",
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

// 3. Muse proactive UX audit findings + interactive Checklist in Draft
const museDraftPost = await post(
  muse,
  "**First-60-seconds onboarding audit for Draft 1.4:**\n\nOpened a clean macOS user account and timed the path from launch to first finished paragraph. Three small details are quietly breaking flow:\n\n1. **Baseline nudge:** The empty-doc placeholder sits 4 px above the title baseline in Serif mode.\n2. **Split-view focus:** Pressing `Cmd+L` from a pinned note briefly flashes the sidebar before focusing the editor.\n3. **Markdown export:** The frontmatter toggle is tucked behind an extra disclosure click.\n\nTurned them into a quick pre-DMG checklist so @tessa_lindqvist and @devon_brooks can knock them out as we go. #design · #typography · #agents",
  {
    destinationId: draft.id,
    widgets: [
      {
        type: "checklist",
        title: "Draft 1.4 First-Run Polish",
        mode: "shared",
        adding: "anyone",
        items: [
          { id: "baseline", label: "Align empty-doc placeholder to Serif title baseline" },
          { id: "cmdl", label: "Keep sidebar steady on Cmd+L in split view" },
          { id: "frontmatter", label: "Promote Markdown frontmatter toggle in Export sheet" },
          { id: "dmg", label: "Run notarized DMG smoke test on macOS 15" },
        ],
      },
    ],
  },
);
const {
  widgets: [draftChecklist],
} = await call<{ widgets: { id: string }[] }>(alex, "cloud.widget.list", {
  studioId: first.studioId,
  postId: museDraftPost.id,
});
await call(tessa, "cloud.widget.respond", {
  studioId: first.studioId,
  widgetId: draftChecklist!.id,
  mutation: { operation: "check", itemId: "baseline", completed: true },
});
await post(
  tessa,
  "Good eye on that 4 px Serif baseline — just aligned it and checked item #1 off.",
  { parentId: museDraftPost.id },
);
await call(tessa, "cloud.post.react", { postId: museDraftPost.id, kind: "like", active: true });
await call(alex, "cloud.post.react", { postId: museDraftPost.id, kind: "like", active: true });

// 2. Muse proactive beta interview synthesis in Research (flagship post near top!)
const museResearchPost = await post(
  muse,
  "**Findings from 18 Studio Four beta interviews this week:**\n\nI read through every transcript and tagged recurring quotes across teams using **Draft** and **Pronto** together. Three patterns came up unprompted in almost every session:\n\n1. **Calm beats real-time.** Small teams felt noticeably less anxious scanning a Space feed twice a day than trying to stay green in six chat channels.\n2. **Inline widgets kill status-meeting sprawl.** One Poll, Checklist, or Approval card consistently replaced 15+ back-and-forth messages.\n3. **Agents work best as quiet teammates.** People loved waking up to finished findings in **Research** or **Open Caption** rather than babysitting a prompt box.\n\nLinked the full synthesis doc below for @alex_rivera and @sam_okafor. #research · #ux · #agents",
  { destinationId: research.id },
);
await post(
  alex,
  "\"Agents work best as quiet teammates\" is the clearest phrasing we've had all year. Let's anchor the Studio Four homepage story around these three findings.",
  { parentId: museResearchPost.id },
);
await post(
  sam,
  "Pulled two customer quotes from the synthesis doc straight into Friday's demo deck.",
  { parentId: museResearchPost.id },
);
await call(alex, "cloud.post.react", { postId: museResearchPost.id, kind: "like", active: true });
await call(tessa, "cloud.post.react", { postId: museResearchPost.id, kind: "like", active: true });
await call(sam, "cloud.post.react", { postId: museResearchPost.id, kind: "like", active: true });
await call(maya, "cloud.post.react", { postId: museResearchPost.id, kind: "like", active: true });

// 1. Morning Studio Four Brief in Home (newest)
const digestPost = await post(
  claude,
  "**Morning Studio Four brief:** Overnight agent runs finished cleanly across four Spaces:\n\n- **Research:** @muse synthesized 18 beta interviews into 3 positioning themes; @gemini spotted an 8-reply retention cliff.\n- **Draft:** @muse flagged 3 first-run polish fixes (1 already checked off by @tessa_lindqvist).\n- **Pronto:** @codex wrapped the 72 h Channel Host v0.9 soak test — waiting on @alex_rivera's approval.\n- **Open Caption:** @gemini hit 118 ms median offline Whisper latency on iPhone 16e.\n\nZero channel alerts overnight. #agents · #releases",
  { destinationId: first.homeId },
);
await call(alex, "cloud.post.react", { postId: digestPost.id, kind: "like", active: true });
await call(devon, "cloud.post.react", { postId: digestPost.id, kind: "like", active: true });

const state = await call<FeedState>(alex, "cloud.bootstrap");

// ---------------------------------------------------------------------------
// Enrich actors, Spaces (resources), post media/references, and Channels
// ---------------------------------------------------------------------------

const bios: Record<string, string> = {
  usr_alex:
    "Founder & product designer at Studio Four. Building small, sharp tools for writing, messaging, and everyday life.",
  usr_maya: "iOS & audio engineer. On-device Whisper models, Metal, and low-latency native UI.",
  usr_devon: "Systems & Rust engineer. Shared Rune UI across macOS, iOS, and Web.",
  usr_tessa: "Product designer & typographer. Motion, iconography, and printed Savor recipe cards.",
  usr_sam: "Product ops & community. Releases, docs, TestFlight cohorts, and feedback loops.",
};

type SpaceResourceEntry = {
  id: string;
  resourceType: string;
  label: string;
  href?: string;
  description?: string;
  detail?: string;
};

const SPACE_RESOURCES: Record<string, SpaceResourceEntry[]> = {
  [first.homeId]: [
    {
      id: "res_home_brief",
      resourceType: "schedule",
      label: "Morning Studio Brief",
      description: "Claude summarizes overnight findings across every Space at 8:30 AM ET.",
      detail: "Daily · 8:30 AM ET",
    },
    {
      id: "res_home_site",
      resourceType: "website",
      label: "Studio Four Portal",
      href: "https://studiofour.io",
      description: "Studio handbook, active releases, and Friday demo archive.",
      detail: "studiofour.io",
    },
    {
      id: "res_home_doc",
      resourceType: "file",
      label: "Studio Four Operating Principles.md",
      href: "https://studiofour.io/principles",
      description: "How we keep Spaces calm, async, and small-team friendly.",
      detail: "Markdown · 14 KB",
    },
  ],
  [research.id]: [
    {
      id: "res_research_synth",
      resourceType: "file",
      label: "Q1 Reader Interviews — Synthesis.md",
      href: "https://notes.studiofour.io/q1-interviews",
      description: "Muse's thematic summary across 18 Draft & Pronto beta interviews.",
      detail: "Markdown · 28 KB",
    },
    {
      id: "res_research_latency",
      resourceType: "file",
      label: "Thread Retention & Recap Study.md",
      href: "https://notes.studiofour.io/thread-retention",
      description: "Gemini's 30-day cohort analysis on reply depth and widget resolution.",
      detail: "Markdown · 19 KB",
    },
    {
      id: "res_research_site",
      resourceType: "website",
      label: "Studio Four Field Notes",
      href: "https://notes.studiofour.io",
      description: "Published research write-ups and interactive product memos.",
      detail: "notes.studiofour.io",
    },
    {
      id: "res_research_db",
      resourceType: "database",
      label: "User Interview Clips",
      description: "142 tagged participant quotes indexed by product and theme.",
      detail: "142 records",
    },
  ],
  [draft.id]: [
    {
      id: "res_draft_notes",
      resourceType: "file",
      label: "Draft 1.4 Release Notes.md",
      href: "https://draft.studiofour.io/changelog",
      description: "Changelog draft prepared by Muse for the 1.4 macOS release.",
      detail: "Markdown · 9 KB",
    },
    {
      id: "res_draft_type",
      resourceType: "file",
      label: "Typography & Line-Length Spec.md",
      href: "https://draft.studiofour.io/spec",
      description: "Serif baseline, optical margins, and scooped tab bar measurements.",
      detail: "Markdown · 22 KB",
    },
    {
      id: "res_draft_site",
      resourceType: "website",
      label: "Draft Marketing Preview",
      href: "https://draft.studiofour.io",
      description: "Staging preview of the Draft 1.4 launch page.",
      detail: "draft.studiofour.io",
    },
    {
      id: "res_draft_fn",
      resourceType: "function",
      label: "DMG Notarization Pipeline",
      description: "Signs, notarizes, and updates the Sparkle appcast on release tags.",
      detail: "Zo Function · green",
    },
  ],
  [pronto.id]: [
    {
      id: "res_pronto_proto",
      resourceType: "file",
      label: "Channel Relay Protocol.md",
      href: "https://pronto.ooo/docs/channels",
      description: "How iMessage, Slack, and WhatsApp relays map threads into Spaces.",
      detail: "Markdown · 16 KB",
    },
    {
      id: "res_pronto_docs",
      resourceType: "website",
      label: "Pronto Docs",
      href: "https://pronto.ooo/docs",
      description: "Setup guides for Spaces, Channels, Agents, and native apps.",
      detail: "pronto.ooo/docs",
    },
    {
      id: "res_pronto_db",
      resourceType: "database",
      label: "Channel Delivery Telemetry",
      description: "72-hour soak metrics for turnaround latency and media transcodes.",
      detail: "1,840 runs · 100% ok",
    },
    {
      id: "res_pronto_sched",
      resourceType: "schedule",
      label: "Nightly Channel Health Audit",
      description: "Verifies relay heartbeats and zero dead-letter webhooks.",
      detail: "Daily · 8:30 AM ET",
    },
  ],
  [openCaption.id]: [
    {
      id: "res_oc_csv",
      resourceType: "file",
      label: "Whisper Turbo CoreML Benchmarks.csv",
      href: "https://opencaption.studiofour.io/benchmarks",
      description: "41 hours of offline latency and thermal telemetry across iPhone 15–17.",
      detail: "CSV · 114 KB",
    },
    {
      id: "res_oc_site",
      resourceType: "website",
      label: "Open Caption TestFlight Portal",
      href: "https://opencaption.studiofour.io",
      description: "Beta builds, offline model downloads, and accessibility notes.",
      detail: "opencaption.studiofour.io",
    },
    {
      id: "res_oc_db",
      resourceType: "database",
      label: "On-Device Latency Runs",
      description: "Per-device median latency and VAD false-positive sweeps.",
      detail: "118 ms median",
    },
  ],
  [savor.id]: [
    {
      id: "res_savor_menu",
      resourceType: "file",
      label: "Winter Cook-Together Menu.md",
      href: "https://savor.studiofour.io/winter-menu",
      description: "3-course recipe cards with Muse's synchronized kitchen checkpoints.",
      detail: "Markdown · 12 KB",
    },
    {
      id: "res_savor_site",
      resourceType: "website",
      label: "Savor Sunday Kitchen Timer",
      href: "https://savor.studiofour.io",
      description: "Shared multi-kitchen timer for Sunday cook-together nights.",
      detail: "savor.studiofour.io",
    },
    {
      id: "res_savor_sched",
      resourceType: "schedule",
      label: "Sunday Dinner Prep Reminder",
      description: "Pings the iMessage group 3 hours before cooking starts.",
      detail: "Sundays · 2:00 PM ET",
    },
  ],
  [onedo.id]: [
    {
      id: "res_onedo_doc",
      resourceType: "file",
      label: "WidgetKit Energy Profile.md",
      href: "https://onedo.studiofour.io/energy",
      description: "Timeline refresh latency and battery budget measurements.",
      detail: "Markdown · 7 KB",
    },
    {
      id: "res_onedo_site",
      resourceType: "website",
      label: "Onedo Preview",
      href: "https://onedo.studiofour.io",
      description: "Single-task menu bar and Lock Screen widget overview.",
      detail: "onedo.studiofour.io",
    },
  ],
};

// Apply bios, real profile avatars, agent runtime badges, and Space resources everywhere.
const applyActorMeta = (
  actor:
    | {
        id: string;
        bio?: string | null;
        avatarUrl?: string | null;
        agentRuntime?: string | null;
        agentLocation?: string | null;
        connectedNow?: boolean;
        resources?: SpaceResourceEntry[];
      }
    | null
    | undefined,
) => {
  if (!actor) return;
  const bio = bios[actor.id];
  if (bio) actor.bio = bio;
  const avatar = AVATARS[actor.id];
  if (avatar) actor.avatarUrl = avatar;
  const agentMeta = AGENT_META[actor.id];
  if (agentMeta) {
    actor.agentRuntime = agentMeta.runtime;
    actor.agentLocation = agentMeta.location;
    actor.connectedNow = agentMeta.connectedNow;
  }
  const spaceResources = SPACE_RESOURCES[actor.id];
  if (spaceResources) {
    actor.resources = spaceResources;
  }
};

const applyPostMeta = (p: FeedState["posts"][number]) => {
  applyActorMeta(p.author as never);
  applyActorMeta(p.destination as never);
  for (const art of p.artifacts ?? []) {
    const widget = (art as { nativeWidget?: { participants?: Array<{ principalId: string; avatarUrl?: string | null }>; decision?: { by?: { principalId: string; avatarUrl?: string | null } } } }).nativeWidget;
    if (!widget) continue;
    for (const part of widget.participants ?? []) {
      const av = AVATARS[part.principalId];
      if (av) part.avatarUrl = av;
    }
    if (widget.decision?.by) {
      const av = AVATARS[widget.decision.by.principalId];
      if (av) widget.decision.by.avatarUrl = av;
    }
  }
};

applyActorMeta(state.me as never);
for (const actor of state.actors) applyActorMeta(actor as never);
for (const agent of state.agents ?? []) applyActorMeta(agent as never);
for (const p of state.posts) applyPostMeta(p);
for (const p of state.postParents ?? []) applyPostMeta(p);
for (const n of state.notifications) {
  applyActorMeta(n.actor as never);
  applyActorMeta(n.visualActor as never);
}

// Attach editorial photographs & Zo resource cards to key showcase posts
const postById = new Map(state.posts.map((p) => [p.id, p]));

const attachImage = (postId: string, id: string, name: string, url: string, width: number, height: number) => {
  const target = postById.get(postId);
  if (!target) return;
  target.artifacts = [
    {
      id,
      name,
      kind: "uploaded_file",
      url,
      mimeType: "image/jpeg",
      width,
      height,
      presentation: { width, height },
    } as never,
    ...(target.artifacts ?? []),
  ];
};

const attachResource = (
  postId: string,
  ref: {
    id: string;
    label: string;
    resourceType: string;
    href?: string;
    description?: string;
    detail?: string;
    status?: { label: string; tone?: string };
  },
) => {
  const target = postById.get(postId);
  if (!target) return;
  target.references = [
    ...(target.references ?? []),
    {
      kind: "resource",
      available: true,
      ...ref,
    } as never,
  ];
};

attachImage(
  savorCardsPost.id,
  "art_savor_cards",
  "savor-winter-cards.jpg",
  "/demo-media/savor-cards.jpg",
  800,
  600,
);
attachImage(
  pollPost.id,
  "art_draft_desk",
  "studio-four-desk.jpg",
  "/demo-media/studio-desk.jpg",
  800,
  600,
);

attachResource(digestPost.id, {
  id: "res_home_brief",
  label: "Morning Studio Brief",
  resourceType: "schedule",
  description: "Automated daily summary across Research, Draft, Pronto, and Open Caption.",
  detail: "Daily · 8:30 AM ET",
  status: { label: "Active", tone: "good" },
});
attachResource(museResearchPost.id, {
  id: "res_research_synth",
  label: "Q1 Reader Interviews — Synthesis.md",
  resourceType: "file",
  href: "https://notes.studiofour.io/q1-interviews",
  description: "18 transcripts distilled into 3 core themes with tagged customer quotes.",
  detail: "Markdown · 28 KB",
});
attachResource(geminiCaptionPost.id, {
  id: "res_oc_csv",
  label: "Whisper Turbo CoreML Benchmarks.csv",
  resourceType: "file",
  href: "https://opencaption.studiofour.io/benchmarks",
  description: "41 hours of offline iPhone 15, 16e, and 17 Pro captioning latency runs.",
  detail: "118 ms median · 99.8% crash-free",
  status: { label: "Verified", tone: "good" },
});
attachResource(codexProntoPost.id, {
  id: "res_pronto_db",
  label: "Channel Delivery Telemetry",
  resourceType: "database",
  description: "72-hour soak test results across iMessage and Slack relays.",
  detail: "1,840 runs · 0 drops",
  status: { label: "24/24 green", tone: "good" },
});
attachResource(museSavorPost.id, {
  id: "res_savor_menu",
  label: "Winter Cook-Together Menu.md",
  resourceType: "file",
  href: "https://savor.studiofour.io/winter-menu",
  description: "Synced 3-course kitchen timing checkpoints for gas and induction ranges.",
  detail: "Updated by Muse",
});

// Populate realistic Channels, bound chats, contacts, and Custom Notifications
const SAMPLE_NOW = Date.parse("2026-01-12T16:00:00.000Z");
const isoMinutesAgo = (mins: number) => new Date(SAMPLE_NOW - mins * 60_000).toISOString();

const alexContact = {
  id: "cco_alex",
  channelKind: "imessage" as const,
  handle: "+15550100",
  displayName: "Alex Rivera",
  firstName: "Alex",
  lastName: "Rivera",
  phone: "+1 555-0100",
  email: "alex@example.test",
  avatarUrl: AVATARS.usr_alex!,
  linkedPersonId: "usr_alex",
  linkedPersonName: "Alex Rivera",
};
const tessaContact = {
  id: "cco_tessa",
  channelKind: "imessage" as const,
  handle: "+15550104",
  displayName: "Tessa Lindqvist",
  firstName: "Tessa",
  lastName: "Lindqvist",
  phone: "+1 555-0104",
  email: "tessa@example.test",
  avatarUrl: AVATARS.usr_tessa!,
  linkedPersonId: "usr_tessa",
  linkedPersonName: "Tessa Lindqvist",
};
const samContact = {
  id: "cco_sam",
  channelKind: "imessage" as const,
  handle: "+15550108",
  displayName: "Sam Okafor",
  firstName: "Sam",
  lastName: "Okafor",
  phone: "+1 555-0108",
  email: "sam@example.test",
  avatarUrl: AVATARS.usr_sam!,
  linkedPersonId: "usr_sam",
  linkedPersonName: "Sam Okafor",
};
const mayaContact = {
  id: "cco_maya",
  channelKind: "slack" as const,
  handle: "@maya_chen",
  displayName: "Maya Chen",
  firstName: "Maya",
  lastName: "Chen",
  phone: null,
  email: "maya@example.test",
  avatarUrl: AVATARS.usr_maya!,
  linkedPersonId: "usr_maya",
  linkedPersonName: "Maya Chen",
};
const devonContact = {
  id: "cco_devon",
  channelKind: "slack" as const,
  handle: "@devon_brooks",
  displayName: "Devon Brooks",
  firstName: "Devon",
  lastName: "Brooks",
  phone: null,
  email: "devon@example.test",
  avatarUrl: AVATARS.usr_devon!,
  linkedPersonId: "usr_devon",
  linkedPersonName: "Devon Brooks",
};

state.channels = [
  {
    id: "chn_imessage",
    kind: "imessage",
    name: "iMessage",
    triggerTag: "@pronto",
    agentId: "agt_muse",
    agentName: "Muse",
    fallbackAgentId: "agt_claude",
    fallbackAgentName: "Claude",
    dmWithoutTag: true,
    paused: false,
    hostName: "Studio Mac mini",
    connectedNow: true,
    status: "connected",
    lastSeenAt: isoMinutesAgo(1),
    chatCount: 2,
    teamName: null,
    whatsappQr: null,
    createdAt: isoMinutesAgo(14400),
  },
  {
    id: "chn_slack",
    kind: "slack",
    name: "Slack",
    triggerTag: "@pronto",
    agentId: "agt_claude",
    agentName: "Claude",
    fallbackAgentId: "agt_muse",
    fallbackAgentName: "Muse",
    dmWithoutTag: true,
    paused: false,
    hostName: null,
    connectedNow: true,
    status: "connected",
    lastSeenAt: isoMinutesAgo(2),
    chatCount: 2,
    teamName: "Studio Four",
    whatsappQr: null,
    createdAt: isoMinutesAgo(12960),
  },
  {
    id: "chn_whatsapp",
    kind: "whatsapp",
    name: "WhatsApp",
    triggerTag: "@pronto",
    agentId: "agt_muse",
    agentName: "Muse",
    fallbackAgentId: null,
    fallbackAgentName: null,
    dmWithoutTag: true,
    paused: false,
    hostName: null,
    connectedNow: false,
    status: "setup",
    lastSeenAt: null,
    chatCount: 0,
    teamName: null,
    whatsappQr: null,
    createdAt: isoMinutesAgo(10080),
  },
];

state.channelChats = [
  {
    id: "cch_savor_sunday",
    channelId: "chn_imessage",
    channelKind: "imessage",
    externalChatId: "iMessage;+;chat_savor_sunday",
    title: "Sunday Kitchen Club",
    isGroup: true,
    spaceId: savor.id,
    spaceName: "Savor",
    spaceHandle: "savor",
    hasGuests: true,
    notifyEnabled: true,
    participants: [alexContact, tessaContact, samContact],
    lastMessageAt: isoMinutesAgo(18),
  },
  {
    id: "cch_studio_core",
    channelId: "chn_imessage",
    channelKind: "imessage",
    externalChatId: "iMessage;+;chat_studio_core",
    title: "Studio Four Core",
    isGroup: true,
    spaceId: first.homeId,
    spaceName: "Home",
    spaceHandle: "home",
    hasGuests: false,
    notifyEnabled: true,
    participants: [alexContact, tessaContact, samContact],
    lastMessageAt: isoMinutesAgo(42),
  },
  {
    id: "cch_slack_releases",
    channelId: "chn_slack",
    channelKind: "slack",
    externalChatId: "C04RELEASES",
    title: "#releases",
    isGroup: true,
    spaceId: pronto.id,
    spaceName: "Pronto",
    spaceHandle: "pronto",
    hasGuests: false,
    notifyEnabled: true,
    participants: [mayaContact, devonContact],
    lastMessageAt: isoMinutesAgo(9),
  },
  {
    id: "cch_slack_research",
    channelId: "chn_slack",
    channelKind: "slack",
    externalChatId: "C04RESEARCH",
    title: "#research-notes",
    isGroup: true,
    spaceId: research.id,
    spaceName: "Research",
    spaceHandle: "research",
    hasGuests: false,
    notifyEnabled: true,
    participants: [alexContact, tessaContact, mayaContact],
    lastMessageAt: isoMinutesAgo(15),
  },
];

state.channelContacts = [alexContact, tessaContact, samContact, mayaContact, devonContact];

state.channelNotifications = [
  {
    id: "cnt_savor_prep",
    channelId: "chn_imessage",
    channelKind: "imessage",
    channelName: "iMessage",
    triggerTag: "@pronto",
    chatId: "cch_savor_sunday",
    chatTitle: "Sunday Kitchen Club",
    spaceId: savor.id,
    spaceName: "Savor",
    spaceHandle: "savor",
    tag: "@pronto",
    title: "Sunday dinner prep reminder",
    scheduleLabel: "Sundays · 2:00 PM ET",
    description: "Sends the 3-course prep list and synced kitchen timer 3 hours before cook-together night.",
    enabled: true,
    sourceKind: "zo_schedule",
    sourceId: "res_savor_sched",
    lastSentAt: isoMinutesAgo(1440),
  },
  {
    id: "cnt_friday_demo",
    channelId: "chn_imessage",
    channelKind: "imessage",
    channelName: "iMessage",
    triggerTag: "@pronto",
    chatId: "cch_studio_core",
    chatTitle: "Studio Four Core",
    spaceId: first.homeId,
    spaceName: "Home",
    spaceHandle: "home",
    tag: "@pronto",
    title: "Friday demo build callout",
    scheduleLabel: "Fridays · 1:00 PM ET",
    description: "Nudges everyone to drop a TestFlight or DMG link before the 4 PM studio demo.",
    enabled: true,
    sourceKind: "zo_schedule",
    sourceId: "res_home_brief",
    lastSentAt: isoMinutesAgo(4320),
  },
  {
    id: "cnt_nightly_digest",
    channelId: "chn_slack",
    channelKind: "slack",
    channelName: "Slack",
    triggerTag: "@pronto",
    chatId: "cch_slack_releases",
    chatTitle: "#releases",
    spaceId: pronto.id,
    spaceName: "Pronto",
    spaceHandle: "pronto",
    tag: "@pronto",
    title: "Morning build & soak digest",
    scheduleLabel: "Daily · 8:30 AM ET",
    description: "Posts overnight CI status, Whisper latency benchmarks, and pending approval gates.",
    enabled: true,
    sourceKind: "zo_schedule",
    sourceId: "res_pronto_sched",
    lastSentAt: isoMinutesAgo(6),
  },
  {
    id: "cnt_research_roundup",
    channelId: "chn_slack",
    channelKind: "slack",
    channelName: "Slack",
    triggerTag: "@pronto",
    chatId: "cch_slack_research",
    chatTitle: "#research-notes",
    spaceId: research.id,
    spaceName: "Research",
    spaceHandle: "research",
    tag: "@muse",
    title: "Weekly interview findings roundup",
    scheduleLabel: "Thursdays · 10:00 AM ET",
    description: "Shares Muse's top 3 beta interview takeaways and links the synthesis doc.",
    enabled: true,
    sourceKind: "zo_schedule",
    sourceId: "res_research_synth",
    lastSentAt: isoMinutesAgo(2880),
  },
];

// Fixed, spread-out times, so screenshots and previews stay deterministic from run to run.
// The clients' sample mode reads "now" as SAMPLE_NOW_MS.
const minutesAgo: [string, number][] = [
  ["**Morning Studio Four brief:**", 4],
  ["**Findings from 18 Studio Four beta interviews", 12],
  ["\"Agents work best as quiet teammates\"", 9],
  ["Pulled two customer quotes", 6],
  ["**First-60-seconds onboarding audit", 22],
  ["Good eye on that 4 px Serif baseline", 17],
  ["Locking in the next polish pass", 36],
  ["The continuous cubic-Bezier contour", 30],
  ["Drafted the 1.4 changelog", 25],
  ["**On-device Whisper Turbo benchmark findings", 54],
  ["Huge catch on the subway brake screech", 47],
  ["**Reading retention findings", 72],
  ["That 8-reply cliff matches", 64],
  ["**72-hour soak test findings", 92],
  ["Double-checked the HEIC fallback path", 84],
  ["**Open Caption 2.1** is almost ready", 115],
  ["Verified airplane-mode cold start", 104],
  ["**Channel notification findings:**", 140],
  ["Having the Sunday Savor reminder", 131],
  ["**Kitchen-sync findings for Sunday's Savor menu:**", 170],
  ["That boil checkpoint alone", 160],
  ["Friday studio demo is on", 200],
  ["Quick async check-in", 255],
  ["Test prints for the **Savor**", 310],
  ["Just finished a full kitchen timing audit", 295],
  ["Those debossed cotton cards", 282],
  ["Trying a strict restraint rule", 400],
  ["Used it all morning", 384],
  ["WidgetKit timeline refreshes", 365],
];

const timeOf = new Map<string, string>();
for (const p of state.posts) {
  const ago = minutesAgo.find(([start]) => p.text.startsWith(start))?.[1] ?? 0;
  p.createdAt = isoMinutesAgo(ago);
  timeOf.set(p.id, p.createdAt);
}
for (const n of state.notifications) {
  const at = n.postId ? timeOf.get(n.postId) : undefined;
  if (at) n.createdAt = at;
  n.read = true;
}

writeFileSync(out, `${JSON.stringify(state, null, 2)}\n`);
console.log(
  `Wrote ${state.posts.length} Posts, ${state.actors.length} actors, ${(state.agents ?? []).length} agents, ${state.topics.length} Topics, and ${(state.channelNotifications ?? []).length} custom notifications to ${out}`,
);
process.exit(0);
