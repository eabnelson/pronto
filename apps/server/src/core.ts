import {
  ActionInputError,
  actionNotFound,
  actionRefused,
  cloudActionSchemas,
  postBodyProjection,
  postRevisionConflict,
  type CloudActor,
  type CloudPost,
  type CloudPostTag,
  type CloudResolvedReference,
  type CloudState,
  type CloudTopic,
  type PostBody,
} from "@zo-feed/contracts";
import { SqlError, type Db, type Statement } from "./db";
import type { AgentInfo, Directory, DirectoryState, Person } from "./directory";

/** Who is acting. Zo proves it: an ID token for a person, the run record for an agent. */
export type Caller = { kind: "person" | "agent"; id: string; via?: { kind: string; label: string | null } };

export type ServerConfig = { workspaceId: string };

export type Topic = CloudTopic;
/** The feed state the screens read, with the workspace's Topics alongside. */
export type FeedState = CloudState & { topics: Topic[] };

type Role = "editor" | "viewer";
type SpaceRow = {
  id: string;
  name: string;
  handle: string;
  description: string;
  avatar: string | null;
  emoji: string | null;
  links: string[];
  home: boolean;
  open: boolean;
  viewers_group_id: string | null;
  editors_group_id: string | null;
  archived: boolean;
  created_by: string;
};
type PostRow = {
  id: string;
  space_id: string;
  author_id: string;
  author_kind: string;
  parent_id: string | null;
  root_id: string;
  text: string;
  body: PostBody | null;
  refs: { kind: string; id: string }[];
  tags: string[];
  revision: number;
  via: { kind: string; label: string | null } | null;
  created_at: string;
  edited_at: string | null;
  likes: number;
  liked: boolean;
  replies: number;
};

const SPACE_TTL_MS = 15_000;
const HOME_ID = "home";
const EMOJI = ["✨", "🌿", "🧭", "📚", "🎨", "🛠️", "🚀", "🍳", "🏡", "🎧", "📈", "🧪", "🗺️", "💡", "🪴", "🎯"];
const HASHTAG = /(?<![\w/&#])#([A-Za-z0-9_]{1,40})\b/gu;
const MENTION = /(?<![\w/@.])@([A-Za-z0-9_]{1,40})\b/gu;

const unavailable = (what: string) =>
  actionRefused(`${what} isn't available in Zo Feed yet.`, "Use text, links, @ mentions and #tags for now.");
const slug = (value: string, fallback: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36) || fallback;
const iso = (value: string) => new Date(value).toISOString();
const encodeCursor = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decodeCursor = (value: string | undefined): [string, string] | null => {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (Array.isArray(parsed) && typeof parsed[0] === "string" && typeof parsed[1] === "string")
      return [parsed[0], parsed[1]];
  } catch {
    // An unreadable cursor reads from the top.
  }
  return null;
};
export const hashtags = (text: string) => [...new Set([...text.matchAll(HASHTAG)].map((m) => m[1]!.toLowerCase()))];

/** One row as JSON, with the reader's like and the counts the card shows. `$viewer` is the reader's id. */
const postJson = (row: string, viewer: string) => `json_build_object(
  'id', ${row}.id, 'space_id', ${row}.space_id, 'author_id', ${row}.author_id, 'author_kind', ${row}.author_kind,
  'parent_id', ${row}.parent_id, 'root_id', ${row}.root_id, 'text', ${row}.text, 'body', ${row}.body,
  'refs', ${row}.refs, 'tags', ${row}.tags, 'revision', ${row}.revision, 'via', ${row}.via,
  'created_at', ${row}.created_at, 'edited_at', ${row}.edited_at,
  'likes', (select count(*) from post_like l where l.post_id = ${row}.id),
  'liked', exists (select 1 from post_like l where l.post_id = ${row}.id and l.actor_id = ${viewer}),
  'replies', (select count(*) from post r where r.parent_id = ${row}.id))`;

let lastPostMs = 0;
let postSequence = 0;
/**
 * A Post's id: a UUID (version 7) that starts with the time and then a count,
 * so Posts made in the same millisecond still sort in the order they were made.
 */
function postId(): string {
  const now = Date.now();
  postSequence = now === lastPostMs ? (postSequence + 1) & 0xfff : 0;
  lastPostMs = now;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  for (let index = 0; index < 6; index++) bytes[index] = Math.floor(now / 2 ** (8 * (5 - index))) & 0xff;
  bytes[6] = 0x70 | (postSequence >> 8);
  bytes[7] = postSequence & 0xff;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const SPACES_SQL = `select coalesce(json_agg(json_build_object(
  'id', id, 'name', name, 'handle', handle, 'description', description, 'avatar', avatar, 'emoji', emoji,
  'links', links, 'home', home, 'open', open, 'viewers_group_id', viewers_group_id,
  'editors_group_id', editors_group_id, 'archived', archived, 'created_by', created_by
) order by home desc, lower(name)), '[]')::text as data from space`;

export function createServer(deps: { db: Db; directory: Directory; config: ServerConfig }) {
  const { db, directory, config } = deps;
  let spaceCache: { at: number; rows: Promise<SpaceRow[]> } | null = null;

  const readSpaces = () => {
    if (!spaceCache || Date.now() - spaceCache.at > SPACE_TTL_MS) {
      const rows = db.run([{ sql: SPACES_SQL }]).then(([data]) => data as SpaceRow[]);
      spaceCache = { at: Date.now(), rows };
      rows.catch(() => {
        if (spaceCache?.rows === rows) spaceCache = null;
      });
    }
    return spaceCache.rows;
  };
  const forgetSpaces = () => {
    spaceCache = null;
  };

  /** Everyone in the workspace can use Home, so it exists before the first read. */
  async function ensureHome(createdBy: string) {
    await db.run([
      {
        sql: `insert into space (id, name, handle, description, emoji, home, open, created_by)
              values ($1, 'Home', 'home', 'Where a Post goes when no other Space is chosen.', '🏠', true, true, $2)
              on conflict do nothing`,
        params: [HOME_ID, createdBy],
      },
    ]);
    forgetSpaces();
  }

  type Context = {
    caller: Caller;
    dir: DirectoryState;
    isOwner: boolean;
    spaces: SpaceRow[];
    roles: Map<string, Role>;
    actors: Map<string, CloudActor>;
    byHandle: Map<string, CloudActor>;
    me: CloudActor;
    home: SpaceRow;
    visible: string[];
    writable: string[];
  };

  async function context(caller: Caller): Promise<Context> {
    const dir = await directory.load();
    const person = caller.kind === "person" ? dir.people.find((p) => p.id === caller.id) : undefined;
    const agent = caller.kind === "agent" ? dir.agents.find((a) => a.id === caller.id) : undefined;
    if (!person && !agent)
      throw new ActionInputError({
        code: "not_found",
        message:
          caller.kind === "person"
            ? "You're not a member of this workspace."
            : "This agent isn't part of this workspace's feed yet.",
      });
    let spaces = await readSpaces();
    if (!spaces.some((space) => space.home)) {
      await ensureHome(caller.id);
      spaces = await readSpaces();
    }
    const isOwner = person?.owner === true;
    const roles = new Map<string, Role>();
    await Promise.all(
      spaces.map(async (space) => {
        if (isOwner || space.open) return void roles.set(space.id, "editor");
        const [editors, viewers] = await Promise.all([
          space.editors_group_id ? directory.groupMembers(space.editors_group_id) : new Set<string>(),
          space.viewers_group_id ? directory.groupMembers(space.viewers_group_id) : new Set<string>(),
        ]);
        if (editors.has(caller.id) || space.created_by === caller.id) roles.set(space.id, "editor");
        else if (viewers.has(caller.id)) roles.set(space.id, "viewer");
      }),
    );
    const actors = new Map<string, CloudActor>();
    const byHandle = new Map<string, CloudActor>();
    const claim = (wanted: string) => {
      let handle = wanted;
      for (let n = 2; byHandle.has(handle); n++) handle = `${wanted.slice(0, 36)}_${n}`;
      return handle;
    };
    const add = (actor: CloudActor) => {
      actors.set(actor.id, actor);
      byHandle.set(actor.handle, actor);
    };
    for (const space of spaces) {
      const role = roles.get(space.id);
      if (!role) continue;
      add({
        id: space.id,
        kind: "space",
        name: space.name,
        handle: space.handle,
        bio: space.description,
        visibility: "private",
        open: space.open,
        spaceId: space.id,
        ownerId: space.created_by,
        avatarUrl: space.avatar,
        emoji: space.emoji,
        links: space.links,
        categories: [],
        archived: space.archived,
        canPost: role === "editor" && !space.archived,
        parentId: null,
      });
    }
    for (const p of [...dir.people].sort((a, b) => a.id.localeCompare(b.id)))
      add(personActor(p, claim(slug(p.name, "member"))));
    for (const a of [...dir.agents].sort((x, y) => x.id.localeCompare(y.id)))
      add(agentActor(a, claim(slug(a.name, "agent"))));
    const me = actors.get(caller.id)!;
    const visible = [...roles.keys()];
    const writable = spaces.filter((s) => roles.get(s.id) === "editor" && !s.archived).map((s) => s.id);
    return {
      caller,
      dir,
      isOwner,
      spaces,
      roles,
      actors,
      byHandle,
      me,
      home: spaces.find((space) => space.home)!,
      visible,
      writable,
    };
  }

  function personActor(person: Person, handle: string): CloudActor {
    return {
      id: person.id,
      kind: "person",
      name: person.name,
      handle,
      bio: "",
      visibility: "private",
      spaceId: null,
      ownerId: person.id,
      avatarUrl: person.picture,
      contactId: person.id,
      verified: true,
      canPost: true,
    };
  }
  function agentActor(agent: AgentInfo, handle: string): CloudActor {
    return {
      id: agent.id,
      kind: "agent",
      name: agent.name,
      handle,
      bio: agent.description,
      visibility: "private",
      spaceId: null,
      ownerId: agent.id,
      avatarUrl: null,
      contactId: agent.id,
      verified: true,
      connected: true,
      // A Zo agent has no computer to be away from: Zo runs it whenever it is asked.
      connectedNow: true,
      canPost: true,
      messageable: false,
      agentRuntime: "zo",
      agentLocation: "Zo",
    };
  }
  const former = (id: string, kind: string): CloudActor => ({
    id,
    kind: kind === "person" ? "person" : "agent",
    name: kind === "person" ? "Former member" : "Removed agent",
    handle: "unknown",
    bio: "",
    visibility: "private",
    spaceId: null,
    ownerId: id,
    avatarUrl: null,
  });

  function toPost(ctx: Context, row: PostRow): CloudPost {
    const author = ctx.actors.get(row.author_id) ?? former(row.author_id, row.author_kind);
    const destination = ctx.actors.get(row.space_id)!;
    const mine = row.author_id === ctx.caller.id;
    const writable = ctx.roles.get(row.space_id) === "editor";
    const tags: CloudPostTag[] = [];
    for (const match of row.text.matchAll(MENTION)) {
      const handle = match[1]!.toLowerCase();
      const actor = ctx.byHandle.get(handle);
      if (actor && !tags.some((tag) => tag.handle === handle))
        tags.push({ handle, id: actor.id, kind: actor.kind, name: actor.name });
    }
    const references: CloudResolvedReference[] = row.refs.flatMap((ref) => {
      if (ref.kind !== "profile" && ref.kind !== "space") return [];
      const actor = ctx.actors.get(ref.id);
      return [
        {
          kind: ref.kind,
          id: ref.id,
          label: actor?.name ?? "Unavailable",
          available: actor !== undefined,
          ...(actor ? { handle: actor.handle, avatarUrl: actor.avatarUrl, emoji: actor.emoji ?? null } : {}),
          ...(actor ? { actorKind: actor.kind } : {}),
        },
      ];
    });
    return {
      id: row.id,
      author,
      destination,
      text: row.text,
      body: row.body,
      createdAt: iso(row.created_at),
      ...(row.edited_at ? { editedAt: iso(row.edited_at) } : {}),
      rootId: row.root_id,
      parentId: row.parent_id,
      revision: row.revision,
      references,
      artifacts: [],
      liked: row.liked,
      likes: Number(row.likes),
      replies: Number(row.replies),
      reposts: 0,
      sends: 0,
      workId: null,
      workState: null,
      via: row.via,
      tags,
      can: {
        edit: writable && mine,
        delete: writable && (mine || ctx.isOwner),
        move: writable && (mine || ctx.isOwner) && row.parent_id === null,
      },
    };
  }

  function baseState(ctx: Context): Omit<FeedState, "posts" | "nextCursor" | "topics"> {
    return {
      permissionPolicy: "space",
      studioId: config.workspaceId,
      studioName: ctx.dir.workspaceName,
      isOwner: ctx.isOwner,
      me: ctx.me,
      agent: null,
      homeId: ctx.home.id,
      inboxId: ctx.home.id,
      actors: [...ctx.actors.values()],
      agents: [...ctx.actors.values()].filter((actor) => actor.kind === "agent"),
      notifications: [],
      follows: [],
      agentSetup: null,
      // No `account`: a person's name and photo are their Zo profile, so there is nothing to set up here.
    };
  }

  async function readState(ctx: Context, raw: Record<string, unknown>): Promise<FeedState> {
    const input = cloudActionSchemas["cloud.state.read"].parse(raw);
    const scope = input.scopeId ? ctx.actors.get(input.scopeId) : undefined;
    if (input.scopeId && !scope) throw actionNotFound("That profile is unavailable.");
    const filter = ["all", "posts", "replies", "liked"].includes(input.postFilter) ? input.postFilter : "none";
    const before = decodeCursor(input.before);
    const [data] = (await db.run([
      {
        sql: `with page as (
            select p.* from post p
            where p.space_id = any($1::text[])
              and ($2::text is null or p.space_id = $2)
              and ($3::text is null or p.author_id = $3)
              and ($4::text is null or p.tags && coalesce(
                (select t.tags from topic t where t.id = $4 or lower(t.name) = lower($4) limit 1), array[]::text[]))
              and (case $5::text
                when 'posts' then p.parent_id is null
                when 'replies' then p.parent_id is not null
                when 'liked' then exists (select 1 from post_like l where l.post_id = p.id and l.actor_id = $6)
                when 'none' then false
                else true end)
              and ($7::timestamptz is null or (p.created_at, p.id) < ($7::timestamptz, $8::text))
            order by p.created_at desc, p.id desc
            limit $9::int
          ), parents as (
            select p.* from post p
            where p.id in (select parent_id from page where parent_id is not null union select root_id from page)
              and p.id not in (select id from page)
          )
          select json_build_object(
            'posts', (select coalesce(json_agg(${postJson("page", "$6")} order by page.created_at desc, page.id desc), '[]') from page),
            'parents', (select coalesce(json_agg(${postJson("parents", "$6")}), '[]') from parents),
            'topics', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'tags', tags) order by lower(name)), '[]') from topic)
          )::text as data`,
        params: [
          ctx.visible,
          scope?.kind === "space" ? scope.id : null,
          scope && scope.kind !== "space" ? scope.id : null,
          input.topic ?? null,
          filter,
          ctx.caller.id,
          before?.[0] ?? null,
          before?.[1] ?? null,
          input.limit + 1,
        ],
      },
    ])) as [{ posts: PostRow[]; parents: PostRow[]; topics: Topic[] }];
    const more = data.posts.length > input.limit;
    const rows = more ? data.posts.slice(0, input.limit) : data.posts;
    const last = rows.at(-1);
    return {
      ...baseState(ctx),
      posts: rows.map((row) => toPost(ctx, row)),
      postParents: data.parents.map((row) => toPost(ctx, row)),
      deletedPostRoots: [],
      nextCursor: more && last ? encodeCursor([last.created_at, last.id]) : null,
      topics: data.topics,
      ...(scope?.kind === "space" ? { spaceApps: [] } : {}),
    };
  }

  /** What a Post may hold today: text and links. Files, photos and widgets come with later tickets. */
  function content(input: { text: string; body?: PostBody | undefined; artifactIds?: string[] | undefined }) {
    if (input.artifactIds?.length) throw unavailable("Attaching files");
    const body = input.body ?? null;
    if (body?.parts.some((part) => part.kind !== "text" && part.kind !== "link"))
      throw unavailable("Photos, files and widgets in a Post");
    const text = body ? postBodyProjection(body).text : input.text;
    if (!text.trim()) throw actionRefused("Write something to post.");
    return { text, body, tags: hashtags(text) };
  }

  async function createPost(ctx: Context, raw: Record<string, unknown>) {
    // The apps send a clientId so a retry never posts twice; an agent calling directly need not.
    const input = cloudActionSchemas["cloud.post.create"].parse({ clientId: crypto.randomUUID(), ...raw });
    if (input.quotedPostId) throw unavailable("Reposting");
    const { text, body, tags } = content(input);
    const destination = input.parentId ? null : (input.destinationId ?? ctx.home.id);
    if (destination && !ctx.writable.includes(destination)) throw actionRefused("Choose a Space you can post to.");
    const id = postId();
    const refs = input.references.filter((ref) => ref.kind === "profile" || ref.kind === "space");
    const [created, existing] = (await db.run([
      {
        sql: `insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, body, refs, tags, client_key, via)
              select $1, coalesce(parent.space_id, $2), $3, $4, parent.id, coalesce(parent.root_id, $1),
                     $5, $6::jsonb, $7::jsonb, $8::text[], $9, $10::jsonb
              from (select 1) one left join post parent on parent.id = $11
              where ($11::text is null or parent.id is not null)
                and coalesce(parent.space_id, $2) = any($12::text[])
              on conflict (author_id, client_key) where client_key is not null do nothing
              returning json_build_object('id', id)::text as data`,
        params: [
          id,
          destination,
          ctx.caller.id,
          ctx.caller.kind,
          text,
          body ? JSON.stringify(body) : null,
          JSON.stringify(refs),
          tags,
          input.clientId,
          JSON.stringify(ctx.caller.via ?? null),
          input.parentId ?? null,
          ctx.writable,
        ],
      },
      {
        sql: `select json_build_object('id', id)::text as data from post where author_id = $1 and client_key = $2`,
        params: [ctx.caller.id, input.clientId],
      },
    ])) as [{ id: string } | null, { id: string } | null];
    const post = created ?? existing;
    if (!post)
      throw input.parentId
        ? actionNotFound("That Post is unavailable, or you can't reply in its Space.")
        : actionRefused("Choose a Space you can post to.");
    return { id: post.id };
  }

  async function updatePost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.update"].parse(raw);
    if (input.body === undefined && input.text === undefined)
      throw actionRefused("Supply the Post's text or ordered content.");
    const { text, body, tags } = content({ text: input.text ?? "", body: input.body });
    const [updated, current] = (await db.run([
      {
        sql: `update post set text = $2, body = $3::jsonb, tags = $4::text[], revision = revision + 1, edited_at = now()
              where id = $1 and author_id = $5 and revision = $6 and space_id = any($7::text[])
              returning json_build_object('id', id)::text as data`,
        params: [
          input.postId,
          text,
          body ? JSON.stringify(body) : null,
          tags,
          ctx.caller.id,
          input.revision,
          ctx.writable,
        ],
      },
      {
        sql: `select json_build_object('revision', revision, 'author_id', author_id)::text as data
              from post where id = $1 and space_id = any($2::text[])`,
        params: [input.postId, ctx.visible],
      },
    ])) as [{ id: string } | null, { revision: number; author_id: string } | null];
    if (updated) return updated;
    if (!current) throw actionNotFound("That Post is unavailable.");
    if (current.author_id !== ctx.caller.id) throw actionRefused("You can only edit your own Posts.");
    // The second statement runs after the first, so a successful edit never reaches here.
    throw new ActionInputError(postRevisionConflict(input.postId, current.revision));
  }

  async function deletePost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.delete"].parse(raw);
    const [deleted] = (await db.run([
      {
        sql: `delete from post where id = $1 and (author_id = $2 or $3::boolean) and space_id = any($4::text[])
              returning json_build_object('id', id)::text as data`,
        params: [input.postId, ctx.caller.id, ctx.isOwner, ctx.writable],
      },
    ])) as [{ id: string } | null];
    if (!deleted) throw actionNotFound("That Post is unavailable, or it isn't yours to delete.");
    return deleted;
  }

  async function movePost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.move"].parse(raw);
    if (!ctx.writable.includes(input.destinationId)) throw actionRefused("Choose a Space you can post to.");
    const [moved] = (await db.run([
      {
        sql: `with target as (
                select id from post where id = $1 and parent_id is null
                  and (author_id = $2 or $3::boolean) and space_id = any($4::text[])
              ), changed as (
                update post set space_id = $5 where root_id in (select id from target) returning 1
              )
              select json_build_object('id', id)::text as data from target`,
        params: [input.postId, ctx.caller.id, ctx.isOwner, ctx.writable, input.destinationId],
      },
    ])) as [{ id: string } | null];
    if (!moved) throw actionNotFound("That Post is unavailable, or it isn't yours to move.");
    return moved;
  }

  async function reactToPost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.react"].parse(raw);
    const [, found] = (await db.run([
      input.active
        ? {
            sql: `insert into post_like (post_id, actor_id)
                  select p.id, $2 from post p where p.id = $1 and p.space_id = any($3::text[])
                  on conflict do nothing`,
            params: [input.postId, ctx.caller.id, ctx.writable],
          }
        : {
            sql: `delete from post_like where post_id = $1 and actor_id = $2
                  and exists (select 1 from post p where p.id = $1 and p.space_id = any($3::text[]))`,
            params: [input.postId, ctx.caller.id, ctx.writable],
          },
      {
        sql: `select json_build_object('id', id)::text as data from post where id = $1 and space_id = any($2::text[])`,
        params: [input.postId, ctx.writable],
      },
    ])) as [unknown, { id: string } | null];
    if (!found) throw actionNotFound("That Post is unavailable, or you can only view its Space.");
    return found;
  }

  async function readLikes(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.likes.read"].parse(raw);
    const [ids] = (await db.run([
      {
        sql: `select coalesce(json_agg(l.actor_id order by l.created_at, l.actor_id), '[]')::text as data
              from post_like l join post p on p.id = l.post_id
              where l.post_id = $1 and p.space_id = any($2::text[])`,
        params: [input.postId, ctx.visible],
      },
    ])) as [string[]];
    const actors = ids.flatMap((id, index) => {
      const actor = ctx.actors.get(id);
      const key = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      return actor && key > (input.after ?? "")
        ? [{ key, name: actor.name, kind: actor.kind === "space" ? ("person" as const) : actor.kind }]
        : [];
    });
    return { actors: actors.slice(0, 50), nextCursor: actors.length > 50 ? actors[49]!.key : null };
  }

  async function readThread(ctx: Context, raw: Record<string, unknown>, single: boolean) {
    const postId = single
      ? cloudActionSchemas["cloud.post.read"].parse(raw).postId
      : cloudActionSchemas["cloud.post.thread.read"].parse(raw).postId;
    const [rows] = (await db.run([
      {
        sql: `with target as (select root_id from post where id = $1 and space_id = any($2::text[])),
              conversation as (
                select p.* from post p where p.root_id in (select root_id from target)
                order by p.created_at, p.id limit 500
              )
              select coalesce(json_agg(${postJson("conversation", "$3")} order by conversation.created_at, conversation.id), '[]')::text as data
              from conversation`,
        params: [postId, ctx.visible, ctx.caller.id],
      },
    ])) as [PostRow[]];
    const posts = rows.map((row) => toPost(ctx, row));
    const post = posts.find((candidate) => candidate.id === postId);
    if (!post) throw actionNotFound("That Post is unavailable.");
    if (single) return post;
    const root = posts.find((candidate) => candidate.id === post.rootId) ?? post;
    const parent = post.parentId ? (posts.find((candidate) => candidate.id === post.parentId) ?? null) : null;
    return {
      post,
      root,
      parent,
      ancestors: parent && parent.id !== root.id ? [root, parent] : parent ? [parent] : [],
      replies: posts.filter((candidate) => candidate.id !== root.id),
      conversation: true,
      nextCursor: null,
    };
  }

  async function uniqueSpaceHandle(ctx: Context, wanted: string, except?: string) {
    const taken = new Set(
      [...ctx.byHandle.entries()].filter(([, actor]) => actor.id !== except).map(([handle]) => handle),
    );
    // Spaces the caller cannot see hold handles too.
    for (const space of ctx.spaces) if (space.id !== except) taken.add(space.handle);
    let handle = wanted;
    for (let n = 2; taken.has(handle); n++) handle = `${wanted.slice(0, 36)}_${n}`;
    return handle;
  }

  async function createSpace(ctx: Context, raw: Record<string, unknown>) {
    if (ctx.caller.kind !== "person") throw actionRefused("Only a person can create a Space.");
    const input = cloudActionSchemas["cloud.space.create"].parse(raw);
    const name = input.name.trim() || "New space";
    const handle = await uniqueSpaceHandle(ctx, slug(input.handle?.replace(/^@/, "") ?? name, "space"));
    const id = `spc_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const emoji = EMOJI[[...name].reduce((sum, char) => sum + char.codePointAt(0)!, 0) % EMOJI.length]!;
    try {
      await db.run([
        {
          sql: `insert into space (id, name, handle, description, avatar, emoji, links, created_by)
                values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
          params: [
            id,
            name,
            handle,
            input.description,
            input.avatarUrl ?? null,
            emoji,
            JSON.stringify(input.links ?? []),
            ctx.caller.id,
          ],
        },
      ]);
    } catch (error) {
      if (error instanceof SqlError && error.sqlstate === "23505")
        throw actionRefused("Another Space already uses that tag.", "Choose a different tag.");
      throw error;
    }
    forgetSpaces();
    return { id, spaceId: id };
  }

  function requireSpace(ctx: Context, actorId: string) {
    const space = ctx.spaces.find((candidate) => candidate.id === actorId);
    if (!space || !ctx.roles.has(space.id)) throw actionNotFound("That Space is unavailable.");
    if (!ctx.isOwner && space.created_by !== ctx.caller.id)
      throw actionRefused("Only the person who made this Space, or a workspace owner, can change it.");
    return space;
  }

  async function updateSpace(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.space.update"].parse(raw);
    const space = requireSpace(ctx, input.actorId);
    const handle =
      input.handle && !space.home
        ? await uniqueSpaceHandle(ctx, slug(input.handle.replace(/^@/, ""), "space"), space.id)
        : space.handle;
    await db.run([
      {
        sql: `update space set name = $2, handle = $3, description = coalesce($4, description), avatar = $5,
              links = coalesce($6::jsonb, links), archived = coalesce($7::boolean, archived), updated_at = now()
              where id = $1`,
        params: [
          space.id,
          space.home ? space.name : input.name,
          handle,
          input.description ?? null,
          input.avatarUrl ?? null,
          input.links ? JSON.stringify(input.links) : null,
          space.home ? null : (input.archived ?? null),
        ],
      },
    ]);
    forgetSpaces();
    return { id: space.id, spaceId: space.id };
  }

  async function deleteSpace(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.space.delete"].parse(raw);
    const space = requireSpace(ctx, input.actorId);
    if (space.home) throw actionRefused("Home can't be deleted: it's where a Post goes when no other Space is chosen.");
    const [counts] = (await db.run([
      {
        sql: `with gone as (delete from space where id = $1 returning id),
              posts as (select count(*) as n from post where space_id = $1)
              select json_build_object('posts', (select n from posts), 'deleted', (select count(*) from gone))::text as data`,
        params: [space.id],
      },
    ])) as [{ posts: number }];
    forgetSpaces();
    return { id: space.id, spaceId: space.id, posts: Number(counts.posts), artifacts: 0 };
  }

  /**
   * The `@` picker and search: people, agents and Spaces by name or handle, and
   * Posts by their text in the Spaces the caller can see.
   */
  async function searchReferences(ctx: Context, raw: Record<string, unknown>): Promise<CloudResolvedReference[]> {
    const input = cloudActionSchemas["cloud.reference.search"].parse(raw);
    const wants = (kind: CloudResolvedReference["kind"]) => !input.kinds || input.kinds.includes(kind);
    const needle = input.query.toLowerCase().replace(/^@/, "");
    const found = [...ctx.actors.values()]
      .filter((actor) => !actor.archived)
      .filter((actor) => !needle || actor.name.toLowerCase().includes(needle) || actor.handle.includes(needle))
      .map((actor): CloudResolvedReference => ({
        kind: actor.kind === "space" ? "space" : "profile",
        id: actor.id,
        label: actor.name,
        handle: actor.handle,
        available: true,
        avatarUrl: actor.avatarUrl,
        emoji: actor.emoji ?? null,
        actorKind: actor.kind,
      }))
      .filter((ref) => wants(ref.kind))
      .slice(0, 30);
    const text = input.query.trim();
    if (!text || !wants("post") || !ctx.visible.length) return found;
    // The text is matched as written: `%`, `_` and `\` in it are not wildcards.
    const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    const [posts] = (await db.run([
      {
        sql: `select coalesce(json_agg(json_build_object('id', id, 'text', text) order by created_at desc, id desc), '[]')::text as data
              from (select id, text, created_at from post
                    where space_id = any($1::text[]) and text ilike $2
                    order by created_at desc, id desc limit 20) hit`,
        params: [ctx.visible, pattern],
      },
    ])) as [{ id: string; text: string }[]];
    return [
      ...found,
      ...posts.map((post): CloudResolvedReference => {
        const line = post.text.replace(/\s+/g, " ").trim();
        return {
          kind: "post",
          id: post.id,
          label: line.length > 120 ? `${line.slice(0, 119)}…` : line,
          available: true,
        };
      }),
    ];
  }

  const topicInput = (raw: Record<string, unknown>) => {
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : "";
    const tags = [
      ...new Set(
        (Array.isArray(raw.tags) ? raw.tags : [])
          .filter((tag): tag is string => typeof tag === "string")
          .map((tag) => tag.trim().replace(/^#/, "").toLowerCase())
          .filter((tag) => /^[a-z0-9_]{1,40}$/.test(tag)),
      ),
    ].slice(0, 20);
    if (!name) throw actionRefused("Give the Topic a name.");
    if (!tags.length)
      throw actionRefused("Add at least one tag to the Topic.", "A tag is letters, numbers or underscores.");
    return { name, tags };
  };

  /** Topics are shared: everyone in the workspace sees the same list and anyone can change it. */
  async function saveTopic(ctx: Context, raw: Record<string, unknown>) {
    if (ctx.caller.kind !== "person") throw actionRefused("Only a person can change Topics.");
    const { name, tags } = topicInput(raw);
    const id = typeof raw.topicId === "string" && raw.topicId ? raw.topicId : `top_${crypto.randomUUID().slice(0, 12)}`;
    try {
      const [saved] = (await db.run([
        {
          sql: `insert into topic (id, name, tags, created_by) values ($1, $2, $3::text[], $4)
                on conflict (id) do update set name = excluded.name, tags = excluded.tags
                returning json_build_object('id', id, 'name', name, 'tags', tags)::text as data`,
          params: [id, name, tags, ctx.caller.id],
        },
      ])) as [Topic];
      return saved;
    } catch (error) {
      if (error instanceof SqlError && error.sqlstate === "23505")
        throw actionRefused("There is already a Topic with that name.");
      throw error;
    }
  }

  async function deleteTopic(ctx: Context, raw: Record<string, unknown>) {
    if (ctx.caller.kind !== "person") throw actionRefused("Only a person can change Topics.");
    await db.run([{ sql: `delete from topic where id = $1`, params: [String(raw.topicId ?? "")] }]);
    return { deleted: true };
  }

  /**
   * Where a new Post goes before it is sent: the Space the person chose, else
   * the first Space the text tags (`@design`), else Home. Every Space here is
   * seen by everyone it could tag, so nobody is ever "unseen".
   */
  function placePost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.place"].parse(raw);
    if (input.destinationId) {
      if (!ctx.writable.includes(input.destinationId)) throw actionRefused("Choose a Space you can post to.");
      return { destinationId: input.destinationId, unseen: [] };
    }
    const tagged = new Set([...input.text.matchAll(MENTION)].map((match) => match[1]!.toLowerCase()));
    const space = ctx.spaces.find(
      (row) => !row.home && tagged.has(row.handle.toLowerCase()) && ctx.writable.includes(row.id),
    );
    return { destinationId: space?.id ?? ctx.home.id, unseen: [] };
  }

  /**
   * Contacts: the workspace's people and agents, as Zo lists them. Nobody is
   * added, linked or renamed here; that happens in Zo.
   */
  function contacts(ctx: Context, agents = true) {
    const owners = new Set(ctx.dir.people.filter((person) => person.owner).map((person) => person.id));
    return [...ctx.actors.values()]
      .filter((actor) => actor.kind === "person" || (agents && actor.kind === "agent"))
      .map((actor) => ({
        id: actor.id,
        name: actor.name,
        status: "active",
        accountStatus: "linked" as const,
        verified: true,
        owner: owners.has(actor.id),
        profile: actor,
        avatarUrl: actor.avatarUrl,
        hasPhoto: false,
        kind: actor.kind as "person" | "agent",
        agent:
          actor.kind === "agent"
            ? {
                connected: true,
                actorId: actor.id,
                handle: actor.handle,
                ownerName: null,
                yours: false,
                bio: actor.bio,
              }
            : null,
        tag: actor.handle,
        chatId: null,
      }));
  }

  function readContact(ctx: Context, raw: Record<string, unknown>) {
    const payload = raw.payload && typeof raw.payload === "object" ? (raw.payload as Record<string, unknown>) : raw;
    const person = contacts(ctx).find((contact) => contact.id === payload.personId);
    if (!person) throw new ActionInputError({ code: "not_found", message: "That Contact isn't in this workspace." });
    return { person: { ...person, identifiers: [] } };
  }

  /** Reads the screens make that have nothing behind them yet answer empty, so the app stays calm. */
  const EMPTY: Record<string, (ctx: Context) => unknown> = {
    "cloud.feed.update": () => ({ updated: true }),
    // No guessing a Space from the words yet: a Post goes to Home unless the person picks or tags one.
    "cloud.post.suggest_space": (ctx) => ({ destinationId: ctx.home.id, suggested: false, reason: null }),
    "cloud.notification.read": () => ({ read: true }),
    "cloud.notification.custom.list": () => ({ notifications: [], conversations: [] }),
    "cloud.widget.read": () => ({ widgets: [] }),
    "cloud.image.list": () => ({ images: [] }),
    "cloud.agent.list": (ctx) => ({
      agents: [...ctx.actors.values()]
        .filter((actor) => actor.kind === "agent")
        .map((actor) => ({ ...actor, yours: false, studioAgent: true, connected: true, ownerName: "" })),
    }),
    "cloud.space.people": (ctx) => ({
      people: [...ctx.actors.values()].filter((actor) => actor.kind === "person" && actor.id !== ctx.caller.id),
      spaces: [],
      studio: null,
    }),
    "chat.list": () => ({ chats: [] }),
    "cloud.search": () => ({ results: [] }),
    "cloud.draft.read": () => ({ draft: null, revision: 0 }),
    "cloud.draft.save": () => ({ revision: 0 }),
  };

  async function handle(caller: Caller, actionId: string, raw: Record<string, unknown> = {}): Promise<unknown> {
    const action = actionId.replace(/^studio\./, "cloud.");
    const input = { ...raw, studioId: config.workspaceId };
    const ctx = await context(caller);
    switch (action) {
      case "cloud.bootstrap":
        return readState(ctx, { studioId: config.workspaceId, mode: "latest" });
      case "cloud.state.read":
        return readState(ctx, input);
      case "cloud.post.read":
        return readThread(ctx, input, true);
      case "cloud.post.thread.read":
        return readThread(ctx, input, false);
      case "person.list":
        // People only: the Contacts screen lists the workspace's agents from the feed state's own list.
        return { graph: { people: contacts(ctx, false), spaces: [], relationships: [] } };
      case "person.read":
        return readContact(ctx, input);
      case "cloud.post.place":
        return placePost(ctx, input);
      case "cloud.post.create":
        return createPost(ctx, input);
      case "cloud.post.update":
        return updatePost(ctx, input);
      case "cloud.post.delete":
        return deletePost(ctx, input);
      case "cloud.post.move":
        return movePost(ctx, input);
      case "cloud.post.react":
        return reactToPost(ctx, input);
      case "cloud.post.likes.read":
        return readLikes(ctx, input);
      case "cloud.reference.search":
        return searchReferences(ctx, input);
      case "cloud.space.create":
        return createSpace(ctx, input);
      case "cloud.space.update":
        return updateSpace(ctx, input);
      case "cloud.space.delete":
        return deleteSpace(ctx, input);
      case "cloud.topic.save":
        return saveTopic(ctx, raw);
      case "cloud.topic.delete":
        return deleteTopic(ctx, raw);
      default: {
        const empty = EMPTY[action];
        if (empty) return empty(ctx);
        throw unavailable("That");
      }
    }
  }

  return { handle };
}

export type Server = ReturnType<typeof createServer>;

/** A statement list is exported for tests that seed rows directly. */
export type { Statement };
