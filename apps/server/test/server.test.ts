import { beforeAll, describe, expect, test } from "bun:test";
import type { CloudPost } from "@zo-feed/contracts";
import { answer, type Caller, type FeedState, type Server } from "../src/index";
import { outcomeFrom } from "../src/agents";
import {
  createLocalServer,
  localAgents,
  localDirectory,
  localGroups,
  LOCAL_WORKSPACE_ID,
  SAMPLE_WORKSPACE,
  type LocalFiles,
} from "../src/local";

const alex: Caller = { kind: "person", id: "usr_alex" };
const sam: Caller = { kind: "person", id: "usr_sam" };
const jo: Caller = { kind: "person", id: "usr_jo" };
const scout: Caller = { kind: "agent", id: "agt_scout" };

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
  ({ server } = await createLocalServer({
    directory: localDirectory(SAMPLE_WORKSPACE, { grp_editors: ["usr_sam"], grp_viewers: ["usr_jo"] }),
  }));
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

    await call(alex, "cloud.post.delete", { postId: first.id });
    const after = await call<FeedState>(alex, "cloud.state.read", { mode: "latest" });
    expect(after.posts).toEqual([]);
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

  test("someone outside the workspace is refused", async () => {
    expect((await refusal(call({ kind: "person", id: "usr_stranger" }, "cloud.bootstrap"))).code).toBe("not_found");
  });
});

describe("Spaces", () => {
  test("a role in the workspace makes someone an Editor or a Viewer of every Space, person or agent", async () => {
    // Jo's workspace role lets them change things and Ledger's lets it look; Scout has none.
    const { server: s } = await createLocalServer({
      directory: localDirectory({ ...SAMPLE_WORKSPACE, standing: { usr_jo: "editor", agt_ledger: "viewer" } }),
    });
    const call = <T>(caller: Caller, actionId: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, actionId, input) as Promise<T>;
    const post = (caller: Caller, text: string, extra: Record<string, unknown> = {}) =>
      call<{ id: string }>(caller, "cloud.post.create", { clientId: crypto.randomUUID(), text, ...extra });
    const ledger: Caller = { kind: "agent", id: "agt_ledger" };
    const space = await call<{ id: string }>(sam, "cloud.space.create", { name: "Design Review", avatarUrl: null });
    const state = await call<FeedState>(jo, "cloud.bootstrap");
    const actor = state.actors.find((candidate) => candidate.id === space.id)!;
    expect(actor.handle).toBe("design_review");
    expect(actor.canPost).toBe(true);
    // No Space is open to all: it has its maker, the owner, Jo as an Editor and Ledger as a Viewer.
    expect(actor.open).toBe(false);
    expect(actor.audience).toEqual({ viewers: 1, editors: 3 });
    const seen = async (caller: Caller) =>
      (await call<FeedState>(caller, "cloud.state.read", { mode: "latest" })).actors.find((a) => a.id === space.id);
    expect((await seen(ledger))?.canPost).toBe(false);
    expect((await refusal(post(ledger, "Not mine to post", { destinationId: space.id }))).code).toBe("invalid_input");
    expect(await seen(scout)).toBeUndefined();
    // Home is the one Space with everybody in it.
    await post(scout, "Hello from Home");
    const made = await post(jo, "First in Design", { destinationId: space.id });
    const scoped = await call<FeedState>(alex, "cloud.state.read", { mode: "latest", scopeId: space.id });
    expect(scoped.posts.map((p) => p.id)).toEqual([made.id]);
    const byAuthor = await call<FeedState>(alex, "cloud.state.read", { mode: "latest", scopeId: "usr_jo" });
    expect(byAuthor.posts.map((p) => p.id)).toEqual([made.id]);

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
    expect(await call<{ suggested: boolean }>(jo, "cloud.post.suggest_space", { text: "Design notes" })).toMatchObject({
      suggested: false,
    });
    expect((await refusal(call(alex, "cloud.space.delete", { actorId: "home" }))).code).toBe("invalid_input");
    const gone = await call<{ posts: number }>(alex, "cloud.space.delete", { actorId: space.id });
    expect(gone.posts).toBe(1);
  });

  test("a Space with Zo groups: Editors post, Viewers read, others see nothing", async () => {
    // Seeded before the first read, as setup will make it: a Space whose two Zo groups decide access.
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

  test("every Space gets two groups, and its maker shares it from the app", async () => {
    const groups = localGroups();
    const fresh = await createLocalServer({ directory: localDirectory(SAMPLE_WORKSPACE, groups.groups), groups });
    const s = fresh.server;
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      s.handle(caller, action, input) as Promise<T>;
    const sees = async (caller: Caller, id: string) =>
      (await ask<FeedState>(caller, "cloud.state.read", { mode: "latest" })).actors.find((actor) => actor.id === id);

    const { id } = await ask<{ id: string }>(sam, "cloud.space.create", { name: "Board" });
    expect(Object.keys(groups.groups)).toHaveLength(2);
    // Its Editors so far: its maker, and the workspace owner by their role.
    expect(await sees(sam, id)).toMatchObject({ open: false, canPost: true, audience: { viewers: 0, editors: 2 } });
    expect(await sees(jo, id)).toBeUndefined();
    // A workspace owner sees every Space, as they do everything else in Zo.
    expect((await sees(alex, id))?.canPost).toBe(true);

    // A tag's name is not private: one used only here is still offered to everyone making a Topic,
    // and the Topic shows each person only the Posts they can see.
    const tagged = await ask<{ id: string }>(sam, "cloud.post.create", { text: "#boardonly", destinationId: id });
    const offered = async (caller: Caller) =>
      (await ask<{ tags: { tag: string }[] }>(caller, "cloud.topic.tags")).tags.map((used) => used.tag);
    expect(await offered(sam)).toContain("boardonly");
    expect(await offered(jo)).toContain("boardonly");
    const topic = await ask<{ id: string }>(jo, "cloud.topic.save", { name: "Board", tags: ["boardonly"] });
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
    // Each person is in one group at a time.
    expect(Object.values(groups.groups).filter((members) => members.includes("usr_jo"))).toHaveLength(1);
    // An agent is shared with like a person.
    await share(sam, "agt_scout", "viewer");
    expect(await sees(scout, id)).toMatchObject({ canPost: false });

    const access = await ask<Access>(sam, "cloud.space.access.read", { actorId: id });
    // The owner is listed too, as there because of the workspace rather than this Space's own list.
    expect(
      access.graph.relationships.map((row) => `${row.personId}:${row.role}:${row.inheritedFrom.join()}`).sort(),
    ).toEqual(["agt_scout:viewer:", "usr_alex:collaborator:workspace", "usr_jo:collaborator:"]);
    expect(access.graph.people.map((person) => person.id)).toContain("agt_ledger");
    expect((await refusal(share(sam, "usr_sam", "viewer"))).message).toContain("made this Space");

    await ask(sam, "person.access.revoke", { payload: { personId: "usr_jo", rootSpaceId: id } });
    expect(await sees(jo, id)).toBeUndefined();

    expect(await sees(scout, id)).toBeDefined();

    await ask(sam, "cloud.space.delete", { actorId: id });
    expect(Object.keys(groups.groups)).toHaveLength(0);
  });

  test("Home has everyone, people and agents, and is not shared from the app", async () => {
    const groups = localGroups();
    const fresh = await createLocalServer({ directory: localDirectory(SAMPLE_WORKSPACE, groups.groups), groups });
    const s = fresh.server;
    const state = (await s.handle(jo, "cloud.bootstrap", {})) as FeedState;
    const home = state.actors.find((actor) => actor.id === state.homeId)!;
    expect(home).toMatchObject({ open: true, canPost: true });
    expect(home.audience).toBeUndefined();
    await s.handle(scout, "cloud.post.create", { text: "An agent posts in Home" });
    expect(
      (
        await refusal(
          s.handle(alex, "person.access.set", {
            payload: { personId: "usr_jo", rootSpaceId: state.homeId, role: "viewer" },
          }),
        )
      ).message,
    ).toContain("Home has everyone");
    expect(Object.keys(groups.groups)).toHaveLength(0);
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

  test("a Space keeps resources, and names its groups so they can be let in", async () => {
    const groups = localGroups();
    const fresh = await createLocalServer({ directory: localDirectory(SAMPLE_WORKSPACE, groups.groups), groups });
    const ask = <T>(caller: Caller, action: string, input: Record<string, unknown> = {}) =>
      fresh.server.handle(caller, action, input) as Promise<T>;
    const space = async (caller: Caller, id: string) =>
      (await ask<FeedState>(caller, "cloud.state.read", { mode: "latest" })).actors.find((actor) => actor.id === id);
    type Added = { groups: string[] };

    // Sam reads first, so Home is made in their name.
    const open = { id: (await ask<FeedState>(sam, "cloud.bootstrap")).homeId };
    // Home has no groups to let in: sharing with the whole workspace is done in Zo.
    expect((await ask<Added>(jo, "cloud.space.resource.add", { actorId: open.id, resource: site })).groups).toEqual([]);
    expect((await space(alex, open.id))?.resources).toEqual([{ ...site, addedBy: "usr_jo", canRemove: true }]);
    expect((await space(sam, open.id))?.resources?.[0]?.canRemove).toBe(true);

    const closed = await ask<{ id: string }>(sam, "cloud.space.create", { name: "Board" });
    await ask(sam, "person.access.set", { payload: { personId: "usr_jo", rootSpaceId: closed.id, role: "viewer" } });
    // A Viewer cannot add; an Editor can.
    expect((await refusal(ask(jo, "cloud.space.resource.add", { actorId: closed.id, resource: site }))).code).toBe(
      "invalid_input",
    );
    const added = await ask<Added>(sam, "cloud.space.resource.add", { actorId: closed.id, resource: site });
    expect(added.groups.sort()).toEqual(Object.keys(groups.groups).sort());
    const grants = added.groups.map((group, index) => ({ id: `grant_${index}`, scopeType: "website", scopeId: group }));
    await ask(sam, "cloud.space.resource.granted", { actorId: closed.id, resourceId: site.id, grants });
    expect((await space(jo, closed.id))?.resources).toEqual([{ ...site, addedBy: "usr_sam", canRemove: false }]);
    expect(
      (await refusal(ask(jo, "cloud.space.resource.remove", { actorId: closed.id, resourceId: site.id }))).message,
    ).toContain("Only whoever added this");
    expect(
      (await ask<{ grants: unknown[] }>(sam, "cloud.space.resource.grants", { actorId: closed.id })).grants,
    ).toEqual(grants);
    expect(
      (
        await ask<{ grants: unknown[] }>(sam, "cloud.space.resource.remove", {
          actorId: closed.id,
          resourceId: site.id,
        })
      ).grants,
    ).toEqual(grants);
    expect((await space(sam, closed.id))?.resources).toEqual([]);
  });
});

describe("Topics", () => {
  test("a Topic shows Posts carrying any of its tags", async () => {
    const a = await post(alex, "Shipping the #launch plan");
    const b = await post(sam, "New #branding ideas");
    const c = await post(jo, "Lunch?");
    const topic = await call<{ id: string }>(sam, "cloud.topic.save", {
      name: "Launch",
      tags: ["#Launch", "branding"],
    });
    const feed = await call<FeedState>(jo, "cloud.state.read", { mode: "latest", topic: topic.id });
    expect(feed.posts.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    // The tags a Topic can be made from: the ones on Posts the caller can see, most used first.
    const more = await post(alex, "More #launch notes, and #Launch again");
    const used = await call<{ tags: { tag: string; posts: number }[] }>(jo, "cloud.topic.tags");
    expect(used.tags.filter((tag) => ["launch", "branding"].includes(tag.tag))).toEqual([
      { tag: "launch", posts: 2 },
      { tag: "branding", posts: 1 },
    ]);
    await call(alex, "cloud.post.delete", { postId: more.id });
    expect(feed.topics).toEqual([{ id: topic.id, name: "Launch", tags: ["launch", "branding"] }]);
    await call(alex, "cloud.topic.delete", { topicId: topic.id });
    const after = await call<FeedState>(jo, "cloud.state.read", { mode: "latest" });
    expect(after.topics).toEqual([]);
    for (const id of [a.id, b.id, c.id]) await call(alex, "cloud.post.delete", { postId: id });
  });
});

describe("the envelope", () => {
  test("a read answers unchanged when nothing changed", async () => {
    const first = await answer(server, alex, { actionId: "studio.state.read", input: { mode: "latest" } }, "w");
    expect(first.ok).toBe(true);
    const digest = (first as { digest: string }).digest;
    const second = await answer(
      server,
      alex,
      { actionId: "studio.state.read", input: { mode: "latest" }, knownDigest: digest },
      "w",
    );
    expect(second).toEqual({ ok: true, unchanged: true, digest });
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

  test("tagging an agent sends it the thread, and its answer is posted as its reply", async () => {
    const agents = localAgents((_agent, text) => (text.includes("lunch") ? "Tacos. #food" : "Noted."));
    const { server: s } = await createLocalServer({ agents });
    const asked = await say(s, alex, "@scout where should we get lunch?");
    expect(agents.sent).toHaveLength(1);
    expect(agents.sent[0]!.agentId).toBe("agt_scout");
    expect(agents.sent[0]!.text).toContain("[Alex Rivera] @scout where should we get lunch?");
    expect(agents.sent[0]!.text).toContain("Tagged by: Alex Rivera");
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
    expect(agents.sent[1]!.text).toContain("[Sam Okafor] And for dinner?");
    expect(agents.sent[1]!.text).not.toContain("lunch");
    const later = await read(s);
    expect(later.posts.filter((p) => p.author.id === "agt_scout").map((p) => p.text)).toEqual([
      "Noted.",
      "Tacos. #food",
    ]);
  });

  test("while an agent writes, a Post shows nothing and the apps keep checking", async () => {
    const agents = localAgents(() => "Here.", 60_000);
    const { server: s } = await createLocalServer({ agents });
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
    const { server: s } = await createLocalServer({ agents });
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

  test("an agent answers only where it is an Editor, as a person would", async () => {
    const agents = localAgents(() => "Here.");
    const groups = localGroups();
    const { server: s } = await createLocalServer({
      agents,
      groups,
      directory: localDirectory(SAMPLE_WORKSPACE, groups.groups),
    });
    const { id } = (await s.handle(sam, "cloud.space.create", { name: "Board" })) as { id: string };
    const offered = async () =>
      ((await s.handle(sam, "cloud.agent.list", { destinationId: id })) as { agents: { id: string }[] }).agents.map(
        (agent) => agent.id,
      );
    const share = (role: string) =>
      s.handle(sam, "person.access.set", { payload: { personId: "agt_scout", rootSpaceId: id, role } });

    // Scout is not in the Space: it is not offered there, is sent nothing, and the Post says why.
    expect(await offered()).toEqual([]);
    const unheard = await say(s, sam, "@scout are you there?", { destinationId: id });
    expect(agents.sent).toHaveLength(0);
    const why = (await read(s, sam)).posts.find((p) => p.id === unheard.id)!.agentReplies;
    expect(why).toEqual([
      {
        agentId: "agt_scout",
        name: "Scout",
        state: "failed",
        reason: "Scout isn't an Editor of this Space, so it can't reply here.",
      },
    ]);

    // A Viewer reads and cannot answer; an Editor is offered and asked.
    await share("viewer");
    expect(await offered()).toEqual([]);
    await say(s, sam, "@scout and now?", { destinationId: id });
    expect(agents.sent).toHaveLength(0);
    await share("collaborator");
    expect(await offered()).toEqual(["agt_scout"]);
    await say(s, sam, "@scout and now?", { destinationId: id });
    expect(agents.sent.map((sent) => sent.agentId)).toEqual(["agt_scout"]);
    // In Home every agent the person meets can be asked.
    expect(
      ((await s.handle(sam, "cloud.agent.list", { destinationId: "home" })) as { agents: { id: string }[] }).agents
        .map((agent) => agent.id)
        .sort(),
    ).toEqual(["agt_ledger", "agt_scout"]);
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
    const { server: s } = await createLocalServer({ agents });
    await say(s, scout, "@ledger can you check this?");
    expect(agents.sent).toHaveLength(0);
    const guide = (await s.handle(scout, "guide")) as { you: { name: string }; spaces: { handle: string }[] };
    expect(guide.you.name).toBe("Scout");
    expect(guide.spaces.map((space) => space.handle)).toContain("home");
  });

  test("a person meets only the agents Zo shows them", async () => {
    const agents = localAgents(() => "Here.");
    const { server: s } = await createLocalServer({ agents });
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
      payload: { uploadIntentId: prepared.uploadIntentId, name, kind: "uploaded_file" },
    })) as { artifactId: string };
    return saved.artifactId;
  }

  test("a Post carries uploaded files, and the Media and Files tabs find it", async () => {
    const { server: s, files } = await createLocalServer();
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
    const { server: s, files } = await createLocalServer();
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

  test("a private Space's files are for its people, and deleting a Post removes its files", async () => {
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
