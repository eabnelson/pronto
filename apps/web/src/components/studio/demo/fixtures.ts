import {
  ACTIVITY_NOTIFICATION_KINDS,
  postChanges,
  cloudAgentModel,
  cloudChatId,
  directChatMembers,
  cloudSharedPostPreview,
  type CloudActor,
  type CloudAttachment,
  type CloudChat,
  type CloudChatTranscript,
  type CloudChatMessage,
  type CloudMessageBody,
  type CloudMessageQuote,
  type CloudPost,
  type CloudFeedState,
  type PeopleGraph,
} from "@zo-feed/contracts";
import {
  nativeWidgetDefinitionSchema,
  spaceCategories,
  type NativeWidgetSnapshot,
  type OverviewDevice,
  type PostBody,
} from "@zo-feed/contracts";

import * as stories from "./stories";
import { tagsInText } from "../../../shared/post-text";
import media from "../../../../public/demo/pronto/media.json";
import previews from "../../../../public/demo/widgets/previews.json";
import { DEMO_CONVERSATIONS, DEMO_PERSON_REPLIES } from "./conversations";
import { DEMO_CUSTOM_WIDGETS, DEMO_WIDGET_CSS, DEMO_WIDGET_JS } from "./custom-widgets";

export function demoMessageBody(
  message: Pick<CloudChatMessage, "text" | "artifacts" | "references">,
): CloudMessageBody {
  const parts: CloudMessageBody["parts"] = [];
  if (message.text) parts.push({ kind: "text", id: "text", text: message.text });
  for (const [index, ref] of (message.references ?? []).entries()) {
    const id = `ref-${index + 1}`;
    if (!ref.available) parts.push({ kind: "unavailable" });
    else if (ref.kind === "post") parts.push({ kind: "post", id, postId: ref.id });
    else parts.push({ kind: "reference", id, reference: { kind: ref.kind, id: ref.id } });
  }
  message.artifacts.forEach((artifact, index) =>
    parts.push({
      kind: artifact.mimeType?.startsWith("image/")
        ? "image"
        : artifact.mimeType?.startsWith("video/")
          ? "video"
          : "file",
      id: `attachment-${index + 1}`,
      artifactId: artifact.id,
    }),
  );
  return { version: 1, parts };
}

/** The line a quote shows of the message it quotes, as the server words it. */
export function demoMessageQuote(
  message: Pick<CloudChatMessage, "id" | "author" | "text" | "artifacts" | "references">,
): CloudMessageQuote {
  const line = message.text.replace(/\s+/gu, " ").trim();
  const file = message.artifacts[0];
  return {
    id: message.id,
    author: message.author,
    preview:
      line.length > 140
        ? `${line.slice(0, 140)}…`
        : line ||
          (file
            ? file.mimeType?.startsWith("image/")
              ? "Photo"
              : file.mimeType?.startsWith("video/")
                ? "Video"
                : "File"
            : message.references?.some((ref) => ref.kind === "post")
              ? "Shared a Post"
              : "Message"),
  };
}

export function demoPostChanges(post: CloudPost, me: CloudActor) {
  return postChanges(
    { kind: post.activity ? "activity" : "post", parentId: post.parentId },
    { writable: post.destination.canPost !== false, author: post.author.id === me.id, owner: !post.destination.shared },
  );
}

export function demoPostTags(text: string, actors: CloudActor[]) {
  return [...new Set(tagsInText(text).map((handle) => handle.toLowerCase()))].slice(0, 20).flatMap((handle) => {
    const actor = actors.find((candidate) => candidate.handle.toLowerCase() === handle);
    return actor ? [{ handle, id: actor.id, kind: actor.kind, name: actor.name }] : [];
  });
}

export const DEMO_STUDIO_ID = "demo-studio";
/**
 * The demo Studio's channels, both on its one Mac; WhatsApp isn't on yet, so
 * Connections offers it. The web's demo client and the iOS demo
 * (`landing-demo.json`) both serve these to Connections. Each Slack workspace
 * is its own channel, named for the workspace (ADR 0066).
 */
export const DEMO_CHANNELS: readonly {
  readonly connectionId: string;
  readonly provider: string;
  readonly name: string;
  readonly hasLocalRuntime: boolean;
}[] = [
  { connectionId: "demo-imessage", provider: "imessage", name: "Club group", hasLocalRuntime: true },
  { connectionId: "demo-slack", provider: "slack", name: "Slack · Lake Park Club", hasLocalRuntime: false },
];
/** The demo's one Mac: the host Connections can remove (ADR 0063) and the Device that runs its channels and Agents. */
export const DEMO_DEVICE_ID = "demo-mac";
/**
 * The demo Studio's Devices (ADR 0065, pronto-hub ticket 18): its one Mac,
 * running both demo channels, an Agent Zo Feed runs there with a setting in
 * each apply status, and an Agent that runs on that Mac by itself (shown
 * there, view-only); and one view-only machine known only from what its Agent
 * reports. Web and iOS render Devices from these (pronto-hub ticket 11).
 */
export function demoDevices(
  now: number,
  agents: {
    readonly dot: { readonly id: string; readonly name: string };
    readonly muse: { readonly id: string; readonly name: string };
    readonly remote?: { readonly id: string; readonly name: string } | undefined;
  },
): readonly OverviewDevice[] {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  return [
    {
      id: DEMO_DEVICE_ID,
      hostId: DEMO_DEVICE_ID,
      name: "Aaron’s MacBook",
      kind: "mac",
      management: "managed",
      status: "active",
      prontoVersion: "0.1.18001",
      // Its Owner signed in on it: removing it says Zo Feed is signed out there.
      signInRecorded: true,
      presence: { connected: true, lastSeenAt: ago(1) },
      // An update is waiting for it: Update installs it there.
      release: { latestVersion: "0.1.18012", current: false },
      channels: DEMO_CHANNELS.map((channel) => ({
        connectionId: channel.connectionId,
        provider: channel.provider,
        name: channel.name,
        // Slack was paused from a phone and the Mac hasn't answered yet.
        ...(channel.provider === "slack"
          ? { running: { wanted: false, revision: 2, appliedRevision: 1, status: "waiting" as const } }
          : {}),
      })),
      agents: [
        // Zo Feed runs Dot here: its model is applied, and its access change failed, with Try again.
        {
          id: agents.dot.id,
          name: agents.dot.name,
          studioId: DEMO_STUDIO_ID,
          management: "managed",
          connected: true,
          runtime: "claude",
          model: "sonnet",
          access: "contained",
          state: "running",
          reason: null,
          settings: {
            model: { wanted: "sonnet", revision: 3, appliedRevision: 3, status: "applied" },
            running: { wanted: true, revision: 1, appliedRevision: 1, status: "applied" },
            access: { wanted: "full", revision: 2, appliedRevision: 1, status: "failed", failureCode: "timed_out" },
          },
        },
        // Muse runs on this Mac by itself and says so: one Device, and no settings for it here.
        {
          id: agents.muse.id,
          name: agents.muse.name,
          studioId: DEMO_STUDIO_ID,
          management: "view_only",
          connected: false,
          runtime: "codex",
          model: null,
          access: null,
          state: null,
          reason: null,
          settings: {},
        },
      ],
    },
    {
      id: "unmanaged:demo-garden-vm",
      hostId: null,
      name: "garden-vm",
      kind: "machine",
      management: "view_only",
      status: null,
      prontoVersion: null,
      signInRecorded: false,
      presence: { connected: agents.remote !== undefined, lastSeenAt: ago(12) },
      channels: [],
      agents:
        agents.remote === undefined
          ? []
          : [
              {
                id: agents.remote.id,
                name: agents.remote.name,
                studioId: DEMO_STUDIO_ID,
                management: "view_only",
                connected: true,
                runtime: "claude",
                model: "opus",
                access: null,
                state: null,
                reason: null,
                settings: {},
              },
            ],
    },
  ];
}
export function demoFixtures(now = Date.now()) {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const weekend = (sunday: boolean, utcHour: number) => {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() + 7 + ((6 - date.getUTCDay() + 7) % 7) + (sunday ? 1 : 0));
    date.setUTCHours(utcHour, 0, 0, 0);
    return date.toISOString();
  };
  // Each demo owns fresh records; the real Studio UI and contracts handle every interaction.
  const sample = structuredClone({
    people: stories.people,
    agents: stories.agents,
    spaces: stories.spaces,
    feed: stories.feed,
    shelf: stories.shelf,
  });
  const me = sample.people[0]!;
  const christine = sample.people.find((a) => a.id === "christine")!;
  const john = sample.people.find((a) => a.id === "john")!;
  const dev = sample.people.find((a) => a.id === "dev")!;
  const priya = sample.people.find((a) => a.id === "priya")!;
  const dot = sample.agents.find((a) => a.handle === "dot")!;
  const muse = sample.agents.find((a) => a.handle === "muse")!;
  const clara = sample.people.find((a) => a.id === "clara")!;
  const mom = sample.people.find((a) => a.id === "mom")!;
  const dad = sample.people.find((a) => a.id === "dad")!;
  const savor = sample.spaces.find((a) => a.id === "savor")!;
  const family = sample.spaces.find((a) => a.id === "family")!;
  const travel = sample.spaces.find((a) => a.id === "travel")!;
  for (const actor of [...sample.people, ...sample.agents]) {
    actor.contactId = `${actor.id}-contact`;
    actor.canPost = true;
    // Each demo Agent is an account with its Agent credential (ADR 0053). Dot is connected now;
    // Muse last connected a little while ago.
    if (actor.kind === "agent") {
      actor.connected = true;
      actor.verified = true;
      // Muse, Dot and Zo were each connected as an Agent from their own app (Muse, ChatGPT, Zo) at consent (ADR 0056).
      // Each says how it is woken (ADR 0059): Muse checks every minute, Dot and Zo listen.
      const client: Record<string, { clientId: string; clientName: string }> = {
        muse: { clientId: "demo-muse-client", clientName: "Muse" },
        dot: { clientId: "demo-chatgpt-client", clientName: "ChatGPT" },
        zo: { clientId: "demo-zo-client", clientName: "Zo" },
        research_bot: { clientId: "demo-grok-client", clientName: "Grok Bot" },
      };
      const settingUp = actor.handle === "research_bot";
      actor.credential = {
        createdAt: ago(settingUp ? 2 : 60 * 24 * 12),
        connectedThrough: client[actor.handle]!,
        ...(settingUp ? { setupCompleted: false } : {}),
        wake: settingUp ? null : actor.handle === "muse" ? "schedule" : "listener",
        scheduleMinutes: actor.handle === "muse" ? 1 : null,
      };
      // Its Owner can hand it a new setup link (ticket 32); none is waiting.
      actor.setupLink = null;
      actor.lastConnectedAt = ago(actor.handle === "muse" ? 25 : 1);
      actor.connectedNow = !settingUp && actor.handle !== "muse";
      // Where each says it runs and its model (agent.runtime.set), shown as tags on its page.
      const runtime: Record<string, { location: string; agent: string | null; model: string | null }> = {
        dot: { location: "ChatGPT", agent: null, model: null },
        zo: { location: "Zo", agent: null, model: null },
      };
      const reported = runtime[actor.handle];
      actor.agentLocation = reported?.location ?? null;
      actor.agentRuntime = reported?.agent ?? null;
      actor.agentModel = reported ? cloudAgentModel(reported) : null;
    }
  }
  const categories: Record<string, string[]> = {
    savor: ["Food", "Projects", "Creative"],
    "lake-park": ["Community"],
    design: ["Creative"],
    "my-car": ["Home"],
    travel: ["Travel"],
    "coast-trip": ["Travel"],
    apartment: ["Home"],
    family: ["Community"],
    friends: ["Community", "Food"],
    "family-budget": ["Finance"],
    investing: ["Finance"],
    health: ["Health"],
    garden: ["Home"],
    "book-club": ["Community"],
  };
  for (const space of sample.spaces) {
    space.canPost = true;
    space.categories = categories[space.id] ?? spaceCategories(space);
  }
  const home: CloudActor = {
    ...sample.spaces[0]!,
    id: "demo-home",
    name: "Home",
    handle: "home",
    spaceId: "demo-home-space",
    emoji: "🏠",
    avatarUrl: null,
    categories: [],
    bio: "A place for a new thought before it finds its Space.",
  };
  const trip = sample.spaces.find((a) => a.id === "lake-park")!;
  const garden = sample.spaces.find((a) => a.id === "garden")!;
  const books = sample.spaces.find((a) => a.id === "book-club")!;
  const coast = sample.spaces.find((a) => a.id === "coast-trip")!;
  books.ownerId = clara.ownerId;
  books.shared = { studioId: "demo-clara-studio", studioName: "Bookshelf", ownerName: clara.name, role: "editor" };
  // A second Studio sharing several Spaces, so the Studio filter has a choice to show (ADR 0054).
  const league = (
    id: string,
    name: string,
    emoji: string,
    bio: string,
    role: "editor" | "viewer",
    categories: string[],
  ): CloudActor => ({
    id,
    kind: "space",
    name,
    handle: id.replaceAll("-", "_"),
    emoji,
    bio,
    visibility: "private",
    ownerId: john.ownerId,
    spaceId: id,
    avatarUrl: null,
    verified: false,
    audience: { viewers: role === "viewer" ? 6 : 3, editors: 4 },
    canPost: role === "editor",
    categories,
    shared: { studioId: "demo-john-studio", studioName: "Weekend League", ownerName: john.name, role },
  });
  const ladder = league(
    "tennis-ladder",
    "Tennis ladder",
    "🎾",
    "Who plays whom this month, and the scores.",
    "editor",
    ["Sports"],
  );
  const golfSundays = league("golf-sundays", "Golf Sundays", "⛳", "Tee times and who’s driving.", "viewer", [
    "Sports",
  ]);
  const pickleball = league("pickleball", "Pickleball", "🏓", "Thursday nights at the rec center.", "editor", [
    "Sports",
    "Community",
  ]);
  const conversation: CloudActor = {
    ...home,
    id: "demo-conversation",
    spaceId: "demo-conversation-space",
    name: "Club conversation",
    handle: "club_messages",
    categories: ["Community"],
    conversation: {
      provider: "imessage",
      kind: "group",
      participants: [
        { id: christine.id, name: christine.name },
        { id: john.id, name: john.name },
      ],
    },
  };
  const device: CloudActor = {
    ...home,
    id: "demo-device",
    spaceId: "demo-device-space",
    name: "Messages device",
    handle: "messages_device",
    infrastructure: true,
  };
  const actors = [
    ...sample.people,
    ...sample.agents,
    home,
    ...sample.spaces,
    ladder,
    golfSundays,
    pickleball,
    conversation,
    device,
  ];
  const file = (id: string, name: string, kind: string, mimeType: string): CloudAttachment => ({
    id,
    name,
    kind,
    mimeType,
    url: `/demo/artifacts/${id}`,
    versionId: "demo-v1",
  });
  const guide = file("demo-guide", "This week.md", "document", "text/markdown");
  const packing = file("demo-packing", "Maine packing list.md", "document", "text/markdown");
  const native = (id: string, definition: unknown, state: Partial<NativeWidgetSnapshot> = {}): CloudAttachment => {
    const snapshot: NativeWidgetSnapshot = {
      studioId: DEMO_STUDIO_ID,
      viewerPrincipalId: me.ownerId,
      viewerName: me.name,
      viewerAvatarUrl: me.avatarUrl ?? null,
      artifactId: id,
      versionId: "demo-v1",
      revision: 0,
      definition: nativeWidgetDefinitionSchema.parse(definition),
      canEdit: true,
      canParticipate: true,
      ownResponse: null,
      counts: {},
      completed: {},
      ...state,
    };
    const avatar = (principalId: string) =>
      sample.people.find((person) => person.ownerId === principalId)?.avatarUrl ?? null;
    if (snapshot.participants)
      snapshot.participants = snapshot.participants.map((person) => ({
        ...person,
        avatarUrl: avatar(person.principalId),
      }));
    if (snapshot.completedBy)
      snapshot.completedBy = Object.fromEntries(
        Object.entries(snapshot.completedBy).map(([id, person]) => [
          id,
          { ...person, avatarUrl: avatar(person.principalId) },
        ]),
      );
    return { ...file(id, snapshot.definition.title, "native_widget", "application/json"), nativeWidget: snapshot };
  };
  const poll = native(
    "demo-poll",
    {
      type: "poll",
      title: "The next club drop?",
      results: "always",
      voters: "named",
      choices: [
        { id: "cap", label: "Embroidered cap" },
        { id: "tee", label: "Club tee" },
        { id: "tote", label: "Sideline tote" },
      ],
    },
    {
      counts: { cap: 1, tee: 1 },
      participants: [
        { principalId: dev.ownerId, name: dev.name, response: "cap" },
        { principalId: john.ownerId, name: john.name, response: "tee" },
      ],
    },
  );
  // Muse's question on the reader's request (ADR 0085): a poll nobody has answered yet.
  const ferry = native("demo-ferry-poll", {
    type: "poll",
    title: "Which crossing?",
    results: "always",
    voters: "named",
    choices: [
      { id: "morning", label: "Morning, 8:10" },
      { id: "evening", label: "Evening, 5:40" },
    ],
  });
  const dinner = native(
    "demo-dinner",
    {
      type: "event",
      title: "Lake Park tennis afternoon",
      startsAt: weekend(false, 18),
      timeZone: "America/Chicago",
      location: "Lake Park · tennis courts",
      guestList: "named",
    },
    {
      counts: { going: 1, maybe: 1 },
      participants: [
        { principalId: john.ownerId, name: john.name, response: "going" },
        { principalId: dev.ownerId, name: dev.name, response: "maybe" },
      ],
    },
  );
  const checklist = native(
    "demo-checklist",
    {
      type: "checklist",
      title: "Ready for the Savor shoot",
      mode: "shared",
      items: [
        { id: "menu", label: "Final recipe tests" },
        { id: "plates", label: "Serving plates" },
        { id: "sleeves", label: "Paper sleeves" },
      ],
    },
    {
      counts: null,
      completed: { menu: true },
      completedBy: { menu: { principalId: christine.ownerId, name: christine.name } },
    },
  );
  const golf = native(
    "demo-golf",
    {
      type: "event",
      title: "Nine holes, then lunch",
      startsAt: weekend(true, 15),
      timeZone: "America/Chicago",
      location: "Lake Park · golf meetup",
      guestList: "named",
    },
    {
      counts: { going: 2 },
      participants: [
        { principalId: john.ownerId, name: john.name, response: "going" },
        { principalId: dev.ownerId, name: dev.name, response: "going" },
      ],
    },
  );
  const birthday = native(
    "demo-birthday",
    {
      type: "event",
      title: "Dad’s birthday dinner",
      startsAt: weekend(false, 22),
      timeZone: "America/New_York",
      location: "Around the family table",
      guestList: "named",
    },
    {
      counts: { going: 2 },
      participants: [
        { principalId: mom.ownerId, name: mom.name, response: "going" },
        { principalId: dad.ownerId, name: dad.name, response: "going" },
      ],
    },
  );
  const widgetBody = (text: string, widget: CloudAttachment, files: CloudAttachment[] = []): PostBody => ({
    version: 1,
    parts: [
      { id: "intro", kind: "text", text },
      { id: "widget", kind: "native_widget", widget: { artifactId: widget.id } },
      ...files.map((attachment) => ({ id: attachment.id, kind: "file" as const, artifactId: attachment.id })),
    ],
  });
  const photo = {
    ...file("demo-garden-photo", "A small start.svg", "uploaded_document", "image/svg+xml"),
    url: "/demo/garden.svg",
  };
  const artifacts = new Map<
    string,
    { attachment: CloudAttachment; destinationId: string; content: Record<string, unknown> }
  >([
    [
      guide.id,
      {
        attachment: guide,
        destinationId: home.id,
        content: {
          kind: "document",
          name: guide.name,
          mimeType: guide.mimeType,
          content:
            "# This week\n\n- Finalize the Savor menu with Christine.\n- Bring plates and paper sleeves to Thursday’s shoot.\n- Confirm a tennis partner with John.\n- Pick up the dining table with Clara.\n- Choose the Maine stay and review the hotel credit.\n- Sort Dad’s birthday gift.",
        },
      },
    ],
    [
      packing.id,
      {
        attachment: packing,
        destinationId: travel.id,
        content: {
          kind: "document",
          name: packing.name,
          mimeType: packing.mimeType,
          content:
            "# Weekend packing list\n\n- Rain jacket\n- Something for breakfast\n- A book for the drive\n- Bike helmets (Clara)",
        },
      },
    ],
    ...[poll, ferry, dinner, checklist, golf, birthday].map(
      (attachment) =>
        [
          attachment.id,
          {
            attachment,
            destinationId:
              attachment.id === checklist.id
                ? savor.id
                : attachment.id === birthday.id
                  ? family.id
                  : attachment.id === ferry.id
                    ? coast.id
                    : trip.id,
            content: { kind: "native_widget", nativeWidget: attachment.nativeWidget },
          },
        ] as const,
    ),
    [
      photo.id,
      {
        attachment: photo,
        destinationId: garden.id,
        content: { kind: "uploaded_document", name: photo.name, mimeType: photo.mimeType },
      },
    ],
  ]);
  const post = (
    id: string,
    author: CloudActor,
    destination: CloudActor,
    text: string,
    minutes: number,
    extra: Partial<CloudPost> = {},
  ): CloudPost => ({
    id,
    author,
    destination,
    text,
    createdAt: ago(minutes),
    parentId: null,
    revision: 1,
    references: [],
    artifacts: [],
    liked: false,
    likes: 2,
    replies: 0,
    workId: null,
    workState: null,
    ...extra,
  });
  const episodeText = `${stories.DEMO_EPISODE_URL}\nGood ideas in here for the coast trip. @muse can you pull the packing tips from this episode?`;
  const parkingText = `Parking on Saturday is in the north lot, the same one as https://parks.example.test/lake/visit last time.\n${stories.DEMO_PARKING_URL}`;
  // A long back-and-forth in Home, each Post a reply to the one before, alternating the reader and Muse.
  // A feed can show its root, written as parts, and only Muse's long first reply with its link card.
  const seedGuideText = `${stories.DEMO_SEED_GUIDE_URL}\nCan you read this and tell me if it works for the tomatoes on the shelf? @muse`;
  const seedThread = [
    `This guide is a good fit for the shelf. It says to start tomatoes six to eight weeks before the last frost, so for your area that means sowing in the first week of March. It also suggests a shallow tray with a clear lid, a light seed mix rather than garden soil, and bottom watering so the seeds don't wash around. The part that matters most for your shelf is the light. The guide keeps the lights about two inches above the seedlings, but that is for fluorescent tubes. Your shelf has LED panels, and those usually sit higher. There's a clear chart in ${stories.DEMO_LIGHT_ARTICLE_URL} that puts most LED panels at six to twelve inches for seedlings, with the light on for fourteen to sixteen hours a day. I'd start at about ten inches and lower it a little if the stems get long and thin. Want me to make a sowing plan with dates?`,
    "Yes please. Can you also say when to move them to bigger pots? I have the four inch ones from last year and a bag of potting mix.",
    [
      "Here is a plan for the shelf, counted back from a last frost around the middle of May.",
      "Week of March 2: sow. Fill the tray with damp seed mix, press two seeds into each cell about a quarter inch deep, and cover with the lid. Keep the tray somewhere warm. The top of the fridge works if the shelf is cold. Seeds usually come up in five to ten days.",
      "As soon as you see green: take the lid off and put the tray under the lights at about ten inches, on for sixteen hours a day. A cheap plug timer saves you remembering. Water from below when the tray feels light, and let the top dry a little between waterings so the seedlings don't rot at the base.",
      "Week of March 16: thin. When each cell has a pair of true leaves (the second set, which look like small tomato leaves), snip the weaker seedling at the soil line. Pulling it can tear the roots of the one you keep.",
      "Week of March 30: pot up. Move each seedling into one of your four inch pots with the potting mix. Tomatoes are unusual because you can bury the stem up to the first leaves, and it grows roots along the buried part. That gives you sturdier plants. Water them in well and put them back under the lights, raised so the tops are about ten inches away again.",
      "April: feed and brush. Start a half strength liquid feed once a week. Run your hand gently over the tops once a day, or put a small fan on low nearby. The movement makes the stems thicker.",
      "Late April: harden off. Over about ten days, put them outside for a few hours in the shade, then longer, then in some sun. Bring them in if a night is going to drop below fifty degrees.",
      "Middle of May: plant out once nights stay above fifty. Bury the stems deep again, and put the cages in at the same time so you don't disturb the roots later.",
      "If you start eight plants you will probably keep six good ones, which is about right for the bed by the fence. There's more on hardening off in https://gardening.example.test/guides/hardening-off-seedlings if you want the long version. Should I put these dates on the garden calendar?",
    ].join("\n\n"),
    "Put them on the calendar. And what if the seedlings get leggy?",
    [
      "Added all eight dates to the garden calendar, with a reminder the evening before each one.",
      "Leggy seedlings, with long thin stems that lean, almost always want more light. Lower the panel an inch or two at a time and check the next day. If the leaves start to look pale or bleached at the edges, it's too close, so raise it back an inch. Keep the timer at sixteen hours.",
      "Warmth makes it worse. A warm room with not quite enough light gives you tall, weak stems, so once they're up, a cooler spot around sixty five degrees is better than the top of the fridge.",
      `The good news is that tomatoes forgive this more than most plants. When you pot up, bury the long stem up to the first leaves and the problem mostly goes away. The Grow Lights Weekly chart at ${stories.DEMO_LIGHT_ARTICLE_URL} has a section on this too.`,
    ].join("\n\n"),
    "Thanks. I'll start the first week of March.",
    "Sounds good. I'll check in that week to see how the tray is doing. If the seeds haven't come up after ten days, it's usually the temperature, so we can move the tray somewhere warmer. If you want, I can also add a short note to the calendar on how to bottom water, since that's the step most people skip at first and it makes a real difference to how many seedlings survive the first two weeks.",
  ];
  const examplePosts = [
    post(
      "demo-welcome",
      me,
      home,
      "This week: menu with Christine, tennis with John, and Dad’s birthday. Also need to pick up that table.",
      120,
      { artifacts: [guide], likes: 4, via: { kind: "mcp", label: "Claude" } },
    ),
    post(
      "demo-plan",
      muse,
      trip,
      "@dev pulled three directions for the next club drop from the merch notes. Which one would you actually wear?",
      12,
      {
        body: widgetBody(
          "@dev pulled three directions for the next club drop from the merch notes. Which one would you actually wear?",
          poll,
        ),
        artifacts: [poll],
        references: [{ kind: "profile", id: dev.id, handle: dev.handle, label: dev.name, available: true }],
      },
    ),
    post(
      "demo-dinner-post",
      john,
      trip,
      "Tennis next weekend. Let us know if you’re coming, then choose a partner on the doubles board.",
      14,
      {
        body: widgetBody(
          "Tennis next weekend. Let us know if you’re coming, then choose a partner on the doubles board.",
          dinner,
        ),
        artifacts: [dinner],
      },
    ),
    post(
      "demo-checklist-post",
      christine,
      savor,
      "Food’s sorted for Thursday. Aaron, can you bring the plates and paper sleeves?",
      16,
      {
        body: widgetBody("Food’s sorted for Thursday. Aaron, can you bring the plates and paper sleeves?", checklist),
        artifacts: [checklist],
      },
    ),
    post("demo-golf-post", dev, trip, "John and I are doing nine holes, then lunch. Anyone else?", 82, {
      body: widgetBody("John and I are doing nine holes, then lunch. Anyone else?", golf),
      artifacts: [golf],
    }),
    post(
      "demo-birthday-post",
      mom,
      family,
      "Dad’s birthday dinner. Lasagna, cake, the usual. Let me know who’s coming so I make enough.",
      84,
      {
        body: widgetBody(
          "Dad’s birthday dinner. Lasagna, cake, the usual. Let me know who’s coming so I make enough.",
          birthday,
        ),
        artifacts: [birthday],
      },
    ),
    // A link on its own line shows as its preview card, and the tag after the sentence as a name.
    post("demo-episode-post", me, home, episodeText, 95, {
      body: { version: 1, parts: [{ id: "intro", kind: "text", text: episodeText }] },
    }),
    // A site with no preview shows as its link on one line; a link inside a sentence stays there.
    post("demo-parking-post", dad, family, parkingText, 97, {
      body: { version: 1, parts: [{ id: "intro", kind: "text", text: parkingText }] },
    }),
    post("demo-seed-thread", me, home, seedGuideText, 99, {
      body: { version: 1, parts: [{ id: "intro", kind: "text", text: seedGuideText }] },
      via: { kind: "ios", label: null },
      replies: 1,
    }),
    ...seedThread.map((text, index) => {
      const agent = index % 2 === 0;
      const reply = post(`demo-seed-thread-${index + 1}`, agent ? muse : me, home, text, 98 - index, {
        parentId: index === 0 ? "demo-seed-thread" : `demo-seed-thread-${index}`,
        replies: index === seedThread.length - 1 ? 0 : 1,
        via: agent ? { kind: "agent", label: null } : { kind: index === 3 ? "web" : "ios", label: null },
        ...(agent ? { attribution: { agent: { name: muse.name, profile: muse } } } : {}),
      });
      // Posts written in the iOS composer carry ordered parts.
      if (reply.via?.kind === "ios") reply.body = { version: 1, parts: [{ id: "reply", kind: "text", text }] };
      return reply;
    }),
    post(
      "demo-plan-reply",
      dot,
      trip,
      "Added Dev’s cap to the club tab and noted he’ll bring the leftover stock on Saturday.",
      9,
      {
        via: { kind: "channel:imessage", label: "iMessage" },
        attribution: {
          requester: dev,
          connection: { id: "demo-club-messages", provider: "imessage", name: "Lake Park club Messages" },
        },
      },
    ),
    post(
      "demo-book-post",
      muse,
      books,
      "Added Thursday at Clara’s to the book club plan. Bring the book and something for the table.",
      68,
      {
        via: { kind: "channel:whatsapp", label: "WhatsApp" },
        attribution: {
          requester: clara,
          connection: { id: "demo-book-whatsapp", provider: "whatsapp", name: "Book club WhatsApp" },
        },
      },
    ),
    post(
      "demo-ladder-post",
      john,
      ladder,
      "Ladder for November is up. Aaron, you’ve got Priya first. Courts 3 and 4 Saturday at 10.",
      54,
      { likes: 3 },
    ),
    post(
      "demo-golf-sundays-post",
      john,
      golfSundays,
      "Tee time is 8:40 at Lake Park. I can drive two. Dev has the other car.",
      61,
      { likes: 2 },
    ),
    post(
      "demo-pickleball-post",
      priya,
      pickleball,
      "Rec center has two courts Thursday. Bring paddles if you have them, they have spares if not.",
      66,
      {
        likes: 4,
        via: { kind: "channel:slack", label: "Slack" },
        attribution: { connection: { id: "demo-club-slack", provider: "slack", name: "Slack · Lake Park Club" } },
      },
    ),
    // The reader tagged Muse, and Muse asked one question with a poll in the thread. It waits on the
    // reader's answer, and the Post shows nothing of that: the reader has "Muse needs your answer".
    post("demo-ferry-ask", me, coast, "@muse can you book the ferry for the coast trip on Saturday?", 30, {
      references: [{ kind: "profile", id: muse.id, handle: muse.handle, label: muse.name, available: true }],
      replies: 1,
    }),
    post(
      "demo-ferry-question",
      muse,
      coast,
      "Which crossing should I book? The morning one gets you to Cannon Beach by lunch.",
      29,
      {
        parentId: "demo-ferry-ask",
        body: widgetBody("Which crossing should I book? The morning one gets you to Cannon Beach by lunch.", ferry),
        artifacts: [ferry],
        via: { kind: "agent", label: null },
        attribution: { agent: { name: muse.name, profile: muse } },
      },
    ),
    post(
      "demo-garden-post",
      me,
      garden,
      "Brought the basil inside. Rosemary still looks dramatic. Any ideas, @mom?",
      72,
      {
        references: [{ kind: "profile", id: mom.id, handle: mom.handle, label: mom.name, available: true }],
      },
    ),
  ];
  examplePosts.push(
    post("demo-garden-activity", muse, garden, "Added a garden photo", 100, {
      artifacts: [photo],
      activity: {
        verb: "added",
        subjectType: "artifact",
        subjectId: photo.id,
        subjectName: photo.name,
        surface: "agent",
        surfaceLabel: null,
        actorName: null,
        count: 1,
      },
    }),
  );
  const storyPosts = sample.feed.map((post, index) => ({
    ...post,
    createdAt: ago(index < 3 ? 4 + index * 2 : 20 + index * 5),
    replies: 0,
  }));
  // One example from every Space before a second pass. Muse and Zo open it, working with Dev, Clara and Aaron.
  const openingIds = [
    "demo-plan",
    "f-points",
    "f-car-ticket",
    "demo-birthday-post",
    "f-muse-cookie",
    "f-apartment",
    "f-muse-packaging",
    "f-investing",
    "f-friends",
    "f-muse-maine",
    "f-health",
    "f-trip-booked",
    "demo-garden-post",
    "demo-book-post",
    "demo-ladder-post",
    "demo-golf-sundays-post",
    "demo-pickleball-post",
    "demo-welcome",
  ];
  const candidates = [...storyPosts, ...examplePosts];
  const byPostId = new Map(candidates.map((post) => [post.id, post]));
  const opening = openingIds.map((id) => {
    const post = byPostId.get(id);
    if (!post) throw new Error(`Missing opening demo Post: ${id}`);
    return post;
  });
  const posts = [...opening, ...candidates.filter((post) => !openingIds.includes(post.id))];
  posts
    .filter((post) => post.parentId === null)
    .forEach((post, index) => {
      post.createdAt = ago(2 + index * 4);
    });
  for (const [index, reply] of stories.threadReplies.entries()) {
    const parent = posts.find((post) => post.id === reply.parentId)!;
    const author = actors.find((actor) => actor.id === reply.author.id)!;
    posts.push(
      post(`story-reply-${index}`, author, parent.destination, reply.text, 2 + index, { parentId: parent.id }),
    );
    parent.replies++;
  }
  for (const reply of posts.filter((post) => post.parentId !== null)) {
    const parent = posts.find((post) => post.id === reply.parentId)!;
    reply.createdAt = new Date(Date.parse(parent.createdAt) + 30_000).toISOString();
  }
  const byId = new Map(posts.map((post) => [post.id, post]));
  const sizes = new Map<string, number>();
  for (const post of posts) {
    let root = post;
    while (root.parentId) root = byId.get(root.parentId)!;
    post.rootId = root.id;
    sizes.set(root.id, (sizes.get(root.id) ?? 0) + 1);
  }
  for (const post of posts) post.replies = sizes.get(post.rootId!)! - 1;
  for (const item of sample.shelf) {
    const attachment = posts.flatMap((post) => post.artifacts).find((artifact) => artifact.id === item.id);
    if (attachment)
      artifacts.set(item.id, {
        attachment,
        destinationId: item.space.id,
        content: { kind: "document", name: attachment.name, mimeType: attachment.mimeType, content: item.body ?? "" },
      });
  }
  for (const widget of DEMO_CUSTOM_WIDGETS) {
    const attachment = posts.flatMap((post) => post.artifacts).find((item) => item.id === widget.id)!;
    attachment.widgetPreview = { description: widget.label, imageUrl: previews[widget.id as keyof typeof previews] };
    artifacts.set(widget.id, {
      attachment,
      destinationId: widget.space,
      content: {
        kind: "app",
        name: widget.name,
        content: {
          html: `<main>${widget.html}</main>`,
          css: DEMO_WIDGET_CSS + ("css" in widget ? widget.css : ""),
          javascript: DEMO_WIDGET_JS,
        },
      },
    });
  }
  for (const item of posts
    .flatMap((post) => post.artifacts)
    .filter((attachment) => attachment.mimeType?.startsWith("image/"))) {
    const key = item.url.split("/").at(-1) as keyof typeof media.images;
    const image = media.images[key];
    if (image)
      artifacts.set(item.id, {
        attachment: item,
        destinationId: posts.find((post) => post.artifacts.includes(item))!.destination.id,
        content: {
          kind: "uploaded_document",
          name: item.name,
          mimeType: item.mimeType,
          content: { imageData: image.split(",")[1] },
        },
      });
  }
  // Agents and linked Contacts appear in the Send picker. Unstarted people stay out of Messages.
  for (const agent of sample.agents) agent.messageable = true;
  const chatPeople = sample.agents.filter((agent) => DEMO_CONVERSATIONS[agent.id] !== undefined);
  const chats: CloudChat[] = chatPeople.map((a, index) => {
    const last = DEMO_CONVERSATIONS[a.id]!.messages.at(-1)!;
    return {
      id: cloudChatId({ kind: "agent", agentId: a.id }),
      members: directChatMembers(me.ownerId, `agent:${a.id}`),
      kind: "agent",
      contactId: a.contactId!,
      agentId: a.id,
      name: a.name,
      avatarUrl: a.avatarUrl,
      ownerName: me.name,
      lastMessage: { ...last, createdAt: ago(7 + index * 11) },
      updatedAt: ago(7 + index * 11),
      unread: index === 0 && !last.mine ? 1 : 0,
      canSend: true,
      unavailable: null,
      connected: true,
      destinationId: home.id,
    };
  });
  const transcripts = new Map<string, CloudChatTranscript>(
    chats.map((chat, index) => {
      const script = DEMO_CONVERSATIONS[chatPeople[index]!.id]!;
      const scripted = script.messages.map(({ artifactId, postId, mine, text, edited, reaction }, i) => {
        const message = { mine, text };
        const mineKey = cloudChatId({ kind: "person", principalId: me.ownerId });
        const theirKey = cloudChatId({ kind: "agent", agentId: chatPeople[index]!.id });
        const sentAgo = 7 + index * 11 + (script.messages.length - i - 1) * 9;
        const attachment = artifactId ? artifacts.get(artifactId)?.attachment : undefined;
        const post = postId ? byPostId.get(postId) : undefined;
        return {
          ...message,
          author: message.mine ? mineKey : theirKey,
          id: `${chat.id}-${i}`,
          createdAt: ago(sentAgo),
          // Edited a couple of minutes after it was sent.
          ...(edited ? { editedAt: ago(sentAgo - 2) } : {}),
          // The other member of the chat reacted to it.
          ...(reaction
            ? { reactions: [{ emoji: reaction, members: [message.mine ? theirKey : mineKey], mine: !message.mine }] }
            : {}),
          artifacts: attachment ? [attachment] : [],
          ...(post
            ? {
                references: [
                  {
                    kind: "post" as const,
                    id: post.id,
                    label: post.text.slice(0, 80),
                    available: true,
                    postPreview: cloudSharedPostPreview(post),
                  },
                ],
              }
            : {}),
        };
      });
      const messages = scripted.map((message, i) => {
        const quoted = script.messages[i]!.replyTo;
        return {
          ...message,
          body: demoMessageBody(message),
          ...(quoted === undefined ? {} : { replyTo: demoMessageQuote(scripted[quoted]!) }),
        };
      });
      // A chat that opens with its Agent typing (ticket 47): the demo client sends the answer a moment later.
      const typing = script.typing ? [cloudChatId({ kind: "agent", agentId: chatPeople[index]!.id })] : [];
      return [chat.id, { chat, threadId: null, messages, typing }];
    }),
  );
  const chatReplies: Record<string, string[]> = Object.fromEntries(
    chats.map((chat, index) => [chat.id, DEMO_CONVERSATIONS[chatPeople[index]!.id]!.replies]),
  );
  for (const contact of sample.people.filter((actor) => actor.id !== me.id)) {
    const id = cloudChatId({ kind: "person", principalId: contact.id });
    // A sample person types a moment, then answers (ticket 25).
    chatReplies[id] = DEMO_PERSON_REPLIES;
    transcripts.set(id, {
      chat: {
        id,
        members: directChatMembers(me.ownerId, id),
        kind: "person",
        contactId: contact.contactId ?? null,
        agentId: null,
        name: contact.name,
        avatarUrl: contact.avatarUrl,
        ownerName: null,
        lastMessage: null,
        updatedAt: null,
        unread: 0,
        canSend: true,
        unavailable: null,
        connected: null,
        destinationId: null,
      },
      threadId: null,
      messages: [],
      typing: [],
    });
  }
  // Each Post's tags resolved in its Space's Studio, as the server sends them (ADR 0055):
  // a Space shared from another Studio carries that Studio.
  for (const item of posts) {
    item.tags = demoPostTags(item.text, actors);
    const shared = item.destination.shared;
    item.tagStudio = shared
      ? { id: shared.studioId, name: shared.studioName ?? `${shared.ownerName}’s Studio`, ownerName: shared.ownerName }
      : null;
  }
  const graph: PeopleGraph = {
    people: actors
      .filter((a) => a.kind !== "space")
      .map((a, index) => ({
        id: a.contactId!,
        name: a.name,
        status: "active",
        accountStatus: "linked",
        verified: a.verified ?? false,
        owner: a.id === me.id,
        kind: a.kind === "agent" ? "agent" : "person",
        profile: a,
        tag: a.handle,
        avatarUrl: a.avatarUrl,
        account: { name: a.name },
        contactInfo: demoContactInfo(a, index),
        linkSource: "verified_email",
        chatId:
          a.kind === "agent"
            ? (chats.find((c) => c.contactId === a.contactId)?.id ?? null)
            : a.id !== me.id
              ? cloudChatId({ kind: "person", principalId: a.id })
              : null,
        ...(a.kind === "agent"
          ? {
              agent: {
                actorId: a.id,
                handle: a.handle,
                ownerName: me.name,
                yours: true,
                bio: a.bio,
                connected: true,
                model: a.agentModel ?? null,
                location: a.agentLocation ?? null,
              },
            }
          : {}),
      })),
    spaces: actors
      .filter((a) => a.kind === "space")
      .map((a) => ({ id: a.spaceId!, name: a.name, actorId: a.id, handle: a.handle, archived: false })),
    relationships: [...sample.people.filter((a) => a.id !== me.id), ...sample.agents].flatMap((a) => {
      const destinations = new Set(
        posts
          .filter((post) => post.author.id === a.id || post.attribution?.requester?.id === a.id)
          .map((post) => post.destination.id),
      );
      if (["john", "dev", "priya", "clara", "jules"].includes(a.id)) destinations.add(trip.id);
      if (["mom", "dad", "clara"].includes(a.id)) destinations.add(family.id);
      if (a.id === christine.id) destinations.add(savor.id);
      return [...destinations].map((id) => ({
        personId: a.contactId!,
        spaceId: actors.find((space) => space.id === id)!.spaceId!,
        role: "collaborator" as const,
        resourceAccess: true,
        cloudAccess: true,
        channelAccess: false,
        membership: "current" as const,
        accessRelationship: "mutual" as const,
        inheritedFrom: [],
      }));
    }),
  };
  const removedRoot = {
    id: "demo-removed-root",
    deleted: true as const,
    createdAt: new Date(now - 4 * 60_000).toISOString(),
  };
  posts.push(
    post("demo-surviving-reply", me, home, "The spare key is in the blue box.", 3, {
      parentId: removedRoot.id,
      rootId: removedRoot.id,
      revision: 2,
      editedAt: ago(1),
      replies: 1,
    }),
  );
  for (const entry of posts) entry.can = demoPostChanges(entry, me);
  const state: CloudFeedState = {
    studioId: DEMO_STUDIO_ID,
    studioName: stories.studioName,
    isOwner: true,
    permissionPolicy: "space",
    me,
    agent: dot,
    homeId: home.id,
    inboxId: home.id,
    actors,
    agents: sample.agents,
    posts,
    deletedPostRoots: [removedRoot],
    nextCursor: null,
    follows: [],
    account: { name: me.name, hasPhoto: true },
    agentSetup: null,
    links: {
      channels: [
        { provider: "imessage", label: "Club group", status: "connected" },
        { provider: "slack", label: "Lake Park Club", status: "connected" },
      ],
    },
    notifications: [
      {
        id: "demo-notification",
        studioId: DEMO_STUDIO_ID,
        studioName: stories.studioName,
        kind: "post.reply",
        title: "Christine replied to you",
        body: "The longer bake worked. Added the pizza notes.",
        actor: christine,
        visualActor: savor,
        spaceName: savor.name,
        spaceActorId: savor.id,
        target: { kind: "post", postId: "f-market" },
        groupKey: null,
        postId: "f-market",
        read: false,
        createdAt: ago(9),
      },
      {
        id: "demo-notification-question",
        studioId: DEMO_STUDIO_ID,
        studioName: stories.studioName,
        kind: "work.needs_input",
        title: `${muse.name} needs your answer`,
        body: "Which crossing should I book? The morning one gets you to Cannon Beach by lunch.",
        actor: muse,
        visualActor: muse,
        spaceName: coast.name,
        spaceActorId: coast.id,
        target: { kind: "post", postId: "demo-ferry-question" },
        groupKey: null,
        postId: "demo-ferry-question",
        read: false,
        createdAt: ago(29),
      },
    ],
    notificationSettings: {
      pushAvailable: true,
      destinations: [],
      kinds: ACTIVITY_NOTIFICATION_KINDS.map((kind) => ({
        kind,
        enabled: true,
        inApp: true,
        push: true,
        channels: [],
      })),
      spaces: actors.filter((a) => a.kind === "space").map((a) => ({ actorId: a.id, level: "default" as const })),
      custom: [],
    },
  };
  const recentItems = [
    { spaceId: savor.id, minutesAgo: 4 },
    { artifactId: "demo-money", minutesAgo: 15 },
    { artifactId: guide.id, minutesAgo: 28 },
    { spaceId: travel.id, minutesAgo: 35 },
    { artifactId: checklist.id, minutesAgo: 50 },
    { spaceId: "design", minutesAgo: 65 },
    { artifactId: packing.id, minutesAgo: 85 },
    { spaceId: family.id, minutesAgo: 120 },
  ] as const;
  // Both demos use the same cast for each seeded count. The viewer's own
  // reaction follows the toggle, independently of these other actors.
  const cast = state.actors.filter(
    (actor) => actor.id !== state.me.id && (actor.kind === "person" || actor.kind === "agent"),
  );
  const postLikers = Object.fromEntries(
    state.posts.map((post, index) => [
      post.id,
      Array.from({ length: post.likes - Number(post.liked) }, (_, offset) => cast[(index + offset) % cast.length]!.id),
    ]),
  );
  return {
    postLikers,
    recentItems,
    state,
    graph,
    artifacts,
    transcripts,
    chatReplies,
    channels: DEMO_CHANNELS,
    devices: demoDevices(now, { dot, muse, remote: sample.agents.find((a) => a.id !== dot.id && a.id !== muse.id) }),
  };
}

/** Sample phone numbers and emails for the demo's people, masked as the server masks them. */
function demoContactInfo(actor: Pick<CloudActor, "contactId" | "kind" | "name">, index: number) {
  if (actor.kind === "agent" || actor.kind === "app" || !actor.contactId) return [];
  const digits = String(100 + index).padStart(4, "0");
  const first = actor.name.trim().charAt(0).toLowerCase() || "s";
  return [
    { id: `${actor.contactId}-phone`, kind: "phone" as const, maskedValue: `(312) •••-${digits}`, verified: true },
    { id: `${actor.contactId}-email`, kind: "email" as const, maskedValue: `${first}•••@example.com`, verified: false },
  ];
}
