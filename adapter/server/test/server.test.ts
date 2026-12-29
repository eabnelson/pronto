import { beforeAll, describe, expect, test } from "bun:test";
import type { CloudPost } from "@zo-feed/contracts";
import { answer, handleMcpRequest, type Caller, type FeedState, type Server } from "../src/index";
import { outcomeFrom, zoAgents } from "../src/agents";
import { summaryOf, type AnswerRow, type WidgetRow } from "../src/widgets";
import { nativeWidgetDefinitionSchema } from "@zo-feed/contracts";
import {
  localAgents,
  localDirectory,
  localFiles,
  localGroups,
  localTags,
  LOCAL_WORKSPACE_ID,
  SAMPLE_WORKSPACE,
  type LocalFiles,
} from "../src/local";
import { testDb, testWorkspace as createLocalServer } from "./workspace";
import { createServer } from "../src/core";
import { migrate } from "../src/db";
import { MIGRATION_TABLE, MIGRATIONS } from "../src/schema";
import { catchUp, copyFeed, filesToMove, moveFiles, stillToMove, untouchedSinceCopy } from "../src/move";

const alex: Caller = { kind: "person", id: "usr_alex" };
const sam: Caller = { kind: "person", id: "usr_sam" };
const jo: Caller = { kind: "person", id: "usr_jo" };
const scout: Caller = { kind: "agent", id: "agt_scout" };
/** Everyone but the owner made an Editor of every Space, for tests that are not about who is where. */
const EVERYONE = { editors: ["usr_sam", "usr_jo", "agt_scout", "agt_ledger"] };

let server: Server;
const call = <T>(caller: Caller, actionId: string, input: Record<string, unknown> = {}) =>
  server.handle(caller, actionId, input) as Promise<T>;
const post = (caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
  call<{ id: string }>(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra });
const refusal = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return (
      (error as { actionError?: { code: string; message: string } }).actionError ?? {
        code: "threw",
        message: String(error),
      }
    );
  }
  return { code: "none", message: "" };
};

beforeAll(async () => {
  ({ server } = await createLocalServer({ everywhere: EVERYONE }));
});

describe("the feed", () => {
  test("a first read makes Home and lists the workspace", async () => {
    const state = await call<FeedState>(alex, "cloud.bootstrap");
    expect(state.studioId).toBe(LOCAL_WORKSPACE_ID);
    expect(state.isOwner).toBe(true);
    expect(state.me.name).toBe("Alex Rivera");
    expect(state.actors.find((actor) => actor.id === state.homeId)?.name).toBe("Home");
    expect(
      state.actors
        .filter((actor) => actor.kind === "person")
        .map((actor) => actor.handle)
        .sort(),
    ).toEqual(["alex_rivera", "jo_lindqvist", "sam_okafor"]);
    expect(state.agents?.map((agent) => agent.name).sort()).toEqual(["Ledger", "Scout"]);
    expect(state.posts).toEqual([]);
  });

  test("Contacts are the workspace's people; agents come with the feed state", async () => {
    type Graph = { graph: { people: { id: string; kind: string; owner: boolean; tag: string | null }[] } };
    const { graph } = await call<Graph>(sam, "person.list", { includeAgents: true });
    expect(graph.people.map((person) => person.id).sort()).toEqual(["usr_alex", "usr_jo", "usr_sam"]);
    expect(graph.people.find((person) => person.id === "usr_alex")).toMatchObject({ owner: true, kind: "person" });
    const state = await call<FeedState>(sam, "cloud.bootstrap");
    expect(state.agents?.map((agent) => agent.id).sort()).toEqual(["agt_ledger", "agt_scout"]);
    const read = await call<{ person: { name: string } }>(sam, "person.read", { payload: { personId: "agt_scout" } });
    expect(read.person.name).toBe("Scout");
    expect((await refusal(call(sam, "person.read", { payload: { personId: "usr_nobody" } }))).code).toBe("not_found");
  });

  test("post, reply, like, edit and delete", async () => {
    const first = await post(alex, "Hello @sam_okafor, see #launch notes");
    const reply = await post(sam, "On it", { parentId: first.id });
    await call(sam, "cloud.post.react", { postId: first.id, kind: "like", active: true });
    await call(sam, "cloud.post.react", { postId: first.id, kind: "like", active: true });
    const state = await call<FeedState>(sam, "cloud.state.read", { mode: "latest" });
    const root = state.posts.find((p) => p.id === first.id)!;
    expect(root.likes).toBe(1);
    expect(root.liked).toBe(true);
    expect(root.replies).toBe(1);
    expect(root.tags).toEqual([{ handle: "sam_okafor", id: "usr_sam", kind: "person", name: "Sam Okafor" }]);
    expect(root.destination.name).toBe("Home");
    expect(root.can).toEqual({ edit: false, delete: false, move: false });
    expect(state.posts.find((p) => p.id === reply.id)?.parentId).toBe(first.id);

    const likes = await call<{ actors: { name: string }[] }>(alex, "cloud.post.likes.read", { postId: first.id });
    expect(likes.actors.map((actor) => actor.name)).toEqual(["Sam Okafor"]);

    const thread = await call<{ root: CloudPost; replies: CloudPost[] }>(alex, "cloud.post.thread.read", {
      postId: reply.id,
    });
    expect(thread.root.id).toBe(first.id);
    expect(thread.replies.map((p) => p.id)).toEqual([reply.id]);

    const nested = await post(alex, "Thanks", { parentId: reply.id });
    const conversation = await call<{ root: CloudPost; replies: CloudPost[] }>(sam, "cloud.post.thread.read", {
      postId: first.id,
      conversation: true,
    });
    expect(conversation.root.replies).toBe(2);
    expect(conversation.replies.map((p) => p.id)).toEqual([reply.id, nested.id]);
    expect(conversation.replies[0]?.replies).toBe(1);

    expect(
      (await refusal(call(sam, "cloud.post.update", { postId: first.id, revision: 1, text: "Mine now" }))).code,
    ).toBe("invalid_input");
    expect(
      (await refusal(call(alex, "cloud.post.update", { postId: first.id, revision: 7, text: "Stale" }))).code,
    ).toBe("revision_conflict");
    await call(alex, "cloud.post.update", { postId: first.id, revision: 1, text: "Hello again #launch #notes" });
    const edited = await call<CloudPost>(alex, "cloud.post.read", { postId: first.id });
    expect(edited.text).toBe("Hello again #launch #notes");
    expect(edited.revision).toBe(2);
    // #launch is one of the workspace's tags. #notes is not, so it is only a word.
    expect(edited.workspaceTags).toEqual([{ id: "tag_launch", name: "launch", token: "launch" }]);

    await call(alex, "cloud.post.delete", { postId: first.id });
    const after = await call<FeedState>(alex, "cloud.state.read", { mode: "latest" });
    expect(after.posts).toEqual([]);
  });

  test("imported activity follows the contributor's profile without transferring edit rights", async () => {
    const { server: local, db } = await createLocalServer({ everywhere: EVERYONE });
    const { id } = (await local.handle(alex, "cloud.post.create", { text: "Published launch notes" })) as { id: string };
    const via = { kind: "zo_activity", label: "Zo activity", activity: { sourceId: sam.id, revision: 1 } };
    await db.run([{ sql: "update post set via = $1::jsonb where id = $2", params: [JSON.stringify(via), id] }]);
    const profile = async (scopeId: string) =>
      ((await local.handle(sam, "cloud.state.read", { scopeId })) as FeedState).posts;
    const [imported] = await profile(sam.id);
    expect(imported?.via).toEqual(via);
    expect(imported?.author.id).toBe(alex.id);
    expect(imported?.can?.edit).toBe(false);
    expect(await profile(alex.id)).toHaveLength(0);
    await local.handle(alex, "cloud.post.update", { postId: id, revision: 1, text: "Revised notes" });
    expect(await profile(sam.id)).toHaveLength(0);
    const [edited] = await profile(alex.id);
    expect(edited?.via).toBeNull();
    expect(edited?.editedAt).toBeTruthy();
  });

  test("a full conversation includes replies beyond the default thread window", async () => {
    const { server: local, db } = await createLocalServer();
    const { id } = (await local.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Project discussion",
    })) as { id: string };
    await db.run([{
      sql: `insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text)
            select gen_random_uuid()::text, 'home', $1, 'person', $2, $2, 'Reply ' || i
            from generate_series(1, 505) i`,
      params: [alex.id, id],
    }]);
    const thread = (await local.handle(alex, "cloud.post.thread.read", {
      postId: id,
      conversation: true,
    })) as { root: CloudPost; replies: CloudPost[] };
    expect(thread.root.replies).toBe(505);
    expect(thread.replies).toHaveLength(505);
    const roots = (await local.handle(alex, "cloud.state.read", { postFilter: "posts" })) as FeedState;
    expect(roots.spaceActivity?.home).toBe(Date.parse(thread.replies.at(-1)!.createdAt));
  });

  test("search finds Posts by their text, taken as written", async () => {
    const made = await post(alex, "Quarterly numbers are 100% in_progress");
    const search = async (query: string, kinds?: string[]) =>
      (
        await call<{ kind: string; id: string; label: string }[]>(alex, "cloud.reference.search", {
          query,
          ...(kinds ? { kinds } : {}),
        })
      ).filter((found) => found.kind === "post");
    expect((await search("QUARTERLY numbers")).map((found) => found.id)).toEqual([made.id]);
    expect((await search("100%"))[0]?.label).toBe("Quarterly numbers are 100% in_progress");
    // `%` and `_` are not wildcards.
    expect(await search("1%0")).toEqual([]);
    expect(await search("in.progress")).toEqual([]);
    expect(await search("inXprogress")).toEqual([]);
    expect((await search("in_progress")).map((found) => found.id)).toEqual([made.id]);
    // Asking only for Spaces or profiles leaves Posts out, and an empty search lists none.
    expect(await search("quarterly", ["space", "profile"])).toEqual([]);
    expect(await search("")).toEqual([]);
    await call(alex, "cloud.post.delete", { postId: made.id });
  });

  test("a repeated create with the same key posts once", async () => {
    const clientId = crypto.randomUUID();
    const one = await call<{ id: string }>(alex, "cloud.post.create", { clientId, text: "Once" });
    const two = await call<{ id: string }>(alex, "cloud.post.create", { clientId, text: "Once" });
    expect(two.id).toBe(one.id);
    await call(alex, "cloud.post.delete", { postId: one.id });
  });

  test("pages newest first with a cursor", async () => {
    const ids: string[] = [];
    for (let n = 0; n < 5; n++) ids.push((await post(alex, `Page ${n}`)).id);
    const page1 = await call<FeedState>(alex, "cloud.state.read", { mode: "latest", limit: 2 });
    expect(page1.posts.map((p) => p.id)).toEqual([ids[4]!, ids[3]!]);
    const page2 = await call<FeedState>(alex, "cloud.state.read", {
      mode: "latest",
      limit: 2,
      before: page1.nextCursor,
    });
    expect(page2.posts.map((p) => p.id)).toEqual([ids[2]!, ids[1]!]);
    const page3 = await call<FeedState>(alex, "cloud.state.read", {
      mode: "latest",
      limit: 2,
      before: page2.nextCursor,
    });
    expect(page3.posts.map((p) => p.id)).toEqual([ids[0]!]);
    expect(page3.nextCursor).toBeNull();
    for (const id of ids) await call(alex, "cloud.post.delete", { postId: id });
  });

  test("an agent posts as itself", async () => {
    const made = await post(scout, "Report is ready");
    const read = await call<CloudPost>(alex, "cloud.post.read", { postId: made.id });
    expect(read.author.kind).toBe("agent");
    expect(read.author.name).toBe("Scout");
    await call(alex, "cloud.post.delete", { postId: made.id });
  });

  test("a person's own Zo agent acts as them", async () => {
    const made = await post({ kind: "agent", id: "agt_jo_own" }, "Posted from my agent");
    const read = await call<CloudPost>(alex, "cloud.post.read", { postId: made.id });
    expect(read.author.id).toBe("usr_jo");
    expect(read.via?.label).toBe("Jo Lindqvist's Zo agent");
    await call(jo, "cloud.post.delete", { postId: made.id });
  });

  test("someone outside the workspace is refused", async () => {
    expect((await refusal(call({ kind: "person", id: "usr_stranger" }, "cloud.bootstrap"))).code).toBe("not_found");
  });
});

describe("Spaces", () => {
  test("an owner puts a person or an agent in every Space, as a Viewer or an Editor", async () => {
    const { server: s } = await createLocalServer();
    const call = <T>(caller: Caller, actionId: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, actionId, input) as Promise<T>;
    const post = (caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
      call<{ id: string }>(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra });
    const ledger: Caller = { kind: "agent", id: "agt_ledger" };
    const everywhere = (caller: Caller, actorId: string, role: string | null) =>
      call(caller, "cloud.access.everywhere.set", { actorId, role });
    const space = await call<{ id: string }>(sam, "cloud.space.create", { name: "Design Review", avatarUrl: null });
    const seen = async (caller: Caller) =>
      (await call<FeedState>(caller, "cloud.state.read", { mode: "latest" })).actors.find((a) => a.id === space.id);
    // Nobody is in a Space until they are put there: only its maker and the owner so far.
    expect(await seen(jo)).toBeUndefined();
    expect((await refusal(post(jo, "Nowhere to post"))).message).toContain("haven't been added to a Space");
    // Only an owner hands out every Space, and an owner needs no handing.
    expect((await refusal(everywhere(sam, "usr_jo", "editor"))).message).toContain("Only a Cloud owner");
    expect((await refusal(everywhere(alex, "usr_alex", "editor"))).message).toContain("already edits every Space");
    await everywhere(alex, "usr_jo", "editor");
    await everywhere(alex, "agt_ledger", "viewer");

    const actor = (await seen(jo))!;
    expect(actor.handle).toBe("design_review");
    expect(actor.canPost).toBe(true);
    // Its maker, the owner and Jo edit; Ledger looks.
    expect(actor.audience).toEqual({ viewers: 1, editors: 3 });
    expect((await seen(ledger))?.canPost).toBe(false);
    expect((await refusal(post(ledger, "Not mine to post", { destinationId: space.id }))).code).toBe("invalid_input");
    expect(await seen(scout)).toBeUndefined();
    type Places = { everywhere: string | null; spaces: { spaceId: string; role: string | null; mayChange: boolean }[] };
    const places = await call<Places>(alex, "cloud.access.read", { actorId: "usr_jo" });
    expect(places.everywhere).toBe("editor");
    expect(places.spaces.map((row) => [row.spaceId, row.role])).toEqual([
      ["home", "editor"],
      [space.id, "editor"],
    ]);

    const made = await post(jo, "First in Design", { destinationId: space.id });
    const scoped = await call<FeedState>(alex, "cloud.state.read", { mode: "latest", scopeId: space.id });
    expect(scoped.posts.map((p) => p.id)).toEqual([made.id]);
    expect(scoped.spaceActivity?.[space.id]).toBe(Date.parse(scoped.posts[0]!.createdAt));
    const otherScope = await call<FeedState>(alex, "cloud.state.read", { scopeId: "home" });
    expect(otherScope.spaceActivity?.[space.id]).toBe(scoped.spaceActivity?.[space.id]);
    expect((await call<FeedState>(scout, "cloud.state.read", {})).spaceActivity).not.toHaveProperty(space.id);
    const byAuthor = await call<FeedState>(alex, "cloud.state.read", { mode: "latest", scopeId: "usr_jo" });
    expect(byAuthor.posts.map((p) => p.id)).toEqual([made.id]);

    // Being an Editor is not managing: only its maker or an owner changes a Space.
    expect(
      (
        await refusal(
          call(jo, "cloud.space.update", { actorId: space.id, name: "Mine", avatarUrl: null, visibility: "private" }),
        )
      ).code,
    ).toBe("invalid_input");
    // As the Space editor sends it: no visibility, because nothing here is public.
    await call(sam, "cloud.space.update", { actorId: space.id, name: "Design", description: "Design work" });

    // The composer asks where a Post goes: the chosen Space, else a Space the text tags, else Home.
    type Placed = { destinationId: string; unseen: unknown[] };
    expect(await call<Placed>(jo, "cloud.post.place", { text: "Plain words" })).toEqual({
      destinationId: "home",
      unseen: [],
    });
    expect((await call<Placed>(jo, "cloud.post.place", { text: "For @design_review today" })).destinationId).toBe(
      space.id,
    );
    expect((await call<Placed>(jo, "cloud.post.place", { text: "x", destinationId: space.id })).destinationId).toBe(
      space.id,
    );
    expect((await refusal(call(jo, "cloud.post.place", { text: "x", destinationId: "nowhere" }))).code).toBe(
      "invalid_input",
    );
    // Sam is in one Space only, so that is where their Posts go.
    expect((await call<Placed>(sam, "cloud.post.place", { text: "Plain words" })).destinationId).toBe(space.id);
    expect((await call<FeedState>(sam, "cloud.bootstrap")).homeId).toBe(space.id);
    expect(await call<{ suggested: boolean }>(jo, "cloud.post.suggest_space", { text: "Design notes" })).toMatchObject({
      suggested: false,
    });

    // Taking it back takes Jo out of every Space they were not also added to.
    await everywhere(alex, "usr_jo", null);
    expect(await seen(jo)).toBeUndefined();
    expect((await refusal(call(alex, "cloud.space.delete", { actorId: "home" }))).code).toBe("invalid_input");
    const gone = await call<{ posts: number }>(alex, "cloud.space.delete", { actorId: space.id });
    expect(gone.posts).toBe(1);
  });

  test("a legacy Space imports its Zo roles before serving posts or search results", async () => {
    // Older installations kept both group ids on the Space.
    const fresh = await createLocalServer({
      directory: localDirectory(SAMPLE_WORKSPACE, { grp_editors: ["usr_sam"], grp_viewers: ["usr_jo"] }),
    });
    await fresh.db.run([
      {
        sql: `insert into space (id, name, handle, editors_group_id, viewers_group_id, created_by)
              values ('spc_private', 'Board', 'board', 'grp_editors', 'grp_viewers', 'usr_alex')`,
      },
    ]);
    const s = fresh.server;
    const made = (await s.handle(sam, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Board only",
      destinationId: "spc_private",
    })) as { id: string };
    const viewer = (await s.handle(jo, "cloud.state.read", { mode: "latest" })) as FeedState;
    expect(viewer.posts.map((p) => p.id)).toEqual([made.id]);
    expect(viewer.actors.find((actor) => actor.id === "spc_private")?.canPost).toBe(false);
    expect(
      (
        await refusal(
          s.handle(jo, "cloud.post.create", {
            clientId: crypto.randomUUID(),
            text: "No",
            destinationId: "spc_private",
          }),
        )
      ).code,
    ).toBe("invalid_input");
    // A Viewer likes what they can read.
    await s.handle(jo, "cloud.post.react", { postId: made.id, kind: "like", active: true });
    const liked = (await s.handle(jo, "cloud.state.read", { mode: "latest" })) as FeedState;
    expect(liked.posts[0]).toMatchObject({ liked: true, likes: 1 });
    await s.handle(jo, "cloud.post.react", { postId: made.id, kind: "like", active: false });
    expect(
      (await refusal(s.handle(scout, "cloud.post.react", { postId: made.id, kind: "like", active: true }))).code,
    ).toBe("not_found");
    // Search finds a Post only for someone who can see its Space.
    const find = async (caller: Caller) =>
      ((await s.handle(caller, "cloud.reference.search", { query: "board only" })) as { kind: string; id: string }[])
        .filter((found) => found.kind === "post")
        .map((found) => found.id);
    expect(await find(jo)).toEqual([made.id]);
    expect(await find(scout)).toEqual([]);
    const outsider = (await s.handle(scout, "cloud.state.read", { mode: "latest" })) as FeedState;
    expect(outsider.posts).toEqual([]);
    expect(outsider.actors.some((actor) => actor.id === "spc_private")).toBe(false);
    expect((await refusal(s.handle(scout, "cloud.post.read", { postId: made.id }))).code).toBe("not_found");
  });
});

describe("sharing a Space", () => {
  type Access = {
    graph: { people: { id: string }[]; relationships: { personId: string; role: string; inheritedFrom: string[] }[] };
  };

  test("a maker can share a Space without creating Zo groups", async () => {
    const groups = localGroups();
    const fresh = await createLocalServer({ directory: localDirectory(SAMPLE_WORKSPACE, groups.groups), groups });
    const s = fresh.server;
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    const sees = async (caller: Caller, id: string) =>
      (await ask<FeedState>(caller, "cloud.state.read", { mode: "latest" })).actors.find((actor) => actor.id === id);

    const { id } = await ask<{ id: string }>(sam, "cloud.space.create", { name: "Board" });
    expect(Object.keys(groups.groups)).toHaveLength(0);
    // Its Editors so far: its maker, and the workspace owner.
    expect(await sees(sam, id)).toMatchObject({ canPost: true, audience: { viewers: 0, editors: 2 } });
    expect(await sees(jo, id)).toBeUndefined();
    // A workspace owner sees every Space, as they do everything else in Zo.
    expect((await sees(alex, id))?.canPost).toBe(true);

    // A tag's name is not private: one used only here is still offered to everyone making a Topic,
    // and the Topic shows each person only the Posts they can see.
    const tagged = await ask<{ id: string }>(sam, "cloud.post.create", { text: "#research", destinationId: id });
    const offered = async (caller: Caller) =>
      (await ask<{ tags: { name: string; posts: number }[] }>(caller, "cloud.tag.list")).tags.find(
        (tag) => tag.name === "research",
      );
    expect(await offered(sam)).toMatchObject({ posts: 1 });
    expect(await offered(jo)).toMatchObject({ posts: 1 });
    const topic = await ask<{ id: string }>(jo, "cloud.topic.save", { name: "Board", tags: ["research"] });
    expect((await ask<FeedState>(jo, "cloud.state.read", { mode: "latest", topic: topic.id })).posts).toEqual([]);
    await ask(jo, "cloud.topic.delete", { topicId: topic.id });
    await ask(sam, "cloud.post.delete", { postId: tagged.id });

    // Only its maker or a workspace owner shares it.
    const share = (caller: Caller, personId: string, role: string) =>
      ask(caller, "person.access.set", { payload: { personId, rootSpaceId: id, role } });
    expect((await refusal(share(jo, "usr_jo", "viewer"))).code).toBe("not_found");
    await share(sam, "usr_jo", "viewer");
    expect(await sees(jo, id)).toMatchObject({ canPost: false, audience: { viewers: 1, editors: 2 } });
    await share(sam, "usr_jo", "collaborator");
    expect((await sees(jo, id))?.canPost).toBe(true);
    expect(
      await fresh.db.run([
        {
          sql: "select json_agg(role)::text as data from space_access where space_id=$1 and actor_id='usr_jo'",
          params: [id],
        },
      ]),
    ).toEqual([["editor"]]);
    // An agent is shared with like a person.
    await share(sam, "agt_scout", "viewer");
    expect(await sees(scout, id)).toMatchObject({ canPost: false });

    const access = await ask<Access>(sam, "cloud.space.access.read", { actorId: id });
    // The owner is listed too, as there for being an owner rather than by this Space's own list.
    expect(
      access.graph.relationships.map((row) => `${row.personId}:${row.role}:${row.inheritedFrom.join()}`).sort(),
    ).toEqual([
      "agt_scout:viewer:",
      "usr_alex:collaborator:owner",
      "usr_jo:collaborator:",
      "usr_sam:collaborator:maker",
    ]);
    expect(access.graph.people.map((person) => person.id)).toContain("agt_ledger");
    expect((await refusal(share(sam, "usr_sam", "viewer"))).message).toContain("made this Space");

    await ask(sam, "person.access.revoke", { payload: { personId: "usr_jo", rootSpaceId: id } });
    expect(await sees(jo, id)).toBeUndefined();

    expect(await sees(scout, id)).toBeDefined();

    await ask(sam, "cloud.space.delete", { actorId: id });
    expect(await fresh.db.run([{ sql: "select to_json(count(*))::text as data from space_access" }])).toEqual([0]);
  });

  test("Home is the first Space: owners have it, and it is shared like any other", async () => {
    const groups = localGroups({ grp_agents: [] });
    const fresh = await createLocalServer({
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
      groups,
      agentsGroupId: "grp_agents",
    });
    const s = fresh.server;
    const share = (caller: Caller, personId: string, role: string) =>
      s.handle(caller, "person.access.set", { payload: { personId, rootSpaceId: "home", role } });
    // Jo reads first, so Home's row is made in their name. That gives them nothing.
    const before = (await s.handle(jo, "cloud.bootstrap", {})) as FeedState;
    expect(before.actors.some((actor) => actor.kind === "space")).toBe(false);
    expect((await refusal(share(jo, "usr_jo", "collaborator"))).code).toBe("not_found");
    expect((await refusal(s.handle(scout, "cloud.post.create", { text: "An agent with no Space" }))).message).toContain(
      "haven't been added to a Space",
    );

    const owner = (await s.handle(alex, "cloud.bootstrap", {})) as FeedState;
    const home = owner.actors.find((actor) => actor.id === owner.homeId)!;
    expect(home).toMatchObject({ name: "Home", home: true, canPost: true, audience: { viewers: 0, editors: 1 } });

    await share(alex, "usr_jo", "viewer");
    await share(alex, "agt_scout", "collaborator");
    expect(Object.keys(groups.groups)).toEqual(["grp_agents"]);
    const after = (await s.handle(jo, "cloud.bootstrap", {})) as FeedState;
    expect(after.actors.find((actor) => actor.id === "home")).toMatchObject({
      canPost: false,
      audience: { viewers: 1, editors: 2 },
    });
    await s.handle(scout, "cloud.post.create", { text: "An agent posts in Home" });
    // An agent given a place is also let call the server by itself.
    expect(groups.groups.grp_agents).toEqual(["agt_scout"]);
    // Being added to Home does not make Jo, in whose name its row was made, anything more than a Viewer.
    expect((await refusal(share(jo, "usr_sam", "viewer"))).message).toContain("Only a Cloud owner");
  });

  test("an agent does what a person in its place can", async () => {
    const groups = localGroups();
    const { server: s } = await createLocalServer({
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
      groups,
    });
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    // Scout makes a Space, which makes it the Space's maker: it posts there, changes it and shares it.
    const { id } = await ask<{ id: string }>(scout, "cloud.space.create", { name: "Research" });
    const made = await ask<{ id: string }>(scout, "cloud.post.create", { text: "Findings so far #research" });
    await ask(scout, "cloud.space.update", { actorId: id, name: "Research", description: "What Scout found." });
    await ask(scout, "cloud.space.access.set", { spaceId: id, actorId: "usr_jo", role: "viewer" });
    const forJo = await ask<FeedState>(jo, "cloud.state.read", { mode: "latest" });
    expect(forJo.posts.map((p) => p.id)).toEqual([made.id]);
    expect(forJo.actors.find((actor) => actor.id === id)).toMatchObject({ canPost: false, bio: "What Scout found." });
    await ask(scout, "cloud.space.access.set", { spaceId: id, actorId: "usr_jo", role: null });
    expect((await ask<FeedState>(jo, "cloud.state.read", { mode: "latest" })).posts).toEqual([]);
    expect(
      (await refusal(ask(scout, "cloud.space.access.set", { spaceId: id, actorId: "usr_jo", role: "boss" }))).message,
    ).toBe("Choose Viewer or Editor.");

    // Topics, likes and edits are an agent's to make as well.
    const topic = await ask<{ id: string }>(scout, "cloud.topic.save", { name: "Research", tags: ["research"] });
    expect((await ask<FeedState>(scout, "cloud.state.read", { topic: topic.id })).posts.map((p) => p.id)).toEqual([
      made.id,
    ]);
    await ask(scout, "cloud.post.react", { postId: made.id, kind: "like", active: true });
    await ask(scout, "cloud.post.update", { postId: made.id, revision: 1, text: "Findings, revised #research" });
    await ask(scout, "cloud.topic.delete", { topicId: topic.id });

    // What an owner alone decides stays theirs, and the guide says where the agent stands.
    expect(
      (await refusal(ask(scout, "cloud.access.everywhere.set", { actorId: "agt_scout", role: "editor" }))).message,
    ).toContain("Only a Cloud owner");
    type Guide = {
      you: { everySpace: string | null };
      defaultSpaceId: string;
      spaces: { id: string; role: string; canManage: boolean }[];
      actions: Record<string, unknown>;
    };
    const guide = await ask<Guide>(scout, "guide");
    expect(guide.spaces).toEqual([expect.objectContaining({ id, role: "editor", canManage: true })]);
    expect(guide.defaultSpaceId).toBe(id);
    expect(Object.keys(guide.actions)).toEqual(
      expect.arrayContaining(["cloud.space.create", "cloud.space.access.set", "cloud.topic.save", "cloud.post.delete"]),
    );
    await ask(alex, "cloud.access.everywhere.set", { actorId: "agt_scout", role: "editor" });
    expect((await ask<Guide>(scout, "guide")).you.everySpace).toBe("editor");
    expect((await ask<Guide>(scout, "guide")).spaces.map((space) => space.id)).toContain("home");
    await ask(scout, "cloud.space.delete", { actorId: id });
  });
});

describe("Zo resources", () => {
  const site = {
    id: "res_site",
    label: "Launch site",
    resourceType: "website",
    href: "https://launch.example.test/",
  } as const;

  test("a Post points at a Zo resource by the name and address it was added under", async () => {
    const made = await post(sam, "The new site is up", {
      references: [
        { kind: "resource", ...site },
        { kind: "profile", id: "usr_jo" },
      ],
    });
    const read = await call<CloudPost>(jo, "cloud.post.read", { postId: made.id });
    expect(read.references).toEqual([
      { kind: "resource", ...site, available: true },
      expect.objectContaining({ kind: "profile", id: "usr_jo", label: "Jo Lindqvist" }),
    ]);
    // Only an https address is kept.
    await expect(
      post(sam, "No", { references: [{ kind: "resource", ...site, href: "javascript:alert(1)" }] }),
    ).rejects.toThrow();
  });

  test("a Space lists every resource its Posts point at, for as long as they do", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    const { id } = await ask<{ id: string }>(sam, "cloud.space.create", { name: "Launch" });
    const kept = async (caller: Caller) =>
      (await ask<FeedState>(caller, "cloud.state.read", { mode: "latest" })).actors.find((actor) => actor.id === id)
        ?.resources;
    // Any kind of resource, a task as much as a website, and what Zo said it is for.
    const task = { id: "tsk_copy", label: "#12 Write the launch copy", resourceType: "task" as const, href: null };
    const first = await ask<{ id: string }>(sam, "cloud.post.create", {
      text: "The site is up",
      destinationId: id,
      references: [{ kind: "resource", ...site, description: "The public page for the spring launch." }],
    });
    const second = await ask<{ id: string }>(jo, "cloud.post.create", {
      text: "Copy is next",
      parentId: first.id,
      references: [{ kind: "resource", ...task }],
    });
    // Pointing at it in a Post is all that lists it, for a Viewer of the Space as for its maker.
    const listed = [
      { ...site, addedBy: "usr_sam", description: "The public page for the spring launch." },
      { ...task, addedBy: "usr_jo" },
    ];
    expect(await kept(sam)).toEqual(listed);
    expect(await kept(jo)).toEqual(listed);
    expect((await ask<CloudPost>(jo, "cloud.post.read", { postId: first.id })).references).toEqual([
      { kind: "resource", ...site, available: true, description: "The public page for the spring launch." },
    ]);
    // Nothing is added to a Space by hand, or taken out of it.
    for (const action of ["cloud.space.resource.add", "cloud.space.resource.remove"])
      expect((await refusal(ask(sam, action, { actorId: id, resource: task, resourceId: task.id }))).code).not.toBe(
        "none",
      );
    // A Post that goes takes what only it pointed at.
    await ask(jo, "cloud.post.delete", { postId: second.id });
    expect((await kept(sam))?.map((resource) => resource.id)).toEqual(["res_site"]);
    await ask(sam, "cloud.post.delete", { postId: first.id });
    expect(await kept(sam)).toEqual([]);
  });
});

describe("Topics and tags", () => {
  type Listed = { tags: { id: string; name: string; token: string; posts: number }[] };

  test("a Topic shows Posts carrying any of its workspace tags", async () => {
    const a = await post(alex, "Shipping the #launch plan");
    const b = await post(sam, "New #branding ideas");
    const c = await post(jo, "Lunch? #hungry");
    const topic = await call<{ id: string }>(sam, "cloud.topic.save", {
      name: "Launch",
      tags: ["#Launch", "tag_branding"],
    });
    const feed = await call<FeedState>(jo, "cloud.state.read", { mode: "latest", topic: topic.id });
    expect(feed.posts.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    expect(feed.topics).toEqual([
      { id: topic.id, name: "Launch", tags: ["launch", "branding"], tagIds: ["tag_launch", "tag_branding"] },
    ]);
    // The workspace's tags, the most used first: what a # looks up and what a Topic is made from.
    const more = await post(alex, "More #launch notes, and #Launch again");
    const listed = await call<Listed>(jo, "cloud.tag.list");
    expect(listed.tags.slice(0, 2)).toEqual([
      { id: "tag_launch", name: "launch", token: "launch", posts: 2 },
      { id: "tag_branding", name: "branding", token: "branding", posts: 1 },
    ]);
    expect(listed.tags).toHaveLength(8);
    expect((await call<Listed>(jo, "cloud.tag.list", { query: "#bra" })).tags.map((tag) => tag.name)).toEqual([
      "branding",
      "Brand refresh",
    ]);
    // A Topic is made of the workspace's tags and nothing else.
    expect((await refusal(call(sam, "cloud.topic.save", { name: "Food", tags: ["hungry"] }))).message).toBe(
      "This Zo Cloud has no tag called “hungry”.",
    );
    await call(alex, "cloud.topic.delete", { topicId: topic.id });
    const after = await call<FeedState>(jo, "cloud.state.read", { mode: "latest" });
    expect(after.topics).toEqual([]);
    for (const id of [a.id, b.id, c.id, more.id]) await call(alex, "cloud.post.delete", { postId: id });
  });

  test("a tag is kept by Zo's id: its word, a new name, and a tag Zo no longer has", async () => {
    const zo = localTags();
    const { server: s } = await createLocalServer({ everywhere: EVERYONE, tags: zo, tagsTtlMs: 0 });
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    const tagsOf = async (id: string) =>
      (await ask<FeedState>(alex, "cloud.state.read", { mode: "latest" })).posts.find((p) => p.id === id)!
        .workspaceTags;
    // A name with a space or a colon is written as one word.
    const made = await ask<{ id: string }>(alex, "cloud.post.create", {
      text: "Thoughts on the #brand_refresh, filed as a #type_note and a #madeup word",
    });
    expect(await tagsOf(made.id)).toEqual([
      { id: "tag_brand_refresh", name: "Brand refresh", token: "brand_refresh" },
      { id: "tag_type_note", name: "type:note", token: "type_note" },
    ]);
    const topic = await ask<{ id: string }>(sam, "cloud.topic.save", { name: "Brand", tags: ["Brand refresh"] });
    const inTopic = async () => {
      const feed = await ask<FeedState>(jo, "cloud.state.read", { mode: "latest", topic: topic.id });
      return { posts: feed.posts.map((p) => p.id), tags: feed.topics[0]!.tags };
    };
    expect(await inTopic()).toEqual({ posts: [made.id], tags: ["Brand refresh"] });

    // Renamed in Zo: the Post and the Topic follow, and the word in the text still means it.
    zo.tags.find((tag) => tag.id === "tag_brand_refresh")!.name = "Rebrand";
    expect((await tagsOf(made.id))![0]).toEqual({ id: "tag_brand_refresh", name: "Rebrand", token: "brand_refresh" });
    expect(await inTopic()).toEqual({ posts: [made.id], tags: ["Rebrand"] });
    await ask(alex, "cloud.post.update", { postId: made.id, revision: 1, text: "Thoughts on the #brand_refresh" });
    expect(await tagsOf(made.id)).toEqual([{ id: "tag_brand_refresh", name: "Rebrand", token: "brand_refresh" }]);
    // The old word is free for whatever takes that name next: a new Post with it means the new tag.
    const next = await ask<{ id: string }>(alex, "cloud.post.create", { text: "#rebrand it is" });
    expect((await tagsOf(next.id))!.map((tag) => tag.id)).toEqual(["tag_brand_refresh"]);

    // A tag made in Zo a moment ago is found the first time it is written.
    zo.tags.push({ id: "tag_pricing", name: "Pricing" });
    const priced = await ask<{ id: string }>(alex, "cloud.post.create", { text: "New #pricing page" });
    expect(await tagsOf(priced.id)).toEqual([{ id: "tag_pricing", name: "Pricing", token: "pricing" }]);

    // Deleted in Zo: what carried it keeps it, under the name it last had here.
    zo.tags.splice(
      zo.tags.findIndex((tag) => tag.id === "tag_brand_refresh"),
      1,
    );
    expect(await tagsOf(made.id)).toEqual([{ id: "tag_brand_refresh", name: "Rebrand", token: "brand_refresh" }]);
    await ask(alex, "cloud.post.update", { postId: made.id, revision: 2, text: "Still the #brand_refresh" });
    expect((await tagsOf(made.id))!.map((tag) => tag.id)).toEqual(["tag_brand_refresh"]);
    expect((await inTopic()).posts).toEqual([made.id, next.id].sort().reverse());
    // The Topic can still be saved with it, and a new Post can no longer take it.
    await ask(sam, "cloud.topic.save", { topicId: topic.id, name: "Brand", tags: ["tag_brand_refresh", "pricing"] });
    expect((await inTopic()).tags).toEqual(["Brand refresh", "Pricing"]);
    const late = await ask<{ id: string }>(alex, "cloud.post.create", { text: "#brand_refresh again" });
    expect(await tagsOf(late.id)).toEqual([]);
  });

  test("a Post carries the tags of a resource it points at, unseen", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    const site = { id: "res_launch_site", label: "Launch site", resourceType: "website" as const, href: null };
    const made = await ask<{ id: string }>(sam, "cloud.post.create", {
      text: "The site is up",
      // As the app sends them: names, Zo's own {id, name}, and one this workspace does not have.
      references: [{ kind: "resource", ...site, tags: ["Launch", { id: "tag_design", name: "design" }, "nosuchtag"] }],
    });
    const read = async () =>
      (await ask<FeedState>(jo, "cloud.state.read", { mode: "latest" })).posts.find((p) => p.id === made.id)!;
    const carried = [
      { id: "tag_launch", name: "launch", token: null },
      { id: "tag_design", name: "design", token: null },
    ];
    expect((await read()).workspaceTags).toEqual(carried);
    // Nothing of them shows: not in the text, and not on the resource.
    expect((await read()).text).toBe("The site is up");
    expect((await read()).references).toEqual([{ kind: "resource", ...site, available: true }]);
    const topic = await ask<{ id: string }>(jo, "cloud.topic.save", { name: "Design", tags: ["design"] });
    const inTopic = async () =>
      (await ask<FeedState>(jo, "cloud.state.read", { mode: "latest", topic: topic.id })).posts.map((p) => p.id);
    expect(await inTopic()).toEqual([made.id]);
    expect(
      (await ask<Listed>(jo, "cloud.tag.list", { query: "design" })).tags.map((tag) => [tag.name, tag.posts]),
    ).toEqual([["design", 1]]);
    // An edit changes the words, and the resource's tags stay. One written in the text is then shown.
    await ask(sam, "cloud.post.update", { postId: made.id, revision: 1, text: "The site is up #launch" });
    expect(await inTopic()).toEqual([made.id]);
    expect((await read()).workspaceTags).toEqual([
      { id: "tag_launch", name: "launch", token: "launch" },
      { id: "tag_design", name: "design", token: null },
    ]);
  });

  test("a Zo that will not list its tags leaves Posts readable and says so where tags are asked for", async () => {
    const { server: s } = await createLocalServer({
      everywhere: EVERYONE,
      tags: {
        list: async () => {
          throw new Error("permission_denied");
        },
      },
    });
    const made = (await s.handle(alex, "cloud.post.create", { text: "A #launch with no tags to be had" })) as {
      id: string;
    };
    const state = (await s.handle(alex, "cloud.state.read", { mode: "latest" })) as FeedState;
    expect(state.posts.find((p) => p.id === made.id)!.workspaceTags).toEqual([]);
    expect((await refusal(s.handle(alex, "cloud.tag.list", {}))).message).toBe(
      "Zo didn't list the Cloud's tags. Try again.",
    );
  });
});

test("typing is scoped to current members, excludes the sender and expires or clears on send", async () => {
  const { server: s, db } = await createLocalServer({ everywhere: { editors: ["usr_sam"] } });
  const read = (person: Caller, scopeId?: string) =>
    s.handle(person, "studio.state.read", scopeId ? { scopeId } : {}) as Promise<FeedState>;
  const home = (await read(alex)).homeId;
  await read(sam);
  const mark = await s.changeMark();
  const typing = (person: Caller) => s.handle(person, "studio.typing.set", { spaceId: home });
  await typing(sam);
  const next = await s.changeMark();
  expect(next).not.toBe(mark);
  expect(next.split(":")[0]).toBe(mark.split(":")[0]);
  expect((await read(alex, home)).typing?.names).toHaveLength(1);
  expect((await read(sam, home)).typing).toBeUndefined();
  expect((await read(alex)).typing).toBeUndefined();
  expect((await refusal(typing(jo))).code).toBe("invalid_input");
  expect((await refusal(read(jo, home))).code).toBe("not_found");
  await db.run([{ sql: "update chat_presence set expires_at=now() - interval '1 second'" }]);
  expect((await read(alex, home)).typing).toBeUndefined();
  await typing(sam);
  await s.handle(sam, "studio.post.create", { text: "Sent", destinationId: home });
  expect((await read(alex, home)).typing).toBeUndefined();
});

describe("the envelope", () => {
  test("a changed page reuses unchanged posts and keeps retry ids private", async () => {
    const { server: local } = await createLocalServer({ everywhere: EVERYONE });
    const read = async (knownPosts: string[], who = alex, knownDirectory?: string) => {
      const result = await answer(
        local,
        who,
        { actionId: "studio.state.read", input: { mode: "latest" }, knownPosts, knownDirectory },
        "w",
      );
      if (!result.ok || "unchanged" in result) throw new Error("Expected the ordered page");
      return result.value.data as import("@zo-feed/contracts").FeedPostDelta;
    };
    const input = { clientId: crypto.randomUUID(), text: "A first post" };
    const first = (await local.handle(alex, "cloud.post.create", input)) as { id: string };
    expect(await local.handle(alex, "cloud.post.create", input)).toEqual(first);
    const initial = await read([]);
    expect(initial.posts.map((p) => p?.clientId)).toEqual([input.clientId]);
    expect((await read([], sam)).posts[0]?.clientId).toBeUndefined();
    const next = (await local.handle(sam, "cloud.post.create", { text: "A second post" })) as { id: string };
    expect(initial.directoryVersion).toBeTruthy();
    const appended = await read(initial.postVersions, alex, initial.directoryVersion);
    expect(appended).not.toHaveProperty("actors");
    expect(await read(initial.postVersions, alex, "outdated")).toHaveProperty("actors");
    expect(appended.posts.map((p) => p?.id ?? null)).toEqual([next.id, null]);
    await local.handle(sam, "cloud.post.react", { postId: first.id, kind: "like", active: true });
    const liked = await read(appended.postVersions);
    expect(liked.posts.map((p) => p?.likes ?? null)).toEqual([null, 1]);
    await local.handle(sam, "cloud.post.delete", { postId: next.id });
    const removed = await read(liked.postVersions);
    expect(removed.posts).toEqual([null]);
    expect(removed.postVersions).toEqual([liked.postVersions[1]!]);
  });

  test("quiet reads skip page queries but recheck grants, visibility and writes from another instance", async () => {
    const { db, server: writer } = await createLocalServer({ everywhere: EVERYONE });
    const { id } = (await writer.handle(alex, "cloud.post.create", { text: "A new project" })) as { id: string };
    let transactions = 0;
    const reader = createServer({
      db: {
        ...db,
        run: (statements) => {
          transactions++;
          return db.run(statements);
        },
      },
      directory: localDirectory(),
      config: { workspaceId: LOCAL_WORKSPACE_ID },
    });
    for (const request of [
      { actionId: "studio.state.read", input: { scopeId: "home" } },
      { actionId: "studio.post.thread.read", input: { postId: id } },
    ]) {
      const read = (knownDigest?: string, caller = sam) => answer(reader, caller, { ...request, knownDigest }, "w");
      const first = await read();
      if (!first.ok || !first.digest) throw Error("Expected an initial digest");
      transactions = 0;
      expect(await read(first.digest)).toEqual({ ok: true, unchanged: true, digest: first.digest });
      expect(transactions).toBe(1);
      // My typing is invisible to me. Someone else's typing belongs only to the
      // Space page, and must expire even if no other writes come in.
      await writer.handle(sam, "studio.typing.set", { spaceId: "home" });
      transactions = 0;
      expect(await read(first.digest)).toHaveProperty("unchanged", true);
      expect(transactions).toBe(1);
      await reader.handle(alex, "studio.typing.set", { spaceId: "home" });
      transactions = 0;
      const pulse = await read(first.digest);
      if (!pulse.ok || !pulse.digest) throw Error("Missing presence response");
      if (request.actionId === "studio.state.read") {
        expect(pulse).toHaveProperty("value.data.typing.names", ["Alex Rivera"]);
        transactions = 0;
        expect(await read(pulse.digest)).toHaveProperty("unchanged", true);
      } else {
        expect(pulse).toHaveProperty("unchanged", true);
      }
      expect(transactions).toBe(1);
      expect(await read(first.digest, alex)).toHaveProperty("value");
      await writer.handle(alex, "cloud.post.react", {
        postId: id,
        kind: "like",
        active: request.actionId === "studio.state.read",
      });
      const changed = await read(first.digest);
      if (!changed.ok || !changed.digest || !("value" in changed)) throw Error("Missed a reaction");
      await writer.handle(alex, "cloud.access.everywhere.set", { actorId: sam.id, role: null });
      expect(await read(changed.digest)).toMatchObject({ ok: false, status: 404 });
      await writer.handle(alex, "cloud.access.everywhere.set", { actorId: sam.id, role: "editor" });
    }
  });

  test("an unchanged revision cannot hide expired typing, changed agent visibility or a relay heartbeat", async () => {
    const { server: local, db } = await createLocalServer({ everywhere: EVERYONE });
    const read = (input: object, knownDigest?: string, caller = alex) =>
      answer(local, caller, { actionId: "studio.state.read", input, knownDigest }, "w");
    await local.handle(sam, "studio.typing.set", { spaceId: "home" });
    const scope = { scopeId: "home" };
    const typing = await read(scope);
    if (!typing.ok || !typing.digest) throw Error("Expected typing");
    await db.run([{ sql: "update chat_presence set expires_at=now() - interval '1 second'" }]);
    const quiet = await read(scope, typing.digest);
    if (!quiet.ok || !quiet.digest || !("value" in quiet)) throw Error("Expected expired typing");
    expect(await read(scope, quiet.digest, { ...alex, agents: new Set() })).toHaveProperty("value");

    // Contacts can exist before a relay is configured or after it has been removed.
    await local.handle(alex, "cloud.channel.contact.upsert", { handle: "guest@example.test", displayName: "Taylor" });
    expect(await read({})).toMatchObject({ value: { data: { channelContacts: [{ displayName: "Taylor" }] } } });
    const { channel } = (await local.handle(alex, "cloud.channel.create", {
      kind: "imessage",
      name: "Messages",
      agentId: scout.id,
    })) as { channel: { id: string; kind: "imessage" } };
    const before = await read({});
    if (!before.ok || !before.digest) throw Error("Expected channel metadata");
    const revision = await local.changeMark();
    await local.pollChannel(channel);
    expect(await local.changeMark()).toBe(revision);
    const live = await read({}, before.digest);
    if (!live.ok || !live.digest) throw Error("Expected a connected relay");
    expect(live).toMatchObject({ value: { data: { channels: [{ connectedNow: true }] } } });
    await local.pollChannel(channel);
    expect(await read({}, live.digest)).toMatchObject({ unchanged: true });
    await local.pollChannel(channel, { hostName: "Laptop" });
    const renamed = await read({}, live.digest);
    if (!renamed.ok || !renamed.digest) throw Error("Expected a new host");
    expect(renamed).toMatchObject({ value: { data: { channels: [{ hostName: "Laptop" }] } } });
    await db.run([{ sql: "update channel set last_seen_at=now() - interval '2 minutes'" }]);
    expect(await read({}, renamed.digest)).toMatchObject({
      value: { data: { channels: [{ connectedNow: false, lastSeenAt: expect.any(String) }] } },
    });
  });

  test("repeating owner details on a relay poll does not wake feed readers", async () => {
    const { server: local } = await createLocalServer({ everywhere: EVERYONE });
    const { channel } = (await local.handle(alex, "cloud.channel.create", {
      kind: "whatsapp",
      name: "Messages",
      agentId: scout.id,
    })) as { channel: { id: string; kind: "whatsapp" } };
    const owner = { handle: "12125550123", displayName: "Alex" };
    const before = await local.changeMark();
    await local.pollChannel(channel, { ownerHandles: [owner] });
    const synced = await local.changeMark();
    expect(synced).not.toBe(before);
    await local.pollChannel(channel, { ownerHandles: [owner, { handle: "me" }] });
    await local.pollChannel(channel, { ownerHandles: [{ handle: "+12125550123" }] });
    expect(await local.changeMark()).toBe(synced);
    await local.pollChannel(channel, { ownerHandles: [{ ...owner, displayName: "Alex Rivera" }] });
    expect(await local.changeMark()).not.toBe(synced);
  });

  test("agent heartbeats leave the directory stable until a disconnect or reconnect", async () => {
    const { server: local, db } = await createLocalServer();
    const { agent } = (await local.handle(alex, "cloud.local_agent.create", {
      name: "Helper",
      runtime: "claude",
    })) as { agent: { id: string } };
    const read = (knownDigest?: string) => answer(local, alex, { actionId: "studio.state.read", knownDigest }, "w");
    await local.pollExternalAgent(agent.id, { claim: false });
    const live = await read();
    if (!live.ok || !live.digest) throw Error("Expected an agent");
    await local.pollExternalAgent(agent.id, { claim: false });
    expect(await read(live.digest)).toMatchObject({ unchanged: true });
    // Even a full rebuild should produce the same digest.
    expect(await read()).toHaveProperty("digest", live.digest);
    await db.run([{ sql: "update external_agent set last_seen_at=now() - interval '2 minutes'" }]);
    const offline = await read(live.digest);
    if (!offline.ok || !offline.digest) throw Error("Expected an offline agent");
    expect(offline).toMatchObject({
      value: {
        data: {
          agents: expect.arrayContaining([
            expect.objectContaining({ id: agent.id, connectedNow: false, lastConnectedAt: expect.any(String) }),
          ]),
        },
      },
    });
    await local.pollExternalAgent(agent.id, { claim: false });
    expect(await read(offline.digest)).toMatchObject({ digest: live.digest, value: expect.anything() });
  });

  test("a Space's picture is named by an address, and its bytes are read once each", async () => {
    const { server, db } = await createLocalServer();
    const { homeId } = (await server.handle(alex, "cloud.bootstrap")) as FeedState;
    await server.handle(alex, "cloud.space.access.set", { spaceId: homeId, actorId: sam.id, role: "editor" });
    const pictureOf = async (caller: Caller) =>
      ((await server.handle(caller, "cloud.state.read")) as FeedState).actors.find((a) => a.id === homeId)?.avatarUrl;
    const store = (avatar: string | null) =>
      db.run([{ sql: "update space set avatar=$1 where home", params: [avatar] }]);
    const first = "data:image/png;base64," + "a".repeat(300_000);
    await store(first);
    await server.handle(alex, "cloud.post.create", { text: "Hello @sam" });
    // Several pictures of the largest size allowed used to pass what Zo returns in one reply.
    for (let i = 0; i < 4; i++) await server.handle(alex, "cloud.space.create", { name: `Space ${i}`, avatarUrl: first });

    const reply = await answer(
      server,
      alex,
      { actionId: "studio.state.read", input: { mode: "latest" }, knownPosts: [] },
      LOCAL_WORKSPACE_ID,
    );
    expect(JSON.stringify(reply)).not.toContain("data:image");
    expect(JSON.stringify(reply).length).toBeLessThan(100_000);
    const page = (reply as unknown as { value: { data: FeedState } }).value.data;
    const address = await pictureOf(sam);
    expect(address).toMatch(
      new RegExp(`^/api/studio/avatars/${homeId}\\?studio=${LOCAL_WORKSPACE_ID}&v=[0-9a-f]{32}$`),
    );
    expect(page.posts[0]!.destination.avatarUrl).toBe(address!);

    const read = (caller: Caller, spaceId: string) => server.handle(caller, "cloud.space.avatar.read", { spaceId });
    const version = address!.split("&v=")[1]!;
    expect(await read(sam, homeId)).toEqual({ image: first, version });
    // Another Space's picture is only for the people who can see that Space.
    const other = page.actors.find((actor) => actor.name === "Space 0")!;
    expect(await read(alex, other.id)).toMatchObject({ image: first });
    expect((await refusal(read(sam, other.id))).code).toBe("not_found");

    // An edit that sends the address back keeps the picture. A new picture has a new address.
    await server.handle(alex, "cloud.space.update", { actorId: homeId, name: "Home", avatarUrl: address });
    expect(await pictureOf(sam)).toBe(address);
    await store("data:image/png;base64,bbbb");
    expect(await pictureOf(sam)).not.toBe(address);
    for (const plain of ["text:%F0%9F%8E%A8:teal", null]) {
      await store(plain);
      expect((await pictureOf(sam)) ?? null).toBe(plain);
      expect((await refusal(read(sam, homeId))).code).toBe("not_found");
    }
  });
  test("a bad input names the field and never throws", async () => {
    const bad = await answer(server, alex, { actionId: "cloud.post.create", input: { text: 5 } }, "w");
    expect(bad.ok).toBe(false);
    expect((bad as { status: number }).status).toBe(400);
  });
});

describe("agents", () => {
  const read = (s: Server, caller: Caller = alex) =>
    s.handle(caller, "cloud.state.read", { mode: "latest" }) as Promise<FeedState>;
  const say = (s: Server, caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
    s.handle(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra }) as Promise<{ id: string }>;

  test("a Zo agent attaches a native widget and resource cards without a second post or public link", async () => {
    const agents = localAgents(
      () =>
        "Pick a time.\nFEED: " +
        JSON.stringify({
          widget: {
            type: "poll",
            title: "When?",
            choices: [
              { id: "a", label: "Today" },
              { id: "b", label: "Tomorrow" },
            ],
          },
          resources: [
            { id: "tsk_copy", resourceType: "task", label: "Check copy" },
            { id: "evt_demo", resourceType: "event", label: "Demo" },
          ],
        }),
    );
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const ask = await say(s, alex, "@scout find a time for the demo");
    const state = await read(s);
    const reply = state.posts.find((p) => p.parentId === ask.id)!;
    expect(reply.text).toBe("Pick a time.");
    expect(reply.artifacts[0]?.nativeWidget?.definition.type).toBe("poll");
    expect(reply.references?.map((r) => r.resourceType)).toEqual(["task", "event"]);
    const site = (await s.handle(scout, "cloud.space.site.publish", {
      spaceId: state.homeId,
      parentId: ask.id,
      title: "Demo",
      html: "<h1>Demo</h1>",
    })) as { postId: string };
    expect((await read(s)).posts.find((p) => p.id === site.postId)?.parentId).toBe(ask.id);
    expect(
      (
        await refusal(
          s.handle(scout, "cloud.space.site.publish", {
            spaceId: state.homeId,
            parentId: "missing",
            slug: "invalid",
            html: "<p>Test</p>",
          }),
        )
      ).code,
    ).not.toBe("none");
    expect(await s.readSpaceSite("invalid")).toBeNull();
  });

  test("tagging an agent sends it the thread, and its answer is posted as its reply", async () => {
    const agents = localAgents((_agent, text) => (text.includes("lunch") ? "Tacos. #food" : "Noted."));
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const asked = await say(s, alex, "@scout where should we get lunch?");
    expect(agents.sent).toHaveLength(1);
    expect(agents.sent[0]!.agentId).toBe("agt_scout");
    expect(agents.sent[0]!.text).toContain(`[Alex Rivera, Post ${asked.id}] @scout where should we get lunch?`);
    expect(agents.sent[0]!.text).toContain("Alex Rivera tagged you in Zo Feed");
    const state = await read(s);
    const reply = state.posts.find((p) => p.parentId === asked.id)!;
    expect(reply.text).toBe("Tacos. #food");
    expect(reply.author.id).toBe("agt_scout");
    expect(reply.tags).toEqual([]);
    const question = state.posts.find((p) => p.id === asked.id)!;
    expect(question.workState).toBeNull();
    expect(question.agentReplies).toBeUndefined();
    // A second read posts nothing more.
    expect((await read(s)).posts).toHaveLength(2);

    // Replying to the agent's Post asks it again, in the same session, with only what is new.
    await say(s, sam, "And for dinner?", { parentId: reply.id });
    expect(agents.sent).toHaveLength(2);
    expect(agents.sent[1]!.sessionId).toBe(agents.sent[0]!.sessionId);
    expect(agents.sent[1]!.text).toContain("] And for dinner?");
    expect(agents.sent[1]!.text).toContain("[Sam Okafor, Post ");
    expect(agents.sent[1]!.text).not.toContain("lunch");
    const later = await read(s);
    expect(later.posts.filter((p) => p.author.id === "agt_scout").map((p) => p.text)).toEqual([
      "Noted.",
      "Tacos. #food",
    ]);
  });

  test("long threads keep the triggering request and widget state within the Zo text budget", async () => {
    const agents = localAgents();
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const root = await say(s, alex, "Plan", {
      widgets: [{ type: "checklist", mode: "shared", title: "Packing", items: [{ id: "a", label: "Boots" }] }],
    });
    for (let i = 0; i < 26; i++) await say(s, alex, "x".repeat(4000), { parentId: root.id });
    const request = "@scout " + "y".repeat(5000) + " summarize the plan";
    await say(s, alex, request, { parentId: root.id });
    const prompt = agents.sent[0]!.text;
    expect(prompt.length).toBeLessThanOrEqual(100_000);
    expect(prompt).toContain(request);
    expect(prompt).toContain("Boots");
    expect(prompt).toContain("FEED:");
  });

  test("a failed Zo follow-up stays in the original session without repeating its reply", async () => {
    const sends: unknown[] = [];
    const first = [
      { seq: 2, kind: "turn_ended", turn_id: "t1", outcome: "completed" },
      {
        seq: 2,
        kind: "response",
        turn_id: "t1",
        updates: [{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Try the park." } }],
      },
      { seq: 1, kind: "input", turn_id: "t1", updates: [{ _meta: { zo: { messageId: "m1" } } }] },
    ];
    const followUp = [
      { seq: 3, kind: "turn_ended", turn_id: "t2", outcome: "failed", reason: "connection_not_ready" },
      { seq: 3, kind: "input", turn_id: "t2", updates: [{ _meta: { zo: { messageId: "m2" } } }] },
    ];
    const agents = zoAgents({
      async request(_method, _path, body) {
        const { action } = body as { action: string };
        if (action === "zo.agent.send") {
          sends.push(body);
          return { result: { session_id: "session", message_id: `m${sends.length}` } };
        }
        if (action !== "zo.agent_session.history") throw Error("Unexpected request");
        return { result: { items: sends.length === 1 ? first : [...followUp, ...first], next_cursor: null } };
      },
    });
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const ask = await say(s, alex, "@scout where should we meet?");
    const reply = (await read(s)).posts.find((p) => p.parentId === ask.id)!;
    expect(reply.text).toBe("Try the park.");
    const next = await say(s, alex, "What time?", { parentId: reply.id });
    expect(sends).toHaveLength(2);
    expect(sends[1]).toMatchObject({
      input: { agent_id: "agt_scout", session_id: "session", priority: "queue" },
      options: { version: 1 },
    });
    const posts = (await read(s)).posts;
    expect(posts.find((p) => p.id === next.id)?.agentReplies?.[0]).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("reconnect the account in Zo Connections"),
    });
    expect((await read(s)).posts.filter((p) => p.author.id === scout.id).map((p) => p.id)).toEqual([reply.id]);
  });

  test("Zo refusing an oversized agent message leaves the Post with an actionable notice", async () => {
    const agents = zoAgents({
      async request() {
        throw Object.assign(new Error("Request refused"), { code: "payload_too_large" });
      },
    });
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const asked = await say(s, alex, "@scout summarize this thread");
    const state = await read(s);
    expect(state.posts).toHaveLength(1);
    expect(state.posts[0]).toMatchObject({
      id: asked.id,
      workState: null,
      agentReplies: [{ agentId: scout.id, state: "failed", reason: expect.stringContaining("too large") }],
    });
  });

  test("the next refresh collects an answer started on another Function instance", async () => {
    const agents = localAgents(() => "The answer.");
    const { db, server: writer } = await createLocalServer({ agents, everywhere: EVERYONE });
    const reader = createServer({
      db,
      directory: localDirectory(),
      agents,
      config: { workspaceId: LOCAL_WORKSPACE_ID },
    });
    const refresh = (knownDigest?: string) => answer(reader, alex, { actionId: "studio.state.read", knownDigest }, "w");
    const before = await refresh();
    if (!before.ok || !before.digest) throw Error("Expected a feed");
    const asked = await say(writer, alex, "@scout a question");
    const after = await refresh(before.digest);
    if (!after.ok || !("value" in after)) throw Error("Expected a reply");
    expect((after.value.data as FeedState).posts.find((p) => p.parentId === asked.id)?.text).toBe("The answer.");
  });

  test("while an agent writes, a Post shows nothing and the apps keep checking", async () => {
    const agents = localAgents(() => "Here.", 60_000);
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const asked = await say(s, alex, "@scout and @ledger, a question");
    expect(agents.sent.map((sent) => sent.agentId).sort()).toEqual(["agt_ledger", "agt_scout"]);
    const post = (await read(s)).posts.find((p) => p.id === asked.id)!;
    expect(post.workState).toBe("running");
    expect(post.agentReplies).toBeUndefined();
  });

  test("a failed turn and an agent with nothing to say post no reply", async () => {
    const agents = localAgents((agent) => {
      if (agent === "agt_ledger") throw new Error("insufficient_credit");
      return "(no reply)";
    });
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const quiet = await say(s, alex, "@scout fyi, nothing needed");
    const broken = await say(s, alex, "@ledger what did we spend?");
    const state = await read(s);
    expect(state.posts).toHaveLength(2);
    expect(state.posts.find((p) => p.id === quiet.id)!.agentReplies).toBeUndefined();
    expect(state.posts.find((p) => p.id === broken.id)!.agentReplies).toEqual([
      {
        agentId: "agt_ledger",
        name: "Ledger",
        state: "failed",
        reason: "Ledger's run in Zo ended without a reply (insufficient credit).",
      },
    ]);
  });

  test("an agent is asked only where it is an Editor of the Space", async () => {
    const agents = localAgents(() => "Here.");
    const groups = localGroups();
    const { server: s } = await createLocalServer({
      agents,
      groups,
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
    });
    const { id } = (await s.handle(sam, "cloud.space.create", { name: "Board" })) as { id: string };
    type Offer = { canAdd: boolean; agents: { id: string; spaceRole?: string | null }[] };
    const offered = async (caller: Caller) => {
      const list = (await s.handle(caller, "cloud.agent.list", { destinationId: id })) as Offer;
      return {
        canAdd: list.canAdd,
        roles: Object.fromEntries(list.agents.map((agent) => [agent.id, agent.spaceRole])),
      };
    };

    // Scout has no place in the Space. It can still be found, and the list says it has none.
    expect(await offered(sam)).toEqual({ canAdd: true, roles: { agt_ledger: null, agt_scout: null } });
    // Tagging it there asks it nothing, and the Post says why.
    const unheard = await say(s, sam, "@scout are you there?", { destinationId: id });
    expect(agents.sent).toEqual([]);
    const first = (await read(s, sam)).posts.find((p) => p.id === unheard.id)!;
    expect(first.workState).toBeNull();
    expect(first.agentReplies).toEqual([
      {
        agentId: "agt_scout",
        name: "Scout",
        state: "failed",
        reason: "Scout isn't in this Space, so it wasn't asked. Add it to the Space as an Editor, then tag it again.",
      },
    ]);

    // Whoever made the Space gives it a place; someone who only posts there cannot.
    await s.handle(sam, "cloud.space.access.set", { spaceId: id, actorId: "usr_jo", role: "editor" });
    expect((await offered(jo)).canAdd).toBe(false);
    await s.handle(sam, "cloud.space.access.set", { spaceId: id, actorId: "agt_scout", role: "viewer" });
    expect((await offered(sam)).roles).toEqual({ agt_ledger: null, agt_scout: "viewer" });

    // A Viewer reads the Space but cannot reply in it, so a tag still asks it nothing, and the Post says so.
    const viewed = await say(s, sam, "@scout and now?", { destinationId: id });
    expect(agents.sent).toEqual([]);
    expect((await read(s, sam)).posts.find((p) => p.id === viewed.id)!.agentReplies).toEqual([
      {
        agentId: "agt_scout",
        name: "Scout",
        state: "failed",
        reason: "Scout is a Viewer of this Space, and only Editors can reply. Make it an Editor, then tag it again.",
      },
    ]);
    expect(((await s.handle(scout, "cloud.state.read", { scopeId: id })) as FeedState).posts.length).toBe(2);
    expect((await refusal(s.handle(scout, "cloud.post.create", { text: "Me again", destinationId: id }))).message).toBe(
      "Choose a Space you can post to.",
    );

    // Made an Editor, it is asked, and its answer is posted as its reply.
    await s.handle(sam, "cloud.space.access.set", { spaceId: id, actorId: "agt_scout", role: "editor" });
    expect((await offered(sam)).roles).toEqual({ agt_ledger: null, agt_scout: "editor" });
    const asked = await say(s, sam, "@scout how about now?", { destinationId: id });
    expect(agents.sent.map((sent) => sent.agentId)).toEqual(["agt_scout"]);
    expect(agents.sent[0]!.text).toContain("You are an Editor of this Space");
    const thread = (await read(s, sam)).posts;
    expect(thread.find((p) => p.parentId === asked.id)).toMatchObject({ text: "Here.", author: { id: "agt_scout" } });
    expect(thread.find((p) => p.id === asked.id)!.agentReplies).toBeUndefined();
  });

  test("a tagged agent is told what the Post and its Space hold", async () => {
    const agents = localAgents(() => "Done: the site counts down to the 14th.");
    const groups = localGroups({ grp_agents: [] });
    const { server: s } = await createLocalServer({
      agents,
      groups,
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
      agentsGroupId: "grp_agents",
    });
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    const { id } = await ask<{ id: string }>(sam, "cloud.space.create", {
      name: "Launch",
      description: "Everything for the spring launch.",
    });
    await ask(sam, "cloud.space.access.set", { spaceId: id, actorId: "usr_jo", role: "viewer" });
    // Given a place in the Space, the agent is also let call the server, so it can go and look.
    await ask(sam, "cloud.space.access.set", { spaceId: id, actorId: "agt_scout", role: "editor" });
    expect(groups.groups.grp_agents).toEqual(["agt_scout"]);
    const orders = { id: "res_orders", label: "Orders", resourceType: "database" as const, href: null };
    const earlier = await say(s, sam, "The launch date moved to the 14th", {
      destinationId: id,
      references: [{ kind: "resource", ...orders }],
    });
    const site = { id: "res_launch_site", label: "Launch site", resourceType: "website" as const };
    const asked = await say(s, sam, "@scout update the countdown on the site #launch", {
      destinationId: id,
      references: [{ kind: "resource", ...site, href: "https://launch.example.test/", tags: ["design"] }],
    });

    // The message is a piece of work: who asked, the Space and what it keeps, and what the Post carries.
    const brief = agents.sent[0]!.text;
    expect(brief).toContain("Sam Okafor tagged you in Zo Feed");
    expect(brief).toContain("People tag an agent when they need something done.");
    expect(brief).toContain(`Space: Launch (id ${id}). Everything for the spring launch.`);
    expect(brief).toContain("Editors: Alex Rivera, Sam Okafor, Scout");
    expect(brief).toContain("Viewers: Jo Lindqvist");
    expect(brief).toContain("  - Orders (database, Zo id res_orders)");
    expect(brief).toContain(`[Sam Okafor, Post ${asked.id}] @scout update the countdown on the site #launch`);
    expect(brief).toContain("  points at: Launch site (website, Zo id res_launch_site, https://launch.example.test/)");
    expect(brief).toContain("  Cloud tags: launch, design");
    expect(brief).toContain("You are an Editor of this Space: you can read it and post in it.");
    expect(brief).toContain(`{"action": "cloud.state.read", "input": {"scopeId": "${id}", "limit": 30}}`);
    expect(brief).toContain('"action": "cloud.post.create"');

    // What it reads and posts is its own place's: this Space, and nothing it was not given.
    const seen = (await ask<FeedState>(scout, "cloud.state.read", { scopeId: id })).posts.map((p) => p.id);
    expect(seen).toEqual(expect.arrayContaining([earlier.id, asked.id]));
    expect((await ask<FeedState>(scout, "cloud.state.read", {})).actors.filter((a) => a.kind === "space")).toHaveLength(
      1,
    );
    expect((await refusal(ask(scout, "cloud.space.update", { actorId: id, name: "Mine" }))).code).not.toBe("none");
    const after = (await ask<FeedState>(sam, "cloud.state.read", { scopeId: id })).posts;
    expect(after.find((p) => p.parentId === asked.id)?.text).toBe("Done: the site counts down to the 14th.");
  });

  test("a tag goes on naming who it named, whatever people are called later", async () => {
    let workspace = SAMPLE_WORKSPACE;
    const { server: s } = await createLocalServer({
      directory: { load: async () => workspace, groupMembers: async () => new Set<string>(), forgetGroup: () => {} },
    });
    const tagsOf = async (id: string) => (await read(s, alex)).posts.find((p) => p.id === id)!.tags;
    const first = await say(s, alex, "@sam_okafor can you look?");
    expect(await tagsOf(first.id)).toEqual([
      { handle: "sam_okafor", id: "usr_sam", kind: "person", name: "Sam Okafor" },
    ]);

    // Sam takes a new name and someone else arrives with the old one.
    const newcomer = { ...SAMPLE_WORKSPACE.people[1]!, id: "usr_sam_two", email: "sam.two@example.test" };
    workspace = {
      ...SAMPLE_WORKSPACE,
      people: [
        newcomer,
        ...SAMPLE_WORKSPACE.people.map((person) =>
          person.id === "usr_sam" ? { ...person, name: "Samira Okafor" } : person,
        ),
      ],
    };
    const renamed = [{ handle: "sam_okafor", id: "usr_sam", kind: "person" as const, name: "Samira Okafor" }];
    expect(await tagsOf(first.id)).toEqual(renamed);
    // An edit keeps the tag where it was; the same word in a new Post names whoever it names now.
    await s.handle(alex, "cloud.post.update", {
      postId: first.id,
      revision: 1,
      text: "@sam_okafor can you look today?",
    });
    expect(await tagsOf(first.id)).toEqual(renamed);
    const second = await say(s, alex, "@sam_okafor welcome");
    expect((await tagsOf(second.id))!.map((tag) => tag.id)).toEqual(["usr_sam_two"]);

    // Someone who has left keeps the name they were tagged under.
    workspace = { ...workspace, people: workspace.people.filter((person) => person.id !== "usr_sam_two") };
    expect(await tagsOf(second.id)).toEqual([
      { handle: "sam_okafor", id: "usr_sam_two", kind: "person", name: "Sam Okafor" },
    ]);
    await s.handle(alex, "cloud.post.update", { postId: second.id, revision: 1, text: "@sam_okafor welcome back" });
    expect((await tagsOf(second.id))!.map((tag) => [tag.id, tag.name])).toEqual([["usr_sam_two", "Sam Okafor"]]);
  });

  test("an agent's own Post asks no agent, and an agent can read the guide", async () => {
    const agents = localAgents();
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    await say(s, scout, "@ledger can you check this?");
    expect(agents.sent).toHaveLength(0);
    const guide = (await s.handle(scout, "guide")) as { you: { name: string }; spaces: { handle: string }[] };
    expect(guide.you.name).toBe("Scout");
    expect(guide.spaces.map((space) => space.handle)).toContain("home");
  });

  test("a person meets only the agents Zo shows them", async () => {
    const agents = localAgents(() => "Here.");
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    // Sam sees Ledger in Zo and not Scout; Jo sees no agent.
    const samSeesLedger: Caller = { ...sam, agents: new Set(["agt_ledger"]) };
    const joSeesNone: Caller = { ...jo, agents: new Set() };
    const agentsOf = (state: FeedState) => state.actors.filter((actor) => actor.kind === "agent").map((a) => a.id);
    expect(agentsOf(await read(s, alex))).toEqual(["agt_ledger", "agt_scout"]);
    expect(agentsOf(await read(s, samSeesLedger))).toEqual(["agt_ledger"]);
    expect(agentsOf(await read(s, joSeesNone))).toEqual([]);
    const contacts = (await s.handle(joSeesNone, "person.list", { includeAgents: true })) as {
      graph: { people: { kind: string }[] };
    };
    expect(contacts.graph.people.some((contact) => contact.kind === "agent")).toBe(false);

    // Tagging an agent they cannot see asks nobody, and the tag stays plain words for them.
    const unanswered = await say(s, samSeesLedger, "@scout are you there?");
    expect(agents.sent).toHaveLength(0);
    expect((await read(s, samSeesLedger)).posts.find((p) => p.id === unanswered.id)!.tags).toEqual([]);
    await say(s, samSeesLedger, "@ledger are you there?");
    expect(agents.sent.map((sent) => sent.agentId)).toEqual(["agt_ledger"]);

    // What an unseen agent wrote where they can read still carries its name, and a reply to it asks nobody.
    const asked = await say(s, alex, "@scout say hello");
    const forJo = await read(s, joSeesNone);
    const hello = forJo.posts.find((p) => p.parentId === asked.id)!;
    expect(hello.author).toMatchObject({ id: "agt_scout", name: "Scout" });
    const before = agents.sent.length;
    await say(s, joSeesNone, "Thanks", { parentId: hello.id });
    expect(agents.sent).toHaveLength(before);
    // Everyone gets the same handle for an agent, seen or not.
    expect((await read(s, alex)).actors.find((a) => a.id === "agt_ledger")!.handle).toBe(
      (await read(s, samSeesLedger)).actors.find((a) => a.id === "agt_ledger")!.handle,
    );
  });

  test("a session's history is read one turn at a time, oldest first", () => {
    const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
    const history = [
      { seq: 9, kind: "input", turn_id: "t3" },
      { seq: 8, kind: "turn_ended", turn_id: "t2", outcome: "failed", reason: "model_error" },
      { seq: 7, kind: "input", turn_id: "t2" },
      { seq: 6, kind: "turn_ended", turn_id: "t1", outcome: "completed" },
      { seq: 5, kind: "response", turn_id: "t1", updates: [chunk("The "), chunk("answer.")] },
      { seq: 4, kind: "tool_results", turn_id: "t1" },
      {
        seq: 3,
        kind: "response",
        turn_id: "t1",
        updates: [
          { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } },
          chunk("Let me look."),
        ],
      },
      { seq: 2, kind: "input", turn_id: "t1" },
    ];
    expect(outcomeFrom(history, [])).toEqual({ state: "completed", turnId: "t1", text: "The answer." });
    expect(outcomeFrom(history, ["t1"])).toEqual({ state: "failed", turnId: "t2", reason: "model_error" });
    expect(outcomeFrom(history, ["t1", "t2"])).toEqual({ state: "running" });
    expect(outcomeFrom([], [])).toEqual({ state: "running" });
  });

  test("a transcript publishes only the final reply, with session model and reply time", async () => {
    const agents = zoAgents({
      async request(_method, _path, body) {
        const { action } = body as { action: string };
        if (action === "zo.agent.send") return { result: { session_id: "session", message_id: "mine" } };
        return { result: {
          session: { model: "example-small", agent: { name: "Backend" } },
          items: [
            { kind: "turn_ended", turn_id: "one", outcome: "completed" },
            { kind: "response", turn_id: "one", updates: [{ sessionUpdate: "agent_message_chunk", content: { text: "fragment" } }] },
            { kind: "input", turn_id: "one", updates: [{ _meta: { zo: { messageId: "mine" } } }] },
          ],
          view: [
            { kind: "prompt", turn_id: "one", message_id: "mine", text: "private request" },
            { kind: "reply", turn_id: "one", message_id: "progress", text: "Looking" },
            { kind: "tool_call", turn_id: "one", output: "private result" },
            { kind: "reply", turn_id: "one", message_id: "answer", text: "Try the park.", time: "2026-01-01T12:00:00Z" },
            { kind: "thought", turn_id: "one", text: "private thought" },
            { kind: "turn_ended", turn_id: "one", outcome: "completed" },
            { kind: "reply", turn_id: "other", text: "Another request" },
          ],
          next_cursor: null,
        } };
      },
    });
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const ask = await say(s, alex, "@scout choose a place");
    const reply = (await read(s)).posts.find((p) => p.parentId === ask.id)!;
    expect(reply.text).toBe("Try the park.");
    expect(reply.author.id).toBe(scout.id);
    expect(reply.via).toEqual({ kind: "agent", label: null, sessionModel: "example-small", repliedAt: "2026-01-01T12:00:00.000Z" });
    expect(JSON.stringify(reply)).not.toContain("private ");
  });

  test("transcript pages join the same reply and never publish a failed or pending turn", async () => {
    let outcome = "completed";
    const agents = zoAgents({
      async request(_method, _path, body) {
        const { cursor } = (body as { options: { query: { cursor?: string } } }).options.query;
        const turn_id = "one";
        const reply = { kind: "reply", turn_id, message_id: "answer" };
        if (cursor) return { result: { items: [], next_cursor: null, view: [
          { kind: "prompt", turn_id, message_id: "mine" }, { ...reply, text: "Try " },
        ] } };
        return { result: { items: [], next_cursor: "older", view: [
          { ...reply, text: "the park." },
          ...(outcome ? [{ kind: "turn_ended", turn_id, outcome, reason: "machine_stopped" }] : []),
        ] } };
      },
    });
    expect(await agents.outcome("session", [], "mine")).toEqual({ state: "completed", turnId: "one", text: "Try the park." });
    outcome = "failed";
    expect(await agents.outcome("session", [], "mine")).toEqual({ state: "failed", turnId: "one", reason: "machine_stopped" });
    outcome = "";
    expect(await agents.outcome("session", [], "mine")).toEqual({ state: "running" });
  });

  test("a Zo reply belongs to the input message, even across history pages", async () => {
    const input = (turn_id: string, messageId: string) => ({
      kind: "input",
      turn_id,
      updates: [{ _meta: { zo: { messageId } } }],
    });
    const runner = zoAgents({
      async request(_method, _path, body) {
        const { cursor } = (body as { options: { query: { cursor?: string } } }).options.query;
        if (cursor === "older") return { result: { items: [input("first", "msg_first")], next_cursor: null } };
        return {
          result: {
            items: [
              { kind: "turn_ended", turn_id: "second", outcome: "failed" },
              input("second", "msg_second"),
              { kind: "turn_ended", turn_id: "first", outcome: "completed" },
              {
                kind: "response",
                turn_id: "first",
                updates: [{ sessionUpdate: "agent_message_chunk", content: { text: "First reply" } }],
              },
            ],
            next_cursor: "older",
          },
        };
      },
    });
    expect(await runner.outcome("session", [], "msg_first")).toEqual({
      state: "completed",
      turnId: "first",
      text: "First reply",
    });
    expect(await runner.outcome("session", ["first"], "msg_waiting")).toEqual({ state: "running" });
  });
});

describe("files in Posts", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  /** Uploads one file the way the apps do: reserve, send the bytes, save. */
  async function upload(
    s: Server,
    files: LocalFiles,
    caller: Caller,
    spaceId: string,
    name: string,
    mimeType: string,
    content = "file bytes",
    extra: Record<string, unknown> = {},
  ) {
    const data = bytes(content);
    const prepared = (await s.handle(caller, "artifact.upload.prepare", {
      resourceId: spaceId,
      payload: { size: data.length, mimeType },
    })) as { uploadIntentId: string; uploadUrl: string };
    const target = (await s.handle(caller, "cloud.upload.target", { uploadIntentId: prepared.uploadIntentId })) as {
      uploadUrl: string;
    };
    expect(files.put(target.uploadUrl.replace("local-upload:", ""), data)).toBe(true);
    const saved = (await s.handle(caller, "artifact.upload.complete", {
      resourceId: spaceId,
      payload: { uploadIntentId: prepared.uploadIntentId, name, kind: "uploaded_file", ...extra },
    })) as { artifactId: string };
    return saved.artifactId;
  }

  /** Reserves and sends a file without saving it, as the apps do with a photo's display copy. */
  async function sendOnly(
    s: Server,
    files: LocalFiles,
    caller: Caller,
    spaceId: string,
    mimeType: string,
    content: string,
  ) {
    const data = bytes(content);
    const prepared = (await s.handle(caller, "artifact.upload.prepare", {
      resourceId: spaceId,
      payload: { size: data.length, mimeType },
    })) as { uploadIntentId: string };
    const target = (await s.handle(caller, "cloud.upload.target", { uploadIntentId: prepared.uploadIntentId })) as {
      uploadUrl: string;
    };
    files.put(target.uploadUrl.replace("local-upload:", ""), data);
    return prepared.uploadIntentId;
  }

  test("a photo keeps its size, a placeholder and a smaller copy the feed shows", async () => {
    const { server: s, files } = await createLocalServer({ everywhere: EVERYONE });
    const home = ((await s.handle(alex, "cloud.bootstrap")) as FeedState).homeId;
    const small = await sendOnly(s, files, alex, home, "image/webp", "small copy");
    const placeholder = "data:image/webp;base64,UklGRg==";
    const photo = await upload(s, files, alex, home, "Beach.jpg", "image/jpeg", "full photo", {
      media: { width: 4032, height: 3024, placeholder },
      preview: { uploadIntentId: small },
    });
    const made = (await s.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "",
      artifactIds: [photo],
    })) as { id: string };
    const [shown] = ((await s.handle(sam, "cloud.post.read", { postId: made.id })) as CloudPost).artifacts;
    expect(shown!.presentation).toEqual({ version: 1, shape: "auto", width: 4032, height: 3024 });
    expect(shown!.placeholder).toBe(placeholder);
    expect(shown!.image?.variants).toEqual([
      { width: 1080, url: `/artifacts/${photo}?v=preview` },
      { width: 4032, url: `/artifacts/${photo}` },
    ]);
    const copy = (await s.handle(sam, "cloud.artifact.read", {
      artifactId: photo,
      address: true,
      variant: "preview",
    })) as {
      id: string;
      name: string;
      mimeType: string;
      address: string;
    };
    expect([copy.id, copy.name, copy.mimeType]).toEqual([photo, "Beach.jpg", "image/webp"]);
    expect(new TextDecoder().decode(files.bytes(copy.address.replace("local-file:", ""))!)).toBe("small copy");
    // The copy goes nowhere on its own: it is no file of the Post.
    expect(((await s.handle(sam, "cloud.post.read", { postId: made.id })) as CloudPost).artifacts).toHaveLength(1);
  });

  test("a video gets a poster and its length", async () => {
    const { server: s, files } = await createLocalServer({ everywhere: EVERYONE });
    const home = ((await s.handle(alex, "cloud.bootstrap")) as FeedState).homeId;
    const frame = await sendOnly(s, files, alex, home, "image/jpeg", "first frame");
    const video = await upload(s, files, alex, home, "Demo.mp4", "video/mp4", "movie", {
      media: { width: 1920, height: 1080, durationMs: 12_500 },
      preview: { uploadIntentId: frame },
    });
    const made = (await s.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "",
      artifactIds: [video],
    })) as { id: string };
    const [shown] = ((await s.handle(sam, "cloud.post.read", { postId: made.id })) as CloudPost).artifacts;
    expect(shown!.poster).toBe(`/artifacts/${video}?v=preview`);
    expect(shown!.durationMs).toBe(12_500);
    expect(shown!.image).toBeUndefined();
  });

  test("a Post carries uploaded files, and the Media and Files tabs find it", async () => {
    const { server: s, files } = await createLocalServer({ everywhere: EVERYONE });
    const home = ((await s.handle(alex, "cloud.bootstrap")) as FeedState).homeId;
    const photo = await upload(s, files, alex, home, "Launch day.png", "image/png");
    const notes = await upload(s, files, alex, home, "Notes.pdf", "application/pdf");
    const made = (await s.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "",
      artifactIds: [photo, notes],
    })) as { id: string };
    const read = (await s.handle(sam, "cloud.post.read", { postId: made.id })) as CloudPost;
    expect(read.artifacts.map((file) => [file.name, file.mimeType, file.url])).toEqual([
      ["Launch day.png", "image/png", `/artifacts/${photo}`],
      ["Notes.pdf", "application/pdf", `/artifacts/${notes}`],
    ]);
    const tab = async (postFilter: string) =>
      ((await s.handle(sam, "cloud.state.read", { scopeId: home, postFilter })) as FeedState).posts.map((p) => p.id);
    expect(await tab("media")).toEqual([made.id]);
    expect(await tab("files")).toEqual([made.id]);
    await s.handle(alex, "cloud.post.create", { clientId: crypto.randomUUID(), text: "Just words" });
    expect(await tab("media")).toEqual([made.id]);
    // Whoever can see the Post can fetch the file.
    const file = (await s.handle(sam, "cloud.artifact.read", { artifactId: photo, address: true })) as {
      name: string;
      address: string;
    };
    expect(file.name).toBe("Launch day.png");
    expect(new TextDecoder().decode(files.bytes(file.address.replace("local-file:", ""))!)).toBe("file bytes");
  });

  test("an upload is its uploader's until it is posted, and a file goes on one Post only", async () => {
    const { server: s, files } = await createLocalServer({ everywhere: EVERYONE });
    const home = ((await s.handle(alex, "cloud.bootstrap")) as FeedState).homeId;
    const mine = await upload(s, files, alex, home, "Draft.txt", "text/plain");
    expect((await refusal(s.handle(sam, "cloud.artifact.read", { artifactId: mine }))).code).toBe("not_found");
    const attempt = (caller: Caller) =>
      s.handle(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text: "Mine now", artifactIds: [mine] });
    expect((await refusal(attempt(sam))).message).toContain("missing");
    await attempt(alex);
    expect((await refusal(attempt(alex))).message).toContain("missing");
    // An upload whose bytes never came is not kept.
    const prepared = (await s.handle(alex, "artifact.upload.prepare", {
      resourceId: home,
      payload: { size: 4, mimeType: "text/plain" },
    })) as { uploadIntentId: string };
    const unfinished = s.handle(alex, "artifact.upload.complete", {
      payload: { uploadIntentId: prepared.uploadIntentId, name: "Never sent.txt", kind: "uploaded_file" },
    });
    expect((await refusal(unfinished)).message).toContain("didn't finish");
    const tooBig = s.handle(alex, "artifact.upload.prepare", {
      resourceId: home,
      payload: { size: 51 * 1024 * 1024, mimeType: "video/mp4" },
    });
    expect((await refusal(tooBig)).message).toContain("50 MB");
  });

  test("a Space's files are for its people, and deleting a Post removes its files", async () => {
    const groups = localGroups();
    const { server: s, files } = await createLocalServer({
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
      groups,
    });
    const space = (await s.handle(sam, "cloud.space.create", { name: "Board" })) as { id: string };
    const deck = await upload(s, files, sam, space.id, "Deck.pdf", "application/pdf");
    const made = (await s.handle(sam, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      destinationId: space.id,
      text: "For the board",
      artifactIds: [deck],
    })) as { id: string };
    expect((await refusal(s.handle(jo, "cloud.artifact.read", { artifactId: deck }))).code).toBe("not_found");
    expect((await refusal(upload(s, files, jo, space.id, "Mine.txt", "text/plain"))).message).toContain("Space");
    const address = (
      (await s.handle(sam, "cloud.artifact.read", { artifactId: deck, address: true })) as {
        address: string;
      }
    ).address.replace("local-file:", "");
    expect(files.bytes(address)).not.toBeNull();
    await s.handle(sam, "cloud.post.delete", { postId: made.id });
    expect(files.bytes(address)).toBeNull();
    expect((await refusal(s.handle(sam, "cloud.artifact.read", { artifactId: deck }))).code).toBe("not_found");
  });

  test("editing a Post keeps, adds and drops files", async () => {
    const { server: s, files } = await createLocalServer();
    const home = ((await s.handle(alex, "cloud.bootstrap")) as FeedState).homeId;
    const first = await upload(s, files, alex, home, "One.png", "image/png");
    const second = await upload(s, files, alex, home, "Two.png", "image/png");
    const made = (await s.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Two photos",
      artifactIds: [first, second],
    })) as { id: string };
    const third = await upload(s, files, alex, home, "Three.png", "image/png");
    await s.handle(alex, "cloud.post.update", {
      postId: made.id,
      revision: 1,
      body: {
        version: 1,
        parts: [
          { id: "t", kind: "text", text: "Now two others" },
          { id: "a", kind: "image", artifactId: third },
          { id: "b", kind: "image", artifactId: first },
        ],
      },
    });
    const read = (await s.handle(alex, "cloud.post.read", { postId: made.id })) as CloudPost;
    expect(read.artifacts.map((file) => file.name)).toEqual(["Three.png", "One.png"]);
    expect((await refusal(s.handle(alex, "cloud.artifact.read", { artifactId: second }))).code).toBe("not_found");
  });
});

describe("notifications", () => {
  const read = (s: Server, caller: Caller) =>
    s.handle(caller, "cloud.state.read", { mode: "latest" }) as Promise<FeedState>;
  const say = (s: Server, caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
    s.handle(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra }) as Promise<{ id: string }>;
  const told = async (s: Server, caller: Caller) =>
    (await read(s, caller)).notifications.map((n) => ({ kind: n.kind, title: n.title, body: n.body, read: n.read }));

  test("a notification quotes plain words, not the marks that format them", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const first = await say(s, alex, "What is the plan?");
    await say(
      s,
      sam,
      "## Plan\n1. **Core flows:** test `sign-up` end to end\n2. Read [the guide](https://example.test/guide)",
      { parentId: first.id },
    );
    expect((await told(s, alex))[0]!.body).toBe("Plan 1. Core flows: test sign-up end to end 2. Read the guide");
  });

  test("activity marks only tagged people and Spaces in the rendered UTF-8 preview", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    await say(s, alex, "👋 **@Sam_Okafor** in @home. Home again. mail@home.test");
    const note = (await read(s, sam)).notifications[0]!;
    expect(note.body).toBe("👋 Sam Okafor in Home. Home again. mail@home.test");
    expect(note.bodyMentions).toEqual([[5, 15], [19, 23]]);
    await say(s, alex, "x".repeat(194) + " @sam_okafor");
    const clipped = (await read(s, sam)).notifications[0]!;
    expect(clipped.body).toHaveLength(200);
    expect(clipped.bodyMentions).toEqual([]);
  });

  test("a person is told once when a Post tags them or answers theirs, and never by their own", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const first = await say(s, alex, "Can @sam_okafor look at the budget? cc @alex_rivera");
    expect(await told(s, alex)).toEqual([]);
    expect(await told(s, sam)).toEqual([
      {
        kind: "post.mention",
        title: "Alex Rivera tagged you in Home",
        body: "Can Sam Okafor look at the budget? cc Alex Rivera",
        read: false,
      },
    ]);
    expect(await told(s, jo)).toEqual([]);

    // A reply tells the Post's author. A reply that also tags them tells them once, as a tag.
    const reply = await say(s, sam, "Looking now", { parentId: first.id });
    await say(s, jo, "@alex_rivera I can help too", { parentId: reply.id });
    expect((await told(s, alex)).map((n) => [n.kind, n.title])).toEqual([
      ["post.mention", "Jo Lindqvist tagged you in Home"],
      ["post.reply", "Sam Okafor replied to you"],
    ]);
    // Whoever wrote the Post being answered is told too.
    expect((await told(s, sam)).map((n) => n.kind)).toEqual(["post.reply", "post.mention"]);

    // Opening one marks it read; with no id, everything is.
    const mine = (await read(s, alex)).notifications;
    expect(mine[0]!.target).toEqual({ kind: "post", postId: expect.any(String) });
    await s.handle(alex, "cloud.notification.read", { notificationId: mine[1]!.id });
    expect((await told(s, alex)).map((n) => n.read)).toEqual([false, true]);
    await s.handle(alex, "cloud.notification.read");
    expect((await told(s, alex)).map((n) => n.read)).toEqual([true, true]);
    // Nobody marks someone else's.
    await s.handle(alex, "cloud.notification.read", { notificationId: (await read(s, sam)).notifications[0]!.id });
    expect((await told(s, sam)).map((n) => n.read)).toEqual([false, false]);

    // A deleted Post takes its notifications with it.
    await s.handle(alex, "cloud.post.delete", { postId: first.id });
    expect(await told(s, sam)).toEqual([]);
  });

  test("a Space tells you of every new Post, of tags and replies, or of nothing, as you choose", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const { id: board } = (await s.handle(alex, "cloud.space.create", { name: "Board" })) as { id: string };
    const level = async (caller: Caller, spaceId: string) =>
      (await read(s, caller)).notificationSettings?.spaces.find((space) => space.actorId === spaceId)?.level ??
      "default";

    await say(s, alex, "Quarterly numbers are in", { destinationId: board });
    expect(await told(s, sam)).toEqual([]);

    await s.handle(sam, "cloud.notification.settings.update", { actorId: board, level: "all" });
    expect(await level(sam, board)).toBe("all");
    await say(s, alex, "Board meets Thursday", { destinationId: board });
    // A reply is not a new Post, and Home was left as it was.
    const last = (await read(s, alex)).posts[0]!;
    await say(s, jo, "Works for me", { parentId: last.id });
    await say(s, alex, "Lunch is here");
    expect(await told(s, sam)).toEqual([
      { kind: "post.created", title: "Alex Rivera posted in Board", body: "Board meets Thursday", read: false },
    ]);

    // Off silences the Space, tags included. Default brings tags back.
    await s.handle(sam, "cloud.notification.settings.update", { actorId: board, level: "off" });
    await say(s, alex, "@sam_okafor agenda?", { destinationId: board });
    expect(await told(s, sam)).toHaveLength(1);
    await s.handle(sam, "cloud.notification.settings.update", { actorId: board, level: "default" });
    expect(await level(sam, board)).toBe("default");
    await say(s, alex, "@sam_okafor agenda, again?", { destinationId: board });
    expect((await told(s, sam)).map((n) => n.kind)).toEqual(["post.mention", "post.created"]);

    // One kind can be turned off everywhere.
    await s.handle(sam, "cloud.notification.settings.update", { kind: "post.mention", enabled: false });
    expect((await read(s, sam)).notificationSettings?.kinds).toEqual([
      { kind: "post.mention", enabled: false, inApp: true, channels: [] },
      { kind: "post.reply", enabled: true, inApp: true, channels: [] },
      { kind: "space.added", enabled: true, inApp: true, channels: [] },
      { kind: "post.created", enabled: true, inApp: true, channels: [] },
      { kind: "post.decided", enabled: true, inApp: true, channels: [] },
    ]);
    await say(s, alex, "@sam_okafor one more");
    expect(await told(s, sam)).toHaveLength(2);

    // A Space you cannot see has no level to set, and an agent has no notifications.
    expect(
      (await refusal(s.handle(sam, "cloud.notification.settings.update", { actorId: "nowhere", level: "all" }))).code,
    ).toBe("not_found");
    expect(
      (await refusal(s.handle(scout, "cloud.notification.settings.update", { actorId: board, level: "all" }))).code,
    ).toBe("invalid_input");
    expect((await read(s, scout)).notifications).toEqual([]);
  });

  test("only people who can see the Space are told, and being added to one is news", async () => {
    const groups = localGroups();
    const { server: s } = await createLocalServer({
      groups,
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
    });
    const { id: plans } = (await s.handle(alex, "cloud.space.create", { name: "Plans" })) as { id: string };

    // Sam has no place in Plans: a tag there names them, and tells them nothing.
    await say(s, alex, "@sam_okafor should see this one day", { destinationId: plans });
    expect(await told(s, sam)).toEqual([]);

    await s.handle(alex, "cloud.space.access.set", { spaceId: plans, actorId: "usr_sam", role: "viewer" });
    expect(await told(s, sam)).toEqual([
      { kind: "space.added", title: "Alex Rivera added you to Plans", body: "", read: false },
    ]);
    expect((await read(s, sam)).notifications[0]!.target).toEqual({ kind: "space", actorId: plans });
    // A change of role is not news, and now a tag reaches them.
    await s.handle(alex, "cloud.space.access.set", { spaceId: plans, actorId: "usr_sam", role: "editor" });
    await say(s, alex, "@sam_okafor now you can", { destinationId: plans });
    expect((await told(s, sam)).map((n) => n.kind)).toEqual(["post.mention", "space.added"]);

    // Taken out, they no longer see what happened there.
    await s.handle(alex, "cloud.space.access.set", { spaceId: plans, actorId: "usr_sam", role: null });
    expect(await told(s, sam)).toEqual([]);
  });

  test("an agent's answer tells the person who asked, whoever reads first", async () => {
    const agents = localAgents(() => "Done. @jo_lindqvist has the file.");
    const groups = localGroups();
    const { server: s } = await createLocalServer({
      agents,
      groups,
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
    });
    const { id: lab } = (await s.handle(sam, "cloud.space.create", { name: "Lab" })) as { id: string };
    await s.handle(sam, "cloud.space.access.set", { spaceId: lab, actorId: "agt_scout", role: "editor" });
    await s.handle(sam, "cloud.space.access.set", { spaceId: lab, actorId: "usr_jo", role: "viewer" });
    await say(s, sam, "@scout file the report", { destinationId: lab });
    // Jo reads first and collects the answer; Sam, who asked, is told of the reply, and Jo of the tag.
    expect((await told(s, jo)).map((n) => [n.kind, n.title])).toEqual([
      ["post.mention", "Scout tagged you in Lab"],
      ["space.added", "Sam Okafor added you to Lab"],
    ]);
    expect((await told(s, sam)).map((n) => [n.kind, n.title, n.body])).toEqual([
      ["post.reply", "Scout replied to you", "Done. Jo Lindqvist has the file."],
    ]);
  });
});

describe("the change count", () => {
  test("active readers share one change check for commits on another Function instance", async () => {
    const { db, server: writer } = await createLocalServer({ everywhere: EVERYONE });
    await writer.handle(alex, "cloud.bootstrap");
    const before = await writer.changeMark();
    await writer.handle(alex, "studio.post.create", { text: "Start the conversation" });
    let queries = 0;
    const ready = Promise.withResolvers<void>();
    const reader = createServer({
      db: {
        ...db,
        run: async (statements) => {
          const result = await db.run(statements);
          if (++queries === 3) ready.resolve();
          return result;
        },
      },
      directory: localDirectory(),
      config: { workspaceId: LOCAL_WORKSPACE_ID },
    });
    const controller = new AbortController();
    try {
      const first = await reader.watchChanges(before, controller.signal);
      expect(first.mark).not.toBe(before);
      const waits = [
        reader.watchChanges(first.mark, controller.signal),
        reader.watchChanges(first.mark, controller.signal),
      ];
      await ready.promise;
      await writer.handle(sam, "studio.post.create", { text: "From another instance" });
      const current = await writer.changeMark();
      for (const wait of waits) expect(await wait).toEqual({ mark: current, live: true });
      expect(queries).toBe(4);
    } finally {
      controller.abort();
    }
  });

  test("live readers wake on commit and catch up after a missed wake or a reconnect", async () => {
    const { server: s, db } = await createLocalServer({ everywhere: EVERYONE });
    await s.handle(alex, "cloud.bootstrap");
    const controller = new AbortController();
    const { mark } = await s.watchChanges(null, controller.signal);
    const waits = Array.from({ length: 4 }, () => s.watchChanges(mark, controller.signal));
    expect(await s.watchChanges(mark, controller.signal)).toEqual({ mark, live: false });
    await s.handle(scout, "cloud.post.create", { clientId: crypto.randomUUID(), text: "Posted from Zo" });
    for (const pending of waits) expect((await pending).mark).not.toBe(mark);
    const other = createServer({ db, directory: localDirectory(), config: { workspaceId: LOCAL_WORKSPACE_ID } });
    const caughtUp = await other.watchChanges(mark, controller.signal);
    expect(caughtUp).toEqual({ mark: await s.changeMark(), live: true });
    const cancelled = s.watchChanges(caughtUp.mark, controller.signal);
    controller.abort();
    expect(await cancelled).toEqual(caughtUp);
  });

  test("moves when anyone changes the feed, an agent included, and stays put for reads", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    // A first read may set the workspace up; after that, reading changes nothing.
    await s.handle(alex, "cloud.state.read", { mode: "latest" });
    await s.handle(sam, "cloud.state.read", { mode: "latest" });
    const before = await s.changeMark();
    await s.handle(alex, "cloud.state.read", { mode: "latest" });
    expect(await s.changeMark()).toBe(before);
    await s.handle(scout, "cloud.post.create", { clientId: crypto.randomUUID(), text: "Found it." });
    const after = await s.changeMark();
    expect(after).not.toBe(before);
    await s.handle(sam, "cloud.state.read", { mode: "latest" });
    expect(await s.changeMark()).toBe(after);
  });
});

describe("widgets in Posts", () => {
  type Snapshot = import("@zo-feed/contracts").NativeWidgetSnapshot;
  const read = (s: Server, caller: Caller, extra: Record<string, unknown> = {}) =>
    s.handle(caller, "cloud.state.read", { mode: "latest", ...extra }) as Promise<FeedState>;
  const say = (s: Server, caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
    s.handle(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra }) as Promise<{ id: string }>;
  const widgetOf = (state: FeedState, postId: string) =>
    state.posts.find((p) => p.id === postId)!.artifacts.find((a) => a.kind === "native_widget")!;
  const poll = {
    type: "poll",
    title: "Lunch",
    choices: [
      { id: "tacos", label: "Tacos" },
      { id: "pho", label: "Pho" },
    ],
    results: "always",
    voters: "named",
  };

  test("a poll is voted on by each person once, and each reader sees their own vote", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "Where to?", { widgets: [poll] });
    const first = widgetOf(await read(s, alex), asked.id);
    expect(first.name).toBe("Lunch");
    const id = first.id;
    const vote = (caller: Caller, choiceId: string | null) =>
      s.handle(caller, "cloud.widget.mutate", {
        artifactId: id,
        versionId: first.versionId,
        expectedRevision: 0,
        intentId: crypto.randomUUID(),
        mutation: { operation: "vote", choiceId },
      }) as Promise<Snapshot>;
    await vote(sam, "tacos");
    await vote(jo, "pho");
    const mine = await vote(sam, "pho");
    expect(mine.ownResponse).toBe("pho");
    expect(mine.counts).toEqual({ pho: 2 });
    expect(mine.participants?.map((p) => p.name).sort()).toEqual(["Jo Lindqvist", "Sam Okafor"]);
    const seen = widgetOf(await read(s, alex), asked.id).nativeWidget!;
    expect(seen.ownResponse).toBeNull();
    expect(seen.counts).toEqual({ pho: 2 });
    // The Post keeps its text above the poll, in order.
    const body = (await read(s, alex)).posts.find((p) => p.id === asked.id)!.body!;
    expect(body.parts.map((part) => part.kind)).toEqual(["text", "native_widget"]);
    expect((await refusal(vote(sam, "sushi"))).message).toContain("isn't in the poll");
    // Agents read it in plain words.
    const listed = (await s.handle(scout, "cloud.widget.list", { postId: asked.id })) as {
      widgets: { summary: string; open: boolean }[];
    };
    expect(listed.widgets[0]!.summary).toContain("- Pho: 2 (Jo Lindqvist, Sam Okafor)");
    expect(listed.widgets[0]!.open).toBe(true);
  });

  test("results after voting stay hidden until you vote or it closes, and only its maker closes it", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "Pick one", { widgets: [{ ...poll, results: "after_voting" }] });
    const widget = widgetOf(await read(s, alex), asked.id);
    await s.handle(sam, "cloud.widget.respond", {
      widgetId: widget.id,
      mutation: { operation: "vote", choiceId: "tacos" },
    });
    expect(widgetOf(await read(s, jo), asked.id).nativeWidget!.counts).toBeNull();
    expect(widgetOf(await read(s, sam), asked.id).nativeWidget!.counts).toEqual({ tacos: 1 });
    const closed = { ...widget.nativeWidget!.definition, closed: true };
    expect(
      (await refusal(s.handle(sam, "cloud.widget.update", { artifactId: widget.id, definition: closed }))).message,
    ).toContain("Only whoever posted");
    // Answered already: the choices stay, but it can still be closed.
    const renamed = { ...widget.nativeWidget!.definition, title: "Dinner" };
    expect(
      (await refusal(s.handle(alex, "cloud.widget.update", { artifactId: widget.id, definition: renamed }))).message,
    ).toContain("answered already");
    await s.handle(alex, "cloud.widget.update", { artifactId: widget.id, definition: closed });
    expect(widgetOf(await read(s, jo), asked.id).nativeWidget!.counts).toEqual({ tacos: 1 });
    expect(
      (
        await refusal(
          s.handle(jo, "cloud.widget.respond", {
            widgetId: widget.id,
            mutation: { operation: "vote", choiceId: "pho" },
          }),
        )
      ).message,
    ).toContain("closed");
  });

  test("a poll that takes several choices counts each pick, and picks replace a person's earlier ones", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "Snacks?", {
      widgets: [{ ...poll, multiple: true, choices: [...poll.choices, { id: "pizza", label: "Pizza" }] }],
    });
    const id = widgetOf(await read(s, alex), asked.id).id;
    const choose = (caller: Caller, choiceIds: string[]) =>
      s.handle(caller, "cloud.widget.respond", {
        widgetId: id,
        mutation: { operation: "choose", choiceIds },
      }) as Promise<{
        widget: Snapshot;
        summary: string;
      }>;
    await choose(sam, ["tacos", "pho"]);
    await choose(jo, ["pho"]);
    let mine = (await choose(sam, ["pho", "pizza"])).widget;
    expect(mine.ownResponses?.sort()).toEqual(["pho", "pizza"]);
    expect(mine.counts).toEqual({ pho: 2, pizza: 1 });
    expect(mine.responseCount).toBe(2);
    // A plain vote on it picks just that one.
    mine = (
      (await s.handle(sam, "cloud.widget.respond", {
        widgetId: id,
        mutation: { operation: "vote", choiceId: "tacos" },
      })) as { widget: Snapshot }
    ).widget;
    expect(mine.ownResponses).toEqual(["tacos"]);
    const { summary } = await choose(jo, []);
    expect(summary).toContain("several choices each");
    expect(summary).toContain("Tacos, choice id tacos: 1 (Sam Okafor)");
    expect(widgetOf(await read(s, alex), asked.id).nativeWidget!.counts).toEqual({ tacos: 1 });
  });

  test("find a time: people pick what works, and picking the time closes it", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "When can we meet?", {
      widgets: [
        {
          type: "schedule",
          timeZone: "America/New_York",
          slots: [
            { id: "mon", startsAt: "2026-12-14T15:00:00Z", endsAt: "2026-12-14T16:00:00Z" },
            { id: "tue", startsAt: "2026-12-15T15:00:00Z" },
          ],
        },
      ],
    });
    const widget = widgetOf(await read(s, alex), asked.id);
    expect(widget.name).toBe("When can we meet?");
    const pick = (caller: Caller, choiceIds: string[]) =>
      s.handle(caller, "cloud.widget.respond", { widgetId: widget.id, mutation: { operation: "choose", choiceIds } });
    await pick(sam, ["mon", "tue"]);
    await pick(jo, ["tue"]);
    expect((await refusal(pick(jo, ["wed"]))).message).toContain("isn't one of the choices");
    const seen = widgetOf(await read(s, alex), asked.id).nativeWidget!;
    expect(seen.counts).toEqual({ mon: 1, tue: 2 });
    expect(seen.participants?.length).toBe(3);
    await s.handle(alex, "cloud.widget.update", {
      artifactId: widget.id,
      definition: { ...seen.definition, chosen: "tue" },
    });
    expect((await refusal(pick(sam, ["mon"]))).message).toContain("closed");
    const listed = (await s.handle(scout, "cloud.widget.list", { postId: asked.id })) as {
      widgets: { summary: string; open: boolean }[];
    };
    expect(listed.widgets[0]!.open).toBe(false);
    expect(listed.widgets[0]!.summary).toMatch(/Tue, Dec 15.{1,4}10:00 AM EST/);
    expect(listed.widgets[0]!.summary).toContain("2 (Sam Okafor, Jo Lindqvist), the time picked");
  });

  test("questions answered in words, read by everyone or only whoever asked", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "Tell me about the trip", {
      widgets: [
        {
          type: "form",
          answers: "author",
          fields: [
            { id: "diet", label: "Dietary needs", required: true },
            { id: "notes", label: "Anything else", kind: "long" },
          ],
        },
      ],
    });
    const id = widgetOf(await read(s, alex), asked.id).id;
    const submit = (caller: Caller, answers: Record<string, string>) =>
      s.handle(caller, "cloud.widget.respond", {
        widgetId: id,
        mutation: { operation: "submit", answers },
      }) as Promise<{
        widget: Snapshot;
        summary: string;
      }>;
    expect((await refusal(submit(sam, { notes: "Window seat" }))).message).toContain('Answer "Dietary needs"');
    const own = await submit(sam, { diet: "Vegetarian", notes: "Window seat" });
    expect(own.widget.ownAnswers).toEqual({ diet: "Vegetarian", notes: "Window seat" });
    expect(own.widget.responses).toBeUndefined();
    await submit(jo, { diet: "None" });
    // Only whoever asked reads everyone's answers.
    const author = widgetOf(await read(s, alex), asked.id).nativeWidget!;
    expect(author.responseCount).toBe(2);
    expect(author.responses?.map((r) => [r.name, r.answers.diet]).sort()).toEqual([
      ["Jo Lindqvist", "None"],
      ["Sam Okafor", "Vegetarian"],
    ]);
    const other = (await s.handle(scout, "cloud.widget.list", { postId: asked.id })) as {
      widgets: { summary: string }[];
    };
    expect(other.widgets[0]!.summary).toContain("only whoever asked reads the answers");
    expect(other.widgets[0]!.summary).not.toContain("Vegetarian");
    // All blank takes the answers back.
    expect((await submit(jo, { diet: "" })).widget.ownAnswers).toEqual({});
  });

  test("an approval past its closing time takes no decision", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "Sign off?", {
      widgets: [{ type: "approval", title: "Budget", closesAt: "2020-01-01T00:00:00Z" }],
    });
    const id = widgetOf(await read(s, alex), asked.id).id;
    expect(
      (
        await refusal(
          s.handle(sam, "cloud.widget.respond", {
            widgetId: id,
            mutation: { operation: "decide", decision: "approved" },
          }),
        )
      ).message,
    ).toContain("closed");
  });

  test("a list anyone may add to, ticked together", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "What should we bring?", {
      widgets: [
        { type: "checklist", title: "Bring", mode: "shared", adding: "anyone", items: [{ id: "cups", label: "Cups" }] },
      ],
    });
    const id = widgetOf(await read(s, alex), asked.id).id;
    const respond = (caller: Caller, mutation: Record<string, unknown>) =>
      s.handle(caller, "cloud.widget.respond", { widgetId: id, mutation }) as Promise<{
        widget: Snapshot;
        summary: string;
      }>;
    await respond(sam, { operation: "add", itemId: "ice", label: "Ice" });
    // Adding the same item again, as a retry would, adds nothing.
    await respond(sam, { operation: "add", itemId: "ice", label: "Ice" });
    const ticked = await respond(jo, { operation: "check", itemId: "ice", completed: true });
    expect(ticked.widget.definition.type === "checklist" && ticked.widget.definition.items.map((i) => i.label)).toEqual(
      ["Cups", "Ice"],
    );
    expect(ticked.widget.completed).toEqual({ ice: true });
    expect(ticked.widget.completedBy?.ice?.name).toBe("Jo Lindqvist");
    expect(ticked.summary).toContain("[x] Ice (ticked by Jo Lindqvist), added by Sam Okafor");
    expect(widgetOf(await read(s, alex), asked.id).nativeWidget!.completed).toEqual({ ice: true });
    // A list only its maker adds to refuses everyone else.
    const closedList = await say(s, alex, "Mine", {
      widgets: [{ type: "checklist", title: "Mine", items: [{ id: "a", label: "A" }] }],
    });
    const other = widgetOf(await read(s, alex), closedList.id).id;
    expect(
      (
        await refusal(
          s.handle(sam, "cloud.widget.respond", {
            widgetId: other,
            mutation: { operation: "add", itemId: "b", label: "B" },
          }),
        )
      ).message,
    ).toContain("Only the list's maker");
  });

  test("an approval is decided by whoever the Post tags, and the asker hears what was decided", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "@sam_okafor can we ship it?", {
      widgets: [{ type: "approval", title: "Ship the pricing page", details: "Copy is final." }],
    });
    const id = widgetOf(await read(s, alex), asked.id).id;
    const decide = (caller: Caller, decision: string | null, note = "") =>
      s.handle(caller, "cloud.widget.respond", { widgetId: id, mutation: { operation: "decide", decision, note } });
    expect(widgetOf(await read(s, jo), asked.id).nativeWidget!.canDecide).toBe(false);
    expect((await refusal(decide(jo, "approved"))).message).toContain("Only the people this Post tags");
    const seen = widgetOf(await read(s, sam), asked.id).nativeWidget!;
    expect(seen.canDecide).toBe(true);
    expect(seen.approvers?.map((p) => p.name)).toEqual(["Sam Okafor"]);
    await decide(sam, "approved", "Go");
    const after = widgetOf(await read(s, alex), asked.id).nativeWidget!;
    expect(after.decision).toMatchObject({ value: "approved", note: "Go", by: { name: "Sam Okafor" } });
    const alexTold = (await read(s, alex)).notifications.map((n) => [n.kind, n.title]);
    expect(alexTold).toContainEqual(["post.decided", "Sam Okafor approved “Ship the pricing page”"]);
    expect((await refusal(decide(jo, null))).code).not.toBe("none");
  });

  test("an approval an agent asked for is sent back to it once a person decides", async () => {
    const agents = localAgents((_agent, text) => (text.includes("approved") ? "Shipping now." : "(no reply)"));
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const asked = await say(s, scout, "May I deploy? @sam_okafor", {
      widgets: [{ type: "approval", title: "Deploy to production" }],
    });
    const id = widgetOf(await read(s, sam), asked.id).id;
    await s.handle(sam, "cloud.widget.respond", {
      widgetId: id,
      mutation: { operation: "decide", decision: "approved", note: "" },
    });
    expect(agents.sent).toHaveLength(1);
    expect(agents.sent[0]!.text).toContain('Sam Okafor approved what you asked for in Zo Feed: "Deploy to production"');
    const state = await read(s, sam);
    expect(state.posts.find((p) => p.parentId === asked.id)?.text).toBe("Shipping now.");
  });

  test("a tagged agent reads a thread's widgets with every answer, and the Widgets tab finds them", async () => {
    const agents = localAgents(() => "Tacos it is.");
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const asked = await say(s, alex, "Vote please", { widgets: [poll] });
    const id = widgetOf(await read(s, alex), asked.id).id;
    await s.handle(jo, "cloud.widget.respond", { widgetId: id, mutation: { operation: "vote", choiceId: "tacos" } });
    await say(s, alex, "@scout what won?", { parentId: asked.id });
    expect(agents.sent[0]!.text).toContain(`poll "Lunch", widget id ${id}, 1 voted:`);
    expect(agents.sent[0]!.text).toContain("- Tacos: 1 (Jo Lindqvist)");
    await say(s, alex, "No widget here");
    const tab = await read(s, alex, { scopeId: (await read(s, alex)).homeId, postFilter: "widgets" });
    expect(tab.posts.map((p) => p.id)).toEqual([asked.id]);
  });

  test("editing a Post keeps its widgets and their answers, and drops one it leaves out", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const asked = await say(s, alex, "Two questions", {
      widgets: [poll, { type: "approval", title: "Book it" }],
    });
    const before = (await read(s, alex)).posts.find((p) => p.id === asked.id)!;
    const [kept, dropped] = before.artifacts.filter((a) => a.kind === "native_widget");
    await s.handle(sam, "cloud.widget.respond", {
      widgetId: kept!.id,
      mutation: { operation: "vote", choiceId: "pho" },
    });
    await s.handle(alex, "cloud.post.update", {
      postId: asked.id,
      revision: 1,
      body: {
        version: 1,
        parts: [
          { id: "text", kind: "text", text: "One question" },
          { id: "w1", kind: "native_widget", widget: { artifactId: kept!.id } },
        ],
      },
    });
    const after = (await read(s, alex)).posts.find((p) => p.id === asked.id)!;
    const widgets = after.artifacts.filter((a) => a.kind === "native_widget");
    expect(widgets.map((w) => w.id)).toEqual([kept!.id]);
    expect(widgets[0]!.nativeWidget!.counts).toEqual({ pho: 1 });
    expect(dropped).toBeDefined();
    // Someone else's widget can't be taken into a Post.
    const other = await say(s, sam, "Mine", { widgets: [poll] });
    const theirs = widgetOf(await read(s, sam), other.id).id;
    expect(
      (
        await refusal(
          s.handle(alex, "cloud.post.update", {
            postId: asked.id,
            revision: 2,
            body: { version: 1, parts: [{ id: "w", kind: "native_widget", widget: { artifactId: theirs } }] },
          }),
        )
      ).message,
    ).toContain("only its own widgets");
  });
});

describe("what an agent reads of a widget", () => {
  const vote = (owner: string, value: string): AnswerRow => ({
    owner,
    key: "vote",
    value,
    actor_id: owner,
    note: "",
    updated_at: "2026-01-01T00:00:00Z",
  });
  const poll = (definition: Record<string, unknown>, answers: AnswerRow[]): WidgetRow => ({
    id: "wdg_poll",
    post_id: "pst_1",
    space_id: "home",
    author_id: "usr_alex",
    position: 0,
    type: "poll",
    definition: nativeWidgetDefinitionSchema.parse({
      type: "poll",
      title: "Lunch",
      choices: [
        { id: "pho", label: "Pho" },
        { id: "tacos", label: "Tacos" },
      ],
      ...definition,
    }),
    version: 1,
    revision: 0,
    created_at: "2026-01-01T00:00:00Z",
    answers,
  });
  const names = (id: string) => ({ usr_sam: "Sam Okafor", usr_jo: "Jo Lindqvist" })[id] ?? id;

  test("an untitled poll is named by the question its Post asks", () => {
    const row = { ...poll({ title: "" }, []), post_text: "Where should lunch be on Friday?\nVote by noon." };
    expect(summaryOf(row, names, "agt_scout")).toContain('poll "Where should lunch be on Friday?"');
    expect(summaryOf(poll({ title: "" }, []), names, "agt_scout")).toContain('poll "Poll"');
  });

  test("a poll shows its results unless it hides them until you vote", () => {
    expect(poll({}, []).definition).toMatchObject({ results: "always" });
    const hidden = summaryOf(
      poll({ results: "after_voting", voters: "named" }, [vote("usr_sam", "pho")]),
      names,
      "agt_scout",
    );
    expect(hidden).toContain("results show only after you vote");
    expect(hidden).not.toContain("Sam Okafor");
    const voted = summaryOf(
      poll({ results: "after_voting", voters: "named" }, [vote("usr_sam", "pho"), vote("agt_scout", "tacos")]),
      names,
      "agt_scout",
    );
    expect(voted).toContain("- Pho: 1 (Sam Okafor)");
    expect(voted).toContain("- Tacos: 1 (agt_scout), your vote");
  });

  test("a totals-only poll names no one", () => {
    const totals = summaryOf(
      poll({ voters: "totals" }, [vote("usr_sam", "pho"), vote("usr_jo", "pho")]),
      names,
      "agt_scout",
    );
    expect(totals).toContain("- Pho: 2");
    expect(totals).toContain("totals only");
    expect(totals).not.toContain("Sam Okafor");
  });
});

describe("moving an earlier install into the workspace's own database and folder", () => {
  test("every row comes over once, files keep their ids, and the old copies go", async () => {
    const files = localFiles();
    const old = await createLocalServer({ everywhere: EVERYONE, files });
    const home = ((await old.server.handle(alex, "cloud.bootstrap")) as FeedState).homeId;
    const first = (await old.server.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Kickoff notes",
    })) as { id: string };
    const reply = (await old.server.handle(sam, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "Thanks",
      parentId: first.id,
    })) as { id: string };
    await old.server.handle(sam, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "And a reply to the reply",
      parentId: reply.id,
    });
    await old.server.handle(sam, "cloud.post.react", { postId: first.id, kind: "like", active: true });
    const data = new TextEncoder().encode("plan bytes");
    const prepared = (await old.server.handle(alex, "artifact.upload.prepare", {
      resourceId: home,
      payload: { size: data.length, mimeType: "text/plain" },
    })) as { uploadIntentId: string; uploadUrl: string };
    files.put(prepared.uploadUrl.replace("local-upload:", ""), data);
    const { artifactId } = (await old.server.handle(alex, "artifact.upload.complete", {
      resourceId: home,
      payload: { uploadIntentId: prepared.uploadIntentId, name: "Plan.txt", kind: "uploaded_file" },
    })) as { artifactId: string };
    await old.server.handle(alex, "cloud.post.create", {
      clientId: crypto.randomUUID(),
      text: "The plan",
      artifactIds: [artifactId],
    });
    // A protected install predates the event log and recorded no file folder.
    await old.db.run([{ sql: `delete from mcp_event` }, { sql: `update file set store_folder_id = null` }]);
    const [oldStoreId] = (await old.db.run([
      { sql: `select to_json(store_file_id)::text as data from file where id = $1`, params: [artifactId] },
    ])) as [string];

    const fresh = await testDb();
    await migrate(fresh);
    expect(await copyFeed(old.db, fresh, "db_old")).toBe(true);
    expect(await copyFeed(old.db, fresh, "db_old")).toBe(false);
    expect(await untouchedSinceCopy(old.db, fresh, "db_old")).toBe(true);
    // A newer install can have data outside the legacy copy, even with the same change count.
    await old.db.run([{ sql: `insert into mcp_event (id, name) values ('evt_test', 'test')` }]);
    expect(await untouchedSinceCopy(old.db, fresh, "db_old")).toBe(false);
    await old.db.run([{ sql: `delete from mcp_event` }]);
    const moved = createServer({
      db: fresh,
      directory: localDirectory(SAMPLE_WORKSPACE, { grp_every_editors: EVERYONE.editors }),
      config: { workspaceId: LOCAL_WORKSPACE_ID },
      agents: localAgents(undefined, 4000),
      groups: localGroups(),
      files,
      tags: localTags(),
    });
    const thread = (await moved.handle(sam, "cloud.post.thread.read", { postId: first.id })) as {
      posts?: CloudPost[];
    };
    expect(JSON.stringify(thread)).toContain("And a reply to the reply");
    const state = (await moved.handle(sam, "cloud.bootstrap")) as FeedState;
    expect(state.homeId).toBe(home);
    expect(state.posts.find((p) => p.id === first.id)).toMatchObject({ liked: true, likes: 1 });

    expect(await filesToMove(fresh)).toBe(1);
    expect(await moveFiles(fresh, files, { budgetMs: 10_000 })).toBe(0);
    const [row] = (await fresh.run([
      {
        sql: `select json_build_object('store', store_file_id, 'folder', store_folder_id)::text as data from file where id = $1`,
        params: [artifactId],
      },
    ])) as [{ store: string; folder: string }];
    expect(row.folder).toBe(files.place);
    expect(row.store).not.toBe(oldStoreId);
    expect(files.bytes(oldStoreId)).toBeNull();
    expect(new TextDecoder().decode(files.bytes(row.store)!)).toBe("plan bytes");

    expect(await stillToMove(fresh, "db_old")).toBe(true);
    // A Post the old server took while the Website was moving comes over in the catch-up; the old
    // database is then kept, since a change to a row already copied would not come over.
    await old.server.handle(alex, "cloud.post.create", { clientId: crypto.randomUUID(), text: "Too late" });
    expect(await untouchedSinceCopy(old.db, fresh, "db_old")).toBe(false);
    await catchUp(old.db, fresh, "db_old");
    await catchUp(old.db, fresh, "db_old");
    expect(await stillToMove(fresh, "db_old")).toBe(false);
    const [late] = (await fresh.run([
      { sql: `select to_json(count(*))::text as data from post where text = 'Too late'` },
    ])) as [number];
    expect(Number(late)).toBe(1);
  });

  test("a copy into a database that already holds a feed is refused", async () => {
    const old = await createLocalServer({ everywhere: EVERYONE });
    await old.server.handle(alex, "cloud.bootstrap");
    const other = await createLocalServer({ everywhere: EVERYONE });
    await other.server.handle(alex, "cloud.bootstrap");
    await expect(copyFeed(old.db, other.db, "db_old")).rejects.toThrow("already holds a feed");
  });

  test("an earlier database on an older schema is brought up to date, then copied", async () => {
    const old = await testDb();
    // As an install from before photo previews would have it.
    await old.migrate([{ sql: MIGRATION_TABLE }]);
    for (const migration of MIGRATIONS.slice(0, 11))
      await old.migrate([
        ...migration.statements.map((sql) => ({ sql })),
        { sql: `insert into migration (name) values ($1)`, params: [migration.name] },
      ]);
    await old.run([
      {
        sql: `insert into space (id, name, handle, home, created_by) values ('spc_home', 'Home', 'home', true, 'usr_alex')`,
      },
      {
        sql: `insert into topic (id, name, tags, created_by, tag_names) values ('top_1', 'Launch', '{tag_launch}', 'usr_alex', '{launch}')`,
      },
    ]);
    const fresh = await testDb();
    await migrate(fresh);
    expect(await copyFeed(old, fresh, "db_old")).toBe(true);
    const [names] = (await fresh.run([
      {
        sql: `select json_agg(name order by name)::text as data from (select name from space union all select name from topic) n`,
      },
    ])) as [string[]];
    expect(names).toEqual(["Home", "Launch"]);
  });
});

describe("local and external MCP agents", () => {
  const sayOn = (s: Server, caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
    s.handle(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra }) as Promise<{ id: string }>;
  const readOn = (s: Server, caller: Caller) =>
    s.handle(caller, "cloud.state.read", { mode: "latest" }) as Promise<FeedState>;

  test("hourly clients stay eligible between checks and can claim an older mention", async () => {
    const { server: s, db } = await createLocalServer({ everywhere: EVERYONE });
    const { agent } = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Helper", runtime: "claude",
    })) as { agent: { id: string; handle: string } };
    const { channel } = (await s.handle(alex, "cloud.channel.create", {
      name: "Messages", kind: "imessage", agentId: agent.id,
    })) as { channel: { id: string; kind: "imessage" } };
    await s.pollExternalAgent(agent.id, { hourly: true });
    await s.pollChannel(channel, { hourly: true });
    const post = await sayOn(s, alex, `@${agent.handle} summarize this`);
    await db.run([
      { sql: "update external_agent set last_seen_at = now() - interval '55 minutes'" },
      { sql: "update channel set last_seen_at = now() - interval '55 minutes'" },
      { sql: "update agent_turn set created_at = now() - interval '50 minutes'" },
    ]);
    const feed = await readOn(s, alex);
    expect(feed.agents).toContainEqual(expect.objectContaining({ id: agent.id, connectedNow: true }));
    expect(feed.channels).toContainEqual(expect.objectContaining({ id: channel.id, connectedNow: true }));
    const poll = await s.pollExternalAgent(agent.id, { hourly: true });
    expect(poll?.turns.map(t => t.postId)).toEqual([post.id]);
    await db.run([
      { sql: "update external_agent set last_seen_at = now() - interval '63 minutes'" },
      { sql: "update channel set last_seen_at = now() - interval '63 minutes'" },
    ]);
    const offline = await readOn(s, alex);
    expect(offline.agents).toContainEqual(expect.objectContaining({ id: agent.id, connectedNow: false }));
    expect(offline.channels).toContainEqual(expect.objectContaining({ id: channel.id, connectedNow: false }));
  });

  test("an owner creates a local agent, tags it, and the runner polls and replies with notifications", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const created = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Gemini",
      runtime: "gemini",
      machineName: "Alex MacBook",
      cwd: "/Users/alex/project",
    })) as { agent: { id: string; handle: string; runtime: string }; token: string };

    expect(created.agent.id).toMatch(/^ext_/);
    expect(created.agent.runtime).toBe("gemini");
    expect(created.token).toMatch(/^zfagent_/);

    // Authenticates with bearer token; list never leaks the raw token.
    const authed = await s.authenticateExternalAgent(created.token);
    expect(authed?.id).toBe(created.agent.id);
    expect(await s.authenticateExternalAgent("zfagent_wrong_token_000000000000000000")).toBeNull();
    const listed = (await s.handle(alex, "cloud.local_agent.list", {})) as { agents: Record<string, unknown>[] };
    expect(listed.agents).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(created.token);

    // Visible even when caller.agents only lists Zo cloud agents (empty Set).
    const viewerState = (await s.handle({ ...alex, agents: new Set<string>() }, "cloud.state.read", {
      mode: "latest",
    })) as FeedState;
    expect((viewerState.agents ?? []).map((a) => a.id)).toContain(created.agent.id);

    // Tagging the local agent queues a pull turn without needing cloud Zo agents.
    const made = await sayOn(s, { ...alex, via: { kind: "web", label: null } }, `@${created.agent.handle} summarize the roadmap`);
    const next = await sayOn(s, alex, `@${created.agent.handle} also list dates`, { parentId: made.id });
    const peek = await s.pollExternalAgent(created.agent.id, { claim: false });
    expect(peek?.turns.map((turn) => turn.postId)).toEqual([made.id]);
    expect(peek?.turns[0]?.directPost).toBe(true);
    const polls = await Promise.all([
      s.pollExternalAgent(created.agent.id, { machineName: "Alex MacBook", model: "gemini-2.5-pro" }),
      s.pollExternalAgent(created.agent.id),
    ]);
    const claimed = polls.flatMap((poll) => poll!.turns);
    expect(claimed).toHaveLength(1);
    const turn = claimed[0]!;
    expect(turn.postId).toBe(made.id);
    expect(turn.prompt).toContain("summarize the roadmap");

    // The next message in this thread waits until the first answer is posted.
    const polledAgain = await s.pollExternalAgent(created.agent.id);
    expect(polledAgain?.turns).toHaveLength(0);

    // Runner posts the reply back and notifies the asker.
    const done = await s.completeExternalAgentTurn(created.agent.id, {
      turnId: turn.turnId,
      status: "answered",
      text: "Roadmap looks clean — shipping local agents next!",
    });
    expect(done.ok).toBe(true);
    expect(done.postId).toBeTruthy();
    const following = await s.pollExternalAgent(created.agent.id);
    expect(following?.turns.map((t) => t.postId)).toEqual([next.id]);
    expect(following?.turns[0]?.directPost).toBe(false);

    const after = await readOn(s, alex);
    const reply = after.posts.find((p) => p.id === done.postId);
    expect(reply?.author.id).toBe(created.agent.id);
    expect(reply?.parentId).toBe(made.id);
    expect(reply?.text).toContain("Roadmap looks clean");
    expect((after.agents ?? []).find((a) => a.id === created.agent.id)?.connectedNow).toBe(true);
  });

  test("Muse connects over Streamable HTTP MCP, reads pending mentions, and replies", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const created = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Muse",
      runtime: "muse",
      description: "Scheduled creative assistant",
    })) as { agent: { id: string; handle: string }; token: string };
    const ext = (await s.authenticateExternalAgent(created.token))!;

    const init = await handleMcpRequest(s, ext, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(init.status).toBe(200);
    expect((init.body as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe("pronto-zo-feed");

    const tools = await handleMcpRequest(s, ext, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = (tools.body as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect(names).toContain("pronto_mentions_pending");
    expect(names).toContain("pronto_turn_reply");

    const asked = await sayOn(s, alex, `@${created.agent.handle} draft three launch headlines`);
    const pendingRes = await handleMcpRequest(s, ext, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "pronto_mentions_pending", arguments: {} },
    });
    const pendingPayload = JSON.parse(
      (pendingRes.body as { result: { content: { text: string }[] } }).result.content[0]!.text,
    ) as { pending: { turnId: string; postId: string }[] };
    expect(pendingPayload.pending).toHaveLength(1);
    expect(pendingPayload.pending[0]!.postId).toBe(asked.id);

    const replyRes = await handleMcpRequest(s, ext, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "pronto_turn_reply",
        arguments: { turnId: pendingPayload.pending[0]!.turnId, text: "1. Calm feed. 2. Your Zo, shared. 3. Ready." },
      },
    });
    const replyPayload = JSON.parse(
      (replyRes.body as { result: { content: { text: string }[] } }).result.content[0]!.text,
    ) as { ok: boolean; postId: string };
    expect(replyPayload.ok).toBe(true);
    expect((await readOn(s, alex)).posts.find((p) => p.id === replyPayload.postId)?.text).toContain("Calm feed");
  });

  test("rotating tokens, pausing, space access, and deleting a local agent", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const created = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Codex",
      runtime: "codex",
      everywhereRole: null,
    })) as { agent: { id: string; handle: string }; token: string };

    // Non-owners cannot manage connected agents.
    expect((await refusal(s.handle(sam, "cloud.local_agent.list", {}))).message).toContain("Only a Cloud owner");

    // Without Space access, tagging records not_in_space rather than queueing.
    const homeId = (await readOn(s, alex)).homeId;
    await s.handle(alex, "cloud.space.access.set", { spaceId: homeId, actorId: created.agent.id, role: "editor" });
    await s.handle(alex, "cloud.local_agent.update", { agentId: created.agent.id, paused: true, model: "gpt-5.4" });
    await sayOn(s, alex, `@${created.agent.handle} hello while paused`);
    expect((await s.pollExternalAgent(created.agent.id))?.turns).toHaveLength(0);

    // Rotating token immediately invalidates the old one.
    const rotated = (await s.handle(alex, "cloud.local_agent.rotate_token", { agentId: created.agent.id })) as {
      token: string;
    };
    expect(await s.authenticateExternalAgent(created.token)).toBeNull();
    expect((await s.authenticateExternalAgent(rotated.token))?.id).toBe(created.agent.id);

    // Deleting removes the agent and invalidates its token.
    await s.handle(alex, "cloud.local_agent.delete", { agentId: created.agent.id });
    expect(await s.authenticateExternalAgent(rotated.token)).toBeNull();
  });

  test("owner-added agents edit current and future Spaces unless scoped at creation", async () => {
    const { server: s } = await createLocalServer();
    const home = (await readOn(s, alex)).homeId;
    const agentId = (data: unknown) => (data as { agent: { id: string } }).agent.id;
    const guide = (id: string) => s.handle({ kind: "agent", id }, "guide") as Promise<{
      spaces: { id: string; canPost: boolean; canManage: boolean }[];
    }>;
    const all = agentId(await s.handle(alex, "cloud.local_agent.create", {
      name: "Local", runtime: "codex", accessMode: "contained",
    }));
    const selected = { name: "External", runtime: "muse", role: "editor", spaceIds: [home] };
    const create = "cloud.local_agent.create_scoped";
    const one = agentId(await s.handle(alex, create, selected));
    const later = (await s.handle(alex, "cloud.space.create", { name: "Research" }) as { id: string }).id;
    expect((await guide(all)).spaces).toEqual(expect.arrayContaining([home, later].map((id) =>
      expect.objectContaining({ id, canPost: true, canManage: false }))));
    expect((await guide(one)).spaces).toEqual([expect.objectContaining({ id: home, canPost: true })]);
    expect((await refusal(s.handle({ kind: "agent", id: one }, "cloud.post.create", {
      text: "Outside scope", destinationId: later,
    }))).code).not.toBe("none");
    const viewer = agentId(await s.handle(alex, create, { ...selected, role: "viewer", spaceIds: [home, later, later] }));
    expect((await guide(viewer)).spaces.map((space) => space.canPost)).toEqual([false, false]);
    expect((await refusal(s.handle(sam, create, selected))).message).toContain("Only a Cloud owner");
    for (const spaceIds of [[], [home, "unknown"], ["*"]]) {
      await expect(s.handle(alex, create, { ...selected, spaceIds })).rejects.toThrow();
    }
    await expect(s.handle(alex, create, { ...selected, everywhereRole: "editor" })).rejects.toThrow();
    await expect(s.handle(alex, "cloud.local_agent.create", selected)).rejects.toThrow();
    await expect(s.handle(alex, "cloud.local_agent.create", { payload: { name: "Helper" }, spaceIds: [home] })).rejects.toThrow();
    expect((await s.handle(alex, "cloud.local_agent.list") as { agents: unknown[] }).agents).toHaveLength(3);
  });

  test("channel redelivery records one post and sends the saved turn to a fallback once", async () => {
    const attempts: string[] = [];
    const agents = localAgents(() => "Done", 0);
    const send = agents.send;
    agents.send = async (id, text, session) => {
      const [pending] = await db.run([{
        sql: "select to_json(count(*))::text as data from agent_turn where status = 'running' and agent_id = $1",
        params: [id],
      }]);
      attempts.push(id + ":" + pending);
      if (id === scout.id) throw Object.assign(new Error("Refused"), { code: "payload_too_large" });
      return send(id, text, session);
    };
    const { server: s, db } = await createLocalServer({ agents, everywhere: EVERYONE });
    const { channel } = await s.handle(alex, "cloud.channel.create", {
      kind: "imessage", name: "Messages", triggerTag: "@helper", agentId: scout.id, fallbackAgentId: "agt_ledger",
    }) as { channel: { id: string } };
    const ask = (externalChatId = "direct", externalMessageId = "one") => s.ingestChannelMessage(channel.id, {
      externalChatId, externalMessageId, replyToExternalId: "same-parent",
      text: "@helper recap", isGroup: false, sender: { handle: "alex@example.test", isOwner: true },
    });
    await Promise.all([ask(), ask()]);
    await ask();
    expect(attempts).toEqual(["agt_scout:1", "agt_ledger:1"]);
    const state = await readOn(s, alex);
    expect(state.posts).toHaveLength(2);
    expect(state.posts.filter(p => p.text === "Done")).toHaveLength(1);
    expect((await s.pollChannel({ id: channel.id, kind: "imessage" }))?.outbox).toHaveLength(1);
    await ask("direct", "two");
    await ask("different-chat");
    expect(agents.sent).toHaveLength(3);
  });

  test("a relay check collects a Zo agent's answer without anyone opening the feed", async () => {
    const agents = localAgents(() => "Done", 0);
    const outcome = agents.outcome;
    let working = true;
    agents.outcome = async (...args) => (working ? { state: "running" } : outcome(...args));
    const { server: s, db } = await createLocalServer({ agents, everywhere: EVERYONE });
    const { channel } = await s.handle(alex, "cloud.channel.create", {
      kind: "imessage", name: "Messages", triggerTag: "@helper", agentId: scout.id,
    }) as { channel: { id: string; kind: "imessage" } };
    expect(await s.pollChannel(channel)).toMatchObject({ waiting: false, outbox: [] });
    await s.ingestChannelMessage(channel.id, {
      externalChatId: "direct", externalMessageId: "one", text: "@helper recap", isGroup: false,
      sender: { handle: "alex@example.test", isOwner: true },
    });
    expect(await s.pollChannel(channel)).toMatchObject({ waiting: true, outbox: [] });
    working = false;
    const done = await s.pollChannel(channel);
    expect(done).toMatchObject({ waiting: true, outbox: [{ text: "Done" }] });
    await s.ackChannelOutbox(channel.id, [{ id: done!.outbox[0]!.id, status: "sent" }]);
    await db.run([{ sql: "update agent_turn set settled_at = now() - interval '2 minutes'" }]);
    expect(await s.pollChannel(channel)).toMatchObject({ waiting: false, outbox: [] });
  });

  test("a relay retry during file upload cannot publish an unfinished prompt or duplicate the file", async () => {
    const { server: s, files } = await createLocalServer();
    const { agent } = await s.handle(alex, "cloud.local_agent.create", {
      name: "Assistant", runtime: "codex", everywhereRole: "editor",
    }) as { agent: { id: string } };
    const { channel } = await s.handle(alex, "cloud.channel.create", {
      kind: "imessage", name: "Messages", triggerTag: "@helper", agentId: agent.id,
    }) as { channel: { id: string } };
    const ask = () => s.ingestChannelMessage(channel.id, {
      externalChatId: "direct", externalMessageId: "photo", text: "@helper describe this", isGroup: false,
      sender: { handle: "alex@example.test", isOwner: true },
      attachments: [{ name: "photo.jpg", mimeType: "image/jpeg", dataBase64: "dGVzdA==" }],
    });
    const write = files.write;
    let uploads = 0;
    let visibleDuringUpload: number | undefined;
    files.write = async (file, bytes) => {
      if (++uploads === 1) {
        visibleDuringUpload = (await s.pollExternalAgent(agent.id))?.turns.length;
        await ask();
      }
      return write(file, bytes);
    };
    await ask();
    expect(visibleDuringUpload).toBe(0);
    expect(uploads).toBe(1);
    const result = await s.pollExternalAgent(agent.id);
    expect(result?.turns).toHaveLength(1);
    expect(result?.turns[0]?.prompt).toContain("artifactId:");
  });

  test("a rejected channel send leaves a readable failure and no stuck work", async () => {
    const agents = localAgents();
    agents.send = async () => { throw Object.assign(new Error("Refused"), { code: "payload_too_large" }); };
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const { channel } = await s.handle(alex, "cloud.channel.create", {
      kind: "imessage", name: "Messages", triggerTag: "@helper", agentId: scout.id,
    }) as { channel: { id: string } };
    const ask = () => s.ingestChannelMessage(channel.id, {
      externalChatId: "direct", externalMessageId: "one", text: "@helper recap", isGroup: false,
      sender: { handle: "alex@example.test", isOwner: true },
    });
    await ask();
    await ask();
    expect((await readOn(s, alex)).posts).toMatchObject([
      { workState: null, agentReplies: [{ state: "failed", reason: expect.stringContaining("too large") }] },
    ]);
  });

  test("a lost acknowledgement never sends a second agent the same request", async () => {
    const agents = localAgents();
    const sends: string[] = [];
    agents.send = async (id) => {
      sends.push(id);
      throw new Error("Lost connection");
    };
    const { server: s } = await createLocalServer({ agents, everywhere: EVERYONE });
    const { channel } = await s.handle(alex, "cloud.channel.create", {
      kind: "whatsapp", name: "Chat", triggerTag: "@helper", agentId: scout.id, fallbackAgentId: "agt_ledger",
    }) as { channel: { id: string } };
    await s.ingestChannelMessage(channel.id, {
      externalChatId: "direct", externalMessageId: "one", text: "@helper recap", isGroup: false,
      sender: { handle: "alex@example.test", isOwner: true },
    });
    expect(sends).toEqual([scout.id]);
    expect((await readOn(s, alex)).posts[0]?.agentReplies?.[0]?.reason).toContain("confirm delivery");
  });

  test("channel requests respect scoped agents, including fallbacks and revoked access", async () => {
    const { server: s } = await createLocalServer();
    const home = (await readOn(s, alex)).homeId;
    const { id: other } = await s.handle(alex, "cloud.space.create", { name: "Private plans" }) as { id: string };
    const create = async (name: string, role: string) => {
      const res = await s.handle(alex, "cloud.local_agent.create_scoped", { name, runtime: "codex", role, spaceIds: [home] });
      return (res as { agent: { id: string } }).agent.id;
    };
    const viewer = await create("Reader", "viewer");
    const editor = await create("Writer", "editor");
    const { channel } = await s.handle(alex, "cloud.channel.create", {
      kind: "imessage", name: "Messages", triggerTag: "@helper", agentId: viewer, fallbackAgentId: editor,
    }) as { channel: { id: string } };
    const ask = (own: boolean) => s.ingestChannelMessage(channel.id, {
      externalChatId: own ? "self" : "outside", externalMessageId: crypto.randomUUID(),
      text: "@helper recap", isGroup: false, sender: { handle: own ? "alex@example.test" : "guest@example.test", isOwner: own },
    });
    expect((await ask(false)).triggered).toBe(false);
    expect((await s.pollExternalAgent(editor))?.turns).toHaveLength(0);
    const allowed = await ask(true);
    expect(allowed.triggered).toBe(true);
    expect((await s.pollExternalAgent(viewer))?.turns).toHaveLength(0);
    const turn = (await s.pollExternalAgent(editor, { claim: false }))!.turns[0]!;
    expect(turn.spaceId).toBe(home);
    expect(turn.prompt).not.toContain(other);
    expect(await s.completeExternalAgentTurn(viewer, { turnId: turn.turnId, status: "failed" }))
      .toMatchObject({ ok: false });
    expect((await s.pollExternalAgent(editor, { claim: false }))?.turns).toHaveLength(1);
    await s.handle(alex, "cloud.space.access.set", { spaceId: home, actorId: editor, role: "viewer" });
    expect((await s.pollExternalAgent(editor))?.turns).toHaveLength(0);
    expect(await s.completeExternalAgentTurn(editor, { turnId: turn.turnId, status: "answered", text: "Late" }))
      .toMatchObject({ ok: false });
    await expect(s.handle({ kind: "agent", id: viewer }, "cloud.channel.notify", { spaceId: home, text: "Test" })).rejects.toThrow();
  });

  test("an owner can create and list agents over MCP", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const owner = { kind: "person" as const, id: alex.id };
    const tools = await handleMcpRequest(s, owner, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = (tools.body as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect(names).toContain("pronto_agent_create");
    expect(names).toContain("feed_agent_create_scoped");
    expect(names).toContain("pronto_agent_list");

    const createdRes = await handleMcpRequest(s, owner, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "pronto_agent_create",
        arguments: { name: "Claude", runtime: "claude", machineName: "Mac mini" },
      },
    });
    const createdPayload = JSON.parse(
      (createdRes.body as { result: { content: { text: string }[] } }).result.content[0]!.text,
    ) as { agent: { id: string; runtime: string }; token: string };
    expect(createdPayload.agent.runtime).toBe("claude");
    expect(createdPayload.token.startsWith("zfagent_")).toBe(true);

    const home = (await readOn(s, alex)).homeId;
    const scoped = await handleMcpRequest(s, owner, {
      jsonrpc: "2.0", id: 4, method: "tools/call",
      params: { name: "feed_agent_create_scoped", arguments: { name: "Helper", runtime: "muse", role: "viewer", spaceIds: [home] } },
    });
    const scopedId = JSON.parse((scoped.body as { result: { content: { text: string }[] } }).result.content[0]!.text).agent.id;
    const access = await s.handle({ kind: "agent", id: scopedId }, "guide") as { spaces: { id: string; role: string }[] };
    expect(access.spaces).toEqual([expect.objectContaining({ id: home, role: "viewer" })]);

    const listedRes = await handleMcpRequest(s, owner, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "pronto_agent_list", arguments: {} },
    });
    const listedPayload = JSON.parse(
      (listedRes.body as { result: { content: { text: string }[] } }).result.content[0]!.text,
    ) as { agents: { id: string }[] };
    expect(listedPayload.agents.some((a) => a.id === createdPayload.agent.id)).toBe(true);
  });

  test("a channel checklist, its mobile link and follow-ups share one thread and one set of checks", async () => {
    const { server: s, db } = await createLocalServer({
      everywhere: EVERYONE,
      publicOrigin: "https://feed.example.test",
    });
    const { agent } = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Helper",
      runtime: "claude",
      everywhereRole: "editor",
    })) as { agent: { id: string } };
    const { channel } = (await s.handle(alex, "cloud.channel.create", {
      kind: "imessage",
      name: "Messages",
      triggerTag: "@helper",
      agentId: agent.id,
      dmWithoutTag: false,
    })) as { channel: { id: string; kind: "imessage" } };
    const ask = async (message: string, text: string, chat = "camp", replyToExternalId?: string) => {
      const guest = { handle: "guest@example.test", displayName: "Taylor" };
      await s.ingestChannelMessage(channel.id, {
        externalChatId: chat,
        chatTitle: chat,
        isGroup: true,
        externalMessageId: message,
        replyToExternalId,
        text: "@helper " + text,
        sender: guest,
        participants: [guest, { handle: "alex@example.test", displayName: "Alex", isOwner: true }],
      });
      return (await s.pollExternalAgent(agent.id))!.turns[0]!;
    };
    const answer = (turnId: string, text: string) =>
      s.completeExternalAgentTurn(agent.id, { turnId, status: "answered", text });
    const thread = (postId: string) =>
      s.handle(alex, "cloud.post.thread.read", { postId }) as Promise<{ root: CloudPost; replies: CloudPost[] }>;
    const first = await ask("one", "Make a checkable packing list");
    expect(first.guestMode).toBe(true);
    expect(first.prompt).toContain("automatically gets a mobile website");
    const reply = await answer(
      first.turnId,
      'Ready.\nFEED: {"widget":{"type":"checklist","title":"Packing","items":[{"id":"a","label":"2 towels"},{"id":"b","label":"Tent"}]}}\nRECAP: Packing list created.',
    );
    const firstThread = await thread(first.postId);
    expect(firstThread.replies).toHaveLength(2);
    const listPost = firstThread.replies.find((p) => p.id === reply.postId)!;
    expect(listPost.text).toBe("Ready.");
    const id = listPost.artifacts[0]!.id;
    const delivered = (await s.pollChannel(channel))!.outbox[0]!.text;
    const key = delivered.split("https://feed.example.test/live-list#")[1];
    expect(Boolean(key)).toBe(true);
    expect(delivered.includes("FEED:") || delivered.includes("RECAP:")).toBe(false);
    expect(await s.liveList({ key: crypto.randomUUID() })).toBeNull();
    expect(await s.liveList({ key, check: { itemId: "missing", completed: true } })).toBeNull();
    await Promise.all([
      s.liveList({ key, check: { itemId: "a", completed: true } }),
      s.handle(alex, "cloud.widget.respond", {
        widgetId: id,
        mutation: { operation: "check", itemId: "b", completed: true },
      }),
    ]);
    expect(await s.liveList({ key })).toEqual({
      title: "Packing",
      items: [
        { id: "a", label: "2 towels", checked: true },
        { id: "b", label: "Tent", checked: true },
      ],
    });
    expect(
      (await thread(first.rootId)).replies.find((p) => p.id === reply.postId)?.artifacts[0]?.nativeWidget?.completed,
    ).toEqual({ a: true, b: true });
    const second = await ask("two", "Also add soap");
    expect(second.prompt).toContain(id);
    const add = "Added.\nFEED: " + JSON.stringify({ list: { id, add: ["Soap"] } });
    await answer(second.turnId, add);
    expect((await answer(second.turnId, add)).ok).toBe(false);
    expect((await thread(second.postId)).root.id).toBe(first.rootId);
    expect(second.prompt.includes(key!)).toBe(false);
    expect((await s.pollChannel(channel))!.outbox.at(-1)!.text.endsWith("#" + key)).toBe(true);
    expect(await s.liveList({ key })).toMatchObject({
      items: [{ checked: true }, { checked: true }, { label: "Soap", checked: false }],
    });
    const next = await ask("three", "Can everyone use it?");
    await answer(next.turnId, "Yes.\nFEED: " + JSON.stringify({ continue: first.rootId }));
    expect((await thread(next.postId)).root.id).toBe(first.rootId);
    const direct = await ask("four", "Thanks", "camp", "one");
    expect(direct.rootId).toBe(first.rootId);
    await answer(direct.turnId, "Any time!");
    const separate = await ask("five", "What time is sunset?");
    await answer(separate.turnId, "At dusk.");
    expect((await thread(separate.postId)).root.id).toBe(separate.postId);
    const other = await ask("six", "Change the list", "another");
    await answer(other.turnId, add);
    expect((await thread(other.postId)).root.id).toBe(other.postId);
    expect((await s.pollChannel(channel))!.outbox.at(-1)!.text.includes("/live-list")).toBe(false);
    expect(await s.liveList({ key, check: { itemId: "a", completed: false } })).toMatchObject({
      items: [{ checked: false }, { checked: true }, { checked: false }],
    });
    await db.run([{ sql: "update channel_list set expires_at = now() where widget_id = $1", params: [id] }]);
    expect(await s.liveList({ key })).toBeNull();
    await db.run([{ sql: "update channel_list set expires_at = now() + interval '1 hour' where widget_id = $1", params: [id] }]);
    await db.run([{ sql: "delete from post where id = $1", params: [first.rootId] }]);
    expect(await s.liveList({ key })).toBeNull();
  });

  test("iMessage channel persists inbound picture, exposes artifactId & Spaces in prompt, and agent posts it to target Space", async () => {
    const files = localFiles();
    const { server: s } = await createLocalServer({ everywhere: EVERYONE, files });
    const design = (await s.handle(alex, "cloud.space.create", {
      name: "Design",
      description: "Visual inspiration and posters",
    })) as { id: string };
    const createdAgent = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Cloud",
      runtime: "claude",
      everywhereRole: "editor",
    })) as { agent: { id: string; handle: string }; token: string };
    const createdChannel = (await s.handle(alex, "cloud.channel.create", {
      kind: "imessage",
      name: "iMessage",
      triggerTag: "@cloud",
      agentId: createdAgent.agent.id,
      dmWithoutTag: false,
    })) as { channel: { id: string } };

    // Simulate macOS Messages sending "\uFFFC@cloud add this picture to my design space" with an image attachment.
    const posterBytes = new TextEncoder().encode("fake-jpeg-poster-bytes-1976");
    const ingested = await s.ingestChannelMessage(createdChannel.channel.id, {
      externalChatId: "any;-;+15550101",
      chatTitle: "Alex Rivera",
      isGroup: false,
      externalMessageId: "imsg-1",
      text: "\uFFFC@cloud add this picture to my design space",
      sender: { handle: "+15550101", displayName: "Alex Rivera", isOwner: true },
      participants: [{ handle: "+15550101", displayName: "Alex Rivera", isOwner: true }],
      attachments: [
        {
          name: "cycling-1976.jpg",
          mimeType: "image/jpeg",
          dataBase64: Buffer.from(posterBytes).toString("base64"),
        },
      ],
    });
    expect(ingested.triggered).toBe(true);
    expect(ingested.guestMode).toBe(false);

    // Agent polls and sees the persisted artifactId, the Design Space ID, and the mirrored attachment.
    const polled = await s.pollExternalAgent(createdAgent.agent.id);
    expect(polled?.turns).toHaveLength(1);
    const turn = polled!.turns[0]!;
    expect(turn.inboundAttachments).toHaveLength(1);
    const inboundArtifactId = turn.inboundAttachments![0]!.artifactId!;
    expect(inboundArtifactId).toBeTruthy();
    expect(turn.prompt).toContain(`artifactId: ${inboundArtifactId}`);
    expect(turn.prompt).toContain(`Design (@design, id: ${design.id})`);

    // Agent uses pronto_post_create with artifactIds to post the picture straight into Design Space.
    const authAgent = (await s.authenticateExternalAgent(createdAgent.token))!;
    const agentCaller = { kind: "agent" as const, agent: authAgent };
    const createdPostRes = await handleMcpRequest(s, agentCaller, {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "pronto_post_create",
        arguments: {
          destinationId: design.id,
          text: "Montreal 1976 Cycling poster",
          artifactIds: [inboundArtifactId],
        },
      },
    });
    const createdPost = JSON.parse(
      (createdPostRes.body as { result: { content: { text: string }[] } }).result.content[0]!.text,
    ) as { id: string };
    expect(createdPost.id).toBeTruthy();

    // Design Space now has the post with a cloned image artifact carrying identical bytes.
    const designFeed = (await s.handle(alex, "cloud.state.read", { mode: "latest", scopeId: design.id })) as FeedState;
    const designPost = designFeed.posts.find((p) => p.id === createdPost.id);
    expect(designPost).toBeDefined();
    expect(designPost!.artifacts).toHaveLength(1);
    expect(designPost!.artifacts[0]!.name).toBe("cycling-1976.jpg");
    expect(designPost!.artifacts[0]!.mimeType).toBe("image/jpeg");
    expect(designPost!.artifacts[0]!.id).not.toBe(inboundArtifactId);

    // Agent can also attach an inline base64 file directly via pronto_post_create `attachments`.
    const inlinePostRes = await handleMcpRequest(s, agentCaller, {
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "pronto_post_create",
        arguments: {
          destinationId: design.id,
          text: "Inline upload test",
          attachments: [
            {
              name: "swatch.png",
              mimeType: "image/png",
              dataBase64: Buffer.from("png-bytes").toString("base64"),
            },
          ],
        },
      },
    });
    const inlinePost = JSON.parse(
      (inlinePostRes.body as { result: { content: { text: string }[] } }).result.content[0]!.text,
    ) as { id: string };
    const designFeed2 = (await s.handle(alex, "cloud.state.read", { mode: "latest", scopeId: design.id })) as FeedState;
    const foundInline = designFeed2.posts.find((p) => p.id === inlinePost.id);
    expect(foundInline?.artifacts.map((a) => a.name)).toEqual(["swatch.png"]);
  });

  test("custom channel notifications appear in state, support Zo automation callers, and respect pause toggles", async () => {
    const { server: s } = await createLocalServer({ everywhere: EVERYONE });
    const league = (await s.handle(alex, "cloud.space.create", {
      name: "League Pickem",
      description: "Weekly picks and standings",
    })) as { id: string };
    const createdAgent = (await s.handle(alex, "cloud.local_agent.create", {
      name: "Cloud",
      runtime: "claude",
      everywhereRole: "editor",
    })) as { agent: { id: string } };
    const createdChannel = (await s.handle(alex, "cloud.channel.create", {
      kind: "imessage",
      name: "iMessage",
      triggerTag: "@cloud",
      agentId: createdAgent.agent.id,
      dmWithoutTag: false,
    })) as { channel: { id: string } };
    const bound = (await s.handle(alex, "cloud.channel.chat.bind", {
      channelId: createdChannel.channel.id,
      externalChatId: "any;+;chat_league_01",
      title: "League Group",
      isGroup: true,
      spaceId: league.id,
      hasGuests: true,
      notifyEnabled: true,
    })) as { chatId: string };

    // Upsert a custom notification routed through this channel & Space.
    const saved = (await s.handle(alex, "cloud.channel.notification.upsert", {
      id: "cnt_wed_reminder",
      channelId: createdChannel.channel.id,
      chatId: bound.chatId,
      spaceId: league.id,
      tag: "@cloud",
      title: "Wednesday picks reminder",
      scheduleLabel: "Wednesdays · 9:00 AM ET",
      description: "Reminds everyone in League Group to get their picks in.",
      sourceKind: "zo_schedule",
      sourceId: "sched_demo_01",
    })) as { ok: boolean; id: string; notification: { id: string; scheduleLabel: string; tag: string; enabled: boolean } };
    expect(saved.ok).toBe(true);
    expect(saved.notification.scheduleLabel).toBe("Wednesdays · 9:00 AM ET");
    expect(saved.notification.tag).toBe("@cloud");

    // FeedState exposes channelNotifications to the owner.
    const state = (await s.handle(alex, "cloud.state.read", { mode: "latest", limit: 10 })) as FeedState;
    expect(state.channelNotifications?.some((n) => n.id === "cnt_wed_reminder")).toBe(true);
    const member = await readOn(s, sam);
    expect(member.channelNotifications?.[0]?.id).toBe(saved.id);
    expect(member.channelContacts).toBeUndefined();
    expect(member.channelChats).toBeUndefined();

    const guest = { handle: "+12025550114", displayName: "Jamie" };
    const incoming = await s.ingestChannelMessage(createdChannel.channel.id, {
      externalChatId: "any;+;chat_league_01",
      externalMessageId: "guest-message",
      text: "@cloud recap the picks",
      sender: guest,
      participants: [guest],
      isGroup: true,
    });
    expect(incoming.guestMode).toBe(true);
    expect(await s.activeGuestBoundSpace(createdAgent.agent.id, league.id)).toBe(league.id);
    expect(await s.activeGuestBoundSpace(createdAgent.agent.id, "another_space")).toBeNull();

    // Trusted Zo Function / Schedule automation caller can send cloud.channel.notify and stamp lastSentAt.
    const autoCaller = {
      kind: "agent" as const,
      id: "res_fn_pickem_alerts",
      via: { kind: "zo_automation", label: "function:res_fn_pickem_alerts" },
    };
    const sent = (await s.handle(autoCaller, "cloud.channel.notify", {
      spaceId: league.id,
      notificationId: "cnt_wed_reminder",
      text: "Time to get your picks in!",
    })) as { ok: boolean; outboxId: string; status: string };
    expect(sent.ok).toBe(true);
    expect(sent.status).toBe("pending");

    const listed = (await s.handle(alex, "cloud.channel.notification.list", {
      channelId: createdChannel.channel.id,
    })) as { notifications: Array<{ id: string; lastSentAt: string | null }> };
    expect(listed.notifications[0]?.lastSentAt).toBeTruthy();

    // Pausing the custom notification stops subsequent automation deliveries cleanly.
    const paused = (await s.handle(alex, "cloud.channel.notification.toggle", {
      id: "cnt_wed_reminder",
      enabled: false,
    })) as { ok: boolean; enabled: boolean };
    expect(paused.enabled).toBe(false);

    const skipped = (await s.handle(autoCaller, "cloud.channel.notify", {
      spaceId: league.id,
      notificationId: "cnt_wed_reminder",
      text: "Should be skipped while paused",
    })) as { ok: boolean; skipped?: boolean; reason?: string };
    expect(skipped.skipped).toBe(true);
    expect(skipped.reason).toBe("paused");
  });
});
