import {
  ActionInputError,
  safeActionError,
  postRevisionConflict,
  cloudChatId,
  directChatMembers,
  cloudSharedPostPreview,
  isChannelBindingHandle,
  PRONTO_MAC_AVAILABLE,
  cloudStudioFilterIncludes,
  spaceCategories,
  cloudActionSchemas,
  replacePostText,
  editablePostParts,
  postPartSchema,
  postBodyProjection,
  actionRefused,
  actionNotFound,
  MESSAGE_WIDGET_REFUSAL,
  type CloudMessagePart,
  isMessageNotification,
  studioSearchInputSchema,
  type StudioSearchResult,
  type CloudActor,
  type CloudChat,
  type CloudChatMessage,
  type CloudCustomNotification,
  type CloudPost,
  type DeletedPost,
  type ThreadPostEntry,
  type CloudResolvedReference,
  type CloudChatMemberId,
} from "@zo-feed/contracts";
import { DEMO_CONVERSATIONS } from "./conversations";
import { demoLinkPreviews } from "./stories";
import {
  demoMessageBody,
  demoMessageQuote,
  demoFixtures,
  demoPostChanges,
  demoPostTags,
  DEMO_STUDIO_ID,
} from "./fixtures";
import type { StudioClient } from "../studio-client";
import { createDemoDevices } from "./devices";
import { createDemoWidgets } from "./native-widgets";
import { widgetDocument } from "../ui/widget-document";
import { agentSetupLinkUrl } from "../../../shared/agent-contact-setup";
import { createDemoZoSetup, DemoZoError } from "./zo-setup";

type Input = Record<string, unknown>;
const record = (value: unknown): Input =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Input) : {};
const text = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);
const clone = <T>(value: T): T => structuredClone(value);

/** How long a sample Agent types before its line arrives: long enough to see, and under the chat's next check. */
const DEMO_TYPING_MS = 2_500;

/** A per-frame Studio. Nothing falls through to fetch, auth, a model or a database. */
export function createDemoClient(now = Date.now()) {
  const data = demoFixtures(now);
  const { state, graph, artifacts, transcripts, chatReplies } = data;
  const unreadByChat = new Map(
    [...transcripts.values()]
      .filter(({ chat }) => chat.unread > 0)
      .map(
        ({ chat, messages }) =>
          [
            chat.id,
            new Set(
              messages
                .filter((m) => !m.mine)
                .slice(-chat.unread)
                .map((m) => m.id),
            ),
          ] as const,
      ),
  );
  const chatReplyCounts = new Map<string, number>();
  /**
   * The chats whose Agent is typing (ticket 47), each with when its line is
   * due and how many it owes. A chat the samples open typing has no time yet:
   * its moment starts when the chat is first read.
   */
  const typingChats = new Map<string, { due: number | null; owed: number }>(
    [...transcripts.values()].flatMap(({ chat, typing }) =>
      typing?.length ? [[chat.id, { due: null, owed: 1 }] as const] : [],
    ),
  );
  const sentMessages = new Map<string, { id: string; content: string }>();
  const widgets = createDemoWidgets(
    artifacts,
    DEMO_STUDIO_ID,
    state.me.ownerId,
    state.me.name,
    state.me.avatarUrl ?? null,
  );
  // Each demo channel's mapping to the sample Agents (ticket 23): @muse wakes Muse and @dot wakes Dot.
  type DemoAgent = { id: string; name: string };
  const agentRoutes = new Map<
    string,
    { tagged: DemoAgent[]; untagged: DemoAgent[]; aliases: { tag: string; agents: DemoAgent[] }[] }
  >();
  const demoAgent = (handle: string): DemoAgent[] =>
    (state.agents ?? []).filter((a) => a.handle === handle).map(({ id, name }) => ({ id, name }));
  for (const { connectionId } of data.channels) {
    agentRoutes.set(connectionId, {
      tagged: demoAgent("muse"),
      untagged: [],
      aliases: [{ tag: "@dot", agents: demoAgent("dot") }],
    });
  }
  const agentRoute = (connectionId: string) =>
    agentRoutes.get(connectionId) ?? { tagged: [], untagged: [], aliases: [] };
  // Each demo channel's tag and trigger aliases, which Connections can change as Zo Feed for Mac does.
  const channelTags = new Map(
    data.channels.map(({ connectionId }) => [connectionId, { handle: "@muse", triggerAliases: ["@dot"] }]),
  );
  // The demo's one Mac runs every channel; removing it (ADR 0063) retires them, as on the server.
  let demoMacRemoved = false;
  // The same Mac as a Device, with its Agents and settings (ADR 0065); a view-only machine stays when the Mac is removed.
  const deviceRecord = createDemoDevices(data.devices);
  const demoDevices = () => deviceRecord.list();
  const demoHosts = () =>
    demoMacRemoved
      ? []
      : [
          {
            id: "demo-mac",
            name: demoDevices().find((device) => device.hostId === "demo-mac")?.name ?? "Aaron’s MacBook",
            status: "active",
            lastSeenAt: new Date().toISOString(),
            channels: data.channels.map(({ connectionId, provider, name }) => ({ connectionId, provider, name })),
          },
        ];
  const demoBinding = (connectionId: string) => ({
    connectionId,
    hasLocalRuntime: data.channels.find((channel) => channel.connectionId === connectionId)?.hasLocalRuntime,
    guestGroupPolicy: "owner_present",
    entryPolicy: "closed",
    ...channelTags.get(connectionId)!,
    agentRoute: agentRoute(connectionId),
  });
  const removed = new Map<string, { marker: DeletedPost; rootId: string; parentId: string | null }>(
    (state.deletedPostRoots ?? []).map((marker) => [marker.id, { marker, rootId: marker.id, parentId: null }]),
  );
  const seededReplies = new Set(state.posts.filter((post) => post.parentId !== null).map((post) => post.id));
  const initial = clone({ ...state, posts: state.posts.filter((post) => !seededReplies.has(post.id)) });
  const uploads = new Map<string, { destinationId: string; blob?: Blob; mimeType: string }>();
  const objectUrls = new Set<string>();
  const pendingAgents = new Set<string>();
  const published = (actorId: string | null | undefined) => !actorId || !pendingAgents.has(actorId);
  const idempotency = new Map<string, unknown>();
  let revision = 0;
  const id = () => `demo-${crypto.randomUUID()}`;
  const time = () => new Date().toISOString();
  const findActor = (actorId: unknown) => state.actors.find((a) => a.id === actorId || a.spaceId === actorId);
  const requireActor = (actorId: unknown) => {
    const a = findActor(actorId);
    if (!a) throw new Error("That item is unavailable.");
    return a;
  };
  /** A Message of one of the sample chats, by its id. */
  const sentMessage = (messageId: string) => {
    for (const transcript of transcripts.values()) {
      const message = transcript.messages.find((item) => item.id === messageId);
      if (message) return { transcript, message };
    }
    throw actionNotFound("That message isn't available.");
  };
  /** After an edit or an unsend: what quotes the Message and the chat's preview follow it. */
  const afterMessageChange = (
    transcript: { chat: CloudChat; messages: CloudChatMessage[] },
    message: CloudChatMessage,
  ) => {
    for (const other of transcript.messages)
      if (other.replyTo?.id === message.id)
        other.replyTo = message.unsent
          ? { id: message.id, author: message.author, preview: "Unsent message" }
          : demoMessageQuote(message);
    if (transcript.messages.at(-1)?.id === message.id)
      transcript.chat.lastMessage = {
        text: message.text,
        createdAt: message.createdAt,
        mine: message.mine,
        ...(message.unsent ? { unsent: true } : {}),
      };
  };
  const requirePost = (postId: unknown) => {
    const p = state.posts.find((p) => p.id === postId);
    if (!p) throw new Error("That Post is unavailable.");
    return p;
  };
  const response = (value: unknown) => Response.json(value, { headers: { "Cache-Control": "no-store" } });
  function readState(input: Input) {
    const scope = findActor(input.scopeId);
    if (input.scopeId && (!scope || !published(scope.id))) throw new Error("That profile is unavailable.");
    let posts = [...state.posts];
    if (!scope && input.mode !== "latest" && (!input.postFilter || input.postFilter === "all"))
      posts = posts.filter((post) => !post.feedHidden && !post.destination.feedMuted);
    // Seeded conversations stay in threads, Space views and Latest; Home opens with the full Studio mix.
    if (!scope && input.mode !== "latest" && input.postFilter !== "replies")
      posts = posts.filter((post) => !seededReplies.has(post.id));
    if (scope)
      posts = posts.filter((p) =>
        scope.kind === "space"
          ? p.destination.id === scope.id
          : p.author.id === scope.id || p.attribution?.agent?.profile?.id === scope.id,
      );
    if (input.topic) posts = posts.filter((p) => p.destination.categories?.includes(text(input.topic)));
    // The Studio filter narrows Home's feeds as the server does (ADR 0054).
    if (!scope && (!input.postFilter || input.postFilter === "all") && input.studioFilter)
      posts = posts.filter((p) => cloudStudioFilterIncludes(text(input.studioFilter), p.destination));
    if (!input.includeDeleted) posts = posts.filter((p) => !removed.has(p.rootId ?? ""));
    if (input.postFilter === "posts") posts = posts.filter((p) => !p.parentId);
    if (input.postFilter === "liked") posts = posts.filter((p) => p.liked);
    if (input.postFilter === "replies") posts = posts.filter((p) => p.parentId !== null);
    if (["widgets", "apps", "media", "files", "artifacts"].includes(text(input.postFilter)))
      posts = posts.filter((p) =>
        p.artifacts.some((a) =>
          input.postFilter === "widgets"
            ? a.kind === "native_widget"
            : input.postFilter === "apps"
              ? ["app", "native_widget"].includes(a.kind)
              : input.postFilter === "media"
                ? /^(image|video|audio)\//.test(a.mimeType ?? "")
                : input.postFilter === "files"
                  ? !["app", "native_widget"].includes(a.kind) && !/^(image|video|audio)\//.test(a.mimeType ?? "")
                  : true,
        ),
      );
    if (input.mode === "latest") posts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if ((input.postFilter ?? "all") === "all" && (scope?.kind === "space" || input.mode === "latest")) {
      const latest = new Map<string, CloudPost>();
      for (const p of posts)
        if (p.rootId && removed.has(p.rootId)) {
          const previous = latest.get(p.rootId);
          if (
            !previous ||
            previous.createdAt < p.createdAt ||
            (previous.createdAt === p.createdAt && previous.id < p.id)
          )
            latest.set(p.rootId, p);
        }
      posts = posts.filter((p) => !p.rootId || !latest.has(p.rootId) || latest.get(p.rootId) === p);
    }
    const roots = new Set(posts.map((p) => p.rootId));
    return {
      ...state,
      deletedPostRoots: [...removed.values()].filter((r) => roots.has(r.marker.id)).map((r) => r.marker),
      notifications: state.notifications.filter((n) => !n.postId || state.posts.some((p) => p.id === n.postId)),
      actors: state.actors.filter((a) => published(a.id)),
      agents: state.agents?.filter((a) => published(a.id)),
      posts,
      postParents: state.posts.filter((p) =>
        posts.some((reply) => reply.parentId === p.id || (reply.parentId && reply.rootId === p.id)),
      ),
      spaceApps:
        scope?.kind === "space"
          ? [...artifacts.values()]
              .filter((a) => a.destinationId === scope.id && ["app", "native_widget"].includes(a.attachment.kind))
              .map((a) => a.attachment)
          : undefined,
    };
  }
  function createPost(input: Input, author = state.me) {
    const parent = input.parentId ? requirePost(input.parentId) : null;
    const destination = parent?.destination ?? requireActor(input.destinationId ?? state.homeId);
    if (destination.kind !== "space" || destination.canPost === false)
      throw new Error("Choose a Space you can post to.");
    const original = input.quotedPostId ? requirePost(input.quotedPostId) : null;
    const mixed = input.body === undefined ? null : widgets.resolveBody(input.body, destination.id);
    const post: CloudPost = {
      id: id(),
      author,
      destination,
      text: text(input.text),
      createdAt: time(),
      parentId: typeof input.parentId === "string" ? input.parentId : null,
      revision: 1,
      references: (Array.isArray(input.references) ? input.references : []).flatMap((ref) => {
        const r = record(ref);
        const found = search("").find((item) => item.kind === r.kind && item.id === r.id);
        return found ? [found] : [];
      }),
      artifacts: (Array.isArray(input.artifactIds) ? input.artifactIds : []).flatMap((key) =>
        artifacts.has(String(key)) ? [artifacts.get(String(key))!.attachment] : [],
      ),
      liked: false,
      likes: 0,
      replies: 0,
      workId: null,
      workState: null,
    };
    if (mixed) {
      post.body = mixed.body;
      post.text = mixed.text;
      post.artifacts = mixed.attachments;
    }
    post.rootId = parent?.rootId ?? parent?.id ?? post.id;
    post.can = demoPostChanges(post, state.me);
    state.posts.unshift(post);
    if (original) {
      post.quotedPost = {
        id: original.id,
        post: {
          author: original.author,
          text: original.text,
          createdAt: original.createdAt,
          artifacts: original.artifacts,
          ...(original.body ? { body: original.body } : {}),
        },
      };
      original.reposts = (original.reposts ?? 0) + 1;
    }
    if (parent) {
      const members = state.posts.filter((p) => p.rootId === post.rootId);
      for (const member of members) member.replies = members.length - 1;
    }
    return post;
  }
  /**
   * A vote, an RSVP or a checked item on the Widget in an Agent's question answers it, as on the
   * server (ADR 0085): the reader's "needs your answer" for that question is read.
   */
  function answerDemoQuestion(artifactId: string, mutation: unknown) {
    const m = (mutation ?? {}) as { operation?: string; choiceId?: unknown; response?: unknown; completed?: unknown };
    const answers =
      (m.operation === "vote" && m.choiceId != null) ||
      (m.operation === "rsvp" && m.response != null) ||
      (m.operation === "check" && m.completed === true);
    if (!answers) return;
    const questions = new Set(state.posts.filter((p) => p.artifacts.some((a) => a.id === artifactId)).map((p) => p.id));
    state.notifications = state.notifications.map((n) =>
      n.kind === "work.needs_input" && n.postId && questions.has(n.postId) ? { ...n, read: true } : n,
    );
  }
  const askedAgents = new Map<string, Set<string>>();
  function askDemoAgents(post: CloudPost, previous: string) {
    const prior = new Set(demoPostTags(previous, state.actors).map((tag) => tag.id));
    const asked = askedAgents.get(post.id) ?? new Set<string>();
    for (const id of prior) asked.add(id);
    post.tags = demoPostTags(post.text, state.actors);
    for (const tag of post.tags) {
      if (tag.kind !== "agent" || asked.has(tag.id) || !published(tag.id)) continue;
      const agent = findActor(tag.id);
      if (!agent || agent.archived) continue;
      asked.add(agent.id);
      agentReply(post, agent);
    }
    askedAgents.set(post.id, asked);
  }
  function agentReply(parent: CloudPost, agent: CloudActor) {
    return createPost(
      {
        parentId: parent.id,
        destinationId: parent.destination.id,
        text: DEMO_CONVERSATIONS[agent.id]?.replies[0] ?? "I’ll take a look and leave a note here.",
      },
      agent,
    );
  }
  function search(query: string): CloudResolvedReference[] {
    const q = query.toLowerCase();
    const categorySpaces = new Set(
      state.actors
        .filter(
          (a) =>
            a.kind === "space" &&
            !a.infrastructure &&
            q &&
            spaceCategories(a).some((category) => category.toLowerCase().includes(q)),
        )
        .map((a) => a.id),
    );
    return [
      ...state.actors
        .filter((a) => !a.archived && !a.infrastructure && published(a.id))
        .map((a) => ({
          id: a.id,
          kind: a.kind === "space" ? ("space" as const) : ("profile" as const),
          label: a.name,
          handle: a.handle,
          available: true,
          actorKind: a.kind,
          avatarUrl: a.avatarUrl,
          emoji: a.emoji ?? null,
        })),
      ...state.posts.map((p) => ({
        id: p.id,
        kind: "post" as const,
        available: true,
        label: [
          p.text,
          ...p.artifacts.filter((a) => a.kind !== "app" && a.kind !== "native_widget").map((a) => a.name),
          ...(p.body?.parts ?? []).flatMap((part) =>
            part.kind === "link" ? [part.title ?? demoLinkPreviews[part.url]?.title] : [],
          ),
        ]
          .filter(Boolean)
          .join("\n\n"),
      })),
      ...[...artifacts.values()].map((a) => ({
        id: a.attachment.id,
        kind: "artifact" as const,
        label: a.attachment.name,
        available: true,
        artifactKind: a.attachment.kind,
        mimeType: a.attachment.mimeType ?? null,
      })),
    ].filter(
      (r) =>
        `${r.label} ${"handle" in r ? r.handle : ""}`.toLowerCase().includes(q) ||
        categorySpaces.has(
          r.kind === "space"
            ? r.id
            : r.kind === "post"
              ? requirePost(r.id).destination.id
              : (artifacts.get(r.id)?.destinationId ?? ""),
        ),
    );
  }

  function updateActor(input: Input) {
    const actor = requireActor(input.actorId ?? input.agentId ?? state.me.id);
    if (typeof input.name === "string") actor.name = input.name;
    if (typeof input.handle === "string") actor.handle = input.handle;
    if (typeof input.bio === "string" || typeof input.description === "string")
      actor.bio = text(input.bio ?? input.description);
    if (input.visibility === "public" || input.visibility === "private") actor.visibility = input.visibility;
    if (Array.isArray(input.categories))
      actor.categories = input.categories.filter((v): v is string => typeof v === "string");
    if (typeof input.archived === "boolean") actor.archived = input.archived;
    if (Array.isArray(input.links)) actor.links = input.links.filter((v): v is string => typeof v === "string");
    if (typeof input.avatarUrl === "string" || input.avatarUrl === null) actor.avatarUrl = input.avatarUrl;
    const person = graph.people.find((p) => p.id === actor.contactId);
    if (person) {
      person.name = actor.name;
      person.avatarUrl = actor.avatarUrl;
    }
    for (const { chat } of transcripts.values())
      if (actor.contactId && chat.contactId === actor.contactId) {
        chat.name = actor.name;
        chat.avatarUrl = actor.avatarUrl;
      }
    const space = graph.spaces.find((s) => s.actorId === actor.id);
    if (space) {
      space.name = actor.name;
      space.archived = actor.archived ?? false;
    }
    return { id: actor.id, actor };
  }
  /**
   * The sample Agents' lines that are due: each stops typing and its answer
   * is in the chat, unread until the chat is read. Run before every action,
   * so a check made with an old digest finds the change.
   */
  function deliverTypedReplies(): void {
    for (const [chatId, waiting] of typingChats) {
      const transcript = transcripts.get(chatId);
      if (waiting.due === null || Date.now() < waiting.due) continue;
      typingChats.delete(chatId);
      if (!transcript) continue;
      // A direct chat's id is its other member's: the Agent, or the sample person, who was typing.
      const author = transcript.chat.agentId
        ? cloudChatId({ kind: "agent", agentId: transcript.chat.agentId })
        : (transcript.chat.id as CloudChatMemberId);
      const replies = chatReplies[chatId] ?? ["Sounds good."];
      for (let owed = waiting.owed; owed > 0; owed--) {
        const count = chatReplyCounts.get(chatId) ?? 0;
        const reply = {
          id: id(),
          author,
          mine: false,
          text: replies[count % replies.length]!,
          createdAt: time(),
          artifacts: [],
          references: [],
        };
        transcript.messages.push({ ...reply, body: demoMessageBody(reply) });
        chatReplyCounts.set(chatId, count + 1);
        const unread = unreadByChat.get(chatId) ?? new Set<string>();
        unreadByChat.set(chatId, unread.add(reply.id));
        transcript.chat.unread = unread.size;
        transcript.chat.lastMessage = { text: reply.text, createdAt: reply.createdAt, mine: false };
        transcript.chat.updatedAt = reply.createdAt;
      }
      transcript.typing = [];
      revision++;
    }
  }

  function invoke(actionId: string, input: Input): unknown {
    const action = actionId.replace(/^studio\./, "cloud.");
    const payload = record(input.payload);
    switch (action) {
      case "cloud.feed.update": {
        for (const event of Array.isArray(input.events) ? input.events.map(record) : []) {
          if (event.kind === "hide") requirePost(event.targetId).feedHidden = event.active === true;
          if (event.kind === "mute") {
            const actor = findActor(event.targetId);
            if (!actor) throw new Error("That Space is unavailable.");
            actor.feedMuted = event.active === true;
            for (const post of state.posts)
              if (post.destination.id === actor.id) post.destination.feedMuted = actor.feedMuted;
          }
        }
        return { updated: true };
      }
      case "cloud.state.read":
      case "cloud.bootstrap":
        return readState(input);
      case "cloud.reference.search":
        return search(text(input.query))
          .filter((r) => !Array.isArray(input.kinds) || input.kinds.includes(r.kind))
          .slice(0, 30);
      // Messages in the sample Chats, newest first, as the app's own search answers.
      case "cloud.search": {
        const { query, kinds, limit } = studioSearchInputSchema.parse({ ...input, studioId: DEMO_STUDIO_ID });
        const needle = query.toLowerCase();
        const found: StudioSearchResult["results"] =
          kinds && !kinds.includes("message")
            ? []
            : [...transcripts.values()]
                .filter(({ chat }) => (chat.kind === "agent" ? published(chat.agentId) : chat.lastMessage !== null))
                .flatMap(({ chat, messages }) =>
                  messages
                    .filter((message) => message.text.toLowerCase().includes(needle))
                    .map((message) => ({ chat, message })),
                )
                .sort((a, b) => b.message.createdAt.localeCompare(a.message.createdAt))
                .slice(0, limit)
                .map(({ chat, message }) => ({
                  id: message.id,
                  kind: "message" as const,
                  title: chat.name,
                  snippet: message.text
                    .slice(Math.max(message.text.toLowerCase().indexOf(needle) - 60, 0))
                    .slice(0, 240),
                  url: `/?view=agent&chat=${encodeURIComponent(chat.id)}&message=${encodeURIComponent(message.id)}`,
                  spaceId: null,
                  read: { action: "chat.read", input: { chatId: chat.id } },
                  message: {
                    chatId: chat.id,
                    author: message.author ?? chat.id,
                    mine: message.mine,
                    createdAt: message.createdAt,
                  },
                }));
        return {
          version: 1,
          order: "kind_then_id",
          scope: { studioId: DEMO_STUDIO_ID, spaceId: null, conversationId: null },
          results: found,
          nextCursor: null,
          truncated: false,
          supportedKinds: ["message"],
          unsupportedKinds: (kinds ?? []).filter((kind) => kind !== "message"),
        } satisfies StudioSearchResult;
      }
      case "cloud.post.read":
        return requirePost(input.postId);
      case "cloud.post.thread.read": {
        const entry = (id: unknown): ThreadPostEntry =>
          input.includeDeleted && removed.has(text(id)) ? removed.get(text(id))!.marker : requirePost(id);
        const post = entry(input.postId);
        const topology = "deleted" in post ? removed.get(post.id)! : post;
        const root = entry(topology.rootId ?? post.id);
        const parent = topology.parentId
          ? input.includeDeleted
            ? entry(topology.parentId)
            : (state.posts.find((p) => p.id === topology.parentId) ?? null)
          : null;
        const ordered: ThreadPostEntry[] = [
          ...state.posts.filter((p) => p.rootId === root.id && p.id !== root.id),
          ...(input.includeDeleted
            ? [...removed.values()].filter((r) => r.rootId === root.id && r.marker.id !== root.id).map((r) => r.marker)
            : []),
        ].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1));
        const after = input.after ? (JSON.parse(atob(text(input.after))) as [string, string]) : null;
        const remaining = ordered.filter(
          (p) => !after || p.createdAt > after[0] || (p.createdAt === after[0] && p.id > after[1]),
        );
        const replies = remaining.slice(0, 100);
        const last = replies.at(-1);
        return {
          post,
          root,
          parent,
          ancestors: parent && parent.id !== root.id ? [root, parent] : parent ? [parent] : [],
          replies,
          conversation: true,
          nextCursor: last && remaining.length > 100 ? btoa(JSON.stringify([last.createdAt, last.id])) : null,
        };
      }
      case "cloud.post.create": {
        const post = createPost(input);
        askDemoAgents(post, "");
        return { id: post.id };
      }
      case "cloud.post.update": {
        const post = requirePost(input.postId);
        if (!post.can?.edit) throw new Error("You cannot edit this Post.");
        const revision = input.revision ?? input.baseRevision;
        if (revision !== undefined && revision !== post.revision)
          throw new ActionInputError(postRevisionConflict(post.id, post.revision));
        const previousText = post.text;
        const before = editablePostParts(post);
        const content = (parts: typeof before) =>
          JSON.stringify(parts.map((part) => postPartSchema.parse({ ...part, id: "part" })));
        if (input.body !== undefined) {
          const mixed = widgets.resolveBody(input.body, post.destination.id);
          if (content(before) === content(mixed.body.parts)) throw new Error("Nothing to change");
          post.body = mixed.body;
          post.text = mixed.text;
          post.artifacts = mixed.attachments;
        } else if (typeof input.text === "string") {
          const next = replacePostText({ version: 1, parts: before }, input.text);
          if (content(before) === content(next.parts)) throw new Error("Nothing to change");
          if (post.body) post.body = next;
          post.text = post.body ? postBodyProjection(post.body).text : input.text;
        } else throw new Error("Supply the Post's text or ordered content.");
        post.revision++;
        post.editedAt = time();
        askDemoAgents(post, previousText);
        return { id: post.id };
      }
      case "cloud.widget.read":
        return widgets.read(Array.isArray(input.artifactIds) ? input.artifactIds.map(String) : []);
      case "cloud.widget.mutate": {
        const result = widgets.mutate(input);
        answerDemoQuestion(text(input.artifactId), input.mutation);
        return result;
      }
      case "artifact.update":
        return widgets.update(text(input.resourceId), input.baseVersionId, payload.content);
      case "cloud.widget.update": {
        widgets.update(text(input.artifactId), input.baseVersionId, input.definition);
        return widgets.read([text(input.artifactId)])[0];
      }
      case "cloud.post.likes.read": {
        const post = requirePost(input.postId);
        const ids = [...(data.postLikers[post.id] ?? []), ...(post.liked ? [state.me.id] : [])];
        const actors = ids.flatMap((id, index) => {
          const actor = state.actors.find((item) => item.id === id);
          const key = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
          return actor && key > text(input.after) ? [{ key, name: actor.name, kind: actor.kind }] : [];
        });
        return { actors: actors.slice(0, 50), nextCursor: actors.length > 50 ? actors[49]!.key : null };
      }
      case "cloud.post.react": {
        const post = requirePost(input.postId);
        const active = typeof input.active === "boolean" ? input.active : !post.liked;
        if (active !== post.liked) post.likes += active ? 1 : -1;
        post.liked = active;
        return { id: post.id };
      }
      case "cloud.post.delete": {
        const post = requirePost(input.postId);
        if (!post.can?.delete) throw new Error("You cannot delete this Post.");
        if (input.revision !== undefined && input.revision !== post.revision)
          throw new ActionInputError(postRevisionConflict(post.id, post.revision));
        state.posts = state.posts.filter((p) => p.id !== post.id);
        for (const quoting of state.posts) {
          if (quoting.quotedPost?.id === post.id) quoting.quotedPost = { id: post.id, post: null };
        }
        removed.set(post.id, {
          marker: { id: post.id, deleted: true, createdAt: post.createdAt },
          rootId: post.rootId ?? post.id,
          parentId: post.parentId,
        });
        let node = removed.get(post.id);
        while (
          node &&
          !state.posts.some((p) => p.parentId === node!.marker.id) &&
          ![...removed.values()].some((r) => r.parentId === node!.marker.id)
        ) {
          removed.delete(node.marker.id);
          node = node.parentId ? removed.get(node.parentId) : undefined;
        }
        if (post.parentId) for (const member of state.posts.filter((p) => p.rootId === post.rootId)) member.replies--;
        return { id: post.id };
      }
      case "cloud.post.move": {
        const post = requirePost(input.postId);
        const destination = state.actors.find((a) => a.kind === "space" && a.id === input.destinationId);
        if (
          !destination ||
          destination.canPost === false ||
          destination.shared?.studioId !== post.destination.shared?.studioId
        )
          throw new Error("Choose a Space to move this Post to.");
        if (post.parentId) throw new Error("A reply moves with the Post it replies to. Move that Post instead.");
        if (!post.can?.move) throw new Error("You cannot move this Post.");
        if (destination.id === post.destination.id) throw new Error("The Post is already in that Space.");
        // Its replies, at any depth, go with it.
        for (const moved of state.posts)
          if (moved.rootId === post.id) {
            moved.destination = destination;
            moved.can = demoPostChanges(moved, state.me);
            moved.revision++;
          }
        return { id: post.id, destinationId: destination.id };
      }
      case "cloud.post.suggest_space": {
        const words = text(input.text).toLowerCase();
        const space =
          state.actors.find(
            (a) =>
              a.kind === "space" &&
              a.id !== state.homeId &&
              !a.archived &&
              [a.name, a.handle, ...(a.categories ?? [])].some((word) => words.includes(word.toLowerCase())),
          ) ?? requireActor(state.homeId);
        return {
          destinationId: space.id,
          suggested: space.id !== state.homeId,
          reason:
            space.id === state.homeId
              ? "Home keeps a new Post until you choose another Space."
              : `This fits ${space.name}. You can choose a different Space.`,
          coverage: "complete",
        };
      }
      case "cloud.post.place": {
        // Tags keep their handles here: the demo has one Studio's tags (ADR 0055).
        const destination = state.actors.find((a) => a.id === input.destinationId);
        const tags = Array.isArray(input.tags)
          ? input.tags.map((raw) => {
              const tag = record(raw);
              return { id: text(tag.id), handle: text(tag.handle) };
            })
          : undefined;
        return {
          destinationId: input.destinationId ?? state.homeId,
          unseen: [],
          ...(tags
            ? {
                tags,
                studio: destination?.shared
                  ? {
                      id: destination.shared.studioId,
                      name: destination.shared.studioName ?? `${destination.shared.ownerName}’s Studio`,
                      ownerName: destination.shared.ownerName,
                    }
                  : null,
              }
            : {}),
        };
      }
      case "cloud.image.list":
        return {
          images: [...artifacts.values()]
            .filter((a) => a.attachment.mimeType?.startsWith("image/"))
            .map((a) => ({ ...a.attachment, artifactId: a.attachment.id, actorId: a.destinationId })),
        };
      case "cloud.space.people": {
        const space = state.actors.find((a) => a.id === input.actorId);
        const query = text(input.query).toLowerCase();
        const people = state.actors.filter(
          (a) => a.kind === "person" && a.id !== state.me.id && a.name.toLowerCase().includes(query),
        );
        // Another Studio's Space offers that Studio's Spaces too, with which Studio they're in (ADR 0055).
        const shared = space?.shared;
        return {
          people,
          spaces: shared
            ? state.actors.filter(
                (a) =>
                  a.kind === "space" && a.shared?.studioId === shared.studioId && a.name.toLowerCase().includes(query),
              )
            : [],
          studio: shared
            ? {
                id: shared.studioId,
                name: shared.studioName ?? `${shared.ownerName}’s Studio`,
                ownerName: shared.ownerName,
              }
            : null,
        };
      }
      case "cloud.agent.list":
        return {
          agents: (state.agents ?? [])
            .filter((a) => !a.archived && published(a.id))
            .map((a) => ({
              ...a,
              yours: true,
              studioAgent: true,
              connected: a.connected ?? false,
              ownerName: state.me.name,
            })),
        };
      case "person.list":
        return { graph: { ...graph, people: graph.people.filter((p) => published(p.agent?.actorId)) } };
      case "person.read": {
        const person = graph.people.find((p) => p.id === payload.personId && published(p.agent?.actorId));
        if (!person) throw new Error("Contact unavailable.");
        return {
          person: { ...person, identifiers: person.contactInfo?.map((i) => ({ ...i, source: "owner_managed" })) ?? [] },
        };
      }
      case "person.create": {
        const actor: CloudActor = {
          ...state.me,
          id: id(),
          name: text(payload.displayName, "New Contact"),
          handle: text(payload.displayName, "contact").toLowerCase().replace(/\W/g, "_"),
          bio: "",
          contactId: id(),
          verified: false,
          avatarUrl: null,
        };
        actor.avatarUrl = typeof payload.photo === "string" ? payload.photo : null;
        // A new Contact has no linked account yet.
        state.actors.push(actor);
        const contactInfo = (Array.isArray(payload.identifiers) ? payload.identifiers : []).map((raw) => {
          const identifier = record(raw);
          return {
            id: id(),
            kind: identifier.kind === "email" ? ("email" as const) : ("phone" as const),
            maskedValue: text(identifier.value),
            verified: false,
          };
        });
        graph.people.push({
          id: actor.contactId!,
          name: actor.name,
          owner: false,
          status: "active",
          accountStatus: "unclaimed",
          verified: false,
          profile: actor,
          avatarUrl: actor.avatarUrl,
          chatId: null,
          contactInfo,
        });
        return { personId: actor.contactId };
      }
      case "person.update": {
        const person = graph.people.find((p) => p.id === payload.personId);
        if (!person) throw new Error("Contact unavailable.");
        if (typeof payload.displayName === "string") {
          person.nickname = payload.displayName;
          person.name = payload.displayName || person.account?.name || person.name;
        }
        if (typeof payload.photo === "string" || payload.photo === null) person.avatarUrl = payload.photo;
        if (typeof payload.tag === "string") {
          // The Owner's tag for them in this Studio (ADR 0055).
          const tag = payload.tag.replace(/^@/u, "").toLowerCase();
          if (state.actors.some((a) => a.handle === tag && a.id !== person.profile?.id))
            throw new Error("That tag is already taken in this Studio. Try another name or add a number.");
          person.tag = tag;
          if (person.profile) person.profile.handle = tag;
        }
        if (person.profile) {
          person.profile.name = person.name;
          person.profile.avatarUrl = person.avatarUrl ?? null;
        }
        for (const { chat } of transcripts.values())
          if (chat.contactId === person.id) {
            chat.name = person.name;
            chat.avatarUrl = person.avatarUrl ?? null;
          }
        return { personId: person.id };
      }
      case "person.link": {
        const person = graph.people.find((p) => p.id === payload.personId);
        if (!person) throw new Error("Contact unavailable.");
        person.accountStatus = "linked";
        person.linkSource = "owner";
        return { personId: person.id };
      }
      case "person.identifier.assign": {
        const person = graph.people.find((p) => p.id === payload.personId);
        if (!person) throw new Error("Contact unavailable.");
        const identifierId = id();
        person.contactInfo ??= [];
        person.contactInfo.push({
          id: identifierId,
          kind: payload.kind === "email" ? "email" : "phone",
          maskedValue: text(payload.value),
          verified: false,
        });
        return { identifierId };
      }
      // Sample data only: the masked value's own digits behind a made-up number or address.
      case "person.identifier.reveal": {
        const info = graph.people
          .find((p) => p.id === payload.personId)
          ?.contactInfo?.find((i) => i.id === payload.identifierId);
        if (!info) throw new Error("Contact unavailable.");
        const masked = info.maskedValue;
        const value = !masked.includes("•")
          ? masked
          : info.kind === "email"
            ? masked.replace(/•+/u, "sample")
            : `+1312555${masked.replace(/\D/gu, "").slice(-4).padStart(4, "0")}`;
        return { identifierId: info.id, kind: info.kind, value };
      }
      case "person.identifier.remove": {
        const person = graph.people.find((p) => p.id === payload.personId);
        if (person) person.contactInfo = person.contactInfo?.filter((i) => i.id !== payload.identifierId) ?? [];
        return { identifierId: payload.identifierId };
      }
      case "person.archive": {
        // Delete contact: the Contact leaves Contacts with its access and chat; its Posts stay (an Agent's profile is archived).
        const person = graph.people.find((p) => p.id === payload.personId);
        if (!person) throw new Error("Contact unavailable.");
        graph.people.splice(graph.people.indexOf(person), 1);
        graph.relationships = graph.relationships.filter((r) => r.personId !== person.id);
        const actor = state.actors.find((a) => a.id === (person.agent?.actorId ?? person.profile?.id));
        if (actor && person.kind === "agent") actor.archived = true;
        // Its tag is freed, as on the server: a profile kept for it holds a tombstone tag (ADR 0055).
        if (actor && (person.kind === "agent" || actor.contactId === person.id))
          actor.handle = `deleted_${actor.id.replaceAll("-", "").slice(0, 12)}`;
        if (state.agents && actor) state.agents = state.agents.filter((a) => a.id !== actor.id);
        for (const [chatId, { chat }] of transcripts) if (chat.contactId === person.id) transcripts.delete(chatId);
        return { personId: person.id, status: "archived" };
      }
      case "person.access.set":
      case "person.access.revoke": {
        graph.relationships = graph.relationships.filter(
          (r) => !(r.personId === payload.personId && r.spaceId === payload.rootSpaceId),
        );
        if (action === "person.access.set")
          graph.relationships.push({
            personId: text(payload.personId),
            spaceId: text(payload.rootSpaceId),
            role: payload.role === "collaborator" ? "collaborator" : "viewer",
            resourceAccess: true,
            cloudAccess: true,
            channelAccess: false,
            membership: "current",
            accessRelationship: payload.role === "collaborator" ? "mutual" : "following",
            inheritedFrom: [],
          });
        return { personId: payload.personId };
      }
      case "cloud.space.create": {
        const actor: CloudActor = {
          ...state.actors.find((a) => a.id === state.homeId)!,
          id: id(),
          spaceId: id(),
          name: text(input.name, "New Space"),
          handle: text(input.handle, text(input.name, "space").toLowerCase().replace(/\W/g, "_")),
          bio: text(input.description),
          categories: Array.isArray(input.categories)
            ? input.categories.filter((v): v is string => typeof v === "string")
            : [],
          emoji: "✨",
        };
        state.actors.push(actor);
        graph.spaces.push({
          id: actor.spaceId!,
          name: actor.name,
          actorId: actor.id,
          handle: actor.handle,
          archived: false,
        });
        return updateActor({ ...input, actorId: actor.id });
      }
      case "cloud.space.update":
      case "cloud.profile.update":
        return updateActor(input);
      case "cloud.space.delete": {
        // Delete Space, as on the server: the Owner's own Space goes with its Posts, Apps, files and everyone's access.
        // Home and a channel's setup Spaces stay.
        const space = requireActor(input.actorId);
        if (space.kind !== "space" || space.shared) throw new Error("That Space is unavailable.");
        if (space.id === state.homeId)
          throw new Error("Home can't be deleted: it's where a Post goes when no other Space is chosen.");
        if (space.infrastructure)
          throw new Error("This Space is part of a channel's setup. It goes when you remove the channel in Settings.");
        const gone = new Set(state.posts.filter((p) => p.destination.id === space.id).map((p) => p.id));
        for (let more = true; more;) {
          more = false;
          for (const p of state.posts)
            if (p.parentId && gone.has(p.parentId) && !gone.has(p.id)) {
              gone.add(p.id);
              more = true;
            }
        }
        const files = [...artifacts].filter(([, artifact]) => artifact.destinationId === space.id).map(([key]) => key);
        state.posts = state.posts.filter((p) => !gone.has(p.id));
        for (const key of files) artifacts.delete(key);
        state.actors = state.actors.filter((a) => a.id !== space.id);
        graph.spaces = graph.spaces.filter((s) => s.actorId !== space.id);
        graph.relationships = graph.relationships.filter((r) => r.spaceId !== space.spaceId);
        return { id: space.id, spaceId: space.spaceId, posts: gone.size, artifacts: files.length };
      }
      case "cloud.agent.create": {
        const actor: CloudActor = {
          ...state.me,
          kind: "agent",
          id: id(),
          contactId: id(),
          name: text(input.name, input.provider === "instinct" ? "Instinct" : "New agent"),
          handle: `agent-${state.agents?.length ?? 0}`,
          bio: text(input.instructions),
          connected: false,
          lastConnectedAt: null,
          connectedNow: false,
          credential: null,
          setupLink: null,
          verified: false,
        };
        // Every Agent Contact is always on, so it has a chat from the start (ADR 0053).
        actor.messageable = true;
        const chatId = cloudChatId({ kind: "agent", agentId: actor.id });
        transcripts.set(chatId, {
          chat: {
            id: chatId,
            members: directChatMembers(state.me.ownerId, chatId),
            kind: "agent",
            contactId: actor.contactId!,
            agentId: actor.id,
            name: actor.name,
            avatarUrl: actor.avatarUrl,
            ownerName: state.me.name,
            lastMessage: null,
            updatedAt: null,
            unread: 0,
            canSend: true,
            unavailable: null,
            connected: false,
            destinationId: state.homeId,
          },
          threadId: null,
          messages: [],
        });
        if (input.deferPublication === true) pendingAgents.add(actor.id);
        state.actors.push(actor);
        state.agents!.push(actor);
        graph.people.push({
          id: actor.contactId!,
          name: actor.name,
          owner: false,
          status: "active",
          accountStatus: "linked",
          verified: false,
          kind: "agent",
          profile: actor,
          chatId,
          agent: {
            actorId: actor.id,
            handle: actor.handle,
            ownerName: state.me.name,
            yours: true,
            bio: actor.bio,
            connected: false,
            setupLink: null,
          },
        });
        return { id: actor.id, contactId: actor.contactId };
      }
      case "cloud.agent.setup": {
        // A sample setup link (ticket 32): single use, for an hour. Nothing redeems it in the demo.
        const agent = requireActor(input.agentId);
        const createdAt = time(),
          expiresAt = new Date(Date.parse(createdAt) + 60 * 60_000).toISOString();
        // An app that connects through OAuth gets a pending connection, no link (ADR 0059).
        const oauth = input.connect === "oauth";
        const setupLink = { createdAt, expiresAt, ...(oauth ? { via: "oauth" as const } : {}) };
        agent.setupLink = setupLink;
        const contact = graph.people.find((p) => p.agent?.actorId === agent.id);
        if (contact?.agent) contact.agent.setupLink = setupLink;
        if (oauth) return { agentId: agent.id, pending: { createdAt, expiresAt } };
        return {
          agentId: agent.id,
          setupLink: { url: agentSetupLinkUrl(`demo${"0".repeat(39)}`), ...setupLink },
        };
      }
      case "agent.setup.cancel": {
        const agent = requireActor(input.agentId);
        const cancelled = agent.setupLink != null;
        agent.setupLink = null;
        const contact = graph.people.find((p) => p.agent?.actorId === agent.id);
        if (contact?.agent) contact.agent.setupLink = null;
        return { agentId: agent.id, cancelled };
      }
      case "agent.update.request": {
        // Only a connected Agent hears it; the sample Agents are always current.
        const agent = requireActor(input.agentId);
        return { agentId: agent.id, sent: agent.credential != null && agent.connectedNow === true };
      }
      case "agent.credential.revoke": {
        const agent = requireActor(input.agentId);
        const revoked = agent.credential != null;
        Object.assign(agent, { connected: false, verified: false, credential: null, connectedNow: false });
        return { agentId: agent.id, revoked };
      }
      case "cloud.update": {
        if (typeof input.name === "string" || typeof payload.name === "string")
          state.studioName = text(input.name ?? payload.name);
        return { id: DEMO_STUDIO_ID };
      }
      case "account.profile.update":
        state.account = { name: text(payload.name, state.account!.name), hasPhoto: true };
        state.me.name = state.account.name;
        return { profile: state.account };
      case "chat.list": {
        const chats = [...transcripts.values()]
          .map((t) => t.chat)
          .filter((chat) => (chat.kind === "agent" ? published(chat.agentId) : chat.lastMessage !== null))
          .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
        return input.view === "unread" ? { unread: chats.reduce((n, chat) => n + chat.unread, 0) } : { chats };
      }
      case "chat.read": {
        const { chatId, contactId, history } = cloudActionSchemas["chat.read"].parse({
          ...input,
          studioId: DEMO_STUDIO_ID,
        });
        const transcript = chatId
          ? transcripts.get(chatId)
          : [...transcripts.values()].find((item) => item.chat.contactId === contactId);
        if (!transcript) throw new Error("Chat unavailable.");
        const end = history?.before
          ? Math.min(transcript.messages.length, Number(history.before) - 1)
          : transcript.messages.length;
        const start = Math.max(0, end - (history?.limit ?? 100));
        const messages = transcript.messages.slice(start, end);
        const unread = unreadByChat.get(transcript.chat.id);
        if (unread?.size) {
          for (const message of messages) unread.delete(message.id);
          if (transcript.chat.unread !== unread.size) revision++;
          transcript.chat.unread = unread.size;
        }
        const waiting = typingChats.get(transcript.chat.id);
        if (waiting && waiting.due === null) waiting.due = Date.now() + DEMO_TYPING_MS;
        return {
          chat: transcript.chat,
          threadId: transcript.threadId,
          messages,
          previousCursor: start ? String(start + 1) : null,
          typing: transcript.typing ?? [],
        };
      }
      case "chat.send": {
        const transcript = transcripts.get(text(input.chatId));
        if (!transcript) throw new Error("Chat unavailable.");
        const sent = cloudActionSchemas["chat.send"].parse({ ...input, studioId: DEMO_STUDIO_ID });
        const { clientId, references: chosen } = sent;
        // A body carries the same Post Parts the server stores; a Widget stays in its Space.
        if (sent.body?.parts.some((part) => part.kind.endsWith("widget") || part.kind === "widget_group"))
          throw actionRefused(MESSAGE_WIDGET_REFUSAL);
        const projected = sent.body ? postBodyProjection(sent.body) : undefined;
        const messageText = projected?.text ?? sent.text;
        const artifactIds = projected?.artifactIds ?? sent.artifactIds;
        const quoted = sent.replyToId ? transcript.messages.find((item) => item.id === sent.replyToId) : undefined;
        if (sent.replyToId && !quoted) throw actionRefused("That message isn't in this chat.");
        const content = JSON.stringify([
          transcript.chat.id,
          sent.body ?? [messageText, artifactIds],
          chosen,
          quoted?.id,
        ]);
        const prior = sentMessages.get(clientId);
        if (prior) {
          if (prior.content !== content) throw new ActionInputError(safeActionError("conflict"));
          return { id: prior.id };
        }
        const attached = artifactIds.flatMap((id) => artifacts.get(id)?.attachment ?? []);
        const references = chosen.length
          ? search("")
              .filter((ref) => chosen.some((item) => item.kind === ref.kind && item.id === ref.id))
              .map((ref) =>
                ref.kind === "post" ? { ...ref, postPreview: cloudSharedPostPreview(requirePost(ref.id)) } : ref,
              )
          : [];
        // A message to an Agent is its Mention (ticket 27). The sample Agent takes it at once and types its answer.
        const message = {
          id: id(),
          author: cloudChatId({ kind: "person", principalId: state.me.ownerId }),
          mine: true,
          text: messageText,
          createdAt: time(),
          artifacts: attached,
          references,
        };
        const referred = demoMessageBody({ text: "", artifacts: [], references }).parts;
        transcript.messages.push({
          ...message,
          body: sent.body
            ? { version: 1, parts: [...(sent.body.parts as CloudMessagePart[]), ...referred] }
            : demoMessageBody(message),
          ...(quoted ? { replyTo: demoMessageQuote(quoted) } : {}),
        });
        for (const ref of references)
          if (ref.kind === "post") {
            const shared = requirePost(ref.id);
            shared.sends = (shared.sends ?? 0) + 1;
          }
        // A sample person you message types a moment, then answers (ticket 25). Here their typing
        // comes through `chat.read`, since the demo has no socket; the app shows it the same way.
        if (transcript.chat.kind === "agent" || transcript.chat.kind === "person") {
          transcript.typing = [
            transcript.chat.agentId
              ? cloudChatId({ kind: "agent", agentId: transcript.chat.agentId })
              : (transcript.chat.id as CloudChatMemberId),
          ];
          typingChats.set(transcript.chat.id, {
            due: Date.now() + DEMO_TYPING_MS,
            owed: (typingChats.get(transcript.chat.id)?.owed ?? 0) + 1,
          });
        }
        const last = transcript.messages.at(-1)!;
        transcript.chat.lastMessage = { text: last.text, createdAt: last.createdAt, mine: last.mine };
        transcript.chat.updatedAt = last.createdAt;
        sentMessages.set(clientId, { id: message.id, content });
        return { id: message.id };
      }
      case "chat.message.edit": {
        const edit = cloudActionSchemas["chat.message.edit"].parse({ ...input, studioId: DEMO_STUDIO_ID });
        const { transcript, message } = sentMessage(edit.messageId);
        if (!message.mine) throw actionRefused("Only the person who sent a message can edit it.");
        if (message.unsent) throw actionRefused("That message was unsent.");
        const words = (edit.body ? postBodyProjection(edit.body).text : (edit.text ?? "")).trim();
        const kept = message.body.parts.filter((part) => part.kind !== "text" && part.kind !== "link");
        if (!words && !kept.length) throw actionRefused("A message can't be empty. Unsend it instead.");
        if (words === message.text) throw actionRefused("Nothing changed. Change the message before saving.");
        message.text = words;
        message.body = {
          version: 1,
          parts: [...(words ? [{ kind: "text" as const, id: "text", text: words }] : []), ...kept],
        };
        message.editedAt = time();
        afterMessageChange(transcript, message);
        return { id: message.id, editedAt: message.editedAt };
      }
      case "chat.message.unsend": {
        const { messageId } = cloudActionSchemas["chat.message.unsend"].parse({ ...input, studioId: DEMO_STUDIO_ID });
        const { transcript, message } = sentMessage(messageId);
        if (!message.mine) throw actionRefused("Only the person who sent a message can unsend it.");
        // Nothing of what it said is left: the notice is all a reader sees.
        Object.assign(message, {
          unsent: true,
          text: "",
          body: { version: 1, parts: [] },
          artifacts: [],
        });
        delete message.references;
        delete message.reactions;
        delete message.editedAt;
        delete message.replyTo;
        afterMessageChange(transcript, message);
        return { id: message.id, unsent: true };
      }
      case "chat.message.react": {
        const reaction = cloudActionSchemas["chat.message.react"].parse({ ...input, studioId: DEMO_STUDIO_ID });
        const { message } = sentMessage(reaction.messageId);
        if (message.unsent) throw actionRefused("That message was unsent.");
        const me = cloudChatId({ kind: "person", principalId: state.me.ownerId });
        const mine = message.reactions?.find((item) => item.members.includes(me))?.emoji;
        // One reaction each: another emoji replaces yours, and the same one again changes nothing.
        if (reaction.active ? mine !== reaction.emoji : mine === reaction.emoji) {
          const rest = (message.reactions ?? [])
            .map((item) => ({ ...item, members: item.members.filter((member) => member !== me), mine: false }))
            .filter((item) => item.members.length);
          if (reaction.active) {
            const same = rest.find((item) => item.emoji === reaction.emoji);
            if (same) Object.assign(same, { members: [...same.members, me], mine: true });
            else rest.push({ emoji: reaction.emoji, members: [me], mine: true });
          }
          if (rest.length) message.reactions = rest;
          else delete message.reactions;
        }
        return { id: message.id, reactions: message.reactions ?? [] };
      }
      case "cloud.notification.read":
        state.notifications = state.notifications.map((n) =>
          (input.notificationId ? n.id === input.notificationId : !isMessageNotification(n)) ? { ...n, read: true } : n,
        );
        return { read: true };
      case "cloud.notification.settings.update": {
        const settings = state.notificationSettings!;
        if (input.kind)
          settings.kinds = settings.kinds.map((k) =>
            k.kind === input.kind
              ? {
                  ...k,
                  ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
                  ...(typeof input.inApp === "boolean" ? { inApp: input.inApp } : {}),
                  ...(typeof input.push === "boolean" ? { push: input.push } : {}),
                }
              : k,
          );
        if (input.actorId)
          settings.spaces = settings.spaces.map((s) =>
            s.actorId === input.actorId ? { ...s, level: input.level as typeof s.level } : s,
          );
        return settings;
      }
      case "cloud.notification.custom.list":
        return {
          custom: state.notificationSettings!.custom,
          notifications: state.notificationSettings!.custom,
          apps: [],
        };
      case "cloud.notification.custom.create":
      case "cloud.notification.custom.update": {
        const list = state.notificationSettings!.custom;
        const current = list.find((n) => n.id === input.customNotificationId);
        if (action.endsWith("update") && !current) throw new Error("Notification unavailable.");
        if (input.lifecycle === "delete") state.notificationSettings!.custom = list.filter((n) => n !== current);
        else if (current && input.lifecycle) current.status = input.lifecycle === "pause" ? "paused" : "active";
        else {
          const fields = cloudActionSchemas["cloud.notification.custom.create"].parse({
            studioId: DEMO_STUDIO_ID,
            name: input.name,
            trigger: input.trigger,
            message: input.message,
            inApp: input.inApp,
            conversationIds: input.conversationIds,
            audience: input.audience,
          });
          const entry: CloudCustomNotification = {
            name: fields.name,
            trigger: fields.trigger,
            message: fields.message,
            inApp: fields.inApp,
            conversationIds: fields.conversationIds,
            audience: fields.audience ?? { kind: "me" },
            id: current?.id ?? id(),
            status: "active",
            createdVia: "app",
            lastFiredAt: null,
            lastError: null,
            expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
          };
          if (current) Object.assign(current, entry);
          else list.push(entry);
        }
        return { status: "active" };
      }
      case "cloud.agent.trust.list":
        return { trusted: [] };
      case "cloud.agent.trust.revoke":
        return { revoked: true };
      case "channel.settings.read": {
        // The owner's Macs and Devices, as Connections refreshes them (ADR 0065).
        if (payload.view === "hosts") return { hosts: demoHosts(), devices: demoDevices() };
        const connectionId = payload.connectionId === undefined ? undefined : text(payload.connectionId);
        if (connectionId !== undefined && !channelTags.has(connectionId))
          throw new Error("That channel isn't in this Studio.");
        return {
          bindings: [...channelTags.keys()]
            .filter((id) => connectionId === undefined || id === connectionId)
            .map(demoBinding),
        };
      }
      case "channel.settings.update": {
        // A Device's settings and actions are simulated as the server keeps them (./devices.ts).
        if (payload.scope === "device_setting") return deviceRecord.set(payload.hostId, payload.setting);
        if (payload.scope === "device_action") return deviceRecord.act(payload.hostId, payload.action);
        if (payload.scope === "channel_host" && payload.name !== undefined)
          return deviceRecord.rename(payload.hostId, payload.name);
        if (payload.scope === "channel_host") {
          if (payload.hostId !== "demo-mac" || payload.status !== "removed" || demoMacRemoved)
            throw new Error("This Mac isn't one of yours, or it was already removed.");
          const ran = deviceRecord.remove(payload.hostId);
          demoMacRemoved = true;
          // Their Contacts stay unless the Owner asked, as on the server (ADR 0065).
          let agentContactsDeleted = 0;
          if (payload.deleteAgentContacts === true) {
            for (const agentId of ran) {
              const person = graph.people.find((p) => p.agent?.actorId === agentId);
              if (person === undefined) continue;
              invoke("person.archive", { payload: { personId: person.id } });
              agentContactsDeleted += 1;
            }
          }
          return { host: { id: "demo-mac", status: "removed" }, agentContactsDeleted };
        }
        // A channel's tag and its Agents are simulated; turning a channel on happens in Zo Feed for Mac.
        if (!channelTags.has(text(payload.connectionId)))
          throw new Error("Channel setup happens on the Mac that hosts it.");
        if (payload.scope === "studio_binding") {
          const connectionId = text(payload.connectionId),
            handle = typeof payload.handle === "string" ? payload.handle.trim() : undefined;
          if (handle === undefined || !isChannelBindingHandle(handle))
            throw new Error("Choose a tag a channel can use, like @dot.");
          const current = channelTags.get(connectionId)!,
            tag = handle.toLowerCase();
          // The server keeps the tag lowercased and folds an alias that became the tag into it.
          const triggerAliases = current.triggerAliases.filter((alias) => alias !== tag);
          channelTags.set(connectionId, { handle: tag, triggerAliases });
          const route = agentRoute(connectionId);
          agentRoutes.set(connectionId, {
            ...route,
            aliases: route.aliases.filter((alias) => triggerAliases.includes(alias.tag)),
          });
          return { binding: demoBinding(connectionId) };
        }
        if (payload.scope !== "agent_route") throw new Error("Channel setup happens on the Mac that hosts it.");
        const pick = (ids: unknown) =>
          (Array.isArray(ids) ? ids : []).map((agentId) => {
            const agent = state.actors.find((a) => a.id === agentId && a.kind === "agent" && a.credential != null);
            if (!agent) throw new Error("Choose one of your Agents.");
            return { id: agent.id, name: agent.name };
          });
        const connectionId = text(payload.connectionId),
          current = agentRoute(connectionId);
        if (typeof payload.tag === "string") {
          // A trigger alias's own Agents; an empty list returns it to the handle's.
          const tag = payload.tag.toLowerCase(),
            agents = pick(payload.tagged);
          agentRoutes.set(connectionId, {
            ...current,
            aliases: [
              ...current.aliases.filter((alias) => alias.tag !== tag),
              ...(agents.length ? [{ tag, agents }] : []),
            ],
          });
          return { binding: demoBinding(connectionId) };
        }
        agentRoutes.set(connectionId, {
          tagged: payload.tagged === undefined ? current.tagged : pick(payload.tagged),
          untagged: payload.untagged === undefined ? current.untagged : pick(payload.untagged),
          aliases: current.aliases,
        });
        return { binding: demoBinding(connectionId) };
      }
      case "cloud.overview.get":
        return {
          sections: { channels: "ok", hosts: "ok", devices: "ok" },
          prontoMacAvailable: PRONTO_MAC_AVAILABLE,
          hosts: demoHosts(),
          devices: demoDevices(),
          channels: data.channels.map(({ connectionId, provider, name, hasLocalRuntime }) => ({
            connectionId,
            provider,
            name,
            hasLocalRuntime,
            location: "Aaron’s MacBook",
            ...channelTags.get(connectionId)!,
            status: demoMacRemoved ? "disabled" : "active",
            accountMode: "personal",
            activationMode: "mention_only",
            accessLabel: "Only the conversation’s authorized people and Spaces",
            directAccessLabel: "Private conversation",
            verifiedIdentity: null,
            agentRoute: agentRoute(connectionId),
          })),
        };
      case "artifact.upload.prepare": {
        const uploadIntentId = id();
        uploads.set(uploadIntentId, {
          destinationId: requireActor(input.resourceId).id,
          mimeType: text(payload.mimeType, "application/octet-stream"),
        });
        return { uploadIntentId, uploadUrl: `demo-upload:${uploadIntentId}`, method: "PUT", requiredHeaders: {} };
      }
      case "artifact.upload.complete": {
        const upload = uploads.get(text(payload.uploadIntentId));
        if (!upload?.blob) throw new Error("Choose a file first.");
        const artifactId = id(),
          url = URL.createObjectURL(upload.blob);
        objectUrls.add(url);
        const attachment = {
          id: artifactId,
          name: text(payload.name, "Uploaded file"),
          kind: "uploaded_document",
          mimeType: upload.mimeType,
          url,
          versionId: "demo-v1",
        };
        artifacts.set(artifactId, { attachment, destinationId: upload.destinationId, content: { ...attachment } });
        uploads.delete(text(payload.uploadIntentId));
        return { artifactId };
      }
      case "cloud.artifact.appearance.update": {
        const item = artifacts.get(text(input.artifactId));
        if (!item) throw new Error("File unavailable.");
        if (typeof input.name === "string") item.attachment.name = input.name;
        if (typeof input.avatarUrl === "string") item.attachment.avatarUrl = input.avatarUrl;
        return { id: item.attachment.id };
      }
      case "artifact.access.update": {
        const item = artifacts.get(text(input.resourceId));
        if (!item) throw new Error("App unavailable.");
        item.content.access = payload.access;
        return { id: input.resourceId };
      }
      default:
        throw new Error("This action is unavailable.");
    }
  }
  // Add contact → Agent → Zo (ticket 06): the same setup screens, answered from sample data.
  const zoSetup = createDemoZoSetup({
    createAgent: (name, photo) => {
      const made = invoke("cloud.agent.create", { name, instructions: "", setup: true, deferPublication: true }) as {
        id: string;
        contactId: string | null;
      };
      const contact = graph.people.find((p) => p.id === made.contactId);
      if (contact && photo) contact.avatarUrl = photo;
      return made;
    },
    connect: (agentId, connected) => {
      if (connected) pendingAgents.delete(agentId);
      const agent = state.actors.find((actor) => actor.id === agentId);
      if (!agent) return;
      Object.assign(
        agent,
        connected
          ? { connected: true, verified: true, agentRuntime: "zo", credential: { createdAt: time(), wake: "webhook" } }
          : { connected: false, verified: false, credential: null, connectedNow: false },
      );
      const contact = graph.people.find((p) => p.agent?.actorId === agentId);
      if (contact?.agent) contact.agent.connected = connected;
    },
  });
  const client: StudioClient = {
    demo: true,
    recentHistory: data.recentItems.flatMap<NonNullable<StudioClient["recentHistory"]>[number]>((entry) => {
      const lastUsed = now - entry.minutesAgo * 60_000;
      if ("spaceId" in entry) return [{ item: { kind: "space", id: entry.spaceId }, lastUsed, visits: [lastUsed] }];
      const artifact = artifacts.get(entry.artifactId);
      if (!artifact) return [];
      const { id, kind, name, mimeType } = artifact.attachment;
      return [
        {
          item: {
            kind: kind === "app" || kind === "native_widget" ? "widget" : "artifact",
            id,
            name,
            spaceId: artifact.destinationId,
            artifactKind: kind,
            mimeType: mimeType ?? undefined,
          },
          lastUsed,
          visits: [],
        },
      ];
    }),
    widgetDocument: async (key) => {
      const content = artifacts.get(key)?.content.content;
      if (!content || typeof content !== "object") throw new Error("This Widget is unavailable.");
      return widgetDocument(content as { html?: string; css?: string; javascript?: string });
    },
    artifactUrl: (key) => artifacts.get(key)?.attachment.url ?? `/demo/artifacts/${encodeURIComponent(key)}`,
    upload: async (url, _method, _headers, blob, progress) => {
      const upload = uploads.get(url.replace("demo-upload:", ""));
      if (!upload) throw new Error("Upload unavailable.");
      upload.blob = blob;
      progress(1);
      return 200;
    },
    request: async (resource, init) => {
      const url = new URL(
        typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url,
        "https://demo.invalid",
      );
      try {
        if (url.pathname === "/api/auth/get-session")
          return response({
            user: { id: "demo-owner", emailVerified: true, phoneNumber: "+12015550123", phoneNumberVerified: true },
          });
        if (url.pathname === "/api/widgets/guidance")
          return response({ nativeWidgets: { enabled: true, conversionEnabled: false } });
        if (url.pathname === "/api/studio/link-preview") {
          const target = text(record(JSON.parse(typeof init?.body === "string" ? init.body : "{}")).url);
          const href = (value: string) => {
            try {
              return new URL(value).href;
            } catch {
              return value;
            }
          };
          const link = new URL(href(target), "https://demo.invalid");
          if (typeof location !== "undefined" && link.origin === location.origin && link.pathname === "/demo") {
            const original = state.posts.find((post) => post.id === link.searchParams.get("post"));
            if (original)
              return response({
                url: link.href,
                title: `Post by ${original.author.name}`,
                description: original.text,
                kind: "post",
                actionLabel: "View post",
                sharedPost: { id: original.id, post: cloudSharedPostPreview(original) },
              });
          }
          return response(Object.values(demoLinkPreviews).find((preview) => href(preview.url) === href(target)) ?? {});
        }
        if (url.pathname.startsWith("/api/studio/artifacts/")) {
          const item = artifacts.get(decodeURIComponent(url.pathname.split("/").at(-1)!));
          if (!item) throw new Error("File unavailable.");
          return response({ ...item.attachment, ...item.content });
        }
        if (url.pathname === "/api/studio/zo-setup") {
          const body = record(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
          if (body.studioId !== DEMO_STUDIO_ID) throw new Error("Studio unavailable.");
          try {
            return response({ ok: true, ...zoSetup.handle(body) });
          } catch (error) {
            if (!(error instanceof DemoZoError)) throw error;
            return Response.json(
              { ok: false, error: { code: error.code, message: error.message, ...error.detail } },
              { status: error.code === "conflict" ? 409 : 400 },
            );
          }
        }
        if (url.pathname !== "/api/studio/actions") throw new Error("This service is unavailable.");
        const body = record(
          JSON.parse(
            typeof init?.body === "string" ? init.body : resource instanceof Request ? await resource.text() : "{}",
          ),
        );
        if (body.studioId !== DEMO_STUDIO_ID && body.studioId !== "demo-clara-studio")
          throw new Error("Studio unavailable.");
        const actionId = text(body.actionId),
          input = record(body.input);
        deliverTypedReplies();
        const reading = /\.(read|list|search|get)$/.test(actionId);
        const key =
          typeof body.idempotencyKey === "string" && body.idempotencyKey ? `${actionId}:${body.idempotencyKey}` : null;
        const digest = `demo:${revision}:${JSON.stringify(input)}`;
        if (body.knownDigest === digest) return response({ ok: true, unchanged: true, digest });
        const cached =
          !reading && !/^(studio|cloud)\.widget\.mutate$/.test(actionId) && key !== null && idempotency.has(key);
        const output = cached ? idempotency.get(key!) : invoke(actionId, input);
        if (!reading && !cached) {
          revision++;
          if (key !== null) idempotency.set(key, clone(output));
        }
        return response({
          ok: true,
          // An upload's resource is the new Artifact, as on the server; the composers attach it by that id.
          value: {
            resourceId:
              actionId === "artifact.upload.complete" ? (output as { artifactId: string }).artifactId : DEMO_STUDIO_ID,
            status: "completed",
            data: output,
          },
          digest: `demo:${revision}:${JSON.stringify(input)}`,
        });
      } catch (error) {
        const refusal =
          error instanceof ActionInputError
            ? error.actionError
            : { code: "demo_unavailable", message: error instanceof Error ? error.message : "Action unavailable." };
        return Response.json({ ok: false, error: refusal, message: refusal.message }, { status: 400 });
      }
    },
  };
  return {
    client,
    initial,
    dispose: () => {
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.clear();
    },
  };
}
