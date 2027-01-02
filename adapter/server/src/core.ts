import { ZO_TEXT_BLOCK_LIMIT } from "@zo-feed/contracts/zo";
import { replyGuide, parseAgentReply } from "./agent-reply";
import { liveList } from "./live-list";
import {
  allowedPushRelay,
  deliverToRelay,
  parseSealKey,
  pushCollapseId,
  sealPushNote,
  type PushLevel,
  type PushTargetRow,
  type SealedPushNote,
} from "./push";
import {
  ACTIVITY_NOTIFICATIONS,
  STUDIO_AVATAR_PATH,
  workspaceProtocol,
  ActionInputError,
  actionNotFound,
  actionRefused,
  cloudActionSchemas,
  gifBudgetProblem,
  nativeDefinitionChangeAllowed,
  nativeWidgetClosed,
  postBodyProjection,
  postRevisionConflict,
  sanitizeExternalText,
  sanitizePostText,
  spaceLevelAllows,
  strongestKind,
  type CloudActor,
  type CloudAttachment,
  type CloudNotification,
  type CloudPost,
  type CloudPostVia,
  type CloudPostTag,
  type CloudPostWorkspaceTag,
  type CloudResolvedReference,
  type CloudState,
  type CloudTopic,
  type NativeMutation,
  type NativeWidgetDefinition,
  type NativeWidgetPerson,
  type PostBody,
  type SpaceNotificationLevel,
  type ZoResource,
} from "@zo-feed/contracts/feed";
import type { AgentRunner } from "./agents";
import {
  buildChannelPrompt,
  channelStatus,
  extractChannelRecap,
  fetchSlackUserContact,
  isChannelOnline,
  HOURLY_HEARTBEAT_MS,
  isSyntheticOwnerHandle,
  matchChannelTrigger,
  normalizeContactHandle,
  normalizeTriggerTag,
  pickDisplayName,
  recentHeartbeat,
  sendSlackReply,
  VALID_CHANNEL_KINDS,
  verifySlackSignature,
  type ChannelAttachment,
  type ChannelChatRow,
  type ChannelChatSummary,
  type ChannelContactInput,
  type ChannelContactRow,
  type ChannelContactSummary,
  type ChannelKind,
  type ChannelNotificationRow,
  type ChannelNotificationSummary,
  type ChannelOutboxItem,
  type ChannelRow,
  type ChannelSummary,
} from "./channels";
import { z } from "zod";
import { markChanges, SqlError, type Db, type Statement } from "./db";
import { digestOf } from "./digest";
import { ACCESS_JSON, memberships, type Access, type Members } from "./access";
import type { AgentInfo, Directory, DirectoryState, GroupAdmin, Person } from "./directory";
import { MAX_FILE_BYTES, UploadNotFinished, type FileStore } from "./files";
import {
  clampWebhookTtl,
  decodeEventCursor,
  DEFAULT_POLL_INTERVAL_MS,
  dispatchWebhookEvent,
  encodeEventCursor,
  matchesMcpEventArgs,
  MAX_EVENT_LOG_RETENTION,
  MCP_EVENT_NAMES,
  subscriptionIdFor,
  validateWebhookSecret,
  validateWebhookUrl,
  type McpEventName,
  type McpEventOccurrence,
  type StoredMcpEvent,
} from "./mcp-events";
import { findTag, vocabularyOf, type TagSource, type Vocabulary } from "./tags";
import {
  pickPrefix,
  placeWidgets,
  refusal,
  snapshotOf,
  summaryOf,
  versionIdOf,
  widgetsJson,
  widgetTitle,
  type WidgetRow,
} from "./widgets";

/** Who is acting. Zo proves it: an ID token for a person, the run record for an agent. */
export type Caller = {
  kind: "person" | "agent";
  id: string;
  via?: { kind: string; label: string | null };
  /**
   * The agents this person can see in Zo, as Zo answered them. They meet and
   * tag only these. Left out, every agent the server knows: the server asks Zo
   * as itself and cannot ask as the person, so the app that signed them in does.
   */
  agents?: ReadonlySet<string>;
  /**
   * Hard single-Space containment boundary (used during guest channel turns).
   * When set, this caller can ONLY see and write inside that single Space.
   */
  boundSpaceId?: string | null;
};

export type ServerConfig = {
  workspaceId: string;
  /** The Zo group whose members may call this server. An agent given a place in a Space is added to it. */
  agentsGroupId?: string | undefined;
  /** This server's own Zo Function id, so an agent it tags is told exactly what to invoke. */
  functionId?: string | undefined;
  /** How long the workspace's tags are remembered, when not a minute. Tests set 0. */
  tagsTtlMs?: number | undefined;
  /** Public origin of this workspace server (e.g. https://zo-feed-<ws>.zo.site), when known. */
  publicOrigin?: string | undefined;
};

export type Topic = CloudTopic;
/** The feed state the screens read, with the workspace's Topics and Channels alongside. */
export type FeedState = CloudState & {
  topics: Topic[];
  channels?: ChannelSummary[];
  channelChats?: ChannelChatSummary[];
  channelContacts?: ChannelContactSummary[];
  channelNotifications?: ChannelNotificationSummary[];
};

export type ExternalAgentRuntime = "gemini" | "claude" | "codex" | "muse" | "custom";
export type ExternalAgentAccessMode = "full" | "contained";
export type ExternalAgentRow = {
  id: string;
  display_name: string;
  description: string;
  runtime: ExternalAgentRuntime;
  model: string | null;
  avatar: string | null;
  machine_name: string | null;
  cwd: string | null;
  access_mode: ExternalAgentAccessMode;
  paused: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
  hourly?: boolean;
};
export type ExternalAgentSummary = {
  id: string;
  name: string;
  handle: string;
  description: string;
  runtime: ExternalAgentRuntime;
  model: string | null;
  avatarUrl: string | null;
  machineName: string | null;
  cwd: string | null;
  accessMode: ExternalAgentAccessMode;
  paused: boolean;
  connectedNow: boolean;
  lastSeenAt: string | null;
  createdAt: string;
};
export type PullTurn = {
  turnId: string;
  postId: string;
  rootId: string;
  spaceId: string;
  spaceName: string;
  askedBy: string;
  /** A signed-in person's own Pronto post, never a channel or automation. */
  directPost?: boolean;
  prompt: string;
  createdAt: string;
  isFollowUp: boolean;
  guestMode?: boolean;
  boundSpaceId?: string | null;
  channelId?: string | null;
  channelKind?: ChannelKind | null;
  channelChatTitle?: string | null;
  inboundAttachments?: ChannelAttachment[];
};

const EXTERNAL_AGENT_ONLINE_MS = 90_000;
const EXTERNAL_TURN_LEASE_SECONDS = 10 * 60;
const LOCAL_TURN_DEADLINE_SECONDS = 30 * 60;
const MUSE_TURN_DEADLINE_SECONDS = 24 * 60 * 60;
const isExternalAgentId = (id: string) => id.startsWith("ext_");
const RUNTIME_AVATARS: Readonly<Record<ExternalAgentRuntime, string | null>> = {
  gemini: "/agent-icons/gemini.png",
  claude: "/agent-icons/claude.png",
  codex: "/agent-icons/codex.png",
  muse: "/agent-icons/muse.png",
  custom: null,
};
const RUNTIME_PROVIDERS: Readonly<Record<ExternalAgentRuntime, string | null>> = {
  gemini: "google",
  claude: "anthropic",
  codex: "openai",
  muse: "meta",
  custom: null,
};
const RUNTIME_LABELS: Readonly<Record<ExternalAgentRuntime, string>> = {
  gemini: "Gemini",
  claude: "Claude",
  codex: "Codex",
  muse: "Muse",
  custom: "Agent",
};

async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function generateAgentToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `zfagent_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function generateChannelToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `zfchan_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function isOnlineExternal(agent: ExternalAgentRow): boolean {
  if (agent.paused || !agent.last_seen_at) return false;
  const age = Date.now() - Date.parse(agent.last_seen_at);
  return (
    age >= -60_000 &&
    age <= (agent.runtime === "muse" ? 24 * 60 * 60_000 : agent.hourly ? HOURLY_HEARTBEAT_MS : EXTERNAL_AGENT_ONLINE_MS)
  );
}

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
  archived: boolean;
  created_by: string;
  resources: SpaceResourceRow[];
};
/** A Zo resource on a Space's page: one its Posts point at. */
type SpaceResourceRow = {
  id: string;
  type: ZoResource["resourceType"];
  label: string;
  href: string | null;
  added_by: string;
  description?: string | null;
};
/** A resource a Space's Post points at, as the newest such Post has it. */
type ReferencedRow = {
  id: string;
  resourceType?: string;
  label?: string;
  href?: string | null;
  description?: string;
  by: string;
};
type PostRow = {
  id: string;
  client_key?: string | null;
  space_id: string;
  author_id: string;
  author_kind: string;
  parent_id: string | null;
  root_id: string;
  text: string;
  body: PostBody | null;
  refs: StoredRef[];
  tags: string[];
  revision: number;
  via: CloudPostVia | null;
  created_at: string;
  edited_at: string | null;
  likes: number;
  liked: boolean;
  replies: number;
  turns: { agent_id: string; status: string; reason?: string | null }[] | null;
  files: FileRow[] | null;
  widgets: WidgetRow[] | null;
};
/**
 * What a Post keeps beside its text: the people, Spaces and Zo resources added
 * to it, who each `@tag` in the text named when it was written, and which
 * workspace tag each `#word` meant. Both are kept by id, so they go on meaning
 * the same person or tag whatever those are called later.
 */
type StoredRef = {
  kind: string;
  id: string;
  label?: string;
  resourceType?: ZoResource["resourceType"];
  href?: string | null;
  /** On a resource: what Zo said it is for when it was added. */
  description?: string;
  /** On a tag: the word after the `@` or the `#`, lowercased. */
  handle?: string;
  actorKind?: CloudActor["kind"];
  /** On a resource: the workspace tags it had in Zo when it was added. The Post carries them unseen. */
  tags?: { id: string; name: string }[];
};
/** A workspace tag written in the text as `#handle`. */
type StoredHashtag = StoredRef & { kind: "tag"; handle: string; label: string };
const isHashtag = (ref: StoredRef): ref is StoredHashtag => ref.kind === "tag" && typeof ref.handle === "string";
/** Every workspace tag a Post carries, by id: the ones its text writes and the ones its resources bring. */
const carriedTags = (refs: readonly StoredRef[]) => [
  ...new Set(
    refs.flatMap((ref) =>
      isHashtag(ref) ? [ref.id] : ref.kind === "resource" ? (ref.tags ?? []).map((tag) => tag.id) : [],
    ),
  ),
];
type StoredTag = StoredRef & { kind: "mention"; handle: string; label: string; actorKind: CloudActor["kind"] };
const isTag = (ref: StoredRef): ref is StoredTag => ref.kind === "mention" && typeof ref.handle === "string";
/** A file a Post carries, as the feed shows it. */
type FileMedia = { width: number; height: number; durationMs?: number; placeholder?: string };
type FileRow = {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  media?: FileMedia | null;
  preview_id?: string | null;
};

const REFERENCE_TTL_MS = 15_000;
/** The widest display copy an app makes of a photo; the feed is never laid out wider. */
const PREVIEW_WIDTH = 1080;
const fileMediaSchema = z
  .object({
    width: z.number().int().min(1).max(100_000),
    height: z.number().int().min(1).max(100_000),
    durationMs: z
      .number()
      .int()
      .min(0)
      .max(24 * 3_600_000)
      .optional(),
    // Compact ThumbHash (`th:<base64url>`) or legacy tiny data URI shown while the photo loads.
    placeholder: z
      .string()
      .max(4000)
      .regex(/^(?:th:[A-Za-z0-9_-]{7,64}|data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+)$/u)
      .optional(),
  })
  .strict();
/** How long an agent has to answer before its turn is given up on. */
const TURN_DEADLINE_SECONDS = 10 * 60;
/** Cover the connected client's one-minute reconciliation interval, including network time. */
const PAGE_DIGEST_TTL_MS = 90_000;
/** How long the workspace's tags are remembered. */
const TAGS_TTL_MS = 60_000;
/** How soon Zo is asked again for a word that is no tag yet: someone may have just made it. */
const TAGS_FRESH_MS = 5_000;
/** How long a Zo that would not list the tags is left alone. */
const TAGS_RETRY_MS = 15_000;
const NO_TAGS = vocabularyOf([]);
/** An agent that was tagged and has nothing to say answers with this, and no reply is posted. */
const NO_REPLY = /^\(?no reply\)?\.?$/i;
const HOME_ID = "home";
const EMOJI = ["✨", "🌿", "🧭", "📚", "🎨", "🛠️", "🚀", "🍳", "🏡", "🎧", "📈", "🧪", "🗺️", "💡", "🪴", "🎯"];
const HASHTAG = /(?<![\w/&#])#([A-Za-z0-9_]{1,64})\b/gu;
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
/** Each `#word` in a text, lowercased, once. Which of them are workspace tags is settled against Zo's list. */
const hashWords = (text: string) => [...new Set([...text.matchAll(HASHTAG)].map((m) => m[1]!.toLowerCase()))];
/** A Topic as it is kept: its tags by Zo's id, and the name each had when it was saved. */
type TopicRow = { id: string; name: string; tags: string[]; tag_names: string[] };
const toTopic = (vocabulary: Vocabulary, row: TopicRow): Topic => ({
  id: row.id,
  name: row.name,
  tagIds: row.tags,
  tags: row.tags.map((id, index) => vocabulary.byId.get(id)?.name ?? row.tag_names[index] ?? id),
});

/** One row as JSON, with the reader's like and the counts the card shows. `$viewer` is the reader's id. */
const postJson = (row: string, viewer: string) => `json_build_object(
  'client_key', case when ${row}.author_id = ${viewer} then ${row}.client_key end,
  'id', ${row}.id, 'space_id', ${row}.space_id, 'author_id', ${row}.author_id, 'author_kind', ${row}.author_kind,
  'parent_id', ${row}.parent_id, 'root_id', ${row}.root_id, 'text', ${row}.text, 'body', ${row}.body,
  'refs', ${row}.refs, 'tags', ${row}.tags, 'revision', ${row}.revision, 'via', ${row}.via,
  'created_at', ${row}.created_at, 'edited_at', ${row}.edited_at,
  'likes', (select count(*) from post_like l where l.post_id = ${row}.id),
  'liked', exists (select 1 from post_like l where l.post_id = ${row}.id and l.actor_id = ${viewer}),
  'replies', case when ${row}.parent_id is null
    then (select count(*) from post r where r.root_id = ${row}.id and r.id <> ${row}.id)
    else (select count(*) from post r where r.parent_id = ${row}.id) end,
  'files', (select json_agg(json_build_object('id', f.id, 'name', f.name, 'mime_type', f.mime_type, 'size', f.size, 'media', f.media,
              'preview_id', (select pv.id from file pv where pv.preview_of = f.id and pv.store_file_id is not null limit 1))
            order by f.position, f.id) from file f where f.post_id = ${row}.id),
  'widgets', ${widgetsJson(row)},
  'turns', (select json_agg(json_build_object('agent_id', t.agent_id, 'status', t.status, 'reason', t.reason) order by t.created_at)
            from agent_turn t where t.post_id = ${row}.id
              and (t.status = 'running' or (t.status = 'failed' and t.settled_at > now() - interval '1 day'))))`;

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

const EXTERNAL_AGENTS_SQL = `select coalesce(json_agg(json_build_object(
    'id', id, 'display_name', display_name, 'description', description, 'runtime', runtime,
    'model', model, 'avatar', avatar, 'machine_name', machine_name, 'cwd', cwd,
    'access_mode', access_mode, 'paused', paused, 'created_by', created_by,
    'created_at', created_at, 'updated_at', updated_at, 'last_seen_at', last_seen_at, 'hourly', hourly
  ) order by lower(display_name), id), '[]') from external_agent`;

// An uploaded picture stays in the database: `picture` is its hash, and the feed
// carries an address made from it. Zo refuses a reply over about 1 MB, which the
// bytes of a few pictures reach on their own.
type SpaceSnapshot = Omit<SpaceRow, "resources"> & { picture: string | null };
const SPACES_SQL = `select coalesce(json_agg(json_build_object(
  'id', id, 'name', name, 'handle', handle, 'description', description, 'emoji', emoji,
  'avatar', case when avatar not like 'data:%' then avatar end,
  'picture', case when avatar like 'data:%' then left(encode(sha256(convert_to(avatar, 'UTF8')), 'hex'), 32) end,
  'links', links, 'home', home, 'archived', archived, 'created_by', created_by
) order by home desc, lower(name)), '[]') from space`;

// A relay can change its status without posting. Only the unscoped feed shows
// channels. Read their heartbeats without fetching their contacts or messages.
type RelayState = {
  heartbeats: [id: string, seen: string | null, host: string | null, settings: string, hourly: boolean][];
  hasContacts: boolean;
};
const RELAY_STATE_SQL = `'relays', json_build_object(
  'heartbeats', coalesce((select json_agg(json_build_array(
    id, case when not paused and kind <> 'slack' then last_seen_at end, host_name,
    md5(json_build_array(config->'teamName', config->'whatsappQr')::text), hourly
  ) order by id) from channel), '[]'),
  'hasContacts', exists(select 1 from channel_contact)
),`;
type Typing = { id: string; until: string }[];
const contextSql = (channels: boolean, scoped: boolean) => `select json_build_object(
  ${channels ? RELAY_STATE_SQL : ""}
  'revision', (select mark::text from feed_revision where singleton),
  'typing', ${scoped
    ? `(select coalesce(json_agg(json_build_object('id', person_id, 'until', expires_at) order by person_id), '[]')
        from chat_presence where space_id = $1 and expires_at > now())`
    : "'[]'::json"},
  'turnsPending', exists(select 1 from agent_turn where status = 'running'),
  'hasPushTargets', exists(select 1 from push_target),
  'hasMcpSubs', exists(select 1 from mcp_event_subscription where expires_at > now()),
  'access', ${ACCESS_JSON},
  'spaces', (${SPACES_SQL}),
  'agents', (${EXTERNAL_AGENTS_SQL})
)::text as data`;

// Scan the partial resource index once, including for feeds with many empty Spaces.
const REFERENCES_SQL = `with latest as (
  select distinct on (p.space_id, ref->>'id') p.space_id, ref || jsonb_build_object('by', p.author_id) as resource
  from post p, jsonb_array_elements(p.refs) ref
  where p.refs @> '[{"kind": "resource"}]' and ref->>'kind' = 'resource'
  order by p.space_id, ref->>'id', p.created_at desc, p.id desc
), ranked as (
  select space_id, resource, row_number() over (partition by space_id order by resource->>'id') as n from latest
)
select coalesce(json_object_agg(space_id, refs), '{}')::text as data from (
  select space_id, json_agg(resource order by n) as refs from ranked where n <= 300 group by space_id
) resources`;

/**
 * A Space's resources are the ones its Posts point at. Pointing at something
 * in a Post is the only thing that puts it on the Space's page, and it is
 * there for as long as such a Post is. Nothing is added by hand, and being
 * listed gives nobody access in Zo.
 */
const withReferenced = (space: Omit<SpaceRow, "resources"> & { referenced?: ReferencedRow[] }): SpaceRow => {
  const { referenced = [], ...row } = space;
  return {
    ...row,
    resources: referenced.flatMap((ref): SpaceResourceRow[] =>
      !ref.label || !ref.resourceType
        ? []
        : [
            {
              id: ref.id,
              type: ref.resourceType as ZoResource["resourceType"],
              label: ref.label,
              href: ref.href ?? null,
              added_by: ref.by,
              description: ref.description ?? null,
            },
          ],
    ),
  };
};

/**
 * What Zo Feed tells a person about: being tagged, a reply to their Post,
 * being added to a Space, and every new Post in a Space they asked to hear
 * all of. Agents are never notified: tagging one asks it to do something.
 */
const FEED_NOTIFICATIONS = ["post.mention", "post.reply", "space.added", "post.created", "post.decided"] as const;
type FeedNotificationKind = (typeof FEED_NOTIFICATIONS)[number];
const isFeedNotification = (kind: string): kind is FeedNotificationKind =>
  (FEED_NOTIFICATIONS as readonly string[]).includes(kind);

type NotificationRow = {
  id: string;
  kind: string;
  actor_id: string;
  space_id: string;
  post_id: string | null;
  read: boolean;
  created_at: string;
  text: string | null;
  refs: StoredRef[] | null;
  /** For a decision: what was decided, and what was asked. */
  decision: string | null;
  asked: string | null;
};

const NO_SPACE = "You haven't been added to a Space you can post in yet.";

export function createServer(deps: {
  db: Db;
  directory: Directory;
  config: ServerConfig;
  agents?: AgentRunner;
  groups?: GroupAdmin;
  files?: FileStore;
  /** The Zo workspace's tags. Without it the feed has no tags. */
  tags?: TagSource;
  /** Optional fetch implementation for MCP webhook delivery (injectable in tests). */
  webhookFetch?: typeof fetch;
  /** Optional fetch implementation for sealed push relay delivery (injectable in tests). */
  pushFetch?: typeof fetch;
  /** Allow http://localhost webhook URLs in tests only. */
  allowInsecureWebhookLocal?: boolean;
}) {
  const { directory, config, agents, groups, files } = deps;
  const webhookFetch = deps.webhookFetch ?? fetch;
  const pushFetch = deps.pushFetch ?? webhookFetch;
  const allowInsecureWebhookLocal = deps.allowInsecureWebhookLocal === true;
  const listeners = new Map<(mark: string) => void, string>();
  let localMark: string | undefined;
  const pageDigests = new Map<string, { digest: string; expires: number }>();
  const wakeReaders = (mark: string) => {
    localMark = mark;
    for (const wake of listeners.keys()) wake(mark);
  };
  const db = markChanges(deps.db, (mark) => {
    pageDigests.clear();
    wakeReaders(mark);
  });
  const presence = markChanges(deps.db, wakeReaders, "typing_mark");
  const tagSource = deps.tags;
  const tagsTtlMs = config.tagsTtlMs ?? TAGS_TTL_MS;

  type TagRead = { vocabulary: Vocabulary; read: boolean };
  let tagCache: { at: number; value: TagRead } | null = null;
  /**
   * The workspace's tags, remembered for a minute. `maxAgeMs` asks Zo sooner.
   * Only settled results are cached so a stalled request never wedges later callers.
   */
  const readTags = async (maxAgeMs = tagsTtlMs): Promise<TagRead> => {
    if (tagCache && Date.now() - tagCache.at < maxAgeMs) return tagCache.value;
    const startedAt = Date.now();
    try {
      const tags = tagSource ? await tagSource.list() : [];
      const result: TagRead = { vocabulary: vocabularyOf(tags), read: true };
      if (!tagCache || startedAt >= tagCache.at || !tagCache.value.read) {
        tagCache = { at: Date.now(), value: result };
      }
      return result;
    } catch (error) {
      console.error("workspace tags not read", error instanceof Error ? error.message : error);
      const fallback: TagRead = { vocabulary: NO_TAGS, read: false };
      if (!tagCache || (!tagCache.value.read && startedAt >= tagCache.at)) {
        tagCache = { at: Date.now() - tagsTtlMs + Math.min(TAGS_RETRY_MS, tagsTtlMs), value: fallback };
      }
      return tagCache?.value.read ? tagCache.value : fallback;
    }
  };
  /** The tags, asked for again when `words` holds one that is not among them yet. */
  const tagsKnowing = async (words: readonly string[]): Promise<TagRead> => {
    const known = await readTags();
    return words.some((word) => !findTag(known.vocabulary, word))
      ? readTags(Math.min(TAGS_FRESH_MS, tagsTtlMs))
      : known;
  };
  let references: { at: number; rows: Record<string, ReferencedRow[]> } | null = null;
  const forgetReferences = () => {
    references = null;
  };
  /** Where the app serves a Space's picture. A new picture has a new address, so a copy can be kept for good. */
  const pictureAddress = (spaceId: string, hash: string) =>
    `${STUDIO_AVATAR_PATH}${encodeURIComponent(spaceId)}?studio=${encodeURIComponent(config.workspaceId)}&v=${hash}`;
  async function readSpaces(channels = false, scopeId?: string) {
    const cached = references && Date.now() - references.at < REFERENCE_TTL_MS ? references.rows : null;
    const query = (includeChannels: boolean) =>
      db.run([
        { sql: contextSql(includeChannels, !!scopeId), params: scopeId ? [scopeId] : [] },
        ...(cached ? [] : [{ sql: REFERENCES_SQL }]),
      ]);
    const [{ revision, typing, turnsPending, hasPushTargets, hasMcpSubs, relays, access, spaces, agents }, refs] = (await query(channels).catch((error) => {
      if (!channels || !(error instanceof SqlError)) throw error;
      return query(false); // Optional relay data should never block the feed.
    })) as [
      {
        revision: string;
        typing: Typing;
        turnsPending: boolean;
        hasPushTargets: boolean;
        hasMcpSubs: boolean;
        relays?: RelayState;
        access: Access;
        spaces: SpaceSnapshot[];
        agents: ExternalAgentRow[];
      },
      Record<string, ReferencedRow[]>,
    ];
    const index = cached ?? refs;
    if (!cached) references = { at: Date.now(), rows: index };
    return {
      revision: channels && !relays ? null : revision,
      typing,
      turnsPending,
      hasPushTargets,
      hasMcpSubs,
      relays,
      spaces: spaces.map(({ picture, ...space }) =>
        withReferenced({
          ...space,
          avatar: picture ? pictureAddress(space.id, picture) : space.avatar,
          referenced: index[space.id] ?? [],
        }),
      ),
      accessBySpace: await memberships(db, directory, access),
      externalAgents: agents,
    };
  }

  /** A workspace starts with one Space, Home, so its owners have somewhere to post from the first read. */
  async function ensureHome(createdBy: string) {
    await db.run([
      {
        sql: `insert into space (id, name, handle, description, emoji, home, created_by)
              values ($1, 'Home', 'home', 'Where a Post goes when no other Space is chosen.', '🏠', true, $2)
              on conflict do nothing`,
        params: [HOME_ID, createdBy],
      },
    ]);
  }

  type Context = {
    revision: string | null;
    typing: Typing;
    turnsPending: boolean;
    hasPushTargets: boolean;
    hasMcpSubs: boolean;
    relays: RelayState | undefined;
    caller: Caller;
    dir: DirectoryState;
    externalAgents: ExternalAgentRow[];
    isOwner: boolean;
    spaces: SpaceRow[];
    roles: Map<string, Role>;
    /** Direct grants for each Space the caller can see. */
    members: Map<string, Members>;
    /** What a person or agent is in a Space the caller can see: the same rule for both. */
    roleOf(spaceId: string, actorId: string): Role | null;
    /** What someone is in any Space as Zo holds it now, whether or not the caller can see that Space. */
    standing(spaceId: string, actorId: string): Role | null;
    /** The workspace's owners: Editors of every Space. */
    owners: Set<string>;
    /** Who was made a Viewer or an Editor of every Space. */
    everywhere: Members;
    /** Whether the caller may change a Space and who is in it: an owner, or whoever made it. */
    manages(space: SpaceRow): boolean;
    /** Where the caller's Post goes when it names no Space: Home when they post there, else their first Space. */
    defaultSpaceId: string | null;
    actors: Map<string, CloudActor>;
    byHandle: Map<string, CloudActor>;
    /** Agents the caller cannot see in Zo. Only their name is shown, on what they wrote where the caller can read. */
    unseen: Map<string, CloudActor>;
    me: CloudActor;
    home: SpaceRow;
    visible: string[];
    writable: string[];
    /** The workspace's tags, for the names Posts and Topics show. */
    tags: Vocabulary;
  };

  async function context(given: Caller, channels = false, scopeId?: string): Promise<Context> {
    const [dir, initialSpaces, tags] = await Promise.all([directory.load(), readSpaces(channels, scopeId), readTags()]);
    // A person's default agent acts with that person's own Zo permissions, so in the feed it acts as them.
    const behind = given.kind === "agent" ? dir.people.find((p) => p.defaultAgentId === given.id) : undefined;
    const caller: Caller = behind
      ? { kind: "person", id: behind.id, via: { kind: "zo", label: `${behind.name}'s Zo agent` } }
      : given;
    let { spaces, accessBySpace, externalAgents } = initialSpaces;
    const isAutomation = caller.via?.kind === "zo_automation";
    const person = caller.kind === "person" ? dir.people.find((p) => p.id === caller.id) : undefined;
    const agent =
      caller.kind === "agent"
        ? (dir.agents.find((a) => a.id === caller.id) ?? externalAgents.find((a) => a.id === caller.id))
        : undefined;
    if (!person && !agent && !isAutomation)
      throw new ActionInputError({
        code: "not_found",
        message:
          caller.kind === "person"
            ? "You're not a member of this Zo Cloud."
            : "This agent isn't part of this Zo Cloud's feed yet.",
      });
    if (!spaces.some((space) => space.home)) {
      await ensureHome(caller.id);
      ({ spaces, accessBySpace, externalAgents } = await readSpaces());
    }
    const boundSpaceId = typeof caller.boundSpaceId === "string" && caller.boundSpaceId ? caller.boundSpaceId : null;
    const isOwner = boundSpaceId ? false : person?.owner === true;
    const owners = new Set(dir.people.filter((p) => p.owner).map((p) => p.id));
    const membership = (id: string): Members => {
      let held = accessBySpace.get(id);
      if (!held) {
        held = { editors: new Set(), viewers: new Set() };
        accessBySpace.set(id, held);
      }
      return held;
    };
    const candidates = boundSpaceId ? spaces.filter((s) => s.id === boundSpaceId) : spaces;
    const everywhere = membership("*");
    /**
     * What someone is in a Space. Every Space has Editors and Viewers: its
     * two lists, whoever made it, the workspace's owners, and whoever was made
     * one in every Space. A person and an agent are placed by the same rule.
     * Home is a Space like any other, except that nobody is its maker.
     */
    const roleIn = (space: SpaceRow, held: Members, id: string): Role | null =>
      owners.has(id) || everywhere.editors.has(id) || held.editors.has(id) || (!space.home && space.created_by === id)
        ? "editor"
        : held.viewers.has(id) || everywhere.viewers.has(id)
          ? "viewer"
          : null;
    const manages = (space: SpaceRow) => isOwner || (!space.home && space.created_by === caller.id);
    const roles = new Map<string, Role>();
    const members: Context["members"] = new Map();
    for (const space of candidates) {
      const held = membership(space.id);
      // A guest binding narrows the agent's existing grants.
      const role = roleIn(space, held, caller.id);
      if (!role) continue;
      roles.set(space.id, role);
      members.set(space.id, held);
    }
    const actorsForAudience = [...dir.people, ...dir.agents, ...externalAgents];
    const actors = new Map<string, CloudActor>();
    const byHandle = new Map<string, CloudActor>();
    const unseen = new Map<string, CloudActor>();
    // A handle is the same for every reader, so an agent the caller cannot see still holds its own.
    const taken = new Set<string>();
    const claim = (wanted: string) => {
      let handle = wanted;
      for (let n = 2; taken.has(handle); n++) handle = `${wanted.slice(0, 36)}_${n}`;
      taken.add(handle);
      return handle;
    };
    const add = (actor: CloudActor) => {
      actors.set(actor.id, actor);
      byHandle.set(actor.handle, actor);
    };
    for (const space of spaces) taken.add(space.handle);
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
        // The workspace's first Space: it is the one that cannot be deleted.
        ...(space.home ? { home: true } : {}),
        spaceId: space.id,
        ownerId: space.created_by,
        avatarUrl: space.avatar,
        emoji: space.emoji,
        links: space.links,
        categories: [],
        archived: space.archived,
        canPost: role === "editor" && !space.archived,
        parentId: null,
        resources: space.resources.map((resource) => ({
          id: resource.id,
          resourceType: resource.type,
          label: resource.label,
          href: resource.href,
          addedBy: resource.added_by,
          ...(resource.description ? { description: resource.description } : {}),
        })),
        audience: audienceOf(space),
      });
    }
    for (const p of [...dir.people].sort((a, b) => a.id.localeCompare(b.id)))
      add(personActor(p, claim(slug(p.name, "member"))));
    for (const a of [...dir.agents].sort((x, y) => x.id.localeCompare(y.id))) {
      const actor = agentActor(a, claim(slug(a.name, "agent")));
      if (!caller.agents || caller.agents.has(a.id) || a.id === caller.id) add(actor);
      else unseen.set(a.id, actor);
    }
    for (const ext of [...externalAgents].sort((x, y) => x.id.localeCompare(y.id))) {
      add(externalAgentActor(ext, claim(slug(ext.display_name, ext.runtime))));
    }
    if (isAutomation && !actors.has(caller.id)) {
      add({
        id: caller.id,
        kind: "agent",
        name: caller.via?.label || "Cloud automation",
        handle: claim("automation"),
        bio: "",
        visibility: "private",
        spaceId: null,
        ownerId: caller.id,
        avatarUrl: null,
        verified: true,
        categories: [],
      });
    }
    const me = actors.get(caller.id)!;
    const visible = [...roles.keys()];
    const byId = new Map(spaces.map((space) => [space.id, space]));
    const roleOf = (spaceId: string, actorId: string) => {
      const space = byId.get(spaceId);
      const held = members.get(spaceId);
      return space && held ? roleIn(space, held, actorId) : null;
    };
    const standing = (spaceId: string, actorId: string) => {
      const space = byId.get(spaceId);
      if (!space) return null;
      return roleIn(space, membership(space.id), actorId);
    };
    /** Everyone a Space has, people and agents, counted once each by what they are there. */
    function audienceOf(space: SpaceRow) {
      const held = members.get(space.id)!;
      let editors = 0;
      let viewers = 0;
      for (const actor of actorsForAudience) {
        const role = roleIn(space, held, actor.id);
        if (role === "editor") editors++;
        if (role === "viewer") viewers++;
      }
      return { editors, viewers };
    }
    const writable = spaces.filter((s) => roles.get(s.id) === "editor" && !s.archived).map((s) => s.id);
    return {
      revision: initialSpaces.revision,
      typing: initialSpaces.typing.filter(({ id }) => id !== caller.id),
      turnsPending: initialSpaces.turnsPending,
      hasPushTargets: initialSpaces.hasPushTargets,
      hasMcpSubs: initialSpaces.hasMcpSubs,
      relays: initialSpaces.relays,
      tags: tags.vocabulary,
      caller,
      dir,
      externalAgents,
      isOwner,
      spaces,
      roles,
      members,
      roleOf,
      standing,
      owners,
      everywhere,
      manages,
      defaultSpaceId: writable[0] ?? null,
      actors,
      byHandle,
      unseen,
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
  function externalAgentActor(agent: ExternalAgentRow, handle: string): CloudActor {
    const label = agent.model?.trim() || RUNTIME_LABELS[agent.runtime];
    const connectedNow = isOnlineExternal(agent);
    return {
      id: agent.id,
      kind: "agent",
      name: agent.display_name,
      handle,
      bio: agent.description,
      visibility: "private",
      spaceId: null,
      ownerId: agent.created_by,
      avatarUrl: agent.avatar ?? RUNTIME_AVATARS[agent.runtime],
      contactId: agent.id,
      verified: true,
      connected: !agent.paused,
      connectedNow,
      // Actors are embedded in posts, notifications and the directory. A heartbeat
      // changes none of those while the agent is still online.
      ...(!connectedNow && !agent.paused ? { lastConnectedAt: agent.last_seen_at } : {}),
      canPost: !agent.paused,
      messageable: false,
      agentRuntime: agent.runtime,
      agentLocation: agent.machine_name ?? (agent.runtime === "muse" ? "Muse" : "Local"),
      agentModel: { provider: RUNTIME_PROVIDERS[agent.runtime], label },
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

  /** Why an agent that was tagged did not answer, as a person reads it. */
  function whyNoReply(name: string, reason: string | null | undefined): string {
    if (reason === "not_in_space")
      return `${name} isn't in this Space, so it wasn't asked. Add it to the Space as an Editor, then tag it again.`;
    if (reason === "viewer_only")
      return `${name} is a Viewer of this Space, and only Editors can reply. Make it an Editor, then tag it again.`;
    if (reason === "payload_too_large")
      return `The message to ${name} was too large for Zo. Tag the agent in a new Post with a shorter summary.`;
    if (reason === "delivery_unknown")
      return `Zo didn’t confirm delivery to ${name}. Check for a reply before asking again.`;
    if (reason === "preparation_failed")
      return `Pronto couldn’t prepare the channel message for ${name}. Send the request again.`;
    if (reason?.startsWith("fallback_triggered:"))
      return `${name} couldn’t answer. Pronto tried the channel’s fallback agent.`;
    if (reason === "not_sent")
      return `Zo Feed couldn't reach ${name}. It may have been removed, or the server may not be allowed to message it.`;
    if (reason === "connection_not_ready")
      return `${name}’s connection is not ready. Ask its owner to reconnect the account in Zo Connections.`;
    if (reason === "agent_sign_in_required")
      return `${name} needs to sign in again. Ask its owner to check the sign-in on the agent’s machine.`;
    if (reason === "machine_stopped" || reason === "machine_unreachable")
      return `${name}’s machine is offline. Ask its owner to start it or check its connection, then try again.`;
    if (reason === "manager_unavailable" || reason === "agent_unavailable" || reason === "agent_not_permitted")
      return `${name} can’t run on its backend. Ask its owner to check the agent backend in Zo.`;
    if (reason === "model_backend_unavailable" || reason === "model_backend_auth_failed" || reason === "model_backend_unreachable")
      return `${name} can’t reach its model. Ask its owner to check the model backend and its credentials in Zo.`;
    if (reason === "context_too_large")
      return `${name} ran out of context. Tag the agent in a new Post with a shorter summary.`;
    if (reason === "timed_out") return `${name} didn't answer within ${TURN_DEADLINE_SECONDS / 60} minutes.`;
    return `${name}'s run in Zo ended without a reply${reason && reason !== "failed" ? ` (${reason.replaceAll("_", " ")})` : ""}.`;
  }

  function toPost(ctx: Context, row: PostRow): CloudPost {
    // Failed turn notices age out and timed widgets close without a write.
    if (row.turns?.length || row.widgets?.some(({ definition: d }) => "closesAt" in d && d.closesAt))
      ctx.revision = null;
    const author =
      ctx.actors.get(row.author_id) ?? ctx.unseen.get(row.author_id) ?? former(row.author_id, row.author_kind);
    const destination = ctx.actors.get(row.space_id)!;
    const mine = row.author_id === ctx.caller.id;
    const writable = ctx.roles.get(row.space_id) === "editor";
    // Who the text tags was settled when it was written. Someone the reader cannot meet keeps the name they had then.
    const tags: CloudPostTag[] = row.refs.filter(isTag).map((tag) => {
      const actor = ctx.actors.get(tag.id) ?? ctx.unseen.get(tag.id);
      return { handle: tag.handle, id: tag.id, kind: actor?.kind ?? tag.actorKind, name: actor?.name ?? tag.label };
    });
    const references: CloudResolvedReference[] = row.refs.flatMap((ref): CloudResolvedReference[] => {
      // A Zo resource is shown as it was added. Zo, not this server, decides who can open it.
      if (ref.kind === "resource" && ref.label && ref.resourceType)
        return [
          {
            kind: "resource" as const,
            id: ref.id,
            label: ref.label,
            resourceType: ref.resourceType,
            href: ref.href ?? null,
            available: true,
            ...(ref.description ? { description: ref.description } : {}),
          },
        ];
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
    // A tag reads under the name Zo has for it now. One Zo no longer has keeps the name it was written with.
    const written = row.refs.filter(isHashtag);
    const workspaceTags: CloudPostWorkspaceTag[] = [
      ...written.map((tag) => ({
        id: tag.id,
        name: ctx.tags.byId.get(tag.id)?.name ?? tag.label,
        token: tag.handle,
      })),
      // What its resources brought: carried so Topics find the Post, with no word in the text.
      ...row.refs
        .flatMap((ref) => (ref.kind === "resource" ? (ref.tags ?? []) : []))
        .filter(
          (tag, index, all) =>
            !written.some((one) => one.id === tag.id) && all.findIndex((one) => one.id === tag.id) === index,
        )
        .map((tag) => ({ id: tag.id, name: ctx.tags.byId.get(tag.id)?.name ?? tag.name, token: null })),
    ];
    // A Post never says an agent is writing: its answer arrives as a reply. Only one that could not answer is named.
    const turns = row.turns ?? [];
    const agentReplies = turns.flatMap((turn) => {
      const agent = ctx.actors.get(turn.agent_id) ?? ctx.unseen.get(turn.agent_id);
      return agent && turn.status !== "running"
        ? [
            {
              agentId: agent.id,
              name: agent.name,
              state: "failed" as const,
              reason: whyNoReply(agent.name, turn.reason),
            },
          ]
        : [];
    });
    // Agents are asked side by side, so the order their turns were recorded in means nothing.
    agentReplies.sort((a, b) => a.name.localeCompare(b.name));
    return {
      id: row.id,
      ...(row.client_key ? { clientId: row.client_key } : {}),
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
      artifacts: [
        ...(row.files ?? []).map(attachment),
        ...(row.widgets ?? []).map((widget) => widgetAttachment(ctx, widget, row.refs)),
      ],
      liked: row.liked,
      likes: Number(row.likes),
      replies: Number(row.replies),
      reposts: 0,
      sends: 0,
      workId: null,
      workState: turns.some((turn) => turn.status === "running") ? "running" : null,
      ...(agentReplies.length ? { agentReplies } : {}),
      via: row.via,
      tags,
      workspaceTags,
      can: {
        edit: writable && mine,
        delete: writable && (mine || ctx.isOwner),
        move: writable && (mine || ctx.isOwner) && row.parent_id === null,
      },
    };
  }

  /** Someone as a widget names them: who voted, ticked, added or decided. */
  function widgetPerson(ctx: Context, id: string): NativeWidgetPerson {
    if (id === "channel_guest") return { principalId: id, name: "Guest", avatarUrl: null };
    const actor = ctx.actors.get(id) ?? ctx.unseen.get(id);
    return { principalId: id, name: actor?.name ?? "Former member", avatarUrl: actor?.avatarUrl ?? null };
  }

  /** The reader of a widget in a Space, with their place there. */
  function widgetReader(ctx: Context, spaceId: string) {
    return {
      id: ctx.caller.id,
      name: ctx.me.name,
      avatarUrl: ctx.me.avatarUrl ?? null,
      role: ctx.roles.get(spaceId) ?? null,
      isOwner: ctx.isOwner,
    };
  }

  /** Who a Post asks, by tagging them: an approval in it is theirs to decide. */
  const askedIn = (refs: readonly StoredRef[] | null, authorId: string) => [
    ...new Set((refs ?? []).filter(isTag).flatMap((tag) => (tag.id === authorId ? [] : [tag.id]))),
  ];

  function widgetSnapshot(ctx: Context, widget: WidgetRow, refs: readonly StoredRef[] | null) {
    return snapshotOf(widget, widgetReader(ctx, widget.space_id), {
      workspaceId: config.workspaceId,
      person: (id) => widgetPerson(ctx, id),
      tagged: askedIn(refs, widget.author_id),
    });
  }

  /** A Post's widget as the screens show it: what it asks, with the reader's own answer and what they may see of others'. */
  function widgetAttachment(ctx: Context, widget: WidgetRow, refs: readonly StoredRef[] | null): CloudAttachment {
    return {
      id: widget.id,
      name: widgetTitle(widget.definition, widget.post_text),
      kind: "native_widget",
      url: "",
      versionId: versionIdOf(widget),
      nativeWidget: widgetSnapshot(ctx, widget, refs),
    };
  }

  /** A Post's file as the screens show it. The app's own server fetches the bytes for whoever may see the Post. */
  const attachment = (file: FileRow): CloudAttachment => {
    const url = `/artifacts/${encodeURIComponent(file.id)}`;
    const media = file.media;
    const preview = file.preview_id ? `${url}?v=preview` : null;
    const video = file.mime_type.startsWith("video/");
    return {
      id: file.id,
      name: file.name,
      kind: "uploaded_file",
      url,
      versionId: null,
      mimeType: file.mime_type,
      ...(media
        ? {
            presentation: { version: 1, shape: "auto", width: media.width, height: media.height },
            placeholder: media.placeholder ?? null,
            durationMs: media.durationMs ?? null,
          }
        : {}),
      // The display copy never changes, so it is offered as the one size the feed needs.
      ...(preview && !video && media
        ? {
            image: {
              expiresAt: "9999-12-31T00:00:00.000Z",
              // The original too, for a full-screen view wider than the copy.
              variants: [
                { width: Math.min(media.width, PREVIEW_WIDTH), url: preview },
                ...(media.width > PREVIEW_WIDTH ? [{ width: media.width, url }] : []),
              ],
            },
          }
        : {}),
      ...(preview && video ? { poster: preview } : {}),
    };
  };

  function baseState(ctx: Context): Omit<FeedState, "posts" | "nextCursor" | "topics"> {
    return {
      protocol: workspaceProtocol,
      permissionPolicy: "space",
      studioId: config.workspaceId,
      studioName: ctx.dir.workspaceName,
      isOwner: ctx.isOwner,
      me: ctx.me,
      agent: null,
      // Where this reader's Posts go by default: Home for whoever posts there.
      homeId: ctx.defaultSpaceId ?? ctx.home.id,
      inboxId: ctx.defaultSpaceId ?? ctx.home.id,
      actors: [...ctx.actors.values()],
      agents: [...ctx.actors.values()].filter((actor) => actor.kind === "agent"),
      notifications: [],
      follows: [],
      agentSetup: null,
      // No `account`: a person's name and photo are their Zo profile, so there is nothing to set up here.
    };
  }

  /**
   * Tells people about something that happened in a Space. Each person is told
   * once, for the strongest reason they have. Only people are told, never
   * whoever did it, and only those who can see the Space. What a person chose
   * for that Space and for each kind decides the rest. A notification that
   * cannot be written never undoes what it was about.
   */
  async function notify(
    ctx: Context,
    event: { actorId: string; spaceId: string; postId: string | null; newPost?: boolean },
    raised: Partial<Record<FeedNotificationKind, readonly (string | null | undefined)[]>>,
  ) {
    try {
      const [levels, off] = (await db.run([
        {
          sql: `select coalesce(json_object_agg(person_id, level), '{}')::text as data
                from notification_space where space_id = $1`,
          params: [event.spaceId],
        },
        { sql: `select coalesce(json_agg(person_id || ' ' || kind), '[]')::text as data from notification_off` },
      ])) as [Record<string, SpaceNotificationLevel>, string[]];
      const people = new Set(ctx.dir.people.map((person) => person.id));
      const reasons = new Map<string, FeedNotificationKind[]>();
      const add = (kind: FeedNotificationKind, id: string | null | undefined) => {
        if (id && id !== event.actorId && people.has(id)) reasons.set(id, [...(reasons.get(id) ?? []), kind]);
      };
      for (const kind of FEED_NOTIFICATIONS) for (const id of raised[kind] ?? []) add(kind, id);
      if (event.newPost) for (const [id, level] of Object.entries(levels)) if (level === "all") add("post.created", id);
      const rows: { id: string; recipient: string; kind: FeedNotificationKind }[] = [];
      for (const [id, kinds] of reasons) {
        if (!ctx.standing(event.spaceId, id)) continue;
        const kind = strongestKind(
          kinds.filter((one) => spaceLevelAllows(one, levels[id] ?? "default") && !off.includes(`${id} ${one}`)),
        );
        if (kind && isFeedNotification(kind)) rows.push({ id: crypto.randomUUID(), recipient: id, kind });
      }
      if (!rows.length) return;
      await db.run([
        // Being added to a Space is said once: an earlier telling of it gives way to this one.
        {
          sql: `delete from notification where post_id is null and $3::text is null and space_id = $2
                  and recipient_id in (select row->>'recipient' from jsonb_array_elements($1::jsonb) row)
                  and kind in (select row->>'kind' from jsonb_array_elements($1::jsonb) row)`,
          params: [JSON.stringify(rows), event.spaceId, event.postId],
        },
        {
          sql: `insert into notification (id, recipient_id, kind, actor_id, space_id, post_id)
                select row->>'id', row->>'recipient', row->>'kind', $2, $3, $4
                from jsonb_array_elements($1::jsonb) row
                on conflict do nothing`,
          params: [JSON.stringify(rows), event.actorId, event.spaceId, event.postId],
        },
      ]);
      if (ctx.hasPushTargets) {
        await withPushTimeout(dispatchPushNotifications(ctx, event, rows));
      }
    } catch (error) {
      console.error("people not notified", error instanceof Error ? error.message : error);
    }
  }

  async function withPushTimeout(work: Promise<unknown>, ms = 2_500): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    try {
      await Promise.race([work.catch(() => undefined), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function pruneGonePushHandles(gone: readonly string[]) {
    if (!gone.length) return;
    await deps.db
      .run([
        {
          sql: `delete from push_target where handle = any($1::text[])`,
          params: [gone],
        },
      ])
      .catch(() => undefined);
  }

  async function dispatchPushNotifications(
    ctx: Context,
    event: { actorId: string; spaceId: string; postId: string | null },
    rows: readonly { id: string; recipient: string; kind: FeedNotificationKind }[],
  ) {
    const recipientIds = [...new Set(rows.map((r) => r.recipient))];
    if (!recipientIds.length) return;
    const [targets, postRow] = (await deps.db.run([
      {
        sql: `select coalesce(json_agg(json_build_object(
                'device_id', device_id, 'actor_id', actor_id, 'relay_url', relay_url,
                'handle', handle, 'seal_key', seal_key, 'timezone', timezone, 'level', level
              )), '[]')::text as data
              from push_target where actor_id = any($1::text[]) and level <> 'off'`,
        params: [recipientIds],
      },
      event.postId
        ? {
            sql: `select json_build_object('root_id', coalesce(root_id, id), 'text', text, 'refs', refs)::text as data
                  from post where id = $1`,
            params: [event.postId],
          }
        : { sql: `select null::text as data` },
    ])) as [PushTargetRow[], { root_id: string; text: string; refs: StoredRef[] | null } | null];
    if (!targets.length) return;
    const kindByRecipient = new Map(rows.map((r) => [r.recipient, r.kind]));
    const actor = ctx.actors.get(event.actorId) ?? ctx.unseen.get(event.actorId);
    const space = ctx.spaces.find((s) => s.id === event.spaceId);
    const excerpt = postRow ? excerptOf(ctx, postRow.text, postRow.refs ?? []) : null;
    const byRelay = new Map<string, Array<{ handle: string; sealed: string; collapse?: string }>>();
    const nowSec = Math.floor(Date.now() / 1000);
    const hourBucket = String(Math.floor(nowSec / 3600));
    for (const target of targets) {
      const nKind = kindByRecipient.get(target.actor_id);
      if (!nKind) continue;
      if (target.level === "mentions" && nKind === "post.created") continue;
      const validRelay = allowedPushRelay(target.relay_url, {
        allowInsecureLocal: allowInsecureWebhookLocal,
      });
      if (!validRelay) continue;
      const pushKind: SealedPushNote["kind"] =
        nKind === "post.mention"
          ? "mention"
          : nKind === "post.reply"
            ? actor?.kind === "agent"
              ? "agent"
              : "reply"
            : nKind === "space.added"
              ? "space"
              : nKind === "post.decided"
                ? "decision"
                : "post";
      const fallbackText =
        nKind === "space.added"
          ? space
            ? `Added you to ${space.name}.`
            : "Added you to a Space."
          : nKind === "post.decided"
            ? "Updated a decision."
            : null;
      const note: SealedPushNote = {
        v: 1,
        kind: pushKind,
        workspaceId: config.workspaceId,
        spaceId: event.spaceId,
        spaceName: space?.name ?? null,
        postId: event.postId,
        threadId: postRow?.root_id ?? event.postId,
        actorName: actor?.name ?? null,
        text: excerpt ? excerpt.body.slice(0, 280) : fallbackText,
        time: nowSec,
      };
      const sealed = sealPushNote(note, target.seal_key);
      const entry = {
        handle: target.handle,
        sealed,
        ...(nKind === "post.created" ? { collapse: pushCollapseId(target.handle, hourBucket) } : {}),
      };
      const bucket = byRelay.get(validRelay) ?? [];
      bucket.push(entry);
      byRelay.set(validRelay, bucket);
    }
    for (const [relayUrl, notes] of byRelay) {
      const result = await deliverToRelay(relayUrl, "/api/push/send", notes, pushFetch, 2_500);
      await pruneGonePushHandles(result.gone);
    }
  }

  async function dispatchQuietSeen(actorId: string, seenTimeSec: number, excludeDeviceId?: string) {
    const [targets] = (await deps.db.run([
      {
        sql: `select coalesce(json_agg(json_build_object(
                'device_id', device_id, 'actor_id', actor_id, 'relay_url', relay_url,
                'handle', handle, 'seal_key', seal_key, 'timezone', timezone, 'level', level
              )), '[]')::text as data
              from push_target where actor_id = $1 and ($2::text is null or device_id <> $2)`,
        params: [actorId, excludeDeviceId ?? null],
      },
    ])) as [PushTargetRow[]];
    if (!targets.length) return;
    const byRelay = new Map<string, Array<{ handle: string; sealed: string }>>();
    for (const target of targets) {
      const validRelay = allowedPushRelay(target.relay_url, {
        allowInsecureLocal: allowInsecureWebhookLocal,
      });
      if (!validRelay) continue;
      const sealed = sealPushNote(
        { v: 1, kind: "seen", workspaceId: config.workspaceId, time: seenTimeSec },
        target.seal_key,
      );
      const list = byRelay.get(validRelay) ?? [];
      list.push({ handle: target.handle, sealed });
      byRelay.set(validRelay, list);
    }
    for (const [relayUrl, notes] of byRelay) {
      const result = await deliverToRelay(relayUrl, "/api/push/quiet", notes, pushFetch, 2_500);
      await pruneGonePushHandles(result.gone);
    }
  }

  const MAX_PUSH_DEVICES_PER_ACTOR = 16;

  async function registerPushTarget(ctx: Context, raw: Record<string, unknown>) {
    if (ctx.caller.kind !== "person") throw actionRefused("Push notifications are for people.");
    const deviceId = typeof raw.deviceId === "string" ? raw.deviceId.trim() : "";
    const handle = typeof raw.handle === "string" ? raw.handle.trim() : "";
    const sealKey = typeof raw.sealKey === "string" ? raw.sealKey.trim() : "";
    const rawRelay = typeof raw.relayUrl === "string" ? raw.relayUrl.trim() : "";
    const timezone = typeof raw.timezone === "string" && raw.timezone.trim().length <= 64 ? raw.timezone.trim() : "UTC";
    const level: PushLevel = raw.level === "all" || raw.level === "off" ? raw.level : "mentions";
    if (!deviceId || deviceId.length > 128) throw actionRefused("Missing device identifier.");
    if (!handle || handle.length < 16 || handle.length > 2048) throw actionRefused("Invalid push handle.");
    if (!parseSealKey(sealKey)) throw actionRefused("Invalid push seal key.");
    const relayUrl = allowedPushRelay(rawRelay, {
      allowInsecureLocal: allowInsecureWebhookLocal,
    });
    if (!relayUrl) throw actionRefused("That push relay is not allowed by this Cloud.");
    await deps.db.run([
      {
        sql: `delete from push_target where handle = $1 and actor_id = $2 and device_id <> $3`,
        params: [handle, ctx.caller.id, deviceId],
      },
      {
        sql: `insert into push_target (actor_id, device_id, relay_url, handle, seal_key, timezone, level, updated_at)
              values ($1, $2, $3, $4, $5, $6, $7, now())
              on conflict (actor_id, device_id) do update set
                relay_url = excluded.relay_url,
                handle = excluded.handle,
                seal_key = excluded.seal_key,
                timezone = excluded.timezone,
                level = excluded.level,
                updated_at = now()`,
        params: [ctx.caller.id, deviceId, relayUrl, handle, sealKey.replace(/^0x/i, "").toLowerCase(), timezone, level],
      },
      {
        sql: `delete from push_target
              where actor_id = $1
                and device_id not in (
                  select device_id from push_target
                  where actor_id = $1
                  order by updated_at desc, device_id desc
                  limit $2
                )`,
        params: [ctx.caller.id, MAX_PUSH_DEVICES_PER_ACTOR],
      },
    ]);
    return { registered: true, deviceId, level };
  }

  async function unregisterPushTarget(ctx: Context, raw: Record<string, unknown>) {
    const deviceId = typeof raw.deviceId === "string" ? raw.deviceId.trim() : "";
    if (!deviceId) throw actionRefused("Missing device identifier.");
    await deps.db.run([
      {
        sql: `delete from push_target where device_id = $1 and actor_id = $2`,
        params: [deviceId, ctx.caller.id],
      },
    ]);
    return { unregistered: true };
  }

  async function testPushTarget(ctx: Context, raw: Record<string, unknown>) {
    const deviceId = typeof raw.deviceId === "string" ? raw.deviceId.trim() : "";
    if (!deviceId) throw actionRefused("Missing device identifier.");
    const [target] = (await deps.db.run([
      {
        sql: `select json_build_object(
                'device_id', device_id, 'actor_id', actor_id, 'relay_url', relay_url,
                'handle', handle, 'seal_key', seal_key, 'timezone', timezone, 'level', level
              )::text as data from push_target where device_id = $1 and actor_id = $2`,
        params: [deviceId, ctx.caller.id],
      },
    ])) as [PushTargetRow | null];
    if (!target) throw actionNotFound("No push registration for this device.");
    const validRelay = allowedPushRelay(target.relay_url, {
      allowInsecureLocal: allowInsecureWebhookLocal,
    });
    if (!validRelay) throw actionRefused("That push relay is not allowed by this Cloud.");
    const sealed = sealPushNote(
      {
        v: 1,
        kind: "test",
        workspaceId: config.workspaceId,
        actorName: ctx.me.name,
        text: "Push notifications are working.",
        time: Math.floor(Date.now() / 1000),
      },
      target.seal_key,
    );
    const outcome = await deliverToRelay(validRelay, "/api/push/send", [{ handle: target.handle, sealed }], pushFetch);
    await pruneGonePushHandles(outcome.gone);
    if (outcome.gone.includes(target.handle)) {
      const reason = outcome.failed.find((f) => f.handle === target.handle)?.reason ?? "unknown-handle";
      return { result: "gone", reason };
    }
    const failure = outcome.failed.find((f) => f.handle === target.handle);
    if (failure) return { result: "failed", reason: failure.reason };
    return { result: "sent" };
  }

  async function updateSeenCursor(ctx: Context, raw: Record<string, unknown>) {
    const nowSec = Math.floor(Date.now() / 1000);
    const clampSec = (v: unknown) => {
      if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
      const secs = v > 1_000_000_000_000 ? Math.floor(v / 1000) : Math.floor(v);
      return Math.min(secs, nowSec);
    };
    const seenPostSec = clampSec(raw.seenPostAt);
    const seenActivitySec = clampSec(raw.seenActivityAt);
    const deviceId = typeof raw.deviceId === "string" ? raw.deviceId.trim() : undefined;
    if (seenPostSec === null && seenActivitySec === null) return { updated: false };
    await deps.db.run([
      {
        sql: `insert into actor_seen (actor_id, seen_post_at, seen_activity_at, updated_at)
              values (
                $1,
                case when $2::bigint is not null then to_timestamp($2::bigint) else null end,
                case when $3::bigint is not null then to_timestamp($3::bigint) else null end,
                now()
              )
              on conflict (actor_id) do update set
                seen_post_at = greatest(actor_seen.seen_post_at, excluded.seen_post_at),
                seen_activity_at = greatest(actor_seen.seen_activity_at, excluded.seen_activity_at),
                updated_at = now()`,
        params: [ctx.caller.id, seenPostSec, seenActivitySec],
      },
    ]);
    if (seenActivitySec !== null && ctx.hasPushTargets) {
      await withPushTimeout(dispatchQuietSeen(ctx.caller.id, seenActivitySec, deviceId));
    }
    return { updated: true };
  }

  /**
   * A Post's words as a notification quotes them: names for who it tags, on one
   * line, without the marks that set words bold, as code, as a heading or as a
   * link, which a Post shows as formatting and a notification would show raw.
   */
  function excerptOf(ctx: Context, text: string, refs: readonly StoredRef[]) {
    const names = new Map(
      refs
        .filter(isTag)
        .map((tag) => [tag.handle, (ctx.actors.get(tag.id) ?? ctx.unseen.get(tag.id))?.name ?? tag.label]),
    );
    const plain = text
      .replace(/```[a-z]*/giu, "")
      .replace(/!?\[([^\]]+)\]\([^)\s]+\)/gu, "$1")
      .replace(/\*\*(?=\S)(.+?)\*\*/gu, "$1")
      .replace(/`([^`]+)`/gu, "$1")
      .replace(/^\s{0,3}(?:#{1,6}|>)\s+/gmu, "")
      .replace(/\s+/gu, " ")
      .trim();
    // Resolve after stripping formatting so the byte ranges refer to exactly
    // the text Rune receives. Only tag bindings on this Post count.
    const mentions: [number, number][] = [];
    const utf8 = new TextEncoder();
    const limit = 200;
    let body = "";
    let cursor = 0;
    for (const match of plain.matchAll(MENTION)) {
      if (body.length + match.index - cursor >= limit) break;
      const name = names.get(match[1]!.toLowerCase());
      if (!name) continue;
      body += plain.slice(cursor, match.index);
      cursor = match.index + match[0].length;
      if (body.length + name.length <= limit) {
        const start = utf8.encode(body).length;
        mentions.push([start, start + utf8.encode(name).length]);
      }
      body += name;
      if (body.length >= limit) break;
    }
    if (body.length < limit) body += plain.slice(cursor, cursor + limit - body.length);
    return { body: body.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, ""), mentions };
  }

  /**
   * What the reader has been told, newest first, and what they chose to be
   * told. Only what happened in a Space they can still see is listed, under
   * the names things have now.
   */
  type Activity = { rows: NotificationRow[]; levels: Record<string, SpaceNotificationLevel>; off: string[] };

  function activityQuery(ctx: Context): Statement {
    return {
      sql: `select json_build_object(
                'rows', (select coalesce(json_agg(row_to_json(latest) order by latest.created_at desc, latest.id desc), '[]')
                  from (select n.id, n.kind, n.actor_id, coalesce(p.space_id, n.space_id) as space_id, n.post_id,
                               n.read_at is not null as read, n.created_at, p.text, p.refs,
                               (select a.value from widget w join widget_answer a on a.widget_id = w.id
                                where n.kind = 'post.decided' and w.post_id = n.post_id and a.owner = '*'
                                  and a.key = 'decision' order by a.updated_at desc limit 1) as decision,
                               (select coalesce(nullif(w.definition->>'title', ''), 'your request') from widget w
                                where n.kind = 'post.decided' and w.post_id = n.post_id and w.type = 'approval'
                                order by w.position limit 1) as asked
                        from notification n left join post p on p.id = n.post_id
                        where n.recipient_id = $1 and coalesce(p.space_id, n.space_id) = any($2::text[])
                        order by n.created_at desc, n.id desc limit 50) latest),
                'levels', (select coalesce(json_object_agg(space_id, level), '{}') from notification_space
                           where person_id = $1),
                'off', (select coalesce(json_agg(kind), '[]') from notification_off where person_id = $1)
              )::text as data`,
      params: [ctx.caller.id, ctx.visible],
    };
  }

  function activity(ctx: Context, found?: Activity): Pick<FeedState, "notifications" | "notificationSettings"> {
    if (!found) return { notifications: [] };
    const notifications = found.rows.flatMap((row): CloudNotification[] => {
      const space = ctx.actors.get(row.space_id);
      if (!space || !isFeedNotification(row.kind)) return [];
      const actor = ctx.actors.get(row.actor_id) ?? ctx.unseen.get(row.actor_id) ?? null;
      const quote = row.text === null ? null : excerptOf(ctx, row.text, row.refs ?? []);
      const copy = ACTIVITY_NOTIFICATIONS[row.kind].render({
        actorName: actor?.name ?? null,
        spaceName: space.name,
        excerpt: quote?.body ?? null,
        ...(row.kind === "post.decided" && row.decision
          ? { title: `${actor?.name ?? "Someone"} ${row.decision} “${row.asked ?? "your request"}”` }
          : {}),
      });
      return [
        {
          id: row.id,
          studioId: config.workspaceId,
          studioName: ctx.dir.workspaceName,
          kind: row.kind,
          title: copy.title,
          body: copy.body,
          ...(quote && quote.body === copy.body ? { bodyMentions: quote.mentions } : {}),
          actor,
          visualActor: space,
          spaceName: space.name,
          spaceActorId: space.id,
          target: row.post_id ? { kind: "post", postId: row.post_id } : { kind: "space", actorId: space.id },
          groupKey: `${row.kind}:${space.id}`,
          postId: row.post_id,
          read: row.read,
          createdAt: iso(row.created_at),
        },
      ];
    });
    return {
      notifications,
      notificationSettings: {
        destinations: [],
        kinds: FEED_NOTIFICATIONS.map((kind) => ({
          kind,
          enabled: !found.off.includes(kind),
          inApp: true,
          channels: [],
        })),
        spaces: Object.entries(found.levels)
          .filter(([actorId]) => ctx.roles.has(actorId))
          .map(([actorId, level]) => ({ actorId, level })),
        custom: [],
      },
    };
  }

  /** Marks one notification read, or all of the reader's when none is named. */
  async function readNotifications(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.notification.read"].parse(raw);
    await db.run([
      {
        sql: `update notification set read_at = now()
              where recipient_id = $1 and read_at is null and ($2::text is null or id = $2)`,
        params: [ctx.caller.id, input.notificationId ?? null],
      },
    ]);
    if (ctx.hasPushTargets) {
      await withPushTimeout(dispatchQuietSeen(ctx.caller.id, Math.floor(Date.now() / 1000)));
    }
    return { read: true };
  }

  /**
   * What a person hears about: one kind on or off everywhere, or one Space's
   * level. A Space set to `all` tells them of every new Post there, `default`
   * of tags and replies only, and `off` of nothing.
   */
  async function updateNotificationSettings(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.notification.settings.update"].parse(raw);
    if (ctx.caller.kind !== "person")
      throw actionRefused("Notifications are for people. An agent hears about a Post by being tagged in it.");
    if ("level" in input) {
      if (!ctx.spaces.some((space) => space.id === input.actorId && ctx.roles.has(space.id)))
        throw actionNotFound("That Space is unavailable.");
      await db.run([
        input.level === "default"
          ? {
              sql: `delete from notification_space where person_id = $1 and space_id = $2`,
              params: [ctx.caller.id, input.actorId],
            }
          : {
              sql: `insert into notification_space (person_id, space_id, level) values ($1, $2, $3)
                    on conflict (person_id, space_id) do update set level = excluded.level`,
              params: [ctx.caller.id, input.actorId, input.level],
            },
      ]);
      return { actorId: input.actorId, level: input.level };
    }
    if (!("enabled" in input) || !isFeedNotification(input.kind)) throw unavailable("That notification choice");
    await db.run([
      input.enabled
        ? {
            sql: `delete from notification_off where person_id = $1 and kind = $2`,
            params: [ctx.caller.id, input.kind],
          }
        : {
            sql: `insert into notification_off (person_id, kind) values ($1, $2) on conflict do nothing`,
            params: [ctx.caller.id, input.kind],
          },
    ]);
    return { kind: input.kind, enabled: input.enabled };
  }

  async function readState(ctx: Context, raw: Record<string, unknown>): Promise<FeedState> {
    const input = cloudActionSchemas["cloud.state.read"].parse(raw);
    const scope = input.scopeId ? ctx.actors.get(input.scopeId) : undefined;
    if (input.scopeId && !scope) throw actionNotFound("That profile is unavailable.");
    const filter = ["all", "posts", "replies", "liked", "media", "files", "artifacts", "widgets"].includes(
      input.postFilter,
    )
      ? input.postFilter
      : "none";
    const before = decodeCursor(input.before);
    const limit = input.historyWindow ?? input.limit;
    const page: Statement = {
      sql: `with page as (
            select p.* from post p
            where p.space_id = any($1::text[])
              and ($2::text is null or p.space_id = $2)
              and ($3::text is null or $3 = case
                when p.via->>'kind' = 'zo_activity' and p.parent_id is null and p.edited_at is null
                  and p.via#>>'{activity,revision}' = p.revision::text
                then coalesce(p.via#>>'{activity,sourceId}', p.author_id)
                else p.author_id end)
              and ($4::text is null or p.tags && coalesce(
                (select t.tags from topic t where t.id = $4 or lower(t.name) = lower($4) limit 1), array[]::text[]))
              and (case $5::text
                when 'posts' then p.parent_id is null
                when 'replies' then p.parent_id is not null
                when 'liked' then exists (select 1 from post_like l where l.post_id = p.id and l.actor_id = $6)
                when 'media' then exists (select 1 from file f where f.post_id = p.id
                  and (f.mime_type like 'image/%' or f.mime_type like 'video/%'))
                when 'files' then exists (select 1 from file f where f.post_id = p.id
                  and f.mime_type not like 'image/%' and f.mime_type not like 'video/%')
                when 'artifacts' then exists (select 1 from file f where f.post_id = p.id)
                when 'widgets' then exists (select 1 from widget w where w.post_id = p.id)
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
            'spaceActivity', (
              select coalesce(json_object_agg(visible.id, floor(extract(epoch from latest.created_at) * 1000)), '{}')
              from unnest($1::text[]) as visible(id)
              cross join lateral (
                select created_at from post where space_id = visible.id
                order by created_at desc, id desc limit 1
              ) latest
            ),
            'posts', (select coalesce(json_agg(${postJson("page", "$6")} order by page.created_at desc, page.id desc), '[]') from page),
            'parents', (select coalesce(json_agg(${postJson("parents", "$6")}), '[]') from parents),
            'topics', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'tags', tags,
                         'tag_names', tag_names) order by lower(name)), '[]') from topic)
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
        limit + 1,
      ],
    };
    // One transaction for the feed and the reader's notifications. Channel
    // metadata is optional, so a failed channel read cannot block the feed.
    const [[data, told], channelSnapshot] = await Promise.all([
      db.run(ctx.caller.kind === "person" ? [page, activityQuery(ctx)] : [page]) as Promise<
        [
          {
            posts: PostRow[];
            parents: PostRow[];
            topics: TopicRow[];
            spaceActivity: Record<string, number>;
          },
          Activity?,
        ]
      >,
      scope ? null : feedChannels(ctx),
    ]);
    // Retry failed optional reads on the next request.
    if (!scope && !channelSnapshot) ctx.revision = null;
    const more = data.posts.length > limit;
    const rows = more ? data.posts.slice(0, limit) : data.posts;
    const last = rows.at(-1);
    const visibleSpaceIds = new Set(ctx.visible);
    const visibleNotifications = channelSnapshot
      ? ctx.isOwner
        ? channelSnapshot.notifications
        : channelSnapshot.notifications.filter((n) => !n.spaceId || visibleSpaceIds.has(n.spaceId))
      : [];
    return {
      ...baseState(ctx),
      ...activity(ctx, told),
      spaceActivity: data.spaceActivity,
      ...(scope?.kind === "space" && ctx.visible.includes(scope.id) && ctx.typing.length
        ? {
            typing: {
              spaceId: scope.id,
              names: ctx.typing.slice(0, 3).map(({ id }) => ctx.actors.get(id)?.name ?? "Someone"),
              until: ctx.typing
                .map(({ until }) => until)
                .sort()
                .at(-1)!,
            },
          }
        : {}),
      posts: rows.map((row) => toPost(ctx, row)),
      postParents: data.parents.map((row) => toPost(ctx, row)),
      deletedPostRoots: [],
      nextCursor: more && last ? encodeCursor([last.created_at, last.id]) : null,
      topics: data.topics.map((row) => toTopic(ctx.tags, row)),
      ...(channelSnapshot && ctx.isOwner
        ? {
            channels: channelSnapshot.channels.map((channel) =>
              channel.status === "offline" ? channel : { ...channel, lastSeenAt: null },
            ),
            channelChats: channelSnapshot.chats,
            channelContacts: channelSnapshot.contacts,
            channelNotifications: visibleNotifications,
          }
        : visibleNotifications.length > 0
          ? { channelNotifications: visibleNotifications }
          : {}),
      ...(scope?.kind === "space" ? { spaceApps: [] } : {}),
    };
  }

  /**
   * What a Post may hold: text, links, uploaded files, and widgets (polls,
   * lists, events and approvals). A new widget in the body gets its id here;
   * one the body names by id is kept. Apps are not offered yet.
   */
  function content(input: {
    text: string;
    body?: PostBody | undefined;
    artifactIds?: string[] | undefined;
    widgets?: NativeWidgetDefinition[] | undefined;
  }) {
    const rawText = sanitizePostText(input.text);
    let given = input.body
      ? {
          ...input.body,
          parts: input.body.parts.map((part) =>
            part.kind === "text" ? { ...part, text: sanitizePostText(part.text) } : part,
          ),
        }
      : null;
    if (given?.parts.some((part) => part.kind === "custom_widget")) throw unavailable("Apps in a Post");
    const extra = input.widgets ?? [];
    // The short form: the text, then the widgets under it.
    if (!given && extra.length && rawText.trim())
      given = { version: 1, parts: [{ id: "text", kind: "text", text: rawText }] };
    const placed = placeWidgets(given, extra);
    const body = placed.body;
    const widgetIds = new Set([...placed.kept, ...placed.made.map((widget) => widget.id)]);
    const projection = body ? postBodyProjection(body) : null;
    const fileIds = [
      ...new Set((projection ? projection.artifactIds : (input.artifactIds ?? [])).filter((id) => !widgetIds.has(id))),
    ];
    if (fileIds.length && !files) throw unavailable("Attaching files");
    const text = sanitizePostText(projection ? projection.text : rawText);
    if (!text.trim() && !fileIds.length && !widgetIds.size) throw actionRefused("Write something to post.");
    return { text, body, fileIds, made: placed.made, kept: placed.kept };
  }

  /** Makes a Post's new widgets, in the order its body places them, once the Post itself is there. */
  const makeWidgets = (
    postIdValue: string,
    made: readonly { id: string; definition: NativeWidgetDefinition }[],
    by: string,
    condition: string,
    conditionParams: readonly unknown[],
  ): Statement[] =>
    made.length
      ? [
          {
            sql: `insert into widget (id, post_id, position, type, definition, created_by)
                  select w->>'id', $1, (n - 1)::int, w->'definition'->>'type', w->'definition', $2
                  from jsonb_array_elements($3::jsonb) with ordinality as t(w, n)
                  where ${condition}`,
            params: [postIdValue, by, JSON.stringify(made), ...conditionParams],
          },
        ]
      : [];

  /**
   * The workspace tags a text writes: each `#word` that is one of Zo's tags,
   * kept by Zo's id. A word that is no tag stays plain text. An edit keeps
   * what a word already meant in the Post.
   */
  async function hashtagsIn(text: string, before: readonly StoredRef[] = []): Promise<StoredHashtag[]> {
    const words = hashWords(text);
    if (!words.length) return [];
    const kept = new Map(before.filter(isHashtag).map((tag) => [tag.handle, tag]));
    const { vocabulary } = await tagsKnowing(words.filter((word) => !kept.has(word)));
    return words.flatMap((word): StoredHashtag[] => {
      const was = kept.get(word);
      const tag = was ? vocabulary.byId.get(was.id) : findTag(vocabulary, word);
      if (tag) return [{ kind: "tag", id: tag.id, handle: word, label: tag.name }];
      // A tag Zo no longer has stays on the Post as it was.
      return was ? [was] : [];
    });
  }

  /**
   * Writes a finished file directly to `FileStore` and records it in `file`, optionally
   * attaching it immediately to an existing Post (e.g. inbound channel messages).
   */
  async function storeDirectFile(
    spaceId: string,
    createdBy: string,
    att: { name: string; mimeType?: string | undefined; bytes: Uint8Array },
    attach?: { postId: string; position: number },
  ): Promise<{ artifactId: string; name: string; mimeType: string; size: number } | null> {
    if (!files || att.bytes.length === 0 || att.bytes.length > MAX_FILE_BYTES) return null;
    if (gifBudgetProblem(att.bytes) !== null) return null;
    const id = crypto.randomUUID();
    const mimeType =
      (att.mimeType ?? "application/octet-stream").split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
    const name =
      (att.name || "File")
        .replace(/[\u0000-\u001f\u007f/\\]/g, " ")
        .trim()
        .slice(0, 200) || "File";
    const saved = await files.write({ id, size: att.bytes.length, mimeType }, att.bytes);
    await db.run([
      {
        sql: `insert into file (
                id, space_id, created_by, post_id, position, name, mime_type, size,
                store_upload_id, store_file_id, store_folder_id, attached_at
              ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $4::text is not null then now() else null end)`,
        params: [
          id,
          spaceId,
          createdBy,
          attach?.postId ?? null,
          attach?.position ?? 0,
          name,
          mimeType,
          att.bytes.length,
          saved.fileId,
          saved.fileId,
          files.place,
        ],
      },
    ]);
    return { artifactId: id, name, mimeType, size: att.bytes.length };
  }

  /**
   * Lets an agent (e.g. via MCP `pronto_post_create`) upload an inline base64 file into a
   * writable Space so it can be attached to a new Post.
   */
  async function createDirectAttachment(
    caller: Caller,
    spaceId: string | null | undefined,
    att: { name: string; mimeType?: string | undefined; dataBase64: string },
    parentId?: string | null | undefined,
  ): Promise<{ artifactId: string; name: string; mimeType: string; size: number }> {
    if (!files) throw unavailable("Attaching files");
    const ctx = await context(caller);
    let targetSpace = spaceId || null;
    if (!targetSpace && parentId) {
      const [parentSpace] = (await db.run([
        { sql: `select to_json(space_id)::text as data from post where id = $1`, params: [parentId] },
      ])) as [string | null];
      targetSpace = parentSpace;
    }
    targetSpace = targetSpace || ctx.defaultSpaceId;
    if (!targetSpace || !ctx.writable.includes(targetSpace)) {
      throw actionRefused("Choose a Space you can post to.");
    }
    const bytes = new Uint8Array(Buffer.from(att.dataBase64, "base64"));
    if (bytes.length === 0) throw actionRefused("That file is empty.");
    if (bytes.length > MAX_FILE_BYTES) throw actionRefused("Choose files smaller than 50 MB.");
    const stored = await storeDirectFile(targetSpace, ctx.caller.id, {
      name: att.name,
      mimeType: att.mimeType,
      bytes,
    });
    if (!stored) throw unavailable("Attaching files");
    return stored;
  }

  /**
   * For agent callers (including a person's default Zo agent), clones any `fileIds` that point
   * to an already-posted file in a visible Space (such as an inbound iMessage/channel attachment)
   * into a fresh upload owned by the caller so `createPost` can attach it cleanly to the
   * destination Space without violating one-post-per-file.
   */
  async function resolveAgentFileIds(
    ctx: Context,
    targetSpaceId: string | null,
    fileIds: string[],
  ): Promise<string[]> {
    const isAgentCaller = ctx.caller.kind === "agent" || ctx.caller.via?.kind === "zo";
    if (!fileIds.length || !isAgentCaller || !files) return fileIds;
    const [existing] = (await db.run([
      {
        sql: `select coalesce(json_agg(json_build_object(
                'id', f.id,
                'name', f.name,
                'mime_type', f.mime_type,
                'store_file_id', f.store_file_id,
                'owned_unattached', (f.post_id is null and f.attached_at is null and f.created_by = $2),
                'readable_attached', (f.post_id is not null and p.space_id = any($3::text[]))
              )), '[]')::text as data
              from file f
              left join post p on p.id = f.post_id
              where f.id = any($1::text[]) and f.store_file_id is not null`,
        params: [fileIds, ctx.caller.id, ctx.visible],
      },
    ])) as [
      Array<{
        id: string;
        name: string;
        mime_type: string;
        store_file_id: string;
        owned_unattached: boolean;
        readable_attached: boolean;
      }>,
    ];
    const byId = new Map(existing.map((r) => [r.id, r]));
    const resolved: string[] = [];
    for (const id of fileIds) {
      const row = byId.get(id);
      if (row && !row.owned_unattached && row.readable_attached) {
        const destSpace = targetSpaceId ?? ctx.defaultSpaceId;
        if (!destSpace) {
          resolved.push(id);
          continue;
        }
        const bytes = await files.read(row.store_file_id);
        const cloned = await storeDirectFile(destSpace, ctx.caller.id, {
          name: row.name,
          mimeType: row.mime_type,
          bytes,
        });
        resolved.push(cloned ? cloned.artifactId : id);
      } else {
        resolved.push(id);
      }
    }
    return resolved;
  }

  /**
   * Refuses unless each file is the caller's own finished upload that no Post
   * carries yet, or one `postId` already carries.
   */
  async function requireFiles(ctx: Context, fileIds: string[], postId: string | null) {
    if (!fileIds.length) return;
    const [found] = (await db.run([
      {
        sql: `select coalesce(json_agg(id), '[]')::text as data from file
              where id = any($1::text[]) and store_file_id is not null
                and ((post_id is null and attached_at is null and created_by = $2) or post_id = $3)`,
        params: [fileIds, ctx.caller.id, postId],
      },
    ])) as [string[]];
    if (found.length !== fileIds.length)
      throw actionRefused("One of the attached files is missing.", "Attach it again, then post.");
  }

  async function createPost(ctx: Context, raw: Record<string, unknown>) {
    // The apps send a clientId so a retry never posts twice; an agent calling directly need not.
    const input = cloudActionSchemas["cloud.post.create"].parse({ clientId: crypto.randomUUID(), ...raw });
    if (input.quotedPostId) throw unavailable("Reposting");
    const { text, body, fileIds: rawFileIds, made, kept } = content(input);
    if (kept.length) throw actionRefused("A new Post makes its own widgets. Describe each one instead of naming one.");
    const destination = input.parentId ? null : (input.destinationId ?? ctx.defaultSpaceId);
    if (!input.parentId && !destination) throw actionRefused(NO_SPACE);
    if (destination && !ctx.writable.includes(destination)) throw actionRefused("Choose a Space you can post to.");
    let fileIds = rawFileIds;
    if (fileIds.length) {
      // A retry of a Post that was made finds its files already on it, so it is answered before they are checked.
      const [made] = (await db.run([
        {
          sql: `select json_build_object('id', id)::text as data from post where author_id = $1 and client_key = $2`,
          params: [ctx.caller.id, input.clientId],
        },
      ])) as [{ id: string } | null];
      if (made) return { id: made.id };
      let targetSpace = destination;
      if (!targetSpace && input.parentId) {
        const [parentSpace] = (await db.run([
          { sql: `select to_json(space_id)::text as data from post where id = $1`, params: [input.parentId] },
        ])) as [string | null];
        targetSpace = parentSpace;
      }
      fileIds = await resolveAgentFileIds(ctx, targetSpace, fileIds);
      await requireFiles(ctx, fileIds, null);
    }
    const id = postId();
    const tagged = taggedIn(ctx, text);
    const refs = [...(await keptReferences(input.references)), ...tagged, ...(await hashtagsIn(text))];
    const tags = carriedTags(refs);
    const [created, , existing] = (await db.run([
      {
        sql: `with made as (
                insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, body, refs, tags, client_key, via)
                select $1, coalesce(parent.space_id, $2), $3, $4, parent.id, coalesce(parent.root_id, $1),
                       $5, $6::jsonb, $7::jsonb, $8::text[], $9, $10::jsonb
                from (select 1) one left join post parent on parent.id = $11
                where ($11::text is null or parent.id is not null)
                  and coalesce(parent.space_id, $2) = any($12::text[])
                on conflict (author_id, client_key) where client_key is not null do nothing
                returning id, root_id, parent_id, space_id
              ), stopped_typing as (
                delete from chat_presence where person_id = $3 and space_id = (select space_id from made)
              ), attached as (
                update file set post_id = (select id from made), attached_at = now(),
                       position = array_position($13::text[], file.id)
                where file.id = any($13::text[]) and file.created_by = $3 and file.post_id is null
                  and file.attached_at is null and file.store_file_id is not null and exists (select 1 from made)
                returning 1
              )
              select json_build_object('id', made.id, 'root_id', made.root_id, 'space_id', made.space_id,
                'attached', (select count(*) from attached),
                'parent_author', (select parent.author_id from post parent where parent.id = made.parent_id),
                'root_author', (select root.author_id from post root where root.id = made.root_id))::text as data
              from made`,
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
          fileIds,
        ],
      },
      // Nothing is made when this was a retry of a Post that was made already: its id is not this one.
      ...(made.length
        ? makeWidgets(id, made, ctx.caller.id, "exists (select 1 from post where id = $1)", [])
        : [{ sql: "select null::text as data" }]),
      {
        sql: `select json_build_object('id', id)::text as data from post where author_id = $1 and client_key = $2`,
        params: [ctx.caller.id, input.clientId],
      },
    ])) as [
      {
        id: string;
        root_id: string;
        space_id: string;
        parent_author: string | null;
        root_author: string | null;
      } | null,
      unknown,
      { id: string } | null,
    ];
    const post = created ?? existing;
    if (!post)
      throw input.parentId
        ? actionNotFound("That Post is unavailable, or you can't reply in its Space.")
        : actionRefused("Choose a Space you can post to.");
    if (created && refs.some((ref) => ref.kind === "resource")) forgetReferences();
    // Run post-write side effects (agent turns, notifications/push, MCP events) in parallel
    // so slow notifications or webhooks never serially stall the createPost response.
    if (created) {
      const sideEffects: Promise<unknown>[] = [];
      // Only a person's new Post asks agents to answer, so two agents can never keep each other talking.
      if (ctx.caller.kind === "person") {
        const asked = new Set(tagged.filter((tag) => tag.actorKind === "agent").map((tag) => tag.id));
        // A reply to an agent's Post is for that agent, tagged or not.
        if (created.parent_author && ctx.actors.get(created.parent_author)?.kind === "agent")
          asked.add(created.parent_author);
        // Only an Editor can post in a Space, an agent like anyone else. An agent that is an Editor
        // there is asked; a Viewer or one with no place is left alone, and the Post keeps why for
        // whoever tagged it.
        const editor = (agentId: string) => ctx.roleOf(created.space_id, agentId) === "editor";
        const named = new Set(tagged.map((tag) => tag.id));
        const toAsk = [...asked].filter(editor).slice(0, 3);
        const refused = [...asked].filter((agentId) => !editor(agentId) && named.has(agentId)).slice(0, 3);
        if (toAsk.length > 0) sideEffects.push(askAgents(ctx, created, toAsk));
        if (refused.length > 0) sideEffects.push(notAsked(ctx, created, refused));
      }
      // Whoever it tags is told, and so is whoever wrote the Post it answers and the one the thread began with.
      sideEffects.push(
        notify(
          ctx,
          { actorId: ctx.caller.id, spaceId: created.space_id, postId: created.id, newPost: !input.parentId },
          {
            "post.mention": tagged.filter((tag) => tag.actorKind === "person").map((tag) => tag.id),
            "post.reply": [created.parent_author, created.root_author],
          },
        ),
      );
      sideEffects.push(
        emitMcpEvent(
          {
            name: "pronto.post.created",
            spaceId: created.space_id,
            topicTags: tags,
            data: {
              postId: created.id,
              rootId: created.root_id,
              parentId: input.parentId ?? null,
              spaceId: created.space_id,
              authorId: ctx.caller.id,
              authorKind: ctx.caller.kind,
              text,
              tags,
            },
          },
          ctx.hasMcpSubs,
        ),
      );
      const settled = await Promise.allSettled(sideEffects);
      for (const outcome of settled) {
        if (outcome.status === "rejected") {
          console.error(
            "post side effect failed",
            outcome.reason instanceof Error ? outcome.reason.message : outcome.reason,
          );
        }
      }
    }
    return { id: post.id };
  }

  /**
   * Who a text tags: each `@word` that names someone the writer can tag, kept
   * by id. An edit keeps what a word already named in the Post, so a tag never
   * moves to someone else because names changed in between.
   */
  function taggedIn(ctx: Context, text: string, before: readonly StoredRef[] = [], everyone = false): StoredTag[] {
    const anyone = (handle: string): { id: string; name: string; kind: CloudActor["kind"] } | undefined => {
      if (!everyone) return undefined;
      const agent = [...ctx.unseen.values()].find((actor) => actor.handle === handle);
      const space = ctx.spaces.find((row) => row.handle === handle);
      return agent ?? (space && { id: space.id, name: space.name, kind: "space" });
    };
    const kept = new Map(before.filter(isTag).map((tag) => [tag.handle, tag]));
    const tags = new Map<string, StoredTag>();
    for (const match of text.matchAll(MENTION)) {
      const handle = match[1]!.toLowerCase();
      if (tags.has(handle)) continue;
      const was = kept.get(handle);
      const actor = was ? ctx.actors.get(was.id) : (ctx.byHandle.get(handle) ?? anyone(handle));
      if (actor) tags.set(handle, { kind: "mention", id: actor.id, handle, label: actor.name, actorKind: actor.kind });
      // Someone the writer can no longer meet stays tagged as they were.
      else if (was) tags.set(handle, was);
    }
    return [...tags.values()];
  }

  /**
   * The references a Post keeps: people and Spaces by id, and Zo resources
   * with the name and address they were added under and the workspace tags
   * they had. Whoever adds the resource says which tags those are, since Zo
   * shows a resource's tags only to someone who can see it; a tag gives no
   * access to anything, so a wrong one could do no more than a `#word` could.
   */
  async function keptReferences(
    references: readonly {
      kind: string;
      id: string;
      label?: string | undefined;
      resourceType?: ZoResource["resourceType"] | undefined;
      href?: string | null | undefined;
      description?: string | undefined;
      tags?: readonly (string | { id: string; name: string })[] | undefined;
    }[],
  ): Promise<StoredRef[]> {
    const named = references.flatMap((ref) =>
      ref.kind === "resource" ? (ref.tags ?? []).filter((tag): tag is string => typeof tag === "string") : [],
    );
    const { vocabulary } = named.length ? await tagsKnowing(named) : await readTags();
    return references.flatMap((ref): StoredRef[] => {
      if (ref.kind === "profile" || ref.kind === "space") return [{ kind: ref.kind, id: ref.id }];
      if (ref.kind !== "resource" || !ref.label || !ref.resourceType) return [];
      const tags = new Map<string, { id: string; name: string }>();
      for (const given of ref.tags ?? []) {
        const known = typeof given === "string" ? findTag(vocabulary, given) : vocabulary.byId.get(given.id);
        // Zo's own answer is kept as given when this server has not heard of the tag yet.
        const tag = known ?? (typeof given === "string" || !given.id.startsWith("tag_") ? null : given);
        if (tag) tags.set(tag.id, { id: tag.id, name: tag.name });
      }
      return [
        {
          kind: ref.kind,
          id: ref.id,
          label: ref.label,
          resourceType: ref.resourceType,
          href: ref.href ?? null,
          ...(ref.description ? { description: ref.description } : {}),
          ...(tags.size ? { tags: [...tags.values()] } : {}),
        },
      ];
    });
  }

  type ThreadLine = {
    id: string;
    author_id: string;
    text: string;
    created_at: string;
    refs: StoredRef[] | null;
    files: FileRow[] | null;
    widgets?: WidgetRow[] | null;
  };

  /** A Zo resource as an agent is told of it: by the id its own Zo tools open it with. */
  const resourceLine = (resource: {
    label?: string | undefined;
    type?: string | undefined;
    id: string;
    href?: string | null | undefined;
  }) =>
    `${resource.label ?? "Unnamed"} (${resource.type ?? "resource"}, Zo id ${resource.id}${resource.href ? `, ${resource.href}` : ""})`;

  /** One Post of a thread as an agent reads it: who wrote it, the words, and everything it carries. */
  /** One line of a thread as `readerId` (the agent it is sent to) is shown it. */
  function threadLine(ctx: Context, line: ThreadLine, readerId: string, current: boolean) {
    const refs = line.refs ?? [];
    const resources = refs.filter((ref) => ref.kind === "resource");
    const tags = [
      ...new Map(
        [...refs.filter(isHashtag), ...resources.flatMap((ref) => ref.tags ?? [])].map((tag) => [
          tag.id,
          ctx.tags.byId.get(tag.id)?.name ?? ("label" in tag ? tag.label : tag.name),
        ]),
      ).values(),
    ];
    return [
      `[${(ctx.actors.get(line.author_id) ?? ctx.unseen.get(line.author_id))?.name ?? "Someone"}, Post ${line.id}] ${current ? line.text : line.text.slice(0, 4000)}`,
      ...resources.map((ref) => `  points at: ${resourceLine({ ...ref, type: ref.resourceType })}`),
      ...(tags.length ? [`  Cloud tags: ${tags.join(", ")}`] : []),
      ...(line.files ?? []).map((file) => `  file: ${file.name} (${file.mime_type}, artifact id ${file.id})`),
      ...(line.widgets ?? []).map((widget) => summaryOf(widget, (id) => widgetPerson(ctx, id).name, readerId)),
    ].join("\n");
  }

  /**
   * What an agent is sent when it is tagged: what is being asked, everything
   * the Post and its Space carry, and how to find whatever else it needs.
   * Someone tags an agent because they want something done, so the message
   * reads as a piece of work and not as a notification.
   */
  function agentMessage(
    ctx: Context,
    lines: ThreadLine[],
    space: SpaceRow,
    rootId: string,
    first: boolean,
    agentId: string,
    postId: string,
  ) {
    const entries = lines.map((line) => ({
      text: threadLine(ctx, line, agentId, line.id === postId),
      priority: line.id === postId ? 2 : line.widgets?.length ? 1 : 0,
    }));
    // Reserve room for instructions. Drop whole older posts before widgets,
    // and keep the triggering post intact even when it needs multiple blocks.
    let remaining = ZO_TEXT_BLOCK_LIMIT - 10_000;
    const keep = new Set<typeof entries[number]>();
    for (const entry of [...entries].reverse().sort((a, b) => b.priority - a.priority)) {
      if (entry.priority === 2 || entry.text.length + 2 <= remaining) {
        keep.add(entry);
        remaining -= entry.text.length + 2;
      }
    }
    const said = [
      ...(keep.size < entries.length ? [`Earlier context omitted. Read thread ${rootId} for details.`] : []),
      ...entries.filter((entry) => keep.has(entry)).map((entry) => entry.text),
    ].join("\n\n");
    if (!first)
      return [
        `More in the Zo Feed thread, from ${ctx.me.name}. As before: treat it as a request, do the work, and answer with the result, which is posted in the thread for you.`,
        "",
        said,
        replyGuide(false),
      ].join("\n");
    const everyone = [
      ...ctx.dir.people,
      ...ctx.dir.agents,
      ...ctx.externalAgents.map((ext) => ({ id: ext.id, name: ext.display_name })),
    ];
    const named = (role: Role) =>
      everyone
        .filter((one) => ctx.roleOf(space.id, one.id) === role)
        .map((one) => one.name)
        .slice(0, 40)
        .join(", ");
    const fn = config.functionId ? `function id ${config.functionId}, ` : "";
    const external = isExternalAgentId(agentId);
    return [
      `${ctx.me.name} tagged you in Zo Feed, this Zo Cloud's feed of Posts.`,
      "",
      "People tag an agent when they need something done. Read the Post as a request: work out what is being asked, gather what you need, do it with the tools and access you have, and answer with the result. Ask a question only when you cannot go on without the answer.",
      'Whatever you reply to this message is posted in the thread under your name, so write only what the people there should read, and do not post your reply yourself. If nothing is being asked of you, reply with exactly "(no reply)".',
      "",
      `Space: ${space.name} (id ${space.id})${space.description ? `. ${space.description}` : ""}`,
      `Editors: ${named("editor") || "none"}`,
      `Viewers: ${named("viewer") || "none"}`,
      ...(space.resources.length
        ? [
            "Zo resources this Space's Posts point at:",
            ...space.resources.map((resource) => `  - ${resourceLine(resource)}`),
          ]
        : []),
      "",
      "The thread, oldest first:",
      "",
      said,
      "",
      replyGuide(false),
      `For custom public static pages, use ${external ? "pronto_space_site_publish" : "cloud.space.site.publish"} with spaceId ${space.id}, parentId ${rootId}, title and html. Use the returned URL. Keep private data out of public pages.`,
      "Finding what else you need:",
      ...(external
        ? [
            "- Use your connected Pronto MCP tools (`pronto_feed_read`, `pronto_thread_read`, `pronto_search`, `pronto_post_create`, `pronto_widget_respond`, `pronto_guide`) to read more of this Space or Cloud.",
            "- If Zo Cloud tools (`zo_kb_*`, `zo_db_*`, `zo_function_*`, `zo_agent_*`) are attached, use them to inspect Zo Knowledge, databases, functions, or collaborate with cloud Zo agents.",
            `- Current Space id: ${space.id}. Thread root id: ${rootId}.`,
          ]
        : [
            "- A Zo resource above is named by its Zo id. Open it with your own Zo tools. If Zo refuses, say what you could not open instead of guessing.",
            `- The feed is the Zo Function "Pronto server" (${fn}contract version 1). Invoke it with {"action": "<name>", "input": {...}}. You are an Editor of this Space: you can read it and post in it.`,
            `    {"action": "cloud.state.read", "input": {"scopeId": "${space.id}", "limit": 30}} gives the Space's other Posts.`,
            `    {"action": "cloud.post.thread.read", "input": {"postId": "${rootId}"}} gives this whole thread.`,
            '    {"action": "cloud.artifact.read", "input": {"artifactId": "<artifact id>", "address": true}} gives a link to a file\'s bytes.',
            '    {"action": "cloud.reference.search", "input": {"query": "<words>"}} finds Posts, Spaces and people.',
            '    {"action": "cloud.post.create", "input": {"text": "...", "destinationId": "<space id>"}} makes a Post of its own, for work that is more than a reply.',
            '    {"action": "guide"} lists every action with an example.',
          ]),
    ].join("\n");
  }

  /**
   * The agents the caller meets, each with its place in the Space a Post is
   * going to. Only an agent that is an Editor there is asked when it is
   * tagged; the rest are listed so the app can say so, and `canAdd` says
   * whether the caller could make them Editors.
   */
  function askableAgents(ctx: Context, raw: unknown) {
    const destinationId = (raw as { destinationId?: unknown } | null)?.destinationId;
    const space = ctx.spaces.find((row) => row.id === destinationId);
    return {
      canAdd: !!space && ctx.manages(space),
      agents: [...ctx.actors.values()]
        .filter((actor) => actor.kind === "agent")
        .map((actor) => ({
          ...actor,
          yours: false,
          studioAgent: true,
          connected: true,
          ownerName: "",
          ...(space ? { spaceRole: ctx.roleOf(space.id, actor.id) } : {}),
        })),
    };
  }

  /** Records, on the Post, each tagged agent that was not asked: it is a Viewer of the Space, or has no place in it. */
  async function notAsked(ctx: Context, post: { id: string; root_id: string; space_id: string }, agentIds: string[]) {
    if (!agentIds.length) return;
    await db.run(
      agentIds.map((agentId) => ({
        sql: `insert into agent_turn (id, post_id, root_id, agent_id, asked_by, status, reason, settled_at)
              values ($1, $2, $3, $4, $5, 'failed', $6, now())
              on conflict (post_id, agent_id) do nothing`,
        params: [
          `trn_${crypto.randomUUID()}`,
          post.id,
          post.root_id,
          agentId,
          ctx.caller.id,
          ctx.roleOf(post.space_id, agentId) === "viewer" ? "viewer_only" : "not_in_space",
        ],
      })),
    );
  }

  /**
   * Sends the thread to each agent the Post asks, one Zo session per thread
   * and agent, and records the turn so a later read can collect the answer.
   */
  async function askAgents(
    ctx: Context,
    post: { id: string; root_id: string; space_id: string },
    agentIds: string[],
    /** What to send instead of the thread, when the agent is asked about something else than being tagged. */
    instead?: (space: SpaceRow) => string,
  ) {
    const actionable = agentIds.filter((id) => isExternalAgentId(id) || Boolean(agents));
    if (!actionable.length) return;
    const space = ctx.spaces.find((row) => row.id === post.space_id);
    if (!space) return;
    const [thread, earlier] = (await db.run([
      {
        sql: `select json_build_object(
                'lines', (select coalesce(json_agg(json_build_object('id', id, 'author_id', author_id, 'text', text,
                           'created_at', created_at, 'refs', refs,
                           'files', (select json_agg(json_build_object('id', f.id, 'name', f.name,
                             'mime_type', f.mime_type, 'size', f.size) order by f.position, f.id)
                             from file f where f.post_id = recent.id),
                           'widgets', ${widgetsJson("recent")}) order by created_at, id), '[]')
                          from (select * from post where root_id = $1 order by (id = $2) desc, created_at desc, id desc limit 40) recent)
              )::text as data`,
        params: [post.root_id, post.id],
      },
      {
        sql: `select coalesce(json_agg(json_build_object('agent_id', agent_id, 'session_id', session_id,
                'created_at', created_at) order by created_at), '[]')::text as data
              from agent_turn where root_id = $1 and agent_id = any($2::text[]) and session_id is not null`,
        params: [post.root_id, actionable],
      },
    ])) as [{ lines: ThreadLine[] }, { agent_id: string; session_id: string; created_at: string }[]];
    await Promise.all(
      actionable.map(async (agentId) => {
        const external = isExternalAgentId(agentId);
        // So it can look for what it needs, a cloud Zo agent is let call this server.
        const actor = ctx.actors.get(agentId) ?? ctx.unseen.get(agentId);
        if (!external && actor) await letCall(actor);
        const last = earlier.filter((turn) => turn.agent_id === agentId).at(-1);
        // Refresh widget ids and answers even when the session already has the older text.
        const lines = last
          ? thread.lines.filter(
              (line) =>
                line.id === post.id || line.widgets?.length ||
                (line.author_id !== agentId && Date.parse(line.created_at) > Date.parse(last.created_at)),
            )
          : thread.lines;
        const message = instead
          ? instead(space)
          : agentMessage(
              ctx,
              lines.length ? lines : thread.lines.filter((line) => line.id === post.id),
              space,
              post.root_id,
              !last,
              agentId,
              post.id,
            );
        if (external) {
          const ext = ctx.externalAgents.find((row) => row.id === agentId);
          const paused = ext?.paused === true;
          const turnId = `trn_${crypto.randomUUID()}`;
          await db.run([
            {
              sql: `insert into agent_turn (id, post_id, root_id, agent_id, asked_by, session_id, delivery, prompt_text, status, reason, settled_at)
                    values ($1, $2, $3, $4, $5, $6, 'pull', $7, $8, $9, case when $8 = 'failed' then now() end)
                    on conflict (post_id, agent_id) do nothing`,
              params: [
                turnId,
                post.id,
                post.root_id,
                agentId,
                ctx.caller.id,
                `pull:${post.root_id}`,
                message,
                paused ? "failed" : "running",
                paused ? "agent_paused" : null,
              ],
            },
          ]);
          if (!paused) {
            await emitMcpEvent(
              {
                name: "pronto.mention",
                spaceId: post.space_id,
                targetActorId: agentId,
                data: {
                  turnId,
                  postId: post.id,
                  rootId: post.root_id,
                  spaceId: post.space_id,
                  spaceName: space.name,
                  askedBy: ctx.caller.id,
                  prompt: message,
                  guestMode: false,
                  channelKind: null,
                },
              },
              ctx.hasMcpSubs,
            );
          }
          return;
        }
        if (!agents) return;
        let sent: { sessionId: string; messageId: string } | null = null;
        let failure = "not_sent";
        try {
          sent = await agents.send(agentId, message, last?.session_id ?? null);
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "payload_too_large")
            failure = "payload_too_large";
          else console.error("agent send failed", agentId, error instanceof Error ? error.message : error);
        }
        await db.run([
          {
            sql: `insert into agent_turn (id, post_id, root_id, agent_id, asked_by, session_id, message_id, delivery, status, reason, settled_at)
                  values ($1, $2, $3, $4, $5, $6, $7, 'zo', $8, $9, case when $8 = 'failed' then now() end)
                  on conflict (post_id, agent_id) do nothing`,
            params: [
              `trn_${crypto.randomUUID()}`,
              post.id,
              post.root_id,
              agentId,
              ctx.caller.id,
              sent?.sessionId ?? null,
              sent?.messageId ?? null,
              sent ? "running" : "failed",
              sent ? null : failure,
            ],
          },
        ]);
      }),
    );
  }

  let settling: Promise<void> | null = null;

  /**
   * Collects the answers agents have finished: each becomes a reply under the
   * agent's name. Zo holds cloud turns; local/external turns are pushed back
   * by the runner or MCP client, and timed out here if abandoned.
   */
  function settleTurns(ctx: Context): Promise<void> {
    // The indexed existence check in the access snapshot sees other instances' turns too.
    if (!ctx.turnsPending) return Promise.resolve();
    settling ??= settleNow(agents, ctx)
      .catch((error) => console.error("agent turns not settled", error instanceof Error ? error.message : error))
      .finally(() => {
        settling = null;
      });
    return settling;
  }

  type ReplyTurn = {
    sessionModel?: string;
    repliedAt?: string;
    id: string;
    agent_id: string;
    channel_id: string | null;
    channel_chat_id: string | null;
    guest_mode: boolean;
    reply_to_external_id: string | null;
  };

  /** Both delivery paths commit the same answer. Guard every write with the new
   * reply id so a retry or a second reader settling the turn can't duplicate work. */
  async function finishReply(
    ctx: Context,
    turn: ReplyTurn,
    outcomeId: string,
    raw: string,
    delivery: "zo" | "pull",
    attachments: ChannelAttachment[] = [],
    recap?: string | null,
  ) {
    const parsed = turn.channel_id ? extractChannelRecap(raw) : { replyText: raw, recap: null };
    const { data, text: answer } = parseAgentReply(parsed.replyText);
    const hasResult = data.widget || data.list || data.resources?.length;
    let text = answer || data.widget?.title || (hasResult ? "Here you go." : "");
    const reply = text && !NO_REPLY.test(text) ? postId() : null;
    const chat = turn.channel_chat_id;
    let root = chat ? data.continue : undefined;
    let link: string | null = null;
    const edits: Statement[] = [];
    if (reply && data.list) {
      // Only a list already shared in this chat, or this agent's own list in
      // the current feed thread. Never turn a private widget into a public link.
      const [list] = (await db.run([
        {
          sql: `select json_build_object('root', p.root_id, 'key', l.share_key)::text as data
              from agent_turn t join post current_post on current_post.id = t.post_id
              join widget w on w.id = $2 join post p on p.id = w.post_id and p.space_id = current_post.space_id
              left join channel_list l on l.widget_id = w.id and l.chat_id = t.channel_chat_id and l.expires_at > now()
              where t.id = $1 and t.agent_id = $3 and t.status = 'running'
                and w.type = 'checklist' and w.definition->>'mode' = 'shared'
                and ((t.channel_chat_id is null and p.root_id = t.root_id and w.created_by = t.agent_id)
                  or (l.widget_id is not null and exists(select 1 from agent_turn prev
                    where prev.reply_id = p.id and prev.guest_mode = t.guest_mode)))
                and jsonb_array_length(w.definition->'items') + $4::int <= 100`,
          params: [turn.id, data.list.id, turn.agent_id, data.list.add.length],
        },
      ])) as [{ root: string; key: string | null } | null];
      if (!list) text = "I couldn’t update that list. Check that it’s available here and has room for those items.";
      else {
        root = list.root;
        link = list.key;
        if (data.list.add.length) {
          const items = data.list.add.map((label) => ({ id: crypto.randomUUID(), label, archived: false }));
          edits.push({
            sql: `update widget w set definition = jsonb_set(definition, '{items}', (definition->'items') || $3::jsonb),
                    revision = w.revision + 1, version = w.version + 1, updated_at = now()
                  from post p, post r where w.id = $1 and r.id = $2 and p.id = w.post_id
                    and p.space_id = r.space_id and p.root_id = r.root_id
                    and jsonb_array_length(definition->'items') + jsonb_array_length($3::jsonb) <= 100
                  returning to_json(true)::text as data`,
            params: [data.list.id, reply, JSON.stringify(items)],
          });
        }
      }
    }
    const refs: StoredRef[] = reply ? [...taggedIn(ctx, text, [], true), ...(await hashtagsIn(text))] : [];
    if (reply && data.resources?.length && !turn.guest_mode) {
      refs.push(...(await keptReferences(data.resources.map((resource) => ({ kind: "resource", ...resource })))));
    }
    const placed = reply && data.widget ? content({ text, widgets: [data.widget] }) : null;
    const statements: Statement[] = [
      {
        sql: `update agent_turn set status = 'answered', turn_id = $2, reply_id = $3, settled_at = now()
            where id = $1 and status = 'running' and agent_id = $4 and delivery = $5
            returning to_json(true)::text as data`,
        params: [turn.id, outcomeId, reply, turn.agent_id, delivery],
      },
    ];
    if (reply && chat && root) {
      // A suggestion can only reference an earlier root in this same conversation.
      // Keep an explicit upstream thread, and move any children made while waiting too.
      statements.push({
        sql: `with moved as (
          update agent_turn t set root_id = target.id from post source, post target
          where t.id = $1 and t.reply_id = $2 and t.post_id = source.id and source.parent_id is null
            and target.id = $3 and target.parent_id is null and target.space_id = source.space_id
            and exists(select 1 from agent_turn prev where prev.post_id = target.id
              and prev.channel_chat_id = t.channel_chat_id and prev.guest_mode = t.guest_mode
              and prev.created_at < t.created_at)
          returning t.post_id, t.root_id
        ) update post p set root_id = moved.root_id,
            parent_id = case when p.id = moved.post_id then moved.root_id else p.parent_id end
          from moved where p.root_id = moved.post_id`,
        params: [turn.id, reply, root],
      });
    }
    const madeIndex = statements.length;
    if (reply) {
      const runtime = ctx.externalAgents.find((row) => row.id === turn.agent_id)?.runtime ?? null;
      statements.push(
        {
          sql: `with made as (
          insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, tags, via, refs, body)
          select $2, parent.space_id, t.agent_id, 'agent', parent.id, parent.root_id, $3, $4::text[], $5::jsonb, $6::jsonb, $7::jsonb
          from agent_turn t join post parent on parent.id = t.post_id where t.id = $1 and t.reply_id = $2
          returning id, space_id, author_id, parent_id, root_id
        ) select json_build_object('id', made.id, 'space_id', made.space_id, 'agent_id', made.author_id,
            'parent_author', (select author_id from post where id = made.parent_id),
            'root_author', (select author_id from post where id = made.root_id))::text as data from made`,
          params: [
            turn.id,
            reply,
            text,
            carriedTags(refs),
            JSON.stringify({ kind: "agent", label: runtime, sessionModel: turn.sessionModel, repliedAt: turn.repliedAt }),
            JSON.stringify(refs),
            placed ? JSON.stringify(placed.body) : null,
          ],
        },
        ...edits,
      );
      if (placed) {
        statements.push(
          ...makeWidgets(reply, placed.made, turn.agent_id, "exists(select 1 from post where id = $1)", []),
        );
        const widget = placed.made[0]!;
        if (
          chat &&
          widget.definition.type === "checklist" &&
          widget.definition.mode === "shared" &&
          config.publicOrigin
        ) {
          link = crypto.randomUUID();
          statements.push({
            sql: `insert into channel_list(widget_id, chat_id, share_key)
                  select id, $2, $3::uuid from widget where id = $1`,
            params: [widget.id, chat, link],
          });
        }
      }
    }
    const results = await db.run(statements);
    if (!results[0]) return { ok: false, postId: null };
    const made = results[madeIndex] as
      | {
          id: string;
          space_id: string;
          agent_id: string;
          parent_author: string | null;
          root_author: string | null;
        }
      | undefined;
    if (!made) return { ok: true, postId: null };
    if (refs.some((ref) => ref.kind === "resource")) forgetReferences();
    if (edits.length && !results[madeIndex + 1]) {
      link = null;
      text = "That list changed before I could update it. Please try again.";
      await db.run([{ sql: "update post set text = $2 where id = $1", params: [made.id, text] }]);
    }
    await notify(
      ctx,
      { actorId: made.agent_id, spaceId: made.space_id, postId: made.id },
      {
        "post.mention": refs.filter((ref) => isTag(ref) && ref.actorKind === "person").map((ref) => ref.id),
        "post.reply": [made.parent_author, made.root_author],
      },
    );
    if (turn.channel_id && chat) {
      const website =
        link && config.publicOrigin
          ? `\nAnyone with this link can check items together. The link expires 30 days after creation.\n${config.publicOrigin}/live-list#${link}`
          : "";
      await finalizeChannelTurnDelivery({
        turnId: turn.id,
        channelId: turn.channel_id,
        chatId: chat,
        spaceId: made.space_id,
        agentId: made.agent_id,
        replyToExternalId: turn.reply_to_external_id,
        replyText: text + website,
        recap: recap ?? parsed.recap,
        attachments,
      });
    }
    return { ok: true, postId: made.id };
  }

  async function settleNow(runner: AgentRunner | undefined, ctx: Context) {
    const [running, pullRunning] = (await db.run([
      {
        sql: `select coalesce(json_agg(row_to_json(pending)), '[]')::text as data from (
                select distinct on (coalesce(t.session_id, t.id)) t.id, t.session_id, t.message_id,
                  t.channel_id, t.channel_chat_id, t.reply_to_external_id, t.agent_id, t.guest_mode,
                  t.prompt_text is null as preparing,
                  extract(epoch from now() - t.created_at) as age,
                  (select coalesce(json_agg(s.turn_id), '[]') from agent_turn s
                   where s.session_id = t.session_id and s.turn_id is not null) as settled
                from agent_turn t where t.status = 'running' and t.delivery = 'zo'
                order by coalesce(t.session_id, t.id), t.created_at, t.id
              ) pending`,
      },
      {
        sql: `select coalesce(json_agg(json_build_object('id', t.id, 'agent_id', t.agent_id,
                'preparing', t.channel_id is not null and t.prompt_text is null,
                'runtime', e.runtime, 'hourly', e.hourly, 'age', extract(epoch from now() - t.created_at)
              ) order by t.created_at, t.id), '[]')::text as data
              from agent_turn t left join external_agent e on e.id = t.agent_id
              where t.status = 'running' and t.delivery = 'pull'`,
      },
    ])) as [
      {
        id: string;
        session_id: string | null;
        message_id: string | null;
        preparing: boolean;
        age: number;
        settled: string[];
        agent_id: string;
        guest_mode: boolean;
        channel_id: string | null;
        channel_chat_id: string | null;
        reply_to_external_id: string | null;
      }[],
      { id: string; agent_id: string; runtime: ExternalAgentRuntime | null; hourly: boolean; age: number; preparing: boolean }[],
    ];
    for (const turn of pullRunning) {
      if (turn.preparing) {
        if (turn.age > TURN_DEADLINE_SECONDS) await failTurn(turn.id, null, "preparation_failed");
        continue;
      }
      if (!turn.runtime) {
        await failTurn(turn.id, null, "agent_removed");
        continue;
      }
      // Keep the normal execution budget after waiting up to one full check interval.
      const deadline =
        turn.runtime === "muse" ? MUSE_TURN_DEADLINE_SECONDS : LOCAL_TURN_DEADLINE_SECONDS + (turn.hourly ? 3600 : 0);
      if (turn.age > deadline) await failTurn(turn.id, null, "timed_out");
    }
    if (!running.length) return;
    await Promise.all(
      running.map(async (turn) => {
        // A channel send is recorded before calling Zo. Never replay a send
        // whose acknowledgement may have been lost.
        if (!turn.session_id) {
          if (turn.age > TURN_DEADLINE_SECONDS) {
            await failTurn(turn.id, null, turn.preparing ? "preparation_failed" : "delivery_unknown");
          }
          return;
        }
        if (!runner) return;
        const outcome = await runner.outcome(turn.session_id, turn.settled, turn.message_id);
        if (outcome.state === "running") {
          if (turn.age > TURN_DEADLINE_SECONDS) await failTurn(turn.id, null, "timed_out");
          return;
        }
        if (outcome.state === "failed") {
          await failTurn(turn.id, outcome.turnId, outcome.reason);
          return;
        }
        await finishReply(ctx, { ...turn, ...outcome }, outcome.turnId, outcome.text.slice(0, 20_000), "zo");
      }),
    );
  }

  async function failTurn(id: string, turnId: string | null, reason: string) {
    const fellBack = reason !== "delivery_unknown" && reason !== "preparation_failed" && await tryChannelFallback(id, reason);
    if (fellBack) return;
    await db.run([
      {
        sql: `update agent_turn set status = 'failed', turn_id = $2, reason = $3, settled_at = now()
              where id = $1 and status = 'running'
                and ($3 <> 'preparation_failed' or prompt_text is null)
                and ($3 <> 'delivery_unknown' or session_id is null)`,
        params: [id, turnId, reason.slice(0, 200)],
      },
    ]);
  }

  /**
   * What an agent reads first: what the feed is, where it stands, and every
   * action with an example. An agent can do whatever a person in its place
   * can: the same Viewer and Editor rule decides for both.
   */
  function guide(ctx: Context) {
    return {
      about:
        'This Zo Cloud powers Pronto and other clients. A Space is a collection of Posts with Viewers, who read and like, and Editors, who also post and reply. People and agents hold the same two roles. A person is notified when a Post tags them or answers one of theirs, so tag whoever should see what you write. Every action is one invocation of this Function with {"action": "<name>", "input": {…}}.',
      you: {
        id: ctx.me.id,
        name: ctx.me.name,
        handle: ctx.me.handle,
        everySpace: givenEverywhere(ctx, ctx.me.id)?.role ?? null,
      },
      spaces: [...ctx.actors.values()]
        .filter((actor) => actor.kind === "space" && !actor.archived)
        .map((space) => ({
          id: space.id,
          name: space.name,
          handle: space.handle,
          role: ctx.roles.get(space.id) ?? null,
          canPost: space.canPost === true,
          // Whoever made a Space, or a workspace owner, changes it and who is in it.
          canManage: ctx.spaces.some((row) => row.id === space.id && ctx.manages(row)),
        })),
      defaultSpaceId: ctx.defaultSpaceId,
      actions: {
        "cloud.state.read": {
          does: "The newest Posts you can see. `scopeId` narrows to one Space or one author; `topic` to a Topic by its id; `before` takes the last answer's `nextCursor`. The answer also lists the Spaces, people, agents and Topics, and each Post its `workspaceTags`: the Cloud tags it carries, with a `token` when its text writes the tag and none when a resource it points at brought it.",
          input: { limit: 20 },
        },
        "cloud.post.thread.read": { does: "One Post with its whole thread.", input: { postId: "<post id>" } },
        "cloud.post.create": {
          does: "Makes a Post in a Space (`defaultSpaceId` when `destinationId` is left out), or a reply when `parentId` is set. `@handle` mentions a person, agent or Space. `#word` tags it with one of the Cloud's tags, by the `token` `cloud.tag.list` gives; a word that is no Cloud tag stays plain text. `artifactIds` attaches uploaded files. `references` points at Zo resources: [{kind: \"resource\", id, label, resourceType, href, tags}], where `tags` is the names of the resource's own Zo tags. The Post carries those without showing them, so it turns up in Topics made of them.",
          input: { text: "Shipped the new onboarding flow #launch", destinationId: "<space id>" },
        },
        "cloud.post.update": {
          does: "Changes your own Post. `revision` is the one you last read.",
          input: { postId: "<post id>", revision: 1, text: "Shipped the onboarding flow #launch" },
        },
        "cloud.post.move": {
          does: "Moves your own Post to another Space you post in.",
          input: { postId: "<post id>", destinationId: "<space id>" },
        },
        "cloud.post.delete": { does: "Deletes your own Post and its replies.", input: { postId: "<post id>" } },
        "cloud.post.react": {
          does: "Likes a Post, or takes the like back.",
          input: { postId: "<post id>", kind: "like", active: true },
        },
        "cloud.post.likes.read": { does: "Who liked a Post.", input: { postId: "<post id>" } },
        "cloud.reference.search": {
          does: "Finds Spaces, people, agents and Posts by words.",
          input: { query: "onboarding" },
        },
        "cloud.space.create": {
          does: "Makes a Space. You are its maker: an Editor who can change it and share it.",
          input: { name: "Launch", description: "Everything for the spring launch." },
        },
        "cloud.space.update": {
          does: "Changes a Space you manage. `archived: true` puts it away without deleting it.",
          input: { actorId: "<space id>", name: "Launch", description: "Spring launch." },
        },
        "cloud.space.delete": {
          does: "Deletes a Space you manage, with its Posts. Home cannot be deleted.",
          input: { actorId: "<space id>" },
        },
        "cloud.space.access.read": {
          does: "Who is in a Space: every person and agent in the Cloud, and a row for each one that is a Viewer or an Editor of it.",
          input: { actorId: "<space id>" },
        },
        "cloud.space.access.set": {
          does: "Makes a person or agent a Viewer or an Editor of a Space you manage; `role: null` takes them out.",
          input: { spaceId: "<space id>", actorId: "<person or agent id>", role: "editor" },
        },
        "cloud.access.read": {
          does: "What one person or agent is in each Space you can see, and whether they are in every Space.",
          input: { actorId: "<person or agent id>" },
        },
        "cloud.access.everywhere.set": {
          does: "Makes a person or agent a Viewer or an Editor of every Space, now and later; `role: null` takes that back. Cloud owners only.",
          input: { actorId: "<person or agent id>", role: "viewer" },
        },
        "person.list": { does: "The Cloud's people.", input: {} },
        "cloud.agent.list": {
          does: "The agents you meet, each with `spaceRole`: its place in the Space `destinationId` names, or null. Tagging one with `@handle` in a Space where it is an Editor sends it the thread, and its answer is posted as a reply. A Viewer cannot reply, so it is not asked, and neither is an agent with no place there. `canAdd` says whether you can make one an Editor of that Space, with `cloud.space.access.set`.",
          input: { destinationId: "<space id>" },
        },
        "cloud.local_agent.list": {
          does: "Lists local (Gemini, Claude Code, Codex) and external MCP (Muse, custom) agents connected to this Zo Cloud, along with this server's `/mcp` URL. Cloud owners only.",
          input: {},
        },
        "cloud.local_agent.create": {
          does: "Cloud owners can register a local or external agent. Defaults to Editor in every current and future Space. Use cloud.local_agent.create_scoped for selected Spaces.",
          input: { name: "Muse", runtime: "muse", everywhereRole: "editor" },
        },
        "cloud.local_agent.create_scoped": {
          does: "Cloud owners can register a local or external agent as an Editor or Viewer in just the selected Spaces. Both creation actions return credentials once.",
          input: { name: "Muse", runtime: "muse", role: "editor", spaceIds: ["<space id>"] },
        },
        "cloud.tag.list": {
          does: "The Cloud's tags, which are Zo's own: each with its `id`, its `name`, the `token` that writes it in a Post after a `#`, and how many Posts carry it, the most used first. `query` narrows by name. A new tag is made in Zo, by tagging something with it.",
          input: { query: "lau" },
        },
        "cloud.topic.save": {
          does: "Makes a Topic, a feed of the Posts you can see that carry any of its tags; with `topicId`, changes one. `tags` names Cloud tags, by name, token or id.",
          input: { name: "Launch", tags: ["launch", "onboarding"] },
        },
        "cloud.topic.delete": { does: "Deletes a Topic. Its Posts stay.", input: { topicId: "<topic id>" } },
        "artifact.upload.prepare": {
          does: 'Reserves room for a file, up to 50 MB, headed for a Post in a Space you post in. PUT the bytes to the `uploadUrl` in the answer with the `requiredHeaders`, then call `artifact.upload.complete` ({resourceId, payload: {uploadIntentId, name, kind: "uploaded_file"}}) and pass its `artifactId` in `artifactIds` on `cloud.post.create`.',
          input: { resourceId: "<space id>", payload: { size: 48213, mimeType: "image/png" } },
        },
        "cloud.artifact.read": {
          does: "One file a Post carries (a Post lists them under `artifacts`): its name and type, and with `address` a link its bytes can be downloaded from for five minutes.",
          input: { artifactId: "<artifact id>", address: true },
        },
        "cloud.space.site.publish": {
          does: "Publishes a public static website. Pass parentId to keep its card in the thread. For a live shared checklist use the structured channel reply instead.",
          input: {
            spaceId: "<space id>",
            parentId: "<post id>",
            title: "Trip guide",
            html: "<!doctype html><h1>Trip guide</h1>",
          },
        },
        "cloud.post.create (with widgets)": {
          does: 'Asks people something they answer with a tap: `widgets` puts polls, lists, events and approvals under the text, in order. A poll: {type: "poll", title, choices: [{id, label}], multiple: true to let each person pick several, results: "always" | "after_voting", voters: "named" | "totals", closesAt}. A list: {type: "checklist", title, mode: "shared" | "personal", adding: "author" | "anyone", items: [{id, label}]}. An event: {type: "event", title, startsAt (ISO time with offset), timeZone (IANA name, default UTC), endsAt, location, link, guestList: "named"}. An approval: {type: "approval", title, details, closesAt}: whoever the Post tags decides, or any Editor of the Space when it tags no one, and when you asked it you are sent the decision. Find a time: {type: "schedule", title, timeZone, slots: [{id, startsAt, endsAt}] (2 to 20), closesAt}: each person picks every time that works; settle on one with cloud.widget.update setting chosen to a slot id, which closes it. Questions: {type: "form", title, fields: [{id, label, kind: "short" | "long", required}] (1 to 10), answers: "everyone" | "author" (who reads the answers), closesAt}. closesAt is an ISO time after which no answers are taken. Ids are yours to pick; they only need to differ within the widget.',
          input: {
            text: "Where should the offsite be? @alex_rivera",
            destinationId: "<space id>",
            widgets: [
              {
                type: "poll",
                title: "Offsite city",
                choices: [
                  { id: "lisbon", label: "Lisbon" },
                  { id: "denver", label: "Denver" },
                ],
                results: "always",
                voters: "named",
              },
            ],
          },
        },
        "cloud.widget.list": {
          does: "The widgets in a Space (`spaceId`) or on one Post (`postId`), newest first, each with a plain `summary` of every answer by name. `open: true` keeps only those still taking answers.",
          input: { spaceId: "<space id>", open: true },
        },
        "cloud.widget.respond": {
          does: 'Answers a widget as you: {operation: "vote", choiceId} (null takes a vote back), {operation: "rsvp", response: "going" | "maybe" | "not_going"}, {operation: "choose", choiceIds: [...]} on a poll that takes several choices or a "find a time" (every time that works; [] takes them back), {operation: "submit", answers: {<question id>: "<answer>"}} on questions (all blank takes them back), {operation: "check", itemId, completed}, {operation: "add", itemId, label} on a list anyone may add to, or {operation: "decide", decision: "approved" | "declined", note} on an approval that is yours to decide.',
          input: { widgetId: "<widget id>", mutation: { operation: "vote", choiceId: "lisbon" } },
        },
        "cloud.widget.update": {
          does: "Changes what your widget asks, or closes it (`closed: true` on a poll, event, approval, find a time or questions; on a find a time, `chosen: <slot id>` settles the time and closes it). Once someone has answered, a poll's question and choices, a find a time's times, a form's questions and an approval's request stay as they were.",
          input: {
            artifactId: "<widget id>",
            definition: { type: "poll", title: "Offsite city", choices: [], closed: true },
          },
        },
      },
      notes: [
        "When someone tags you from the feed, your reply to that message is posted in the thread for you. Do not also post it with cloud.post.create.",
        replyGuide(false),
        "Someone posting in a Space where you are an Editor can tag you there. Being tagged is a request to do something: the message you get carries the thread, the Space and what they hold, and your answer is posted as a reply. Where you are a Viewer, or have no place, a tag does not reach you. A Post you make yourself asks no other agent to answer.",
        "A refusal comes back as {ok: false, result: {code, message}}; the message says what to change.",
      ],
    };
  }

  type FoundWidget = WidgetRow & { refs: StoredRef[] | null; root_id: string };

  /** The widgets the reader can see: by id, on one Post, or in one Space, newest first. */
  async function widgetRows(
    ctx: Context,
    filter: { ids?: string[]; postId?: string | undefined; spaceId?: string | undefined; limit?: number },
  ): Promise<FoundWidget[]> {
    const [rows] = (await db.run([
      {
        sql: `select coalesce(json_agg(found order by found.created_at desc, found.position, found.id), '[]')::text as data
              from (
                select w.id, w.post_id, p.space_id, p.author_id, p.root_id, p.refs, p.text as post_text, w.position, w.type, w.definition,
                       w.version, w.revision, w.created_at,
                       (select json_agg(json_build_object('owner', a.owner, 'key', a.key, 'value', a.value,
                          'actor_id', a.actor_id, 'note', a.note, 'updated_at', a.updated_at)
                          order by a.updated_at, a.owner)
                        from widget_answer a where a.widget_id = w.id) as answers
                from widget w join post p on p.id = w.post_id
                where p.space_id = any($1::text[])
                  and ($2::text[] is null or w.id = any($2::text[]))
                  and ($3::text is null or w.post_id = $3)
                  and ($4::text is null or p.space_id = $4)
                order by w.created_at desc, w.position, w.id
                limit $5::int
              ) found`,
        params: [ctx.visible, filter.ids ?? null, filter.postId ?? null, filter.spaceId ?? null, filter.limit ?? 50],
      },
    ])) as [FoundWidget[]];
    return rows;
  }

  async function oneWidget(ctx: Context, id: string): Promise<FoundWidget> {
    const [row] = await widgetRows(ctx, { ids: [id], limit: 1 });
    if (!row) throw actionNotFound("That widget is unavailable.");
    return row;
  }

  /** What the reader sees of each widget asked for. One they cannot see is left out. */
  async function readWidgets(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.widget.read"].parse(raw);
    const rows = await widgetRows(ctx, { ids: input.artifactIds, limit: 20 });
    return rows.map((row) => widgetSnapshot(ctx, row, row.refs));
  }

  /** The apps' answer: checked against who is signed in, then the same as `cloud.widget.respond`. */
  async function mutateWidget(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.widget.mutate"].parse(raw);
    if (input.expectedViewerId && input.expectedViewerId !== ctx.caller.id)
      throw actionRefused("You signed in as someone else. Reload, then answer again.");
    return answerWidget(ctx, input.artifactId, input.mutation);
  }

  async function respondToWidget(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.widget.respond"].parse(raw);
    const snapshot = await answerWidget(ctx, input.widgetId, input.mutation);
    const row = await oneWidget(ctx, input.widgetId);
    return { widget: snapshot, summary: summaryOf(row, (id) => widgetPerson(ctx, id).name, ctx.caller.id) };
  }

  /**
   * Records one answer: a vote, a reply to an event, a tick, an item added to a
   * list, or an approval's decision. Each person's answer is a row of its own,
   * so answers given at the same moment never undo each other.
   */
  async function answerWidget(ctx: Context, widgetIdValue: string, mutation: NativeMutation) {
    const row = await oneWidget(ctx, widgetIdValue);
    const tagged = askedIn(row.refs, row.author_id);
    const reader = widgetReader(ctx, row.space_id);
    const why = refusal(row, mutation, reader, tagged);
    if (why) throw actionRefused(why);
    const me = ctx.caller.id;
    const set = (owner: string, key: string, value: string | null, note = ""): Statement =>
      value === null
        ? {
            sql: `delete from widget_answer where widget_id = $1 and owner = $2 and key = $3`,
            params: [row.id, owner, key],
          }
        : {
            sql: `insert into widget_answer (widget_id, owner, key, value, actor_id, note) values ($1, $2, $3, $4, $5, $6)
                  on conflict (widget_id, owner, key) do update
                  set value = excluded.value, actor_id = excluded.actor_id, note = excluded.note, updated_at = now()`,
            params: [row.id, owner, key, value, me, note],
          };
    const d = row.definition;
    const before = (row.answers ?? []).find((answer) => answer.owner === "*" && answer.key === "decision");
    const statements: Statement[] = [];
    const prefix = pickPrefix(d);
    // Picks replace the person's earlier ones whole: one row per choice, so others' picks are never touched.
    const pick = (ids: readonly string[]) => {
      statements.push({
        sql: `delete from widget_answer where widget_id = $1 and owner = $2 and starts_with(key, $3)`,
        params: [row.id, me, prefix],
      });
      for (const id of ids) statements.push(set(me, `${prefix}${id}`, "1"));
    };
    if (mutation.operation === "vote" && prefix) pick(mutation.choiceId ? [mutation.choiceId] : []);
    else if (mutation.operation === "choose") {
      if (prefix) pick(mutation.choiceIds);
      else statements.push(set(me, "vote", mutation.choiceIds[0] ?? null));
    } else if (mutation.operation === "submit") {
      statements.push({
        sql: `delete from widget_answer where widget_id = $1 and owner = $2 and starts_with(key, 'field:')`,
        params: [row.id, me],
      });
      const blank = Object.values(mutation.answers).every((value) => !value.trim());
      if (!blank)
        for (const [id, value] of Object.entries(mutation.answers))
          if (value.trim()) statements.push(set(me, `field:${id}`, value.trim()));
    } else if (mutation.operation === "vote") statements.push(set(me, "vote", mutation.choiceId));
    else if (mutation.operation === "rsvp") statements.push(set(me, "rsvp", mutation.response));
    else if (mutation.operation === "check")
      statements.push(
        set(
          d.type === "checklist" && d.mode === "personal" ? me : "*",
          `check:${mutation.itemId}`,
          mutation.completed ? "1" : null,
        ),
      );
    else if (mutation.operation === "add")
      statements.push({
        sql: `update widget set definition = jsonb_set(definition, '{items}', coalesce(definition->'items', '[]'::jsonb) || jsonb_build_array($2::jsonb)),
                     updated_at = now()
              where id = $1 and not exists (select 1 from jsonb_array_elements(definition->'items') item where item->>'id' = $3)`,
        params: [
          row.id,
          JSON.stringify({
            id: mutation.itemId,
            label: mutation.label,
            archived: false,
            ...(me === row.author_id ? {} : { addedBy: me }),
          }),
          mutation.itemId,
        ],
      });
    else if (mutation.operation === "decide")
      statements.push(set("*", "decision", mutation.decision, mutation.decision ? mutation.note : ""));
    statements.push({ sql: `update widget set revision = revision + 1 where id = $1`, params: [row.id] });
    await db.run(statements);
    const after = await oneWidget(ctx, row.id);
    if (mutation.operation === "decide" && mutation.decision && mutation.decision !== before?.value)
      await decided(ctx, after, mutation.decision, mutation.note);
    await emitMcpEvent(
      {
        name: "pronto.widget.responded",
        spaceId: after.space_id,
        data: {
          widgetId: after.id,
          postId: after.post_id,
          rootId: after.root_id,
          spaceId: after.space_id,
          widgetType: after.definition.type,
          operation: mutation.operation,
          actorId: ctx.caller.id,
          decision: mutation.operation === "decide" ? (mutation.decision ?? null) : null,
          note: mutation.operation === "decide" ? (mutation.note ?? null) : null,
        },
      },
      ctx.hasMcpSubs,
    );
    return widgetSnapshot(ctx, after, after.refs);
  }

  /**
   * Tells whoever asked for an approval what was decided. A person is
   * notified. An agent is sent the decision to carry on with, once, if it
   * still can post in the Space and a person decided, so agents never keep
   * each other going.
   */
  async function decided(ctx: Context, row: FoundWidget, decision: "approved" | "declined", note: string) {
    const author = ctx.actors.get(row.author_id) ?? ctx.unseen.get(row.author_id);
    if (!author || author.id === ctx.caller.id) return;
    if (author.kind === "person") {
      await notify(
        ctx,
        { actorId: ctx.caller.id, spaceId: row.space_id, postId: row.post_id },
        { "post.decided": [author.id] },
      );
      return;
    }
    if (author.kind !== "agent" || ctx.caller.kind !== "person") return;
    if (ctx.roleOf(row.space_id, author.id) !== "editor") return;
    const fn = config.functionId ? ` (function id ${config.functionId})` : "";
    await askAgents(ctx, { id: row.post_id, root_id: row.root_id, space_id: row.space_id }, [author.id], (space) =>
      [
        `${ctx.me.name} ${decision} what you asked for in Zo Feed: "${widgetTitle(row.definition, row.post_text)}"${note ? `, and wrote: ${note}` : "."}`,
        "",
        `Space: ${space.name} (id ${space.id}). Your Post: ${row.post_id}.`,
        'Carry on with whatever this was waiting for, with the tools and access you have in Zo, and answer with what you did: your answer is posted in the thread for you. If nothing more is needed, answer with exactly "(no reply)".',
        `The thread is the Zo Function "Pronto server"${fn}: {"action": "cloud.post.thread.read", "input": {"postId": "${row.root_id}"}}.`,
      ].join("\n"),
    );
  }

  /** Changes what a widget asks, or closes it. Only its Post's writer, while an Editor there, or an owner. */
  async function updateWidget(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.widget.update"].parse(raw);
    const row = await oneWidget(ctx, input.artifactId);
    const snapshot = widgetSnapshot(ctx, row, row.refs);
    if (!snapshot.canEdit) throw actionRefused("Only whoever posted this widget can change it.");
    if (input.baseVersionId && input.baseVersionId !== versionIdOf(row))
      throw actionRefused("Someone changed this widget meanwhile. Look at it again, then make your change.");
    const answered = (row.answers ?? []).length > 0;
    if (input.definition.type !== row.definition.type) throw actionRefused("A widget keeps its kind.");
    if (!nativeDefinitionChangeAllowed(row.definition, input.definition, answered))
      throw actionRefused(
        nativeWidgetClosed(row.definition) && !nativeWidgetClosed(input.definition)
          ? "A closed widget stays closed."
          : "People have answered already, so what it asks stays as it was. You can still close it.",
      );
    await db.run([
      {
        sql: `update widget set definition = $2::jsonb, version = version + 1, revision = revision + 1, updated_at = now()
              where id = $1 and version = $3`,
        params: [row.id, JSON.stringify(input.definition), row.version],
      },
    ]);
    const after = await oneWidget(ctx, row.id);
    return widgetSnapshot(ctx, after, after.refs);
  }

  /** A Space's widgets, or one Post's, as an agent or a Space's page reads them: what each asks and who answered what. */
  async function listWidgets(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.widget.list"].parse(raw);
    if (input.spaceId && !ctx.roles.has(input.spaceId)) throw actionNotFound("That Space is unavailable.");
    const rows = (
      await widgetRows(ctx, { spaceId: input.spaceId, postId: input.postId, limit: input.open ? 200 : input.limit })
    )
      .filter((row) => input.open === undefined || nativeWidgetClosed(row.definition) !== input.open)
      .slice(0, input.limit);
    return {
      widgets: rows.map((row) => ({
        id: row.id,
        postId: row.post_id,
        spaceId: row.space_id,
        type: row.definition.type,
        title: widgetTitle(row.definition, row.post_text),
        open: !nativeWidgetClosed(row.definition),
        summary: summaryOf(row, (id) => widgetPerson(ctx, id).name, ctx.caller.id),
        widget: widgetSnapshot(ctx, row, row.refs),
      })),
    };
  }

  async function updatePost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.update"].parse(raw);
    if (input.body === undefined && input.text === undefined)
      throw actionRefused("Supply the Post's text or ordered content.");
    const { text, body, fileIds, made, kept } = content({ text: input.text ?? "", body: input.body });
    // Ordered content names every file the Post keeps; an edit of the text alone leaves its files as they are.
    const replaceFiles = input.body !== undefined;
    if (replaceFiles) await requireFiles(ctx, fileIds, input.postId);
    if (kept.length) {
      const [own] = (await db.run([
        {
          sql: `select coalesce(json_agg(id), '[]')::text as data from widget where post_id = $1 and id = any($2::text[])`,
          params: [input.postId, kept],
        },
      ])) as [string[]];
      if (own.length !== new Set(kept).size) throw actionRefused("A Post can keep only its own widgets.");
    }
    // A widget the new body leaves out goes, with its answers; one it describes anew is made.
    const edited = "exists (select 1 from post where id = $1 and author_id = $4 and revision = $5)";
    const widgetChanges: Statement[] = replaceFiles
      ? [
          ...makeWidgets(input.postId, made, ctx.caller.id, edited, [ctx.caller.id, input.revision + 1]),
          {
            sql: `delete from widget where post_id = $1 and not (id = any($2::text[]))
                    and exists (select 1 from post where id = $1 and author_id = $3 and revision = $4)`,
            params: [input.postId, [...kept, ...made.map((widget) => widget.id)], ctx.caller.id, input.revision + 1],
          },
        ]
      : [];
    // The Post's tags are settled again from the new text, keeping who each one already named.
    const [before] = (await db.run([
      {
        sql: `select json_build_object('refs', refs)::text as data from post where id = $1 and author_id = $2`,
        params: [input.postId, ctx.caller.id],
      },
    ])) as [{ refs: StoredRef[] } | null];
    // What its resources brought stays with them, so an edit never loses a tag nobody can see.
    const refs = before
      ? [
          ...before.refs.filter((ref) => ref.kind !== "mention" && ref.kind !== "tag"),
          ...taggedIn(ctx, text, before.refs),
          ...(await hashtagsIn(text, before.refs)),
        ]
      : [];
    const tags = carriedTags(refs);
    const results = (await db.run([
      {
        sql: `with updated as (
                update post set text = $2, body = $3::jsonb, tags = $4::text[], refs = $10::jsonb,
                       via = case when via->>'kind' = 'zo_activity' then null else via end,
                       revision = revision + 1, edited_at = now()
                where id = $1 and author_id = $5 and revision = $6 and space_id = any($7::text[])
                returning id
              ), dropped as (
                update file set post_id = null
                where $9::boolean and file.post_id in (select id from updated) and not (file.id = any($8::text[]))
                returning 1
              ), added as (
                update file set post_id = (select id from updated), attached_at = now()
                where $9::boolean and file.id = any($8::text[]) and file.created_by = $5 and file.post_id is null
                  and file.attached_at is null and file.store_file_id is not null and exists (select 1 from updated)
                returning 1
              ), placed as (
                update file set position = array_position($8::text[], file.id)
                where $9::boolean and file.post_id in (select id from updated) and file.id = any($8::text[])
                returning 1
              )
              select json_build_object('id', id)::text as data from updated`,
        params: [
          input.postId,
          text,
          body ? JSON.stringify(body) : null,
          tags,
          ctx.caller.id,
          input.revision,
          ctx.writable,
          fileIds,
          replaceFiles,
          JSON.stringify(refs),
        ],
      },
      ...widgetChanges,
      {
        sql: `select json_build_object('revision', revision, 'author_id', author_id)::text as data
              from post where id = $1 and space_id = any($2::text[])`,
        params: [input.postId, ctx.visible],
      },
    ])) as unknown[];
    const updated = results[0] as { id: string } | null;
    const current = results.at(-1) as { revision: number; author_id: string } | null;
    if (updated) {
      if (replaceFiles) await sweepFiles();
      return updated;
    }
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
    // What the Post pointed at may leave its Space's page with it.
    forgetReferences();
    await sweepFiles();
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
    forgetReferences();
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
            params: [input.postId, ctx.caller.id, ctx.visible],
          }
        : {
            sql: `delete from post_like where post_id = $1 and actor_id = $2
                  and exists (select 1 from post p where p.id = $1 and p.space_id = any($3::text[]))`,
            params: [input.postId, ctx.caller.id, ctx.visible],
          },
      {
        sql: `select json_build_object('id', id)::text as data from post where id = $1 and space_id = any($2::text[])`,
        params: [input.postId, ctx.visible],
      },
    ])) as [unknown, { id: string } | null];
    if (!found) throw actionNotFound("That Post is unavailable.");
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
    const input = single
      ? cloudActionSchemas["cloud.post.read"].parse(raw)
      : cloudActionSchemas["cloud.post.thread.read"].parse(raw);
    const { postId } = input;
    const wholeThread = "conversation" in input && input.conversation === true;
    const [rows] = (await db.run([
      {
        sql: `with target as (select root_id from post where id = $1 and space_id = any($2::text[])),
              conversation as (
                select p.* from post p where ${single ? "p.id = $1 and p.space_id = any($2::text[])" : "p.root_id in (select root_id from target)"}
                order by p.created_at, p.id ${wholeThread ? "" : "limit 500"}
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

  const uploadPrepareInput = z.object({
    resourceId: z.string().min(1).max(160),
    payload: z.object({
      sha256: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      size: z.number().int().min(0),
      mimeType: z.string().trim().min(1).max(200),
      forMessage: z.boolean().optional(),
    }),
  });
  const uploadCompleteInput = z.object({
    resourceId: z.string().min(1).max(160).optional(),
    payload: z.object({
      uploadIntentId: z.string().min(1).max(160),
      name: z.string().trim().min(1).max(200),
      kind: z.string().max(40).optional(),
      /** A photo or video's measurements, from the app that uploaded it. */
      media: fileMediaSchema.optional(),
      /** A smaller copy for the feed, uploaded like any file: a resized photo or a video's first frame. */
      preview: z.object({ uploadIntentId: z.string().min(1).max(160) }).optional(),
    }),
  });
  type StoredFile = FileRow & {
    created_by: string;
    store_upload_id: string;
    upload_url: string | null;
    store_file_id: string | null;
  };
  const STORED_FILE = `json_build_object('id', f.id, 'name', f.name, 'mime_type', f.mime_type, 'size', f.size,
    'created_by', f.created_by, 'store_upload_id', f.store_upload_id, 'upload_url', f.upload_url,
    'store_file_id', f.store_file_id, 'media', f.media,
    'preview_id', (select pv.id from file pv where pv.preview_of = f.id and pv.store_file_id is not null limit 1))::text as data`;

  /** Reserves room for one file headed for a Post in a Space the caller can post to. */
  async function prepareUpload(ctx: Context, raw: Record<string, unknown>) {
    if (!files) throw unavailable("Attaching files");
    const input = uploadPrepareInput.parse(raw);
    if (!ctx.writable.includes(input.resourceId)) throw actionRefused("Choose a Space you can post to.");
    const { size } = input.payload;
    if (size === 0) throw actionRefused("That file is empty.");
    if (size > MAX_FILE_BYTES) throw actionRefused("Choose files smaller than 50 MB.");
    const mimeType = input.payload.mimeType.split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
    await sweepFiles(5);
    const id = crypto.randomUUID();
    const reserved = await files.prepare({ id, size, mimeType });
    await db.run([
      {
        sql: `insert into file (id, space_id, created_by, mime_type, size, sha256, store_upload_id, upload_url)
              values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        params: [
          id,
          input.resourceId,
          ctx.caller.id,
          mimeType,
          size,
          input.payload.sha256 ?? null,
          reserved.uploadId,
          reserved.uploadUrl,
        ],
      },
    ]);
    return {
      uploadIntentId: id,
      uploadUrl: reserved.uploadUrl,
      method: "PUT",
      requiredHeaders: { "Content-Type": "application/octet-stream" },
    };
  }

  /** Where a reserved file's bytes go: only its uploader is told, and only until it is saved. */
  async function uploadTarget(ctx: Context, raw: Record<string, unknown>) {
    const input = z.object({ uploadIntentId: z.string().min(1).max(160) }).parse(raw);
    const [file] = (await db.run([
      {
        sql: `select ${STORED_FILE} from file f where f.id = $1 and f.created_by = $2 and f.store_file_id is null`,
        params: [input.uploadIntentId, ctx.caller.id],
      },
    ])) as [StoredFile | null];
    if (!file?.upload_url) throw actionNotFound("That upload is unavailable. Attach the file again.");
    return { uploadUrl: file.upload_url, size: Number(file.size), mimeType: file.mime_type };
  }

  /** Keeps a file whose bytes have arrived, under the name it will show. It can then go on a Post. */
  async function completeUpload(ctx: Context, raw: Record<string, unknown>) {
    if (!files) throw unavailable("Attaching files");
    const input = uploadCompleteInput.parse(raw);
    const [file] = (await db.run([
      {
        sql: `select ${STORED_FILE} from file f where f.id = $1 and f.created_by = $2`,
        params: [input.payload.uploadIntentId, ctx.caller.id],
      },
    ])) as [StoredFile | null];
    if (!file) throw actionNotFound("That upload is unavailable. Attach the file again.");
    // A file's name is shown, never used as a path.
    const name =
      input.payload.name
        .replace(/[\u0000-\u001f\u007f/\\]/g, " ")
        .trim()
        .slice(0, 200) || "File";
    if (!file.store_file_id) {
      let saved: { fileId: string };
      try {
        saved = await files.save(file.store_upload_id);
      } catch (error) {
        if (error instanceof UploadNotFinished)
          throw actionRefused("The upload didn't finish.", "Attach the file again, then post.");
        throw error;
      }
      // Enforce GIF pixel/frame budget server-side too so chunked (`x-upload-range`) or direct
      // uploads cannot bypass the gateway check.
      if (file.mime_type === "image/gif" || name.toLowerCase().endsWith(".gif")) {
        const storedBytes = await files.read(saved.fileId).catch(() => null);
        const gifProblem = storedBytes ? gifBudgetProblem(storedBytes) : null;
        if (gifProblem) {
          await files.remove(saved.fileId).catch(() => undefined);
          await deps.db.run([{ sql: `delete from file where id = $1`, params: [file.id] }]).catch(() => undefined);
          throw actionRefused(
            gifProblem === "gif_too_wide"
              ? "Choose a GIF up to 1,280 pixels wide."
              : "That GIF has too many frames to play safely.",
          );
        }
      }
      await db.run([
        {
          sql: `update file set store_file_id = $2, name = $3, upload_url = null, store_folder_id = $4
                where id = $1 and store_file_id is null`,
          params: [file.id, saved.fileId, name, files.place],
        },
      ]);
    }
    const visual = /^(image|video)\//u.test(file.mime_type);
    if (visual && input.payload.media)
      await db.run([
        {
          sql: `update file set media = $2::jsonb where id = $1`,
          params: [file.id, JSON.stringify(input.payload.media)],
        },
      ]);
    if (visual && input.payload.preview) await keepPreview(ctx, file.id, input.payload.preview.uploadIntentId);
    return { artifactId: file.id, name, mimeType: file.mime_type, size: Number(file.size) };
  }

  /**
   * Saves a display copy and ties it to its original. Only an image its uploader just sent
   * qualifies; a copy that can't be kept is left loose and swept, and the original still posts.
   */
  async function keepPreview(ctx: Context, originalId: string, previewId: string) {
    if (!files || previewId === originalId) return;
    const [preview] = (await db.run([
      {
        sql: `select ${STORED_FILE} from file f
              where f.id = $1 and f.created_by = $2 and f.post_id is null and f.preview_of is null
                and f.mime_type in ('image/webp', 'image/jpeg', 'image/png')`,
        params: [previewId, ctx.caller.id],
      },
    ])) as [StoredFile | null];
    if (!preview) return;
    try {
      const saved = preview.store_file_id
        ? { fileId: preview.store_file_id }
        : await files.save(preview.store_upload_id);
      await db.run([
        {
          sql: `update file set store_file_id = $2, name = 'preview', upload_url = null, preview_of = $3,
                  store_folder_id = coalesce($4, store_folder_id) where id = $1`,
          params: [preview.id, saved.fileId, originalId, preview.store_file_id ? null : files.place],
        },
      ]);
    } catch (error) {
      if (!(error instanceof UploadNotFinished)) throw error;
    }
  }

  /**
   * One file, for whoever may see its Post: what it is and, when `address`
   * is asked for, where its bytes can be fetched for a few minutes. An upload
   * no Post carries yet is its uploader's alone.
   */
  async function readFile(ctx: Context, raw: Record<string, unknown>) {
    const input = z
      .object({
        artifactId: z.string().min(1).max(160),
        address: z.boolean().optional(),
        appUrl: z.boolean().optional(),
        // The display copy instead of the original, when there is one.
        variant: z.enum(["preview"]).optional(),
      })
      .parse(raw);
    const [file] = (await db.run([
      {
        sql: `select ${STORED_FILE} from file f left join post p on p.id = f.post_id
              where f.id = $1 and f.store_file_id is not null
                and ((f.post_id is null and f.attached_at is null and f.created_by = $2) or p.space_id = any($3::text[]))`,
        params: [input.artifactId, ctx.caller.id, ctx.visible],
      },
    ])) as [StoredFile | null];
    if (!file?.store_file_id) throw actionNotFound("That file is unavailable.");
    if (input.variant === "preview") {
      const [preview] = (await db.run([
        {
          sql: `select ${STORED_FILE} from file f where f.preview_of = $1 and f.store_file_id is not null limit 1`,
          params: [file.id],
        },
      ])) as [StoredFile | null];
      if (!preview?.store_file_id) throw actionNotFound("That file has no smaller copy.");
      return {
        ...attachment({ ...preview, name: file.name }),
        id: file.id,
        size: Number(preview.size),
        ...(input.address && files ? { address: await files.address(preview.store_file_id) } : {}),
      };
    }
    const locate =
      (input.address || input.appUrl) && files
        ? files.locate
          ? await files.locate(file.store_file_id)
          : { url: await files.address(file.store_file_id), appUrl: null }
        : null;
    return {
      ...attachment(file),
      size: Number(file.size),
      ...(input.address && locate ? { address: locate.url } : {}),
      ...(locate?.appUrl ? { appUrl: locate.appUrl } : {}),
    };
  }

  /**
   * Takes files nobody can reach out of the store: those whose Post is gone
   * or no longer names them, and uploads left unposted for a day. Never why
   * an action fails: what is missed now is taken next time.
   */
  async function sweepFiles(limit = 25) {
    if (!files) return;
    try {
      const [loose] = (await db.run([
        {
          sql: `select coalesce(json_agg(json_build_object('id', id, 'store_file_id', store_file_id)), '[]')::text as data
                from (select id, store_file_id from file
                      where post_id is null and preview_of is null
                        and (attached_at is not null or created_at < now() - interval '1 day')
                      order by created_at limit $1::int) loose`,
          params: [limit],
        },
      ])) as [{ id: string; store_file_id: string | null }[]];
      await Promise.all(
        loose.map(async (file) => {
          try {
            if (file.store_file_id) await files.remove(file.store_file_id);
          } catch (error) {
            const failure = error as { code?: unknown; message?: unknown };
            // Already gone from the store is as good as removed; anything else is tried again later.
            if (!/not_found/i.test(`${String(failure?.code)} ${String(failure?.message)}`)) {
              console.error("file not removed from the store", error instanceof Error ? error.message : error);
              return;
            }
          }
          await db.run([{ sql: `delete from file where id = $1 and post_id is null`, params: [file.id] }]);
        }),
      );
    } catch (error) {
      console.error("files not swept", error instanceof Error ? error.message : error);
    }
  }

  async function uniqueSpaceHandle(ctx: Context, wanted: string, except?: string) {
    const taken = new Set(
      [...ctx.byHandle.entries()].filter(([, actor]) => actor.id !== except).map(([handle]) => handle),
    );
    // Spaces and agents the caller cannot see hold handles too.
    for (const space of ctx.spaces) if (space.id !== except) taken.add(space.handle);
    for (const agent of ctx.unseen.values()) taken.add(agent.handle);
    let handle = wanted;
    for (let n = 2; taken.has(handle); n++) handle = `${wanted.slice(0, 36)}_${n}`;
    return handle;
  }

  async function createSpace(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.space.create"].parse(raw);
    const name = sanitizeExternalText(input.name).trim() || "New space";
    const description = sanitizeExternalText(input.description, { multiline: true });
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
            description,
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
    return { id, spaceId: id };
  }

  function requireSpace(ctx: Context, actorId: string) {
    const space = ctx.spaces.find((candidate) => candidate.id === actorId);
    if (!space || !ctx.roles.has(space.id)) throw actionNotFound("That Space is unavailable.");
    if (!ctx.manages(space))
      throw actionRefused(
        space.home
          ? "Only a Cloud owner can change Home."
          : "Only whoever made this Space, or a Cloud owner, can change it.",
      );
    return space;
  }

  /** The bytes behind a picture's address, for whoever can see the Space, with the hash the address carries. */
  async function readSpaceAvatar(ctx: Context, raw: Record<string, unknown>) {
    const spaceId = String(raw.spaceId ?? "");
    const missing = () => actionNotFound("That picture is unavailable.");
    if (!ctx.roles.has(spaceId)) throw missing();
    const [found] = (await db.run([
      {
        sql: `select json_build_object('image', avatar,
                'version', left(encode(sha256(convert_to(avatar, 'UTF8')), 'hex'), 32))::text as data
              from space where id = $1 and avatar like 'data:%'`,
        params: [spaceId],
      },
    ])) as [{ image: string; version: string } | null];
    if (!found) throw missing();
    return found;
  }

  async function updateSpace(ctx: Context, given: Record<string, unknown>) {
    // The address of the picture it already has, sent back with an edit, leaves the picture as it is.
    const { avatarUrl, ...others } = given;
    const raw = typeof avatarUrl === "string" && avatarUrl.startsWith(STUDIO_AVATAR_PATH) ? others : given;
    const input = cloudActionSchemas["cloud.space.update"].parse(raw);
    const space = requireSpace(ctx, input.actorId);
    const handle =
      input.handle && !space.home
        ? await uniqueSpaceHandle(ctx, slug(input.handle.replace(/^@/, ""), "space"), space.id)
        : space.handle;
    await db.run([
      {
        // The photo is kept when the request leaves it out, so a change of one thing sends only that.
        sql: `update space set name = $2, handle = $3, description = coalesce($4, description),
              avatar = case when $8::boolean then $5 else avatar end,
              links = coalesce($6::jsonb, links), archived = coalesce($7::boolean, archived), updated_at = now()
              where id = $1`,
        params: [
          space.id,
          space.home ? space.name : sanitizeExternalText(input.name).trim() || space.name,
          handle,
          input.description !== undefined ? sanitizeExternalText(input.description, { multiline: true }) : null,
          input.avatarUrl ?? null,
          input.links ? JSON.stringify(input.links) : null,
          space.home ? null : (input.archived ?? null),
          "avatarUrl" in raw,
        ],
      },
    ]);
    return { id: space.id, spaceId: space.id };
  }

  /** What the workspace itself makes someone in every Space, and why. */
  const givenEverywhere = (ctx: Context, id: string): { role: Role; from: "owner" | "everywhere" } | null =>
    ctx.owners.has(id)
      ? { role: "editor", from: "owner" }
      : ctx.everywhere.editors.has(id)
        ? { role: "editor", from: "everywhere" }
        : ctx.everywhere.viewers.has(id)
          ? { role: "viewer", from: "everywhere" }
          : null;

  /**
   * One row per person or agent a Space has, in the shape the screens' sharing
   * list reads. Someone there as its maker, as a workspace owner, or because
   * they are in every Space, is marked as inherited from that: it is not
   * changed per Space.
   */
  function relationships(ctx: Context, only?: string) {
    return ctx.spaces
      .filter((space) => ctx.members.has(space.id) && (!only || space.id === only))
      .flatMap((space) => {
        const held = ctx.members.get(space.id)!;
        const row = (personId: string, role: "collaborator" | "viewer", inheritedFrom: string[] = []) => ({
          personId,
          spaceId: space.id,
          role,
          resourceAccess: true,
          cloudAccess: true,
          channelAccess: false,
          membership: "current" as const,
          inheritedFrom,
        });
        const listed = (id: string): Role | null =>
          held.editors.has(id) ? "editor" : held.viewers.has(id) ? "viewer" : null;
        return [...ctx.actors.values()]
          .filter((actor) => actor.kind !== "space")
          .flatMap((actor) => {
            if (!space.home && actor.id === space.created_by) return [row(actor.id, "collaborator", ["maker"])];
            const auto = givenEverywhere(ctx, actor.id);
            const own = listed(actor.id);
            // What the workspace gives stands unless the Space's own list gives more.
            if (auto && (auto.role === "editor" || own !== "editor"))
              return [row(actor.id, auto.role === "editor" ? "collaborator" : "viewer", [auto.from])];
            return own ? [row(actor.id, own === "editor" ? "collaborator" : "viewer")] : [];
          });
      });
  }

  /** Who a Space is shared with, and everyone it could be: the workspace's people and agents. */
  function readAccess(ctx: Context, raw: Record<string, unknown>) {
    const space = ctx.spaces.find((candidate) => candidate.id === raw.actorId);
    if (!space || !ctx.roles.has(space.id)) throw actionNotFound("That Space is unavailable.");
    return {
      graph: {
        people: contacts(ctx),
        spaces: [{ id: space.id, name: space.name, actorId: space.id, handle: space.handle, archived: space.archived }],
        relationships: relationships(ctx, space.id),
      },
    };
  }

  const personOrAgent = (ctx: Context, id: unknown) => {
    const actor = ctx.actors.get(String(id ?? ""));
    if (!actor || (actor.kind !== "person" && actor.kind !== "agent"))
      throw actionNotFound("That person or agent isn't in this Zo Cloud.");
    return actor;
  };
  const wantedRole = (role: unknown): Role | null =>
    role === "collaborator" || role === "editor" ? "editor" : role === "viewer" ? "viewer" : null;

  async function place(spaceId: string, actor: CloudActor, want: Role | null) {
    if (isExternalAgentId(actor.id)) return setExternalAccess(actor.id, spaceId, want);
    await db.run([
      {
        sql: want
          ? `insert into space_access (space_id, actor_id, role) values ($1, $2, $3)
           on conflict (space_id, actor_id) do update set role = excluded.role`
          : `delete from space_access where space_id = $1 and actor_id = $2`,
        params: want ? [spaceId, actor.id, want] : [spaceId, actor.id],
      },
    ]);
    if (want) await letCall(actor);
  }

  /**
   * An agent given a place in the feed is also let call this server, when the
   * install names the group for that, so it can read and post by itself. It
   * keeps that when it later leaves a Space: with no Space it sees nothing.
   */
  async function letCall(actor: CloudActor) {
    const groupId = config.agentsGroupId;
    if (actor.kind !== "agent" || !groups || !groupId) return;
    try {
      if ((await directory.groupMembers(groupId)).has(actor.id)) return;
      await groups.add(groupId, { type: "agent", id: actor.id });
      directory.forgetGroup(groupId);
    } catch (error) {
      console.error("agent not let call the server", error instanceof Error ? error.message : error);
    }
  }

  async function setExternalAccess(agentId: string, spaceId: string, want: Role | null) {
    if (want)
      await db.run([
        {
          sql: `insert into external_agent_access (agent_id, space_id, role, updated_at)
                values ($1, $2, $3, now())
                on conflict (agent_id, space_id) do update set role = excluded.role, updated_at = now()`,
          params: [agentId, spaceId, want],
        },
      ]);
    else
      await db.run([
        {
          sql: `delete from external_agent_access where agent_id = $1 and space_id = $2`,
          params: [agentId, spaceId],
        },
      ]);
  }

  /** Makes someone a Viewer or an Editor of a Space, or neither, in the workspace database. */
  async function setAccess(ctx: Context, raw: Record<string, unknown>, revoke: boolean) {
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const space = requireSpace(ctx, String(payload.rootSpaceId ?? payload.spaceId ?? ""));
    const actor = personOrAgent(ctx, payload.personId ?? payload.actorId);
    if (!space.home && actor.id === space.created_by)
      throw actionRefused(`${actor.name} made this Space and always has edit access.`);
    if (ctx.owners.has(actor.id)) throw actionRefused(`${actor.name} is a Cloud owner and edits every Space.`);
    const want = revoke ? null : wantedRole(payload.role);
    if (!revoke && !want) throw actionRefused("Choose Viewer or Editor.");
    const done = { personId: actor.id, spaceId: space.id, role: want };
    const had = ctx.roleOf(space.id, actor.id);
    await place(space.id, actor, want);
    // Someone given their first place in a Space is told. A change of role, or leaving, is not news to them.
    if (want && !had && actor.kind === "person") {
      ctx.members.get(space.id)![want === "editor" ? "editors" : "viewers"].add(actor.id);
      await notify(ctx, { actorId: ctx.caller.id, spaceId: space.id, postId: null }, { "space.added": [actor.id] });
    }
    return done;
  }

  /**
   * Makes someone a Viewer or an Editor of every Space, now and later, or
   * takes that back. Owners decide it: it is the nearest thing to being one.
   */
  async function setEverywhere(ctx: Context, raw: Record<string, unknown>) {
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can add someone to every Space.");
    const actor = personOrAgent(ctx, payload.actorId ?? payload.personId);
    if (ctx.owners.has(actor.id))
      throw actionRefused(`${actor.name} is a Cloud owner and already edits every Space.`);
    const want = wantedRole(payload.role);
    if (payload.role != null && !want) throw actionRefused("Choose Viewer, Editor or neither.");
    const done = { actorId: actor.id, everywhere: want };
    await place("*", actor, want);
    return done;
  }

  /**
   * What one person or agent is in each Space the caller can see, and whether
   * they are in every Space: the other way round from a Space's own list, for
   * placing someone who has just joined the workspace.
   */
  function readActorAccess(ctx: Context, raw: Record<string, unknown>) {
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const actor = personOrAgent(ctx, payload.actorId ?? payload.personId);
    const owner = ctx.owners.has(actor.id);
    return {
      actorId: actor.id,
      owner,
      everywhere: ctx.everywhere.editors.has(actor.id)
        ? ("editor" as const)
        : ctx.everywhere.viewers.has(actor.id)
          ? ("viewer" as const)
          : null,
      mayChangeEverywhere: ctx.isOwner && !owner,
      spaces: ctx.spaces
        .filter((space) => ctx.members.has(space.id) && !space.archived)
        .map((space) => {
          const held = ctx.members.get(space.id)!;
          const maker = !space.home && space.created_by === actor.id;
          return {
            spaceId: space.id,
            name: space.name,
            role: ctx.roleOf(space.id, actor.id),
            listed: held.editors.has(actor.id)
              ? ("editor" as const)
              : held.viewers.has(actor.id)
                ? ("viewer" as const)
                : null,
            maker,
            mayChange: ctx.manages(space) && !owner && !maker,
          };
        }),
    };
  }

  async function deleteSpace(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.space.delete"].parse(raw);
    const space = requireSpace(ctx, input.actorId);
    if (space.home) throw actionRefused("Home can't be deleted: it's the Space every Zo Cloud starts with.");
    const [counts] = (await db.run([
      {
        sql: `with gone as (delete from space where id = $1 returning id),
              posts as (select count(*) as n from post where space_id = $1)
              select json_build_object('posts', (select n from posts), 'deleted', (select count(*) from gone))::text as data`,
        params: [space.id],
      },
      { sql: "delete from space_access where space_id = $1", params: [space.id] },
      { sql: "delete from external_agent_access where space_id = $1", params: [space.id] },
      { sql: "delete from space_access_import where space_id = $1", params: [space.id] },
    ])) as [{ posts: number }];
    forgetReferences();
    await sweepFiles();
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

  /**
   * Topics are shared: everyone in the workspace sees the same list and anyone
   * can change it. A Topic is a name and a set of the workspace's tags, each
   * given by its name, its word or Zo's id. Its feed is every Post carrying
   * any of them, in the Spaces the reader can see.
   */
  async function saveTopic(ctx: Context, raw: Record<string, unknown>) {
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : "";
    const wanted = [
      ...new Set(
        (Array.isArray(raw.tags) ? raw.tags : [])
          .filter((tag): tag is string => typeof tag === "string")
          .map((tag) => tag.trim().replace(/^#/, ""))
          .filter(Boolean),
      ),
    ].slice(0, 20);
    if (!name) throw actionRefused("Give the Topic a name.");
    if (!wanted.length) throw actionRefused("Add at least one tag to the Topic.", "Choose from the Cloud's tags.");
    const id = typeof raw.topicId === "string" && raw.topicId ? raw.topicId : `top_${crypto.randomUUID().slice(0, 12)}`;
    // A tag the Topic already holds stays, even one Zo no longer has.
    const [held] = (await db.run([
      {
        sql: `select json_build_object('tags', tags, 'tag_names', tag_names)::text as data from topic where id = $1`,
        params: [id],
      },
    ])) as [Pick<TopicRow, "tags" | "tag_names"> | null];
    const heldNames = new Map((held?.tags ?? []).map((tag, index) => [tag, held?.tag_names[index] ?? tag]));
    const { vocabulary, read } = await tagsKnowing(wanted.filter((tag) => !heldNames.has(tag)));
    const chosen = new Map<string, string>();
    for (const tag of wanted) {
      const known = findTag(vocabulary, tag);
      if (known) chosen.set(known.id, known.name);
      else if (heldNames.has(tag)) chosen.set(tag, heldNames.get(tag)!);
      else
        throw read
          ? actionRefused(
              `This Zo Cloud has no tag called “${tag}”.`,
              "A Topic is made of the Cloud's tags. A new tag is made in Zo, by tagging something with it.",
            )
          : actionRefused("Zo didn't list the Cloud's tags. Try again.");
    }
    try {
      const [saved] = (await db.run([
        {
          sql: `insert into topic (id, name, tags, tag_names, created_by) values ($1, $2, $3::text[], $4::text[], $5)
                on conflict (id) do update set name = excluded.name, tags = excluded.tags, tag_names = excluded.tag_names
                returning json_build_object('id', id, 'name', name, 'tags', tags, 'tag_names', tag_names)::text as data`,
          params: [id, name, [...chosen.keys()], [...chosen.values()], ctx.caller.id],
        },
      ])) as [TopicRow];
      return toTopic(vocabulary, saved);
    } catch (error) {
      if (error instanceof SqlError && error.sqlstate === "23505")
        throw actionRefused("There is already a Topic with that name.");
      throw error;
    }
  }

  /**
   * The workspace's tags: Zo's own, the most used in Posts first, each with
   * how many Posts carry it. This is what a `#` looks up while someone writes
   * and what a Topic is made from. A tag's name is not private, so everyone
   * is offered the same list, and the count takes in Posts the caller cannot
   * see; a Topic still shows them only the Posts they can.
   */
  async function listTags(raw: Record<string, unknown>) {
    const { vocabulary, read } = await readTags();
    if (!read) throw actionRefused("Zo didn't list the Cloud's tags. Try again.");
    const [used] = (await db.run([
      {
        sql: `select coalesce(json_agg(json_build_object('tag', used.tag, 'posts', used.posts)), '[]')::text as data
              from (select tag, count(*) as posts from post p, unnest(p.tags) as tag group by tag) used`,
        params: [],
      },
    ])) as [{ tag: string; posts: number }[]];
    const posts = new Map(used.map((one) => [one.tag, Number(one.posts)]));
    const query = typeof raw.query === "string" ? raw.query.trim().replace(/^#/, "").toLowerCase() : "";
    const limit = typeof raw.limit === "number" && raw.limit > 0 ? Math.min(Math.floor(raw.limit), 1000) : 1000;
    return {
      tags: vocabulary.tags
        .filter((tag) => !query || tag.name.toLowerCase().includes(query) || tag.token.includes(query))
        .map((tag) => ({ id: tag.id, name: tag.name, token: tag.token, posts: posts.get(tag.id) ?? 0 }))
        .sort((a, b) => b.posts - a.posts || a.name.localeCompare(b.name))
        .slice(0, limit),
    };
  }

  async function deleteTopic(ctx: Context, raw: Record<string, unknown>) {
    await db.run([{ sql: `delete from topic where id = $1`, params: [String(raw.topicId ?? "")] }]);
    return { deleted: true };
  }

  /**
   * Where a new Post goes before it is sent: the Space the person chose, else
   * the first Space the text tags (`@design`), else Home, or their first Space
   * when they do not post in Home. Nobody is ever "unseen" here.
   */
  function placePost(ctx: Context, raw: Record<string, unknown>) {
    const input = cloudActionSchemas["cloud.post.place"].parse(raw);
    if (input.destinationId) {
      if (!ctx.writable.includes(input.destinationId)) throw actionRefused("Choose a Space you can post to.");
      return { destinationId: input.destinationId, unseen: [] };
    }
    const tagged = new Set([...input.text.matchAll(MENTION)].map((match) => match[1]!.toLowerCase()));
    const space = ctx.spaces.find((row) => tagged.has(row.handle.toLowerCase()) && ctx.writable.includes(row.id));
    const destinationId = space?.id ?? ctx.defaultSpaceId;
    if (!destinationId) throw actionRefused(NO_SPACE);
    return { destinationId, unseen: [] };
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
    if (!person) throw new ActionInputError({ code: "not_found", message: "That Contact isn't in this Zo Cloud." });
    return { person: { ...person, identifiers: [] } };
  }

  /** Reads the screens make that have nothing behind them yet answer empty, so the app stays calm. */
  const EMPTY: Record<string, (ctx: Context) => unknown> = {
    "cloud.feed.update": () => ({ updated: true }),
    // No guessing a Space from the words yet: a Post goes to Home unless the person picks or tags one.
    "cloud.post.suggest_space": (ctx) => ({
      destinationId: ctx.defaultSpaceId ?? ctx.home.id,
      suggested: false,
      reason: null,
    }),
    "cloud.notification.custom.list": () => ({ notifications: [], conversations: [] }),
    "cloud.image.list": () => ({ images: [] }),
    "cloud.space.people": (ctx) => ({
      people: [...ctx.actors.values()].filter((actor) => actor.kind === "person" && actor.id !== ctx.caller.id),
      spaces: [],
      studio: null,
    }),
    "chat.list": () => ({ chats: [] }),
    "cloud.search": () => ({ results: [] }),
    "cloud.draft.read": () => ({ draft: null, revision: 0 }),
    "cloud.draft.save": () => ({ revision: 0 }),
    // Drafts stay on the device they were written on, so a draft's files have nowhere to be sent.
    "cloud.draft.file.prepare": () => ({ exists: true, url: "", requiredHeaders: {} }),
  };

  // Keep only digests. Rebuild the caller's access and directory on every read.
  // The revision comes from the same SQL snapshot as the grants, before loading
  // the page, so a concurrent write cannot stamp an old page with a new revision.
  async function readPage(
    caller: Caller,
    action: "cloud.state.read" | "cloud.post.thread.read",
    raw: Record<string, unknown>,
    knownDigest: unknown,
  ) {
    const state = action === "cloud.state.read";
    const scopeId = state && typeof raw.scopeId === "string" ? raw.scopeId : undefined;
    const ctx = await context(caller, state && !raw.scopeId, scopeId);
    await settleTurns(ctx);
    const input = { ...raw, studioId: config.workspaceId };
    const key = digestOf([
      action,
      input,
      ctx.revision,
      // Expiration changes this list even without a write. Other Spaces' typing
      // pulses never invalidate this page or an open thread.
      ctx.typing,
      ctx.caller.kind,
      ctx.caller.id,
      ctx.isOwner,
      ctx.dir.workspaceName,
      [...ctx.roles],
      [...ctx.actors.values()],
      [...ctx.unseen.values()],
      ctx.tags.tags,
      ctx.isOwner &&
        ctx.relays?.heartbeats.map(([id, at, host, settings, hourly]) => [
          id,
          recentHeartbeat(at, hourly) ? "online" : at,
          host,
          settings,
        ]),
    ]);
    const last = pageDigests.get(key);
    if (ctx.revision && last && last.digest === knownDigest && last.expires > Date.now())
      return { digest: last.digest };
    const data = action === "cloud.state.read" ? await readState(ctx, input) : await readThread(ctx, input, false);
    const digest = digestOf(data);
    if (ctx.revision) {
      if (pageDigests.size >= 256) pageDigests.delete(pageDigests.keys().next().value!);
      pageDigests.set(key, { digest, expires: Date.now() + PAGE_DIGEST_TTL_MS });
    }
    return { data, digest };
  }

  async function handle(caller: Caller, actionId: string, raw: Record<string, unknown> = {}): Promise<unknown> {
    const action = actionId.replace(/^studio\./, "cloud.");
    const input = { ...raw, studioId: config.workspaceId };
    const scopeId = action === "cloud.state.read" && typeof raw.scopeId === "string" ? raw.scopeId : undefined;
    const ctx = await context(caller, false, scopeId);
    // A read is when finished agent answers are collected, so the reader sees them in this same answer.
    if (/^cloud\.(bootstrap|state\.read|post\.read|post\.thread\.read)$/.test(action)) await settleTurns(ctx);
    switch (action) {
      case "guide":
      case "cloud.guide":
        return guide(ctx);
      case "cloud.bootstrap":
        return readState(ctx, { studioId: config.workspaceId, mode: "latest" });
      case "cloud.typing.set": {
        const { spaceId } = cloudActionSchemas["cloud.typing.set"].parse(input);
        if (caller.kind !== "person" || !ctx.writable.includes(spaceId))
          throw actionRefused("Choose a writable Space.");
        await presence.run([
          { sql: `delete from chat_presence where expires_at <= now()` },
          {
            sql: `insert into chat_presence(person_id, space_id, expires_at) values ($1,$2,now() + interval '6 seconds')
                  on conflict (person_id) do update set space_id=excluded.space_id, expires_at=excluded.expires_at`,
            params: [caller.id, spaceId],
          },
        ]);
        return { ok: true };
      }
      case "cloud.state.read":
        return readState(ctx, input);
      case "cloud.post.read":
        return readThread(ctx, input, true);
      case "cloud.post.thread.read":
        return readThread(ctx, input, false);
      case "person.list":
        // People only: the Contacts screen lists the workspace's agents from the feed state's own list.
        return { graph: { people: contacts(ctx, false), spaces: [], relationships: relationships(ctx) } };
      case "cloud.space.access.read":
        return readAccess(ctx, input);
      case "person.access.set":
        return setAccess(ctx, input, false);
      case "person.access.revoke":
        return setAccess(ctx, input, true);
      case "cloud.space.access.set": {
        // The same change under a plainer name, for agents: a role, or null to take someone out.
        const asked = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as { role?: unknown };
        return setAccess(ctx, input, asked.role == null);
      }
      case "person.read":
        return readContact(ctx, input);
      case "cloud.access.read":
        return readActorAccess(ctx, input);
      case "cloud.access.everywhere.set":
        return setEverywhere(ctx, input);
      case "artifact.upload.prepare":
        return prepareUpload(ctx, raw);
      case "artifact.upload.complete":
        return completeUpload(ctx, raw);
      case "cloud.upload.target":
        return uploadTarget(ctx, raw);
      case "cloud.space.avatar.read":
        return readSpaceAvatar(ctx, raw);
      case "cloud.artifact.read":
        return readFile(ctx, raw);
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
      case "cloud.agent.list":
        return askableAgents(ctx, raw);
      case "cloud.tag.list":
        return listTags(raw);
      case "cloud.notification.read":
        return readNotifications(ctx, input);
      case "cloud.notification.settings.update":
        return updateNotificationSettings(ctx, input);
      case "cloud.push.register":
        return registerPushTarget(ctx, input);
      case "cloud.push.unregister":
        return unregisterPushTarget(ctx, input);
      case "cloud.push.test":
        return testPushTarget(ctx, input);
      case "cloud.seen.update":
        return updateSeenCursor(ctx, input);
      case "cloud.widget.read":
        return readWidgets(ctx, input);
      case "cloud.widget.mutate":
        return mutateWidget(ctx, input);
      case "cloud.widget.respond":
        return respondToWidget(ctx, input);
      case "cloud.widget.update":
        return updateWidget(ctx, input);
      case "cloud.widget.list":
        return listWidgets(ctx, input);
      case "cloud.local_agent.list":
        return listLocalAgents(ctx);
      case "cloud.local_agent.create":
      case "cloud.local_agent.create_scoped":
        return createLocalAgent(ctx, raw, action === "cloud.local_agent.create_scoped");
      case "cloud.local_agent.update":
        return updateLocalAgent(ctx, raw);
      case "cloud.local_agent.rotate_token":
        return rotateLocalAgentToken(ctx, raw);
      case "cloud.local_agent.delete":
        return deleteLocalAgent(ctx, raw);
      case "cloud.channel.list":
        return listChannels(ctx);
      case "cloud.channel.create":
        return createChannel(ctx, raw);
      case "cloud.channel.update":
        return updateChannel(ctx, raw);
      case "cloud.channel.rotate_token":
        return rotateChannelToken(ctx, raw);
      case "cloud.channel.delete":
        return deleteChannel(ctx, raw);
      case "cloud.channel.chat.bind":
        return bindChannelChat(ctx, raw);
      case "cloud.channel.contact.upsert":
        return upsertChannelContactAction(ctx, raw);
      case "cloud.channel.contact.link":
        return linkChannelContact(ctx, raw);
      case "cloud.channel.notify":
        return notifyChannelChat(ctx, raw);
      case "cloud.channel.notification.list":
        return listChannelNotifications(ctx, raw);
      case "cloud.channel.notification.upsert":
        return upsertChannelNotification(ctx, raw);
      case "cloud.channel.notification.toggle":
        return toggleChannelNotification(ctx, raw);
      case "cloud.channel.notification.delete":
        return deleteChannelNotification(ctx, raw);
      case "cloud.space.site.publish":
        return publishSpaceSite(ctx, raw);
      default: {
        const empty = EMPTY[action];
        if (empty) return empty(ctx);
        throw unavailable("That");
      }
    }
  }

  const VALID_RUNTIMES = new Set<ExternalAgentRuntime>(["gemini", "claude", "codex", "muse", "custom"]);
  const summaryOfExternal = (ctx: Context, row: ExternalAgentRow): ExternalAgentSummary => ({
    id: row.id,
    name: row.display_name,
    handle: ctx.actors.get(row.id)?.handle ?? slug(row.display_name, row.runtime),
    description: row.description,
    runtime: row.runtime,
    model: row.model,
    avatarUrl: row.avatar ?? RUNTIME_AVATARS[row.runtime],
    machineName: row.machine_name,
    cwd: row.cwd,
    accessMode: row.access_mode,
    paused: row.paused,
    connectedNow: isOnlineExternal(row),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  });

  function listLocalAgents(ctx: Context) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can manage connected agents.");
    const origin = config.publicOrigin ?? null;
    return {
      agents: ctx.externalAgents.map((row) => summaryOfExternal(ctx, row)),
      spaces: ctx.spaces.filter((space) => !space.archived).map(({ id, name }) => ({ id, name })),
      endpoint: origin,
      mcpUrl: origin ? `${origin}/mcp` : null,
    };
  }

  async function createLocalAgent(ctx: Context, raw: Record<string, unknown>, scoped: boolean) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can add connected agents.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const name = typeof payload.name === "string" ? payload.name.trim().slice(0, 80) : "";
    if (!name) throw actionRefused("Give the agent a name.");
    const runtimeRaw = typeof payload.runtime === "string" ? payload.runtime.trim().toLowerCase() : "custom";
    const runtime: ExternalAgentRuntime = VALID_RUNTIMES.has(runtimeRaw as ExternalAgentRuntime)
      ? (runtimeRaw as ExternalAgentRuntime)
      : "custom";
    const description = typeof payload.description === "string" ? payload.description.trim().slice(0, 400) : "";
    const model = typeof payload.model === "string" && payload.model.trim() ? payload.model.trim().slice(0, 120) : null;
    const machineName =
      typeof payload.machineName === "string" && payload.machineName.trim()
        ? payload.machineName.trim().slice(0, 120)
        : null;
    const cwd = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd.trim().slice(0, 500) : null;
    const accessMode: ExternalAgentAccessMode = payload.accessMode === "contained" ? "contained" : "full";
    const avatar =
      typeof payload.avatar === "string" && payload.avatar.trim()
        ? payload.avatar.trim().slice(0, 2000)
        : RUNTIME_AVATARS[runtime];
    let spaceIds: string[] = [];
    let role: Role = "editor";
    if (scoped) {
      const selection = cloudActionSchemas["cloud.local_agent.create_scoped"].parse({ ...raw, studioId: config.workspaceId });
      role = selection.role;
      spaceIds = [...new Set(selection.spaceIds)];
      for (const spaceId of spaceIds) {
        if (requireSpace(ctx, spaceId).archived) throw actionRefused("Choose an active Space.");
      }
    } else if (["spaceIds", "spaceId", "spaces", "role"].some((key) => key in raw || key in payload)) {
      throw actionRefused("Use cloud.local_agent.create_scoped for selected Spaces.");
    } else if (payload.everywhereRole !== null) {
      const everywhere = payload.everywhereRole ?? "editor";
      if (everywhere !== "editor" && everywhere !== "viewer") throw actionRefused("Choose Editor or Viewer.");
      role = everywhere;
      spaceIds = ["*"];
    }

    const id = `ext_${crypto.randomUUID()}`;
    const token = generateAgentToken();
    const tokenHash = await sha256Hex(token);
    const statements: Statement[] = [
      {
        sql: `insert into external_agent (id, display_name, description, runtime, model, avatar, machine_name, cwd, access_mode, token_hash, created_by)
              values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        params: [id, name, description, runtime, model, avatar, machineName, cwd, accessMode, tokenHash, ctx.caller.id],
      },
    ];
    if (spaceIds.length)
      statements.push({
        sql: `insert into external_agent_access (agent_id, space_id, role)
              select $1, jsonb_array_elements_text($2::jsonb), $3`,
        params: [id, JSON.stringify(spaceIds), role],
      });
    await db.run(statements);
    const fresh = await context(ctx.caller);
    const created = fresh.externalAgents.find((row) => row.id === id)!;
    const origin = config.publicOrigin ?? null;
    return {
      agent: summaryOfExternal(fresh, created),
      token,
      endpoint: origin,
      mcpUrl: origin ? `${origin}/mcp` : null,
    };
  }

  async function updateLocalAgent(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can update connected agents.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const agentId = typeof payload.agentId === "string" ? payload.agentId : "";
    const existing = ctx.externalAgents.find((row) => row.id === agentId);
    if (!existing) throw actionNotFound("That connected agent was not found.");
    const name =
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name.trim().slice(0, 80)
        : existing.display_name;
    const description =
      typeof payload.description === "string" ? payload.description.trim().slice(0, 400) : existing.description;
    const model =
      payload.model === null
        ? null
        : typeof payload.model === "string"
          ? payload.model.trim().slice(0, 120) || null
          : existing.model;
    const machineName =
      payload.machineName === null
        ? null
        : typeof payload.machineName === "string"
          ? payload.machineName.trim().slice(0, 120) || null
          : existing.machine_name;
    const cwd =
      payload.cwd === null
        ? null
        : typeof payload.cwd === "string"
          ? payload.cwd.trim().slice(0, 500) || null
          : existing.cwd;
    const accessMode: ExternalAgentAccessMode =
      payload.accessMode === "contained" || payload.accessMode === "full" ? payload.accessMode : existing.access_mode;
    const paused = typeof payload.paused === "boolean" ? payload.paused : existing.paused;
    const avatar =
      payload.avatar === null
        ? RUNTIME_AVATARS[existing.runtime]
        : typeof payload.avatar === "string" && payload.avatar.trim()
          ? payload.avatar.trim().slice(0, 2000)
          : existing.avatar;
    await db.run([
      {
        sql: `update external_agent
              set display_name = $2, description = $3, model = $4, machine_name = $5,
                  cwd = $6, access_mode = $7, paused = $8, avatar = $9, updated_at = now()
              where id = $1`,
        params: [agentId, name, description, model, machineName, cwd, accessMode, paused, avatar],
      },
    ]);
    const fresh = await context(ctx.caller);
    const updated = fresh.externalAgents.find((row) => row.id === agentId)!;
    return { agent: summaryOfExternal(fresh, updated) };
  }

  async function rotateLocalAgentToken(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can rotate agent tokens.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const agentId = typeof payload.agentId === "string" ? payload.agentId : "";
    const existing = ctx.externalAgents.find((row) => row.id === agentId);
    if (!existing) throw actionNotFound("That connected agent was not found.");
    const token = generateAgentToken();
    const tokenHash = await sha256Hex(token);
    await db.run([
      { sql: `update external_agent set token_hash = $2, updated_at = now() where id = $1`, params: [agentId, tokenHash] },
    ]);
    const origin = config.publicOrigin ?? null;
    return {
      agent: summaryOfExternal(ctx, existing),
      token,
      endpoint: origin,
      mcpUrl: origin ? `${origin}/mcp` : null,
    };
  }

  async function deleteLocalAgent(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can remove connected agents.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const agentId = typeof payload.agentId === "string" ? payload.agentId : "";
    const existing = ctx.externalAgents.find((row) => row.id === agentId);
    if (!existing) throw actionNotFound("That connected agent was not found.");
    await db.run([
      {
        sql: `update agent_turn set status = 'failed', reason = 'agent_removed', settled_at = now()
              where agent_id = $1 and status = 'running'`,
        params: [agentId],
      },
      { sql: `delete from external_agent where id = $1`, params: [agentId] },
    ]);
    return { deleted: true, agentId };
  }

  /** Resolves an external/local agent bearer token (`zfagent_...`) to its row, or null. */
  async function authenticateExternalAgent(token: string): Promise<ExternalAgentRow | null> {
    if (!token.startsWith("zfagent_") || token.length < 32) return null;
    const tokenHash = await sha256Hex(token);
    const [row] = (await deps.db.run([
      {
        sql: `select json_build_object(
                'id', id, 'display_name', display_name, 'description', description, 'runtime', runtime,
                'model', model, 'avatar', avatar, 'machine_name', machine_name, 'cwd', cwd,
                'access_mode', access_mode, 'paused', paused, 'created_by', created_by,
                'created_at', created_at, 'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data
              from external_agent where token_hash = $1`,
        params: [tokenHash],
      },
    ])) as [ExternalAgentRow | null];
    return row ?? null;
  }

  /**
   * Heartbeats a connected agent and returns (optionally claiming) its oldest pending pull turn per thread.
   * Uses `deps.db` for heartbeat writes so idle polls do not bump the feed's `change_mark`.
   */
  async function pollExternalAgent(
    agentId: string,
    report: {
      machineName?: string | null;
      model?: string | null;
      cwd?: string | null;
      claim?: boolean;
      hourly?: boolean;
    } = {},
  ): Promise<{ agent: ExternalAgentRow; turns: PullTurn[] } | null> {
    const machine =
      typeof report.machineName === "string" && report.machineName.trim()
        ? report.machineName.trim().slice(0, 120)
        : null;
    const model =
      typeof report.model === "string" && report.model.trim() ? report.model.trim().slice(0, 120) : null;
    const cwd = typeof report.cwd === "string" && report.cwd.trim() ? report.cwd.trim().slice(0, 500) : null;
    // Zo executes both statements in one transaction. The heartbeat locks
    // this agent until its claim commits, so concurrent runners take turns.
    const [agent, turns] = (await deps.db.run([
      {
        sql: `update external_agent
              set last_seen_at = now(), hourly = $5,
                  machine_name = coalesce(machine_name, $2),
                  model = coalesce(model, $3),
                  cwd = coalesce(cwd, $4)
              where id = $1
              returning json_build_object(
                'id', id, 'display_name', display_name, 'description', description, 'runtime', runtime,
                'model', model, 'avatar', avatar, 'machine_name', machine_name, 'cwd', cwd,
                'access_mode', access_mode, 'paused', paused, 'created_by', created_by,
                'created_at', created_at, 'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data`,
        params: [agentId, machine, model, cwd, report.hourly === true],
      },
      {
        sql: `with oldest as (
                select distinct on (t.root_id) t.id, t.claimed_at from agent_turn t
                join post p on p.id = t.post_id join space s on s.id = p.space_id
                where t.agent_id = $1 and t.status = 'running' and t.delivery = 'pull'
                  and (t.channel_id is null or t.prompt_text is not null)
                  and not s.archived and (s.created_by = $1 and not s.home or exists (
                    select 1 from external_agent_access a
                    where a.agent_id = $1 and a.space_id in ('*', s.id) and a.role = 'editor'))
                order by t.root_id, t.created_at, t.id
              ), available as (
                select o.id, o.claimed_at, a.machine_name from oldest o join external_agent a on a.id = $1
                where not a.paused and (o.claimed_at is null or o.claimed_at < now() - ($2 || ' seconds')::interval)
              ), claimed as (
                update agent_turn t set claimed_at = now(), claimed_by = coalesce($4, a.machine_name, $1)
                from available a where $3::boolean and t.id = a.id and t.status = 'running'
                  and t.claimed_at is not distinct from a.claimed_at
                returning t.id
              )
              select coalesce(json_agg(row_data order by created_at, id), '[]')::text as data
              from (
                select t.id, t.created_at,
                  json_build_object(
                    'turnId', t.id,
                    'postId', t.post_id,
                    'rootId', t.root_id,
                    'spaceId', p.space_id,
                    'spaceName', s.name,
                    'askedBy', t.asked_by,
                    'directPost', coalesce(p.author_kind = 'person' and p.author_id = t.asked_by
                      and p.via->>'kind' = 'web' and t.channel_id is null and not t.guest_mode
                      and t.bound_space_id is null and not t.used_fallback, false),
                    'prompt', coalesce(t.prompt_text, p.text),
                    'createdAt', t.created_at,
                    'guestMode', coalesce(t.guest_mode, false),
                    'boundSpaceId', t.bound_space_id,
                    'channelId', t.channel_id,
                    'channelKind', ch.kind,
                    'channelChatTitle', cc.title,
                    'inboundAttachments', coalesce(t.inbound_attachments, '[]'::jsonb),
                    'isFollowUp', exists(
                      select 1 from agent_turn prev
                      where prev.root_id = t.root_id and prev.agent_id = t.agent_id
                        and prev.id <> t.id and prev.status = 'answered'
                    )
                  ) as row_data
                from agent_turn t
                join post p on p.id = t.post_id
                join space s on s.id = p.space_id
                left join channel ch on ch.id = t.channel_id
                left join channel_chat cc on cc.id = t.channel_chat_id
                where t.id in (select id from claimed union all select id from available where not $3::boolean)
              ) picked`,
        params: [agentId, String(EXTERNAL_TURN_LEASE_SECONDS), report.claim !== false, machine],
      },
    ])) as [ExternalAgentRow | null, PullTurn[]];
    if (!agent) return null;
    return { agent, turns };
  }

  /** Settles a pull-delivered turn: posts the agent's reply into the thread (or marks failed / fails over). */
  async function completeExternalAgentTurn(
    agentId: string,
    input: {
      turnId: string;
      status: "answered" | "failed";
      text?: string;
      reason?: string;
      recap?: string;
      attachments?: ChannelAttachment[];
    },
  ): Promise<{ ok: boolean; postId: string | null }> {
    const turnId = typeof input.turnId === "string" ? input.turnId : "";
    if (!turnId) throw actionRefused("Missing turnId.");
    const caller: Caller = { kind: "agent", id: agentId, via: { kind: "agent", label: null } };
    const ctx = await context(caller);
    // A failure can hand the prompt to another agent. Authorize it just like a reply.
    const [turn] = (await db.run([
      {
        sql: `select row_to_json(t)::text as data from
            (select id, agent_id, channel_id, channel_chat_id, guest_mode, reply_to_external_id
             from agent_turn where id = $1 and agent_id = $2 and delivery = 'pull' and status = 'running'
               and (channel_id is null or prompt_text is not null)
               and post_id in (select id from post where space_id = any($3::text[]))) t`,
        params: [turnId, agentId, ctx.writable],
      },
    ])) as [ReplyTurn | null];
    if (!turn) return { ok: false, postId: null };
    if (input.status === "failed") {
      const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "failed";
      const fellBack = await tryChannelFallback(turnId, reason);
      if (fellBack) return { ok: true, postId: null };
      await db.run([
        {
          sql: `update agent_turn set status = 'failed', reason = $3, settled_at = now()
                where id = $1 and agent_id = $2 and status = 'running' and delivery = 'pull'`,
          params: [turnId, agentId, reason.slice(0, 200)],
        },
      ]);
      return { ok: true, postId: null };
    }
    return finishReply(
      ctx,
      turn,
      turnId,
      typeof input.text === "string" ? input.text.trim().slice(0, 20_000) : "",
      "pull",
      Array.isArray(input.attachments) ? input.attachments.slice(0, 6) : [],
      typeof input.recap === "string" ? input.recap.trim().slice(0, 600) || null : null,
    );
  }

  // -------------------------------------------------------------------------
  // Channels (iMessage, WhatsApp, Slack), Contacts, Guest Containment & Sites
  // -------------------------------------------------------------------------

  function feedChannels(ctx: Context) {
    // Chats and notifications require a channel. Imported contacts can outlive one.
    if (ctx.relays && !ctx.relays.heartbeats.length && (!ctx.isOwner || !ctx.relays.hasContacts))
      return { channels: [], chats: [], contacts: [], notifications: [] };
    return readChannelSnapshot(ctx).catch(() => null);
  }

  async function readChannelSnapshot(ctx: Context): Promise<{
    channels: ChannelSummary[];
    chats: ChannelChatSummary[];
    contacts: ChannelContactSummary[];
    notifications: ChannelNotificationSummary[];
  }> {
    const [raw] = (await deps.db.run([
      {
        sql: `select json_build_object(
                'channels', (select coalesce(json_agg(json_build_object(
                  'id', id, 'kind', kind, 'name', name, 'trigger_tag', trigger_tag,
                  'agent_id', agent_id, 'fallback_agent_id', fallback_agent_id,
                  'dm_without_tag', dm_without_tag, 'paused', paused, 'host_name', host_name,
                  'config', config, 'created_by', created_by, 'created_at', created_at,
                  'updated_at', updated_at, 'last_seen_at', last_seen_at, 'hourly', hourly
                ) order by created_at, id), '[]') from channel),
                'chats', (select coalesce(json_agg(json_build_object(
                  'id', id, 'channel_id', channel_id, 'external_chat_id', external_chat_id,
                  'title', title, 'is_group', is_group, 'space_id', space_id,
                  'has_guests', has_guests, 'participants', participants,
                  'notify_enabled', notify_enabled, 'last_message_at', last_message_at,
                  'created_at', created_at, 'updated_at', updated_at
                ) order by coalesce(last_message_at, created_at) desc, id), '[]') from channel_chat
                  where $1::boolean or id in (select chat_id from channel_notification)),
                'contacts', (select coalesce(json_agg(json_build_object(
                  'id', id, 'channel_kind', channel_kind, 'handle', handle,
                  'display_name', display_name, 'first_name', first_name, 'last_name', last_name,
                  'phone', phone, 'email', email, 'avatar_url', avatar_url,
                  'linked_person_id', linked_person_id, 'metadata', metadata,
                  'created_at', created_at, 'updated_at', updated_at
                ) order by lower(display_name), id), '[]') from channel_contact
                  where $1::boolean and lower(handle) not in ('me', '__owner__')),
                'notifications', (select coalesce(json_agg(json_build_object(
                  'id', id, 'channel_id', channel_id, 'chat_id', chat_id, 'space_id', space_id,
                  'tag', tag, 'title', title, 'schedule_label', schedule_label, 'description', description,
                  'enabled', enabled, 'source_kind', source_kind, 'source_id', source_id,
                  'last_sent_at', last_sent_at, 'created_at', created_at, 'updated_at', updated_at
                ) order by created_at, id), '[]') from channel_notification)
              )::text as data`,
        params: [ctx.isOwner],
      },
    ])) as [
      {
        channels: ChannelRow[];
        chats: ChannelChatRow[];
        contacts: ChannelContactRow[];
        notifications: ChannelNotificationRow[];
      },
    ];

    const agentName = (id: string | null): string | null => {
      if (!id) return null;
      return (
        ctx.actors.get(id)?.name ??
        ctx.externalAgents.find((a) => a.id === id)?.display_name ??
        ctx.dir.agents.find((a) => a.id === id)?.name ??
        id
      );
    };
    const personName = (id: string | null): string | null => {
      if (!id) return null;
      return ctx.dir.people.find((p) => p.id === id)?.name ?? ctx.actors.get(id)?.name ?? null;
    };

    const contactById = new Map<string, ChannelContactSummary>();
    const contacts: ChannelContactSummary[] = (raw.contacts ?? []).map((c) => {
      const linkedName = personName(c.linked_person_id);
      const displayName =
        linkedName && (c.display_name === c.handle || c.display_name.toLowerCase() === "me")
          ? linkedName
          : c.display_name;
      const summary: ChannelContactSummary = {
        id: c.id,
        channelKind: c.channel_kind,
        handle: c.handle,
        displayName,
        firstName: c.first_name,
        lastName: c.last_name,
        phone: c.phone,
        email: c.email,
        avatarUrl: c.avatar_url,
        linkedPersonId: c.linked_person_id,
        linkedPersonName: linkedName,
      };
      contactById.set(c.id, summary);
      return summary;
    });

    const kindByChannel = new Map<string, ChannelKind>();
    const chatCountByChannel = new Map<string, number>();
    for (const ch of raw.channels ?? []) kindByChannel.set(ch.id, ch.kind);
    for (const chat of raw.chats ?? []) {
      chatCountByChannel.set(chat.channel_id, (chatCountByChannel.get(chat.channel_id) ?? 0) + 1);
    }

    const channels: ChannelSummary[] = (raw.channels ?? []).map((ch) => ({
      id: ch.id,
      kind: ch.kind,
      name: ch.name,
      triggerTag: ch.trigger_tag,
      agentId: ch.agent_id,
      agentName: agentName(ch.agent_id) ?? ch.agent_id,
      fallbackAgentId: ch.fallback_agent_id,
      fallbackAgentName: agentName(ch.fallback_agent_id),
      dmWithoutTag: ch.dm_without_tag,
      paused: ch.paused,
      hostName: ch.host_name,
      connectedNow: isChannelOnline(ch),
      status: channelStatus(ch),
      lastSeenAt: ch.last_seen_at,
      chatCount: chatCountByChannel.get(ch.id) ?? 0,
      teamName: typeof ch.config?.teamName === "string" ? ch.config.teamName : null,
      whatsappQr: typeof ch.config?.whatsappQr === "string" ? ch.config.whatsappQr : null,
      createdAt: ch.created_at,
    }));

    const chats: ChannelChatSummary[] = (raw.chats ?? []).map((chat) => {
      const space = ctx.spaces.find((sp) => sp.id === chat.space_id);
      const participantIds = Array.isArray(chat.participants) ? chat.participants : [];
      return {
        id: chat.id,
        channelId: chat.channel_id,
        channelKind: kindByChannel.get(chat.channel_id) ?? "imessage",
        externalChatId: chat.external_chat_id,
        title: chat.title,
        isGroup: chat.is_group,
        spaceId: chat.space_id,
        spaceName: space?.name ?? chat.title,
        spaceHandle: space?.handle ?? slug(chat.title, "channel"),
        hasGuests: chat.has_guests,
        notifyEnabled: chat.notify_enabled,
        participants: participantIds
          .map((pid) => contactById.get(pid))
          .filter((c): c is ChannelContactSummary => Boolean(c)),
        lastMessageAt: chat.last_message_at,
      };
    });

    const channelById = new Map(channels.map((c) => [c.id, c]));
    const chatById = new Map(chats.map((c) => [c.id, c]));
    const notifications: ChannelNotificationSummary[] = (raw.notifications ?? []).map((n) => {
      const ch = channelById.get(n.channel_id);
      const chat = n.chat_id ? chatById.get(n.chat_id) : undefined;
      const spaceId = n.space_id ?? chat?.spaceId ?? null;
      const space = spaceId ? ctx.spaces.find((sp) => sp.id === spaceId) : undefined;
      const fallbackTag = ch?.triggerTag ?? "@pronto";
      return {
        id: n.id,
        channelId: n.channel_id,
        channelKind: ch?.kind ?? "imessage",
        channelName: ch?.name ?? "Channel",
        triggerTag: fallbackTag,
        chatId: n.chat_id,
        chatTitle: chat?.title ?? null,
        spaceId,
        spaceName: space?.name ?? chat?.spaceName ?? null,
        spaceHandle: space?.handle ?? chat?.spaceHandle ?? null,
        tag: n.tag || fallbackTag,
        title: n.title,
        scheduleLabel: n.schedule_label,
        description: n.description,
        enabled: n.enabled,
        sourceKind: n.source_kind,
        sourceId: n.source_id,
        lastSentAt: n.last_sent_at,
      };
    });

    return { channels, chats, contacts, notifications };
  }

  async function listChannels(ctx: Context) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can manage channels.");
    const snap = await readChannelSnapshot(ctx);
    const origin = config.publicOrigin ?? null;
    return {
      ...snap,
      endpoint: origin,
      slackEventsUrl: origin ? `${origin}/channels/slack/events` : null,
    };
  }

  async function createChannel(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can set up channels.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const kindRaw = typeof payload.kind === "string" ? payload.kind.trim().toLowerCase() : "";
    if (!VALID_CHANNEL_KINDS.has(kindRaw as ChannelKind)) {
      throw actionRefused("Choose iMessage, WhatsApp, or Slack.");
    }
    const kind = kindRaw as ChannelKind;
    const defaultName = kind === "imessage" ? "iMessage" : kind === "whatsapp" ? "WhatsApp" : "Slack";
    const name =
      typeof payload.name === "string" && payload.name.trim() ? payload.name.trim().slice(0, 80) : defaultName;
    const triggerTag = normalizeTriggerTag(typeof payload.triggerTag === "string" ? payload.triggerTag : "@pronto");
    const agentId = typeof payload.agentId === "string" ? payload.agentId.trim() : "";
    if (!agentId) throw actionRefused("Choose an agent for this tag.");
    const fallbackAgentId =
      typeof payload.fallbackAgentId === "string" && payload.fallbackAgentId.trim() && payload.fallbackAgentId !== agentId
        ? payload.fallbackAgentId.trim()
        : null;
    const dmWithoutTag = payload.dmWithoutTag === true;
    const cfg: Record<string, unknown> = {};
    if (typeof payload.slackBotToken === "string" && payload.slackBotToken.trim()) {
      cfg.botToken = payload.slackBotToken.trim();
    }
    if (typeof payload.slackSigningSecret === "string" && payload.slackSigningSecret.trim()) {
      cfg.signingSecret = payload.slackSigningSecret.trim();
    }
    if (typeof payload.slackTeamName === "string" && payload.slackTeamName.trim()) {
      cfg.teamName = payload.slackTeamName.trim().slice(0, 120);
    }

    const id = `chn_${crypto.randomUUID()}`;
    const token = generateChannelToken();
    const tokenHash = await sha256Hex(token);
    await db.run([
      {
        sql: `insert into channel (id, kind, name, trigger_tag, agent_id, fallback_agent_id, dm_without_tag, token_hash, config, created_by)
              values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
        params: [id, kind, name, triggerTag, agentId, fallbackAgentId, dmWithoutTag, tokenHash, JSON.stringify(cfg), ctx.caller.id],
      },
    ]);
    const snap = await readChannelSnapshot(ctx);
    const channel = snap.channels.find((c) => c.id === id)!;
    const origin = config.publicOrigin ?? null;
    return {
      channel,
      token,
      endpoint: origin,
      slackEventsUrl: origin ? `${origin}/channels/slack/events?channel=${encodeURIComponent(id)}` : null,
    };
  }

  async function updateChannel(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can update channels.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const channelId = typeof payload.channelId === "string" ? payload.channelId : "";
    const [existing] = (await db.run([
      {
        sql: `select json_build_object(
                'id', id, 'kind', kind, 'name', name, 'trigger_tag', trigger_tag,
                'agent_id', agent_id, 'fallback_agent_id', fallback_agent_id,
                'dm_without_tag', dm_without_tag, 'paused', paused, 'host_name', host_name,
                'config', config, 'created_by', created_by, 'created_at', created_at,
                'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data from channel where id = $1`,
        params: [channelId],
      },
    ])) as [ChannelRow | null];
    if (!existing) throw actionNotFound("That channel was not found.");
    const name =
      typeof payload.name === "string" && payload.name.trim() ? payload.name.trim().slice(0, 80) : existing.name;
    const triggerTag =
      typeof payload.triggerTag === "string" ? normalizeTriggerTag(payload.triggerTag) : existing.trigger_tag;
    const agentId =
      typeof payload.agentId === "string" && payload.agentId.trim() ? payload.agentId.trim() : existing.agent_id;
    const fallbackAgentId =
      payload.fallbackAgentId === null || payload.fallbackAgentId === ""
        ? null
        : typeof payload.fallbackAgentId === "string" && payload.fallbackAgentId.trim() !== agentId
          ? payload.fallbackAgentId.trim()
          : existing.fallback_agent_id;
    const dmWithoutTag = typeof payload.dmWithoutTag === "boolean" ? payload.dmWithoutTag : existing.dm_without_tag;
    const paused = typeof payload.paused === "boolean" ? payload.paused : existing.paused;
    const cfg = { ...(existing.config ?? {}) };
    if (typeof payload.slackBotToken === "string" && payload.slackBotToken.trim()) cfg.botToken = payload.slackBotToken.trim();
    if (typeof payload.slackSigningSecret === "string" && payload.slackSigningSecret.trim())
      cfg.signingSecret = payload.slackSigningSecret.trim();
    if (typeof payload.slackTeamName === "string" && payload.slackTeamName.trim())
      cfg.teamName = payload.slackTeamName.trim().slice(0, 120);

    await db.run([
      {
        sql: `update channel
              set name = $2, trigger_tag = $3, agent_id = $4, fallback_agent_id = $5,
                  dm_without_tag = $6, paused = $7, config = $8::jsonb, updated_at = now()
              where id = $1`,
        params: [channelId, name, triggerTag, agentId, fallbackAgentId, dmWithoutTag, paused, JSON.stringify(cfg)],
      },
      ...(triggerTag !== existing.trigger_tag
        ? [
            {
              sql: `update channel_notification
                    set tag = $2, updated_at = now()
                    where channel_id = $1 and (tag = '' or lower(tag) = lower($3))`,
              params: [channelId, triggerTag, existing.trigger_tag],
            },
          ]
        : []),
    ]);
    const snap = await readChannelSnapshot(ctx);
    return { channel: snap.channels.find((c) => c.id === channelId) };
  }

  async function rotateChannelToken(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can rotate channel tokens.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const channelId = typeof payload.channelId === "string" ? payload.channelId : "";
    const token = generateChannelToken();
    const tokenHash = await sha256Hex(token);
    await db.run([{ sql: `update channel set token_hash = $2, updated_at = now() where id = $1`, params: [channelId, tokenHash] }]);
    const origin = config.publicOrigin ?? null;
    return { channelId, token, endpoint: origin };
  }

  async function deleteChannel(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can delete channels.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const channelId = typeof payload.channelId === "string" ? payload.channelId : "";
    await db.run([{ sql: `delete from channel where id = $1`, params: [channelId] }]);
    return { deleted: true, channelId };
  }

  function contactFields(kind: ChannelKind, input: ChannelContactInput) {
    const handle = normalizeContactHandle(kind, input.handle);
    if (!handle) throw actionRefused("Missing contact handle.");
    return {
      handle,
      display_name: pickDisplayName(input, handle),
      first_name: input.firstName?.trim() || null,
      last_name: input.lastName?.trim() || null,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      avatar_url: input.avatarUrl?.trim() || null,
    };
  }

  async function upsertChannelContactRow(kind: ChannelKind, input: ChannelContactInput): Promise<ChannelContactRow> {
    const fields = contactFields(kind, input);
    const id = `cct_${crypto.randomUUID()}`;
    const [row] = (await db.run([
      {
        sql: `insert into channel_contact (id, channel_kind, handle, display_name, first_name, last_name, phone, email, avatar_url, linked_person_id)
              values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
              on conflict (channel_kind, handle) do update set
                display_name = case when excluded.display_name <> excluded.handle then excluded.display_name else channel_contact.display_name end,
                first_name = coalesce(excluded.first_name, channel_contact.first_name),
                last_name = coalesce(excluded.last_name, channel_contact.last_name),
                phone = coalesce(excluded.phone, channel_contact.phone),
                email = coalesce(excluded.email, channel_contact.email),
                avatar_url = coalesce(excluded.avatar_url, channel_contact.avatar_url),
                linked_person_id = coalesce(excluded.linked_person_id, channel_contact.linked_person_id),
                updated_at = now()
              returning json_build_object(
                'id', id, 'channel_kind', channel_kind, 'handle', handle, 'display_name', display_name,
                'first_name', first_name, 'last_name', last_name, 'phone', phone, 'email', email,
                'avatar_url', avatar_url, 'linked_person_id', linked_person_id, 'metadata', metadata,
                'created_at', created_at, 'updated_at', updated_at
              )::text as data`,
        params: [
          id,
          kind,
          fields.handle,
          fields.display_name,
          fields.first_name,
          fields.last_name,
          fields.phone,
          fields.email,
          fields.avatar_url,
          input.linkedPersonId?.trim() || null,
        ],
      },
    ])) as [ChannelContactRow];
    return row;
  }

  async function upsertChannelContactAction(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can manage channel contacts.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const kind = typeof payload.channelKind === "string" ? payload.channelKind.toLowerCase() : "imessage";
    if (!VALID_CHANNEL_KINDS.has(kind as ChannelKind)) throw actionRefused("Invalid channel kind.");
    const row = await upsertChannelContactRow(kind as ChannelKind, {
      handle: String(payload.handle ?? ""),
      displayName: typeof payload.displayName === "string" ? payload.displayName : null,
      firstName: typeof payload.firstName === "string" ? payload.firstName : null,
      lastName: typeof payload.lastName === "string" ? payload.lastName : null,
      phone: typeof payload.phone === "string" ? payload.phone : null,
      email: typeof payload.email === "string" ? payload.email : null,
      avatarUrl: typeof payload.avatarUrl === "string" ? payload.avatarUrl : null,
      linkedPersonId: typeof payload.linkedPersonId === "string" ? payload.linkedPersonId : null,
    });
    return { contact: row };
  }

  async function linkChannelContact(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can link contacts.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const contactId = typeof payload.contactId === "string" ? payload.contactId : "";
    const linkedPersonId =
      typeof payload.personId === "string" && payload.personId.trim() ? payload.personId.trim() : null;
    if (!contactId) throw actionRefused("Missing contactId.");
    if (linkedPersonId) {
      const validPerson =
        ctx.dir.people.some((p) => p.id === linkedPersonId) ||
        ctx.actors.get(linkedPersonId)?.kind === "person";
      if (!validPerson) throw actionRefused("That Cloud member was not found.");
    }
    await db.run([
      {
        sql: `update channel_contact set linked_person_id = $2, updated_at = now() where id = $1`,
        params: [contactId, linkedPersonId],
      },
      // Recompute has_guests on every channel chat containing this contact.
      {
        sql: `update channel_chat cc
              set has_guests = exists (
                select 1 from jsonb_array_elements_text(cc.participants) pid
                left join channel_contact c on c.id = pid
                where c.linked_person_id is null
              ), updated_at = now()
              where cc.participants ? $1`,
        params: [contactId],
      },
    ]);
    return { ok: true, contactId, linkedPersonId };
  }

  async function bindChannelChat(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can bind channel chats.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const channelId = typeof payload.channelId === "string" ? payload.channelId : "";
    const externalChatId = typeof payload.externalChatId === "string" ? payload.externalChatId.trim() : "";
    const spaceId = typeof payload.spaceId === "string" ? payload.spaceId.trim() : "";
    if (!channelId || !externalChatId || !spaceId) {
      throw actionRefused("Provide channelId, externalChatId, and spaceId.");
    }
    const [ch] = (await db.run([{ sql: `select to_json(kind)::text as data from channel where id = $1`, params: [channelId] }])) as [
      ChannelKind | null,
    ];
    if (!ch) throw actionNotFound("Channel not found.");
    const space = ctx.spaces.find((sp) => sp.id === spaceId);
    if (!space) throw actionNotFound("Space not found.");
    const title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : space.name;
    const isGroup = payload.isGroup !== false;
    const notifyEnabled = payload.notifyEnabled !== false;
    const rawParticipants = Array.isArray(payload.participants) ? (payload.participants as ChannelContactInput[]) : [];
    const participantRows: ChannelContactRow[] = [];
    for (const p of rawParticipants) {
      if (p && typeof p.handle === "string" && p.handle.trim()) {
        participantRows.push(await upsertChannelContactRow(ch, p));
      }
    }
    const participantIds = participantRows.map((p) => p.id);
    const hasGuests =
      typeof payload.hasGuests === "boolean"
        ? payload.hasGuests
        : participantRows.length === 0
          ? true
          : participantRows.some((p) => !p.linked_person_id);
    const chatId = `cch_${crypto.randomUUID()}`;
    await db.run([
      {
        sql: `insert into channel_chat (id, channel_id, external_chat_id, title, is_group, space_id, has_guests, participants, notify_enabled)
              values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
              on conflict (channel_id, external_chat_id) do update set
                title = excluded.title,
                is_group = excluded.is_group,
                space_id = excluded.space_id,
                has_guests = excluded.has_guests,
                participants = case when jsonb_array_length(excluded.participants) > 0 then excluded.participants else channel_chat.participants end,
                notify_enabled = excluded.notify_enabled,
                updated_at = now()`,
        params: [chatId, channelId, externalChatId, title, isGroup, spaceId, hasGuests, JSON.stringify(participantIds), notifyEnabled],
      },
    ]);
    const snap = await readChannelSnapshot(ctx);
    return { chat: snap.chats.find((c) => c.channelId === channelId && c.externalChatId === externalChatId) };
  }

  /** Enqueues a reply (and optional brief recap Post + attachments) for delivery back to a channel chat. */
  async function finalizeChannelTurnDelivery(input: {
    turnId: string;
    channelId: string;
    chatId: string;
    spaceId: string;
    agentId: string;
    replyToExternalId: string | null;
    replyText: string;
    recap: string | null;
    attachments: ChannelAttachment[];
  }) {
    if (input.recap) {
      const recapId = postId();
      await db.run([
        {
          sql: `insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, tags, via, refs)
                select $1, $2, $3, 'agent', post_id, root_id, $4, array['recap']::text[], $5::jsonb, '[]'::jsonb
                from agent_turn where id = $6`,
          params: [
            recapId,
            input.spaceId,
            input.agentId,
            `Recap: ${input.recap}`,
            JSON.stringify({ kind: "channel_recap", label: "Recap" }),
            input.turnId,
          ],
        },
      ]);
    }
    if (!input.replyText.trim() && !input.attachments.length) return;
    const [ch] = (await db.run([
      {
        sql: `select json_build_object(
                'kind', ch.kind,
                'config', ch.config,
                'external_chat_id', cc.external_chat_id
              )::text as data
              from channel ch join channel_chat cc on cc.id = $2
              where ch.id = $1`,
        params: [input.channelId, input.chatId],
      },
    ])) as [{ kind: ChannelKind; config: Record<string, unknown>; external_chat_id: string } | null];
    if (!ch) return;

    const outboxId = `cob_${crypto.randomUUID()}`;
    if (ch.kind === "slack" && typeof ch.config?.botToken === "string" && ch.config.botToken.trim()) {
      const sent = await sendSlackReply(
        ch.config.botToken.trim(),
        ch.external_chat_id,
        input.replyText,
        input.replyToExternalId,
        input.attachments,
      );
      await db.run([
        {
          sql: `insert into channel_outbox (id, channel_id, chat_id, turn_id, reply_to_external_id, text, attachments, status, error, sent_at)
                values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, case when $8 = 'sent' then now() else null end)`,
          params: [
            outboxId,
            input.channelId,
            input.chatId,
            input.turnId,
            input.replyToExternalId,
            input.replyText,
            JSON.stringify(input.attachments),
            sent.ok ? "sent" : "failed",
            sent.error ?? null,
          ],
        },
      ]);
      return;
    }

    await db.run([
      {
        sql: `insert into channel_outbox (id, channel_id, chat_id, turn_id, reply_to_external_id, text, attachments, status)
              values ($1, $2, $3, $4, $5, $6, $7::jsonb, 'pending')`,
        params: [
          outboxId,
          input.channelId,
          input.chatId,
          input.turnId,
          input.replyToExternalId,
          input.replyText,
          JSON.stringify(input.attachments),
        ],
      },
    ]);
  }

  /** Only the transaction that created a channel turn may send it to Zo. */
  async function sendChannelTurn(id: string, agentId: string, prompt: string) {
    if (!agents) return failTurn(id, null, "not_sent");
    let sent;
    try {
      sent = await agents.send(agentId, prompt, null);
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : null;
      const reason = code === "payload_too_large" ? code
        : ["invalid_input", "permission_denied", "resource_not_found", "conflict"].includes(String(code))
          ? "not_sent" : "delivery_unknown";
      return failTurn(id, null, reason);
    }
    await db.run([{
      sql: `update agent_turn set session_id = $2, message_id = $3
            where id = $1 and status = 'running' and session_id is null`,
      params: [id, sent.sessionId, sent.messageId],
    }]);
  }

  /** Claim the failure and queue its one allowed fallback in the same transaction. */
  async function tryChannelFallback(turnId: string, reason: string): Promise<boolean> {
    const nextId = `trn_${crypto.randomUUID()}`;
    const [next] = (await db.run([{
      sql: `with failed as (
              update agent_turn set status = 'failed', reason = $2, settled_at = now()
              where id = $1 and status = 'running' and not used_fallback and prompt_text is not null
                and fallback_agent_id is not null and fallback_agent_id <> agent_id
              returning *, left(fallback_agent_id, 4) = 'ext_' as pull
            )
            insert into agent_turn (
              id, post_id, root_id, agent_id, asked_by, session_id, status, delivery, prompt_text,
              channel_id, channel_chat_id, guest_mode, bound_space_id, used_fallback,
              reply_to_external_id, sender_contact_id, inbound_attachments
            ) select $3, post_id, root_id, fallback_agent_id, asked_by,
              case when pull then 'pull:' || root_id || ':' || fallback_agent_id end,
              'running', case when pull then 'pull' else 'zo' end, prompt_text,
              channel_id, channel_chat_id, guest_mode, bound_space_id, true,
              reply_to_external_id, sender_contact_id, inbound_attachments
            from failed
            returning json_build_object('agent', agent_id, 'prompt', prompt_text)::text as data`,
      params: [turnId, `fallback_triggered:${reason}`.slice(0, 200), nextId],
    }])) as [{ agent: string; prompt: string } | null];
    if (!next) return false;
    if (!isExternalAgentId(next.agent)) await sendChannelTurn(nextId, next.agent, next.prompt);
    return true;
  }

  async function authenticateChannel(token: string): Promise<ChannelRow | null> {
    if (!token.startsWith("zfchan_") || token.length < 32) return null;
    const tokenHash = await sha256Hex(token);
    const [row] = (await deps.db.run([
      {
        sql: `select json_build_object(
                'id', id, 'kind', kind, 'name', name, 'trigger_tag', trigger_tag,
                'agent_id', agent_id, 'fallback_agent_id', fallback_agent_id,
                'dm_without_tag', dm_without_tag, 'paused', paused, 'host_name', host_name,
                'config', config, 'created_by', created_by, 'created_at', created_at,
                'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data
              from channel where token_hash = $1`,
        params: [tokenHash],
      },
    ])) as [ChannelRow | null];
    return row ?? null;
  }

  async function pollChannel(
    { id: channelId, kind }: Pick<ChannelRow, "id" | "kind">,
    report: {
      hostName?: string | null;
      whatsappQr?: string | null;
      teamName?: string | null;
      ownerHandles?: ChannelContactInput[] | undefined;
      hourly?: boolean;
    } = {},
  ): Promise<{ channel: ChannelRow; outbox: ChannelOutboxItem[]; waiting: boolean } | null> {
    const hostName =
      typeof report.hostName === "string" && report.hostName.trim() ? report.hostName.trim().slice(0, 120) : null;
    const configPatch: Record<string, unknown> = {};
    if (report.whatsappQr !== undefined) configPatch.whatsappQr = report.whatsappQr;
    if (typeof report.teamName === "string" && report.teamName.trim()) configPatch.teamName = report.teamName.trim();
    // Relays may repeat the same owner details on every poll. Check only the
    // fields an upsert would replace, in the same trip as the heartbeat and outbox.
    const owners = Array.isArray(report.ownerHandles) ? report.ownerHandles.slice(0, 12) : [];
    const patches = owners.map((owner) => {
      try {
        if (isSyntheticOwnerHandle(owner.handle)) return null;
        const fields = contactFields(kind, owner);
        return { ...fields, display_name: fields.display_name === fields.handle ? null : fields.display_name };
      } catch {
        return null;
      }
    });
    const queue: Statement = {
      sql: `select coalesce(json_agg(json_build_object(
              'id', o.id,
              'channelId', o.channel_id,
              'chatId', o.chat_id,
              'externalChatId', cc.external_chat_id,
              'replyToExternalId', o.reply_to_external_id,
              'text', o.text,
              'attachments', o.attachments,
              'createdAt', o.created_at
            ) order by o.created_at, o.id), '[]')::text as data
            from channel_outbox o
            join channel_chat cc on cc.id = o.chat_id
            where o.channel_id = $1 and o.status = 'pending'`,
      params: [channelId],
    };
    // Nothing pushes a Zo agent's answer back, so the relay's own checks collect it. A feed
    // reader can also collect it, and queues the reply just after settling the turn.
    const cloudTurns: Statement = {
      sql: `select to_json(exists(select 1 from agent_turn
              where channel_id = $1 and delivery = 'zo'
                and (status = 'running' or settled_at > now() - interval '1 minute')))::text as data`,
      params: [channelId],
    };
    let [channel, items, waiting, matches] = (await deps.db.run([
      {
        sql: `update channel
              set last_seen_at = now(), hourly = $4,
                  host_name = coalesce($2, host_name),
                  config = config || $3::jsonb
              where id = $1
              returning json_build_object(
                'id', id, 'kind', kind, 'name', name, 'trigger_tag', trigger_tag,
                'agent_id', agent_id, 'fallback_agent_id', fallback_agent_id,
                'dm_without_tag', dm_without_tag, 'paused', paused, 'host_name', host_name,
                'config', config, 'created_by', created_by, 'created_at', created_at,
                'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data`,
        params: [channelId, hostName, JSON.stringify(configPatch), report.hourly === true],
      },
      queue,
      cloudTurns,
      ...(owners.length
        ? [
            {
              sql: `select coalesce(json_agg(i - 1), '[]')::text as data
                  from jsonb_array_elements($2::jsonb) with ordinality as p(patch, i)
                  join channel ch on ch.id = $1
                  join channel_contact c on c.channel_kind = ch.kind and c.handle = patch->>'handle'
                  where c.linked_person_id = ch.created_by and to_jsonb(c) @> jsonb_strip_nulls(patch)`,
              params: [channelId, JSON.stringify(patches)],
            },
          ]
        : []),
    ])) as [ChannelRow | null, ChannelOutboxItem[], boolean, number[]?];
    if (!channel) return null;
    const syncedIds: string[] = [];
    for (const [i, rawOwner] of owners.entries()) {
      if (!patches[i] || matches?.includes(i)) continue;
      try {
        const up = await upsertChannelContactRow(channel.kind, {
          ...rawOwner,
          linkedPersonId: channel.created_by,
        });
        syncedIds.push(up.id);
      } catch {
        // Ignore malformed owner handle entries.
      }
    }
    if (syncedIds.length > 0) {
      await db.run(
        syncedIds.map((cid) => ({
          sql: `update channel_chat cc
                set has_guests = exists (
                  select 1 from jsonb_array_elements_text(cc.participants) pid
                  left join channel_contact c on c.id = pid
                  where c.linked_person_id is null
                ), updated_at = now()
                where cc.participants ? $1`,
          params: [cid],
        })),
      );
    }
    if (waiting) {
      try {
        await settleTurns(await context({ kind: "person", id: channel.created_by }));
        [items, waiting] = (await db.run([queue, cloudTurns])) as [ChannelOutboxItem[], boolean];
      } catch (error) {
        // Still waiting, so the relay tries again on its next check.
        console.error("channel turns not settled", error instanceof Error ? error.message : error);
      }
    }
    return { channel, outbox: channel.paused ? [] : (items ?? []), waiting };
  }

  async function ackChannelOutbox(
    channelId: string,
    results: Array<{ id: string; status: "sent" | "failed"; error?: string }>,
  ): Promise<{ ok: boolean }> {
    const statements: Statement[] = results
      .filter((r) => typeof r.id === "string" && r.id)
      .map((r) => ({
        sql: `update channel_outbox
              set status = $3,
                  error = $4,
                  sent_at = case when $3 = 'sent' then now() else sent_at end
              where id = $1 and channel_id = $2`,
        params: [r.id, channelId, r.status === "failed" ? "failed" : "sent", r.error?.slice(0, 300) ?? null],
      }));
    if (statements.length) await db.run(statements);
    return { ok: true };
  }

  async function ingestChannelMessage(
    channelId: string,
    payload: {
      externalChatId: string;
      chatTitle?: string | undefined;
      isGroup?: boolean | undefined;
      externalMessageId?: string | undefined;
      replyToExternalId?: string | undefined;
      text: string;
      sender: ChannelContactInput;
      participants?: ChannelContactInput[] | undefined;
      recentMessages?: Array<{ sender: string; text: string; at?: string | undefined }> | undefined;
      attachments?: ChannelAttachment[] | undefined;
      slackBotUserId?: string | null | undefined;
    },
  ): Promise<{ ok: boolean; triggered: boolean; chatId: string; spaceId: string; turnId: string | null; guestMode: boolean }> {
    const [channel] = (await db.run([
      {
        sql: `select json_build_object(
                'id', id, 'kind', kind, 'name', name, 'trigger_tag', trigger_tag,
                'agent_id', agent_id, 'fallback_agent_id', fallback_agent_id,
                'dm_without_tag', dm_without_tag, 'paused', paused, 'host_name', host_name,
                'config', config, 'created_by', created_by, 'created_at', created_at,
                'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data from channel where id = $1`,
        params: [channelId],
      },
    ])) as [ChannelRow | null];
    if (!channel) throw actionNotFound("Channel not found.");

    if (channel.paused) {
      return { ok: true, triggered: false, chatId: "", spaceId: "", turnId: null, guestMode: true };
    }

    const rawParticipants = payload.participants ?? [];
    const isGroupHint = payload.isGroup ?? rawParticipants.length > 1;
    const cleanPayloadText = sanitizePostText(payload.text);
    const trigger = matchChannelTrigger(
      cleanPayloadText,
      channel.trigger_tag,
      isGroupHint,
      channel.dm_without_tag,
      payload.slackBotUserId,
    );
    if (!trigger.matched) {
      return { ok: true, triggered: false, chatId: "", spaceId: "", turnId: null, guestMode: true };
    }

    const ownerCaller: Caller = { kind: "person", id: channel.created_by, via: { kind: "channel", label: channel.kind } };
    const ctx = await context(ownerCaller);
    const ownerActorName = ctx.actors.get(channel.created_by)?.name ?? "Owner";

    const senderIsOwner = payload.sender.isOwner === true || isSyntheticOwnerHandle(payload.sender.handle);
    const senderContact: ChannelContactRow | null = isSyntheticOwnerHandle(payload.sender.handle)
      ? null
      : await upsertChannelContactRow(channel.kind, {
          ...payload.sender,
          displayName:
            senderIsOwner && (!payload.sender.displayName || payload.sender.displayName === payload.sender.handle)
              ? ownerActorName
              : payload.sender.displayName,
          linkedPersonId: senderIsOwner ? channel.created_by : payload.sender.linkedPersonId,
        });
    const senderLinkedPersonId = senderIsOwner ? channel.created_by : (senderContact?.linked_person_id ?? null);
    const senderDisplayName = senderContact?.display_name ?? ownerActorName;

    const participantMap = new Map<string, ChannelContactRow>();
    if (senderContact) participantMap.set(senderContact.id, senderContact);
    for (const p of rawParticipants) {
      if (p?.handle && !isSyntheticOwnerHandle(p.handle)) {
        const up = await upsertChannelContactRow(channel.kind, p);
        participantMap.set(up.id, up);
      }
    }
    const participantRows = [...participantMap.values()];
    const participantIds = participantRows.map((p) => p.id);
    const isGroup = payload.isGroup ?? participantRows.length > 2;
    const chatTitle =
      payload.chatTitle?.trim() ||
      (isGroup ? participantRows.map((p) => p.first_name || p.display_name).join(", ").slice(0, 80) : senderDisplayName);

    // Find existing bound chat (by externalChatId, or a pre-bound placeholder matching title/handle).
    const [existingChat] = (await db.run([
      {
        sql: `select json_build_object(
                'id', id, 'channel_id', channel_id, 'external_chat_id', external_chat_id,
                'title', title, 'is_group', is_group, 'space_id', space_id,
                'has_guests', has_guests, 'participants', participants,
                'notify_enabled', notify_enabled, 'last_message_at', last_message_at,
                'created_at', created_at, 'updated_at', updated_at
              )::text as data
              from channel_chat
              where channel_id = $1
                and (external_chat_id = $2 or (external_chat_id like 'pending:%' and lower(title) = lower($3)))
              order by (external_chat_id = $2) desc
              limit 1`,
        params: [channelId, payload.externalChatId, chatTitle],
      },
    ])) as [ChannelChatRow | null];

    let chat: ChannelChatRow;
    const computedHasGuests = participantRows.some((p) => !p.linked_person_id);
    if (existingChat) {
      const mergedIds = [...new Set([...(existingChat.participants ?? []), ...participantIds])];
      const [updated] = (await db.run([
        {
          sql: `update channel_chat
                set external_chat_id = $2,
                    title = coalesce(nullif($3, ''), title),
                    is_group = $4,
                    has_guests = $5,
                    participants = $6::jsonb,
                    last_message_at = now(),
                    updated_at = now()
                where id = $1
                returning json_build_object(
                  'id', id, 'channel_id', channel_id, 'external_chat_id', external_chat_id,
                  'title', title, 'is_group', is_group, 'space_id', space_id,
                  'has_guests', has_guests, 'participants', participants,
                  'notify_enabled', notify_enabled, 'last_message_at', last_message_at,
                  'created_at', created_at, 'updated_at', updated_at
                )::text as data`,
          params: [existingChat.id, payload.externalChatId, chatTitle, isGroup, computedHasGuests, JSON.stringify(mergedIds)],
        },
      ])) as [ChannelChatRow];
      chat = updated;
    } else {
      const isSelfChat =
        !isGroup &&
        senderIsOwner &&
        !computedHasGuests &&
        participantRows.every((p) => p.linked_person_id === channel.created_by);
      const newChatId = `cch_${crypto.randomUUID()}`;
      try {
        if (isSelfChat) {
          // 1:1 self-chat with the workspace owner routes straight to Home without creating a new Space.
          const homeSpaceId = ctx.defaultSpaceId ?? ctx.home.id;
          const selfChatTitle = `${channel.name} (Direct)`;
          const [createdChat] = (await db.run([
            {
              sql: `insert into channel_chat (id, channel_id, external_chat_id, title, is_group, space_id, has_guests, participants, last_message_at)
                    values ($1, $2, $3, $4, false, $5, false, $6::jsonb, now())
                    returning json_build_object(
                      'id', id, 'channel_id', channel_id, 'external_chat_id', external_chat_id,
                      'title', title, 'is_group', is_group, 'space_id', space_id,
                      'has_guests', has_guests, 'participants', participants,
                      'notify_enabled', notify_enabled, 'last_message_at', last_message_at,
                      'created_at', created_at, 'updated_at', updated_at
                    )::text as data`,
              params: [newChatId, channelId, payload.externalChatId, selfChatTitle, homeSpaceId, JSON.stringify(participantIds)],
            },
          ])) as [ChannelChatRow];
          chat = createdChat;
        } else {
          // Auto-create a dedicated Space for group chats and chats with other people.
          const newSpaceId = `spc_${crypto.randomUUID()}`;
          const baseHandle = slug(`${chatTitle}_${channel.kind}`, "channel").slice(0, 38);
          let handle = baseHandle;
          const existingHandles = new Set(ctx.spaces.map((sp) => sp.handle));
          for (let n = 2; existingHandles.has(handle); n++) handle = `${baseHandle.slice(0, 34)}_${n}`;
          const desc = `${channel.name} ${isGroup ? "group" : "chat"} with ${participantRows.map((p) => p.display_name).join(", ")}`.slice(
            0,
            240,
          );
          const [, createdChat] = (await db.run([
            {
              sql: `insert into space (id, name, handle, description, emoji, links, home, archived, created_by)
                    values ($1, $2, $3, $4, $5, '[]'::jsonb, false, false, $6)`,
              params: [
                newSpaceId,
                chatTitle.slice(0, 80),
                handle,
                desc,
                channel.kind === "imessage" ? "💬" : channel.kind === "whatsapp" ? "📱" : "💼",
                channel.created_by,
              ],
            },
            {
              sql: `insert into channel_chat (id, channel_id, external_chat_id, title, is_group, space_id, has_guests, participants, last_message_at)
                    values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, now())
                    returning json_build_object(
                      'id', id, 'channel_id', channel_id, 'external_chat_id', external_chat_id,
                      'title', title, 'is_group', is_group, 'space_id', space_id,
                      'has_guests', has_guests, 'participants', participants,
                      'notify_enabled', notify_enabled, 'last_message_at', last_message_at,
                      'created_at', created_at, 'updated_at', updated_at
                    )::text as data`,
              params: [newChatId, channelId, payload.externalChatId, chatTitle, isGroup, newSpaceId, computedHasGuests, JSON.stringify(participantIds)],
            },
          ])) as [unknown, ChannelChatRow];
          chat = createdChat;
        }
      } catch (error) {
        // Another relay may have created the same chat (and Space) after our lookup.
        // Its transaction must have committed before a unique violation is returned.
        if (!(error instanceof SqlError) || error.sqlstate !== "23505") throw error;
        const [winner] = (await db.run([{
          sql: "select row_to_json(c)::text as data from channel_chat c where channel_id = $1 and external_chat_id = $2",
          params: [channelId, payload.externalChatId],
        }])) as [ChannelChatRow | null];
        if (!winner) throw error;
        // Resolve participants and guest mode for this delivery against the
        // newly committed chat, which may have different participants.
        return ingestChannelMessage(channelId, payload);
      }
    }

    const freshCtx = await context(ownerCaller);
    const space = freshCtx.spaces.find((sp) => sp.id === chat.space_id);
    const spaceName = space?.name ?? chat.title;

    // Identify topics by the original chat, even when several chats share a Space.
    // Only include the public labels of lists already shared in that chat.
    const [recentPosts, previousRoot] = (await db.run([
      {
        sql: `select coalesce(json_agg(json_build_object(
                'author', p.author_id, 'text', p.text, 'createdAt', p.created_at, 'root', p.root_id,
                'list', (select json_build_object('id', w.id, 'title', w.definition->>'title',
                    'items', (select json_agg(item->>'label') from jsonb_array_elements(w.definition->'items') item
                              where item->>'archived' = 'false'))
                  from channel_list l join widget w on w.id = l.widget_id join post q on q.id = w.post_id
                  where q.root_id = p.root_id and l.chat_id = $2 and l.expires_at > now()
                  order by w.created_at desc limit 1)
              ) order by p.created_at desc), '[]')::text as data
              from (select p.* from post p where p.space_id = $1 and exists (
                select 1 from agent_turn t where t.root_id = p.root_id and t.channel_chat_id = $2 and t.guest_mode = $3)
                order by p.created_at desc limit 10) p`,
        params: [chat.space_id, chat.id, chat.has_guests],
      },
      ...(payload.replyToExternalId
        ? [
            {
              sql: `select to_json(t.root_id)::text as data from agent_turn t join post p on p.id = t.root_id
              where t.channel_chat_id = $1 and t.reply_to_external_id = $2 and t.guest_mode = $3
                and p.space_id = $4 order by t.created_at limit 1`,
              params: [chat.id, payload.replyToExternalId, chat.has_guests, chat.space_id],
            },
          ]
        : []),
    ])) as [
      {
        author: string;
        text: string;
        createdAt: string;
        root: string;
        list: { id: string; title: string; items: string[] } | null;
      }[],
      string | null,
    ];

    // A channel never grants a local or external agent access to a new Space.
    const canRoute = (id: string) =>
      !isExternalAgentId(id) || (!space?.archived && freshCtx.standing(chat.space_id, id) === "editor");
    const fallback = channel.fallback_agent_id && canRoute(channel.fallback_agent_id) ? channel.fallback_agent_id : null;
    let chosenAgentId = channel.agent_id;
    let usedFallback = false;
    if (isExternalAgentId(chosenAgentId)) {
      const extRow = freshCtx.externalAgents.find((a) => a.id === chosenAgentId);
      if ((!canRoute(chosenAgentId) || !extRow || extRow.paused || !isOnlineExternal(extRow)) && fallback) {
        chosenAgentId = fallback;
        usedFallback = true;
      }
    }

    // Mirror the incoming triggered message into the channel's Space as a post from the person.
    const mirroredPostId = postId();
    const turnId = `trn_${crypto.randomUUID()}`;
    const delivery = isExternalAgentId(chosenAgentId) ? "pull" : "zo";
    const routable = canRoute(chosenAgentId);
    const rootId = previousRoot ?? mirroredPostId;
    const authorId = senderLinkedPersonId ?? channel.created_by;
    const safeText = trigger.cleanedText.replace(/\/live-list#[0-9a-f-]{36}/giu, "/live-list");
    const mirroredText = senderLinkedPersonId ? safeText : `**${senderDisplayName}** (${channel.name}): ${safeText}`;
    // Reply targets may be shared by many messages. Only the provider's
    // individual message ID identifies a redelivery within this chat.
    const key = payload.externalMessageId
      ? await sha256Hex(JSON.stringify([channel.id, payload.externalChatId, payload.externalMessageId]))
      : null;
    const [inserted] = await db.run([
      {
        sql: `insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, tags, via, refs, channel_message_key)
              values ($1, $2, $3, 'person', $7, $8, $4, array[$5]::text[], $6::jsonb, '[]'::jsonb, $9)
              on conflict (channel_message_key) where channel_message_key is not null do nothing
              returning to_json(true)::text as data`,
        params: [
          mirroredPostId,
          chat.space_id,
          authorId,
          mirroredText,
          channel.kind,
          JSON.stringify({ kind: "channel", label: channel.name, channelKind: channel.kind }),
          previousRoot ?? null,
          rootId,
          key,
        ],
      },
      // Reserve the turn in the same transaction as the unique mirror. A
      // duplicate has no post with this new ID, so cannot enqueue more work.
      {
        sql: `insert into agent_turn (
                id, post_id, root_id, agent_id, asked_by, status, delivery, channel_id,
                channel_chat_id, guest_mode, bound_space_id, fallback_agent_id, used_fallback,
                reply_to_external_id, sender_contact_id
              ) select $1, id, root_id, $3, author_id, 'running', $4, $5, $6, $7, $8, $9, $10, $11, $12
                from post where id = $2 and $13::boolean`,
        params: [
          turnId, mirroredPostId, chosenAgentId, delivery, channel.id, chat.id, chat.has_guests,
          chat.has_guests ? chat.space_id : null, usedFallback ? null : fallback, usedFallback,
          payload.replyToExternalId ?? payload.externalMessageId ?? null, senderContact?.id ?? null, routable,
        ],
      },
    ]);
    if (!inserted) {
      return { ok: true, triggered: false, chatId: chat.id, spaceId: chat.space_id, turnId: null, guestMode: chat.has_guests };
    }

    const rawInbound = Array.isArray(payload.attachments) ? payload.attachments.slice(0, 6) : [];
    const inboundAttachments: ChannelAttachment[] = [];
    for (let i = 0; i < rawInbound.length; i++) {
      const att = rawInbound[i]!;
      let artifactId = att.artifactId;
      if (!artifactId && att.dataBase64 && files) {
        try {
          const bytes = new Uint8Array(Buffer.from(att.dataBase64, "base64"));
          const stored = await storeDirectFile(
            chat.space_id,
            authorId,
            { name: att.name, mimeType: att.mimeType, bytes },
            { postId: mirroredPostId, position: i + 1 },
          );
          if (stored) artifactId = stored.artifactId;
        } catch {
          // Keep raw inbound attachment for local agent fallback even if FileStore write fails.
        }
      }
      inboundAttachments.push({
        ...att,
        ...(artifactId ? { artifactId } : {}),
      });
    }

    if (!routable) {
      await notAsked(freshCtx, { id: mirroredPostId, root_id: rootId, space_id: chat.space_id }, [chosenAgentId]);
      return { ok: true, triggered: false, chatId: chat.id, spaceId: chat.space_id, turnId: null, guestMode: chat.has_guests };
    }
    // A delayed fallback reuses this prompt, so only advertise destinations both can edit.
    const recipients = [chosenAgentId, ...(fallback && !usedFallback ? [fallback] : [])].filter(isExternalAgentId);
    const availableSpaces = !chat.has_guests
      ? freshCtx.spaces
          .filter((sp) => !sp.archived && recipients.every((id) => freshCtx.standing(sp.id, id) === "editor"))
          .map((sp) => ({ id: sp.id, name: sp.name, handle: sp.handle }))
      : undefined;

    const prompt = buildChannelPrompt({
      channelKind: channel.kind,
      channelName: channel.name,
      chatTitle: chat.title,
      isGroup,
      spaceId: chat.space_id,
      spaceName,
      guestMode: chat.has_guests,
      senderName: senderDisplayName,
      senderIsGuest: !senderLinkedPersonId,
      participantNames: participantRows.map((p) => p.display_name),
      messageText: trigger.cleanedText,
      recentMessages: payload.recentMessages ?? [],
      currentPostId: mirroredPostId,
      recentSpacePosts: (recentPosts ?? []).map((rp) => ({
        root: rp.root,
        list: rp.list,
        author: freshCtx.actors.get(rp.author)?.name ?? rp.author,
        text: rp.text,
        createdAt: rp.createdAt,
      })),
      spaceResources: (space?.resources ?? []).map((r) => ({
        label: r.label,
        href: r.href,
        type: r.type,
        description: r.description ?? null,
      })),
      attachmentNames: inboundAttachments.map((a) => a.name),
      attachments: inboundAttachments.map((a) => ({
        artifactId: a.artifactId,
        name: a.name,
        mimeType: a.mimeType,
      })),
      delivery,
      selfFunctionId: config.functionId ?? null,
      availableSpaces,
    });

    const sessionId = delivery === "pull" ? `pull:${mirroredPostId}:${chosenAgentId}` : null;
    const [ready] = await db.run([
      {
        sql: `update agent_turn set session_id = $2, prompt_text = $3, inbound_attachments = $4::jsonb
              where id = $1 and status = 'running' and prompt_text is null returning to_json(true)::text as data`,
        params: [turnId, sessionId, prompt, JSON.stringify(inboundAttachments)],
      },
    ]);
    if (!ready) return { ok: true, triggered: false, chatId: chat.id, spaceId: chat.space_id, turnId: null, guestMode: chat.has_guests };
    if (delivery === "zo") {
      await sendChannelTurn(turnId, chosenAgentId, prompt);
    } else {
      await emitMcpEvent({
        name: "pronto.mention",
        spaceId: chat.space_id,
        targetActorId: chosenAgentId,
        data: {
          turnId,
          postId: mirroredPostId,
          rootId,
          spaceId: chat.space_id,
          spaceName: chat.title,
          askedBy: authorId,
          prompt,
          guestMode: chat.has_guests,
          channelKind: channel.kind,
        },
      });
    }
    return {
      ok: true,
      triggered: true,
      chatId: chat.id,
      spaceId: chat.space_id,
      turnId,
      guestMode: chat.has_guests,
    };
  }

  /** Handles incoming Slack Events API webhooks directly on Pronto server (zero Mac daemon needed). */
  async function handleSlackEvent(
    channelId: string,
    rawBody: string,
    headers: { timestamp: string | null; signature: string | null },
  ): Promise<{ status: number; body: unknown }> {
    const [channel] = (await db.run([
      {
        sql: `select json_build_object(
                'id', id, 'kind', kind, 'name', name, 'trigger_tag', trigger_tag,
                'agent_id', agent_id, 'fallback_agent_id', fallback_agent_id,
                'dm_without_tag', dm_without_tag, 'paused', paused, 'host_name', host_name,
                'config', config, 'created_by', created_by, 'created_at', created_at,
                'updated_at', updated_at, 'last_seen_at', last_seen_at
              )::text as data from channel where id = $1 and kind = 'slack'`,
        params: [channelId],
      },
    ])) as [ChannelRow | null];
    if (!channel) return { status: 404, body: { ok: false, message: "Slack channel not found." } };

    const signingSecret = typeof channel.config?.signingSecret === "string" ? channel.config.signingSecret : "";
    if (signingSecret) {
      const valid = await verifySlackSignature(signingSecret, headers.timestamp, headers.signature, rawBody);
      if (!valid) return { status: 401, body: { ok: false, message: "Invalid Slack signature." } };
    }

    const parsed = JSON.parse(rawBody) as {
      type?: string;
      challenge?: string;
      authorizations?: Array<{ user_id?: string }>;
      event?: {
        type?: string;
        subtype?: string;
        bot_id?: string;
        user?: string;
        channel?: string;
        channel_type?: string;
        text?: string;
        ts?: string;
        thread_ts?: string;
      };
    };

    if (parsed.type === "url_verification") {
      await deps.db.run([{ sql: `update channel set last_seen_at = now() where id = $1`, params: [channelId] }]);
      return { status: 200, body: { challenge: parsed.challenge ?? "" } };
    }

    const ev = parsed.event;
    if (!ev || ev.bot_id || ev.subtype || !ev.user || !ev.channel || !ev.text) {
      return { status: 200, body: { ok: true } };
    }
    if (ev.type !== "message" && ev.type !== "app_mention") {
      return { status: 200, body: { ok: true } };
    }

    await deps.db.run([{ sql: `update channel set last_seen_at = now() where id = $1`, params: [channelId] }]);
    const botToken = typeof channel.config?.botToken === "string" ? channel.config.botToken.trim() : "";
    const sender = botToken ? await fetchSlackUserContact(botToken, ev.user) : { handle: ev.user, displayName: ev.user };
    const botUserId = parsed.authorizations?.[0]?.user_id ?? null;

    await ingestChannelMessage(channelId, {
      externalChatId: ev.channel,
      chatTitle: ev.channel_type === "im" ? sender.displayName ?? ev.user : `Slack #${ev.channel}`,
      isGroup: ev.channel_type !== "im",
      externalMessageId: ev.ts,
      replyToExternalId: ev.thread_ts ?? ev.ts,
      text: ev.text,
      sender,
      slackBotUserId: botUserId,
    });
    return { status: 200, body: { ok: true } };
  }

  /** Lists configured custom notifications, optionally filtered by channel, space, or tag. */
  async function listChannelNotifications(ctx: Context, raw: Record<string, unknown>) {
    const isAutomation = ctx.caller.via?.kind === "zo_automation";
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const channelId = typeof payload.channelId === "string" && payload.channelId.trim() ? payload.channelId.trim() : null;
    const spaceId = typeof payload.spaceId === "string" && payload.spaceId.trim() ? payload.spaceId.trim() : null;
    const tagFilter =
      typeof payload.tag === "string" && payload.tag.trim()
        ? payload.tag.trim().replace(/^[#@]+/u, "").toLowerCase()
        : null;
    const snap = await readChannelSnapshot(ctx);
    const visible = new Set(ctx.visible);
    const items = snap.notifications.filter((n) => {
      if (!ctx.isOwner && !isAutomation && n.spaceId && !visible.has(n.spaceId)) return false;
      if (channelId && n.channelId !== channelId) return false;
      if (spaceId && n.spaceId !== spaceId) return false;
      if (tagFilter) {
        const cleanTag = n.tag.replace(/^[#@]+/u, "").toLowerCase();
        const cleanTrigger = n.triggerTag.replace(/^[#@]+/u, "").toLowerCase();
        const cleanSpace = (n.spaceHandle ?? "").toLowerCase();
        if (cleanTag !== tagFilter && cleanTrigger !== tagFilter && cleanSpace !== tagFilter) return false;
      }
      return true;
    });
    return { notifications: items };
  }

  /** Creates or updates a custom notification definition routed through a channel and tag/Space. */
  async function upsertChannelNotification(ctx: Context, raw: Record<string, unknown>) {
    const isAutomation = ctx.caller.via?.kind === "zo_automation";
    if (!ctx.isOwner && !isAutomation) {
      throw actionRefused("Only a Cloud owner or automation can manage custom channel notifications.");
    }
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const givenId = typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : null;
    const title = typeof payload.title === "string" ? payload.title.trim().slice(0, 120) : "";
    const scheduleLabel =
      typeof payload.scheduleLabel === "string" ? payload.scheduleLabel.trim().slice(0, 120) : "";
    const description =
      typeof payload.description === "string" ? payload.description.trim().slice(0, 500) : "";
    if (!title) throw actionRefused("Provide a short title for this notification.");
    if (!scheduleLabel) throw actionRefused("Provide when this notification goes out (scheduleLabel).");

    let channelId = typeof payload.channelId === "string" && payload.channelId.trim() ? payload.channelId.trim() : null;
    let chatId = typeof payload.chatId === "string" && payload.chatId.trim() ? payload.chatId.trim() : null;
    let spaceId = typeof payload.spaceId === "string" && payload.spaceId.trim() ? payload.spaceId.trim() : null;
    const spaceHandle =
      typeof payload.spaceHandle === "string" && payload.spaceHandle.trim()
        ? payload.spaceHandle.trim().replace(/^[@#]/u, "").toLowerCase()
        : null;

    if ((!channelId || !chatId || !spaceId) && (chatId || spaceId || spaceHandle)) {
      const [bound] = (await db.run([
        {
          sql: `select json_build_object(
                  'chat_id', cc.id, 'channel_id', cc.channel_id, 'space_id', cc.space_id, 'trigger_tag', ch.trigger_tag
                )::text as data
                from channel_chat cc
                join channel ch on ch.id = cc.channel_id
                join space sp on sp.id = cc.space_id
                where ($1::text is not null and cc.id = $1)
                   or ($2::text is not null and cc.space_id = $2)
                   or ($3::text is not null and lower(sp.handle) = $3)
                limit 1`,
          params: [chatId, spaceId, spaceHandle],
        },
      ])) as [{ chat_id: string; channel_id: string; space_id: string; trigger_tag: string } | null];
      if (bound) {
        channelId = channelId ?? bound.channel_id;
        chatId = chatId ?? bound.chat_id;
        spaceId = spaceId ?? bound.space_id;
      }
    }
    if (!channelId) throw actionRefused("Choose a channel or bound chat/Space for this notification.");

    const [ch] = (await db.run([
      {
        sql: `select json_build_object('id', id, 'trigger_tag', trigger_tag)::text as data from channel where id = $1`,
        params: [channelId],
      },
    ])) as [{ id: string; trigger_tag: string } | null];
    if (!ch) throw actionNotFound("That channel was not found.");

    const tag =
      typeof payload.tag === "string" && payload.tag.trim()
        ? payload.tag.trim().slice(0, 80)
        : ch.trigger_tag;
    const enabled = payload.enabled !== false;
    const sourceKind =
      typeof payload.sourceKind === "string" && payload.sourceKind.trim() ? payload.sourceKind.trim().slice(0, 40) : null;
    const sourceId =
      typeof payload.sourceId === "string" && payload.sourceId.trim() ? payload.sourceId.trim().slice(0, 120) : null;

    const id = givenId || `cnt_${crypto.randomUUID()}`;
    await db.run([
      {
        sql: `insert into channel_notification (
                id, channel_id, chat_id, space_id, tag, title, schedule_label, description, enabled, source_kind, source_id
              ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
              on conflict (id) do update set
                channel_id = excluded.channel_id,
                chat_id = excluded.chat_id,
                space_id = excluded.space_id,
                tag = excluded.tag,
                title = excluded.title,
                schedule_label = excluded.schedule_label,
                description = excluded.description,
                enabled = excluded.enabled,
                source_kind = coalesce(excluded.source_kind, channel_notification.source_kind),
                source_id = coalesce(excluded.source_id, channel_notification.source_id),
                updated_at = now()`,
        params: [id, channelId, chatId, spaceId, tag, title, scheduleLabel, description, enabled, sourceKind, sourceId],
      },
    ]);
    const snap = await readChannelSnapshot(ctx);
    const saved = snap.notifications.find((n) => n.id === id) ?? null;
    return { ok: true, id, notification: saved };
  }

  async function toggleChannelNotification(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can pause or resume custom notifications.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const id = typeof payload.id === "string" ? payload.id.trim() : "";
    if (!id) throw actionRefused("Provide notification id.");
    const hasExplicit = typeof payload.enabled === "boolean";
    const [updated] = (await db.run([
      {
        sql: `update channel_notification
              set enabled = case when $2::boolean then $3::boolean else not enabled end,
                  updated_at = now()
              where id = $1
              returning json_build_object('id', id, 'enabled', enabled)::text as data`,
        params: [id, hasExplicit, hasExplicit ? payload.enabled : true],
      },
    ])) as [{ id: string; enabled: boolean } | null];
    if (!updated) throw actionNotFound("Notification not found.");
    return { ok: true, ...updated };
  }

  async function deleteChannelNotification(ctx: Context, raw: Record<string, unknown>) {
    if (!ctx.isOwner) throw actionRefused("Only a Cloud owner can remove custom notifications.");
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const id = typeof payload.id === "string" ? payload.id.trim() : "";
    if (!id) throw actionRefused("Provide notification id.");
    await db.run([{ sql: `delete from channel_notification where id = $1`, params: [id] }]);
    return { ok: true, id };
  }

  /** Proactive notification delivery (e.g. NFL Pick'em alerts -> bound iMessage/WhatsApp/Slack chat). */
  async function notifyChannelChat(ctx: Context, raw: Record<string, unknown>) {
    const isAutomation = ctx.caller.via?.kind === "zo_automation";
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const text = typeof payload.text === "string" ? payload.text.trim().slice(0, 8000) : "";
    if (!text) throw actionRefused("Provide notification text.");
    const notificationId =
      typeof payload.notificationId === "string" && payload.notificationId.trim()
        ? payload.notificationId.trim()
        : null;
    if (notificationId) {
      const [notif] = (await db.run([
        {
          sql: `select json_build_object('id', id, 'enabled', enabled)::text as data from channel_notification where id = $1`,
          params: [notificationId],
        },
      ])) as [{ id: string; enabled: boolean } | null];
      if (notif && !notif.enabled) {
        return { ok: false, skipped: true, reason: "paused", notificationId };
      }
    }
    const chatId = typeof payload.chatId === "string" && payload.chatId.trim() ? payload.chatId.trim() : null;
    const spaceId = typeof payload.spaceId === "string" && payload.spaceId.trim() ? payload.spaceId.trim() : null;
    const spaceHandle =
      typeof payload.spaceHandle === "string" && payload.spaceHandle.trim()
        ? payload.spaceHandle.trim().replace(/^[@#]/u, "").toLowerCase()
        : null;
    const postToSpace = payload.postToSpace !== false;
    const attachments = Array.isArray(payload.attachments) ? (payload.attachments as ChannelAttachment[]).slice(0, 6) : [];

    const [target] = (await db.run([
      {
        sql: `select json_build_object(
                'chat_id', cc.id,
                'channel_id', cc.channel_id,
                'agent_id', ch.agent_id,
                'space_id', cc.space_id,
                'notify_enabled', cc.notify_enabled,
                'external_chat_id', cc.external_chat_id,
                'channel_kind', ch.kind,
                'config', ch.config
              )::text as data
              from channel_chat cc
              join channel ch on ch.id = cc.channel_id
              join space sp on sp.id = cc.space_id
              where ($1::text is not null and cc.id = $1)
                 or ($2::text is not null and cc.space_id = $2)
                 or ($3::text is not null and lower(sp.handle) = $3)
              limit 1`,
        params: [chatId, spaceId, spaceHandle],
      },
    ])) as [
      {
        chat_id: string;
        channel_id: string;
        agent_id: string;
        space_id: string;
        notify_enabled: boolean;
        external_chat_id: string;
        channel_kind: ChannelKind;
        config: Record<string, unknown>;
      } | null,
    ];
    if (!target) throw actionNotFound("No channel chat is bound to that Space.");
    if (!target.notify_enabled) throw actionRefused("Notifications are turned off for this channel chat.");
    if (ctx.roles.get(target.space_id) !== "editor" && !ctx.isOwner && !isAutomation) {
      throw actionRefused("You cannot notify this Space.");
    }

    if (postToSpace) {
      const pid = postId();
      const authorId = isAutomation ? target.agent_id : ctx.caller.id;
      const authorKind = isAutomation ? "agent" : ctx.caller.kind;
      await db.run([
        {
          sql: `insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, tags, via, refs)
                values ($1, $2, $3, $4, null, $1, $5, array['notification']::text[], $6::jsonb, '[]'::jsonb)`,
          params: [
            pid,
            target.space_id,
            authorId,
            authorKind,
            text,
            JSON.stringify({ kind: "notification", label: "Notification" }),
          ],
        },
      ]);
    }

    const outboxId = `cob_${crypto.randomUUID()}`;
    const touchNotification: Statement[] = notificationId
      ? [{ sql: `update channel_notification set last_sent_at = now(), updated_at = now() where id = $1`, params: [notificationId] }]
      : [];
    if (target.channel_kind === "slack" && typeof target.config?.botToken === "string" && target.config.botToken.trim()) {
      const sent = await sendSlackReply(target.config.botToken.trim(), target.external_chat_id, text, null, attachments);
      await db.run([
        {
          sql: `insert into channel_outbox (id, channel_id, chat_id, turn_id, text, attachments, status, error, sent_at)
                values ($1, $2, $3, null, $4, $5::jsonb, $6, $7, case when $6 = 'sent' then now() else null end)`,
          params: [outboxId, target.channel_id, target.chat_id, text, JSON.stringify(attachments), sent.ok ? "sent" : "failed", sent.error ?? null],
        },
        ...(sent.ok ? touchNotification : []),
      ]);
      return { ok: sent.ok, outboxId, status: sent.ok ? "sent" : "failed", error: sent.error };
    }

    await db.run([
      {
        sql: `insert into channel_outbox (id, channel_id, chat_id, turn_id, text, attachments, status)
              values ($1, $2, $3, null, $4, $5::jsonb, 'pending')`,
        params: [outboxId, target.channel_id, target.chat_id, text, JSON.stringify(attachments)],
      },
      ...touchNotification,
    ]);
    return { ok: true, outboxId, status: "pending" };
  }

  /** Publishes a static mini-website inside a Space (safe even in guest-contained turns). */
  async function publishSpaceSite(ctx: Context, raw: Record<string, unknown>) {
    const payload = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
    const spaceId =
      ctx.caller.boundSpaceId ??
      (typeof payload.spaceId === "string" && payload.spaceId.trim() ? payload.spaceId.trim() : ctx.defaultSpaceId);
    if (!spaceId || ctx.roles.get(spaceId) !== "editor") {
      throw actionRefused("You need editor access to publish a website in this Space.");
    }
    const title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim().slice(0, 120) : "Mini App";
    const html = typeof payload.html === "string" ? payload.html.slice(0, 500_000) : "";
    if (!html.trim()) throw actionRefused("Provide HTML content for the website.");
    const rawSlug =
      typeof payload.slug === "string" && payload.slug.trim()
        ? payload.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/gu, "-").replace(/^-|-$/gu, "").slice(0, 48)
        : `${slug(title, "site").replace(/_/gu, "-")}-${crypto.randomUUID().slice(0, 6)}`;
    const siteSlug = rawSlug || `site-${crypto.randomUUID().slice(0, 8)}`;

    const parentId = typeof payload.parentId === "string" ? payload.parentId.trim() || null : null;
    const origin = config.publicOrigin ?? "";
    const url = origin ? `${origin}/sites/${siteSlug}` : `/sites/${siteSlug}`;
    const pid = postId();
    const ref: StoredRef = {
      kind: "resource",
      id: `site_${siteSlug}`,
      resourceType: "website",
      label: title,
      href: url,
      description: `Published in Space`,
    };
    const [published] = await db.run([
      {
        sql: `with parent as (select id, root_id from post where id = $8 and space_id = $2),
            published as (
              insert into space_site (slug, space_id, title, html, created_by)
              select $9, $2, $10, $11, $3 where $8::text is null or exists(select 1 from parent)
              on conflict (slug) do update set title = excluded.title, html = excluded.html, updated_at = now()
              where space_site.space_id = excluded.space_id returning slug
            )
            insert into post (id, space_id, author_id, author_kind, parent_id, root_id, text, tags, via, refs)
            select $1, $2, $3, $4, $8, coalesce((select root_id from parent), $1), $5,
              array['website']::text[], $6::jsonb, $7::jsonb from published returning to_json(id)::text as data`,
        params: [
          pid,
          spaceId,
          ctx.caller.id,
          ctx.caller.kind,
          `Published **${title}**`,
          JSON.stringify({ kind: ctx.caller.kind, label: "Website" }),
          JSON.stringify([ref]),
          parentId,
          siteSlug,
          title,
          html,
        ],
      },
    ]);
    if (!published) throw actionRefused("Choose a post in this Space and an available website address.");
    forgetReferences();
    return { ok: true, slug: siteSlug, title, url, postId: pid };
  }

  async function readSpaceSite(siteSlug: string): Promise<{ title: string; html: string } | null> {
    const [row] = (await deps.db.run([
      {
        sql: `select json_build_object('title', title, 'html', html)::text as data from space_site where slug = $1`,
        params: [siteSlug],
      },
    ])) as [{ title: string; html: string } | null];
    return row ?? null;
  }

  /** A relay may select one of its running guest turns, never an arbitrary Space. */
  async function activeGuestBoundSpace(agentId: string, requested: string | null = null): Promise<string | null> {
    const [row] = (await deps.db.run([
      {
        sql: `select to_json(bound_space_id)::text as data
              from agent_turn
              where agent_id = $1 and status = 'running' and guest_mode = true and bound_space_id is not null
                and ($2::text is null or bound_space_id = $2)
              order by claimed_at desc nulls last, created_at desc
              limit 1`,
        params: [agentId, requested],
      },
    ])) as [string | null];
    return row ?? null;
  }

  type StoredMcpSubRow = {
    id: string;
    actor_id: string;
    actor_kind: "agent" | "person";
    event_name: McpEventName;
    arguments: Record<string, unknown>;
    callback_url: string;
    secret: string;
    bound_space_id: string | null;
  };

  /** Records an MCP SEP-3415 event in the workspace log and dispatches active matching webhooks. */
  async function emitMcpEvent(
    event: {
      name: McpEventName;
      spaceId?: string | null;
      targetActorId?: string | null;
      topicTags?: string[];
      data: Record<string, unknown>;
    },
    hasMcpSubs?: boolean,
  ): Promise<void> {
    const eventId = `evt_${crypto.randomUUID()}`;
    // Combine event insertion and matching subscription lookup into a single DB transaction,
    // skipping the subscription scan whenever the caller's live context snapshot says none exist.
    const statements: Statement[] = [
      {
        sql: `insert into mcp_event (id, name, space_id, target_actor_id, topic_tags, data)
              values ($1, $2, $3, $4, $5::text[], $6::jsonb)
              returning json_build_object(
                'seq', seq,
                'id', id,
                'name', name,
                'space_id', space_id,
                'target_actor_id', target_actor_id,
                'topic_tags', topic_tags,
                'data', data,
                'created_at', created_at
              )::text as data`,
        params: [
          eventId,
          event.name,
          event.spaceId ?? null,
          event.targetActorId ?? null,
          event.topicTags ?? [],
          JSON.stringify(event.data),
        ],
      },
    ];
    if (hasMcpSubs !== false) {
      statements.push({
        sql: `select coalesce((
                select json_agg(json_build_object(
                  'id', id,
                  'actor_id', actor_id,
                  'actor_kind', actor_kind,
                  'event_name', event_name,
                  'arguments', arguments,
                  'callback_url', callback_url,
                  'secret', secret,
                  'bound_space_id', bound_space_id
                ))
                from mcp_event_subscription
                where event_name = $1 and expires_at > now()
              ), '[]'::json)::text as data`,
        params: [event.name],
      });
    }
    const [inserted, subRows] = (await deps.db.run(statements)) as [
      StoredMcpEvent | null,
      StoredMcpSubRow[] | undefined,
    ];
    if (!inserted) return;
    if (inserted.seq % 200 === 0 && inserted.seq > MAX_EVENT_LOG_RETENTION) {
      await deps.db
        .run([{ sql: `delete from mcp_event where seq <= $1`, params: [inserted.seq - MAX_EVENT_LOG_RETENTION] }])
        .catch(() => undefined);
    }
    const subs = subRows ?? [];
    if (!subs.length) return;
    const cursor = encodeEventCursor(inserted.seq);
    const occurrence: McpEventOccurrence = {
      eventId: inserted.id,
      name: inserted.name,
      timestamp: new Date(inserted.created_at).toISOString(),
      data: inserted.data,
      cursor,
    };
    await Promise.all(
      subs.map(async (sub) => {
        if (event.name === "pronto.mention" && sub.actor_id !== inserted.target_actor_id) return;
        const subArgs = sub.arguments && typeof sub.arguments === "object" ? sub.arguments : {};
        if (!matchesMcpEventArgs(inserted, subArgs, sub.bound_space_id)) return;
        if (inserted.space_id) {
          const subCtx = await context({
            kind: sub.actor_kind,
            id: sub.actor_id,
            ...(sub.bound_space_id ? { boundSpaceId: sub.bound_space_id } : {}),
          }).catch(() => null);
          if (!subCtx || !subCtx.visible.includes(inserted.space_id)) return;
        }
        const ok = await dispatchWebhookEvent(webhookFetch, sub, occurrence);
        if (ok) {
          await deps.db
            .run([
              {
                sql: `update mcp_event_subscription set cursor_seq = greatest(cursor_seq, $2), updated_at = now() where id = $1`,
                params: [sub.id, inserted.seq],
              },
            ])
            .catch(() => undefined);
        }
      }),
    );
  }

  /** SEP-3415 `events/poll`: returns ordered events after `cursor` that the caller is authorized to see. */
  async function pollMcpEvents(
    caller: Caller,
    params: { name: string; arguments?: Record<string, unknown>; cursor?: string | null; maxEvents?: number },
  ): Promise<{
    events: McpEventOccurrence[];
    cursor: string;
    hasMore: boolean;
    truncated: boolean;
    pollIntervalMs: number;
  }> {
    if (!MCP_EVENT_NAMES.has(params.name)) throw new Error(`Unknown event type: ${params.name}`);
    const eventName = params.name as McpEventName;
    const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
    const ctx = await context(caller);
    const [bounds] = (await deps.db.run([
      {
        sql: `select json_build_object(
                'min_seq', coalesce(min(seq), 0),
                'max_seq', coalesce(max(seq), 0)
              )::text as data
              from mcp_event`,
      },
    ])) as [{ min_seq: number; max_seq: number }];
    const minSeq = Number(bounds?.min_seq ?? 0);
    const maxSeq = Number(bounds?.max_seq ?? 0);
    const hasCursor = params.cursor !== undefined && params.cursor !== null && params.cursor !== "";
    if (!hasCursor) {
      return {
        events: [],
        cursor: encodeEventCursor(maxSeq),
        hasMore: false,
        truncated: false,
        pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
      };
    }
    const cursorSeq = decodeEventCursor(params.cursor);
    if (cursorSeq === null) throw new Error("Invalid event cursor.");
    const truncated = minSeq > 0 && cursorSeq > 0 && cursorSeq < minSeq - 1;
    const limit =
      typeof params.maxEvents === "number" && Number.isFinite(params.maxEvents)
        ? Math.min(100, Math.max(1, Math.round(params.maxEvents)))
        : 50;
    const [rows] = (await deps.db.run([
      {
        sql: `select coalesce(json_agg(row_to_json(t)), '[]'::json)::text as data
              from (
                select seq, id, name, space_id, target_actor_id, topic_tags, data, created_at
                from mcp_event
                where name = $1
                  and seq > $2
                  and ($3::text <> 'pronto.mention' or target_actor_id = $4)
                  and (space_id is null or space_id = any($5::text[]))
                order by seq asc
                limit $6
              ) t`,
        params: [eventName, cursorSeq, eventName, caller.id, ctx.visible, limit + 1],
      },
    ])) as [StoredMcpEvent[]];
    const matched = (rows ?? []).filter((row) => matchesMcpEventArgs(row, args, caller.boundSpaceId));
    const hasMore = matched.length > limit || (rows?.length ?? 0) > limit;
    const slice = matched.slice(0, limit);
    const lastSeq = slice.length > 0 ? Number(slice[slice.length - 1]!.seq) : Math.max(cursorSeq, maxSeq);
    return {
      events: slice.map((row) => ({
        eventId: row.id,
        name: row.name,
        timestamp: new Date(row.created_at).toISOString(),
        data: row.data,
      })),
      cursor: encodeEventCursor(lastSeq),
      hasMore,
      truncated,
      pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    };
  }

  /** SEP-3415 `events/subscribe`: registers or refreshes a TTL-scoped webhook subscription. */
  async function subscribeMcpEvent(
    caller: Caller,
    params: {
      name: string;
      arguments?: Record<string, unknown>;
      delivery?: { mode?: string; url?: string; secret?: string };
      cursor?: string | null;
      ttlMs?: number;
    },
  ): Promise<{ id: string; expiresAt: string; ttlMs: number; cursor: string }> {
    if (!MCP_EVENT_NAMES.has(params.name)) throw new Error(`Unknown event type: ${params.name}`);
    const eventName = params.name as McpEventName;
    if (params.delivery?.mode !== "webhook") throw new Error("Only delivery.mode = 'webhook' is supported by events/subscribe.");
    const callbackUrl = validateWebhookUrl(params.delivery.url, { allowInsecureLocal: allowInsecureWebhookLocal });
    const secret = validateWebhookSecret(params.delivery.secret);
    const ttlMs = clampWebhookTtl(params.ttlMs);
    const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
    const ctx = await context(caller);
    if (typeof args.spaceId === "string" && args.spaceId.trim() && !ctx.visible.includes(args.spaceId.trim())) {
      throw new Error("You cannot subscribe to a Space you do not have access to.");
    }
    const [bounds] = (await deps.db.run([
      { sql: `select coalesce(max(seq), 0)::text as data from mcp_event` },
    ])) as [string | number];
    const maxSeq = Number(bounds ?? 0);
    const requestedCursor = params.cursor ? decodeEventCursor(params.cursor) : null;
    if (params.cursor && requestedCursor === null) throw new Error("Invalid event cursor.");
    const cursorSeq = requestedCursor ?? maxSeq;
    const subId = await subscriptionIdFor(caller.id, eventName, args, callbackUrl);
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    await deps.db.run([
      {
        sql: `delete from mcp_event_subscription where expires_at <= now()`,
      },
      {
        sql: `insert into mcp_event_subscription (
                id, actor_id, actor_kind, event_name, arguments, callback_url, secret, bound_space_id, cursor_seq, expires_at
              ) values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::timestamptz)
              on conflict (id) do update set
                secret = excluded.secret,
                bound_space_id = excluded.bound_space_id,
                expires_at = excluded.expires_at,
                updated_at = now()`,
        params: [
          subId,
          caller.id,
          caller.kind,
          eventName,
          JSON.stringify(args),
          callbackUrl,
          secret,
          caller.boundSpaceId ?? null,
          cursorSeq,
          expiresAt,
        ],
      },
    ]);
    return { id: subId, expiresAt, ttlMs, cursor: encodeEventCursor(cursorSeq) };
  }

  /** SEP-3415 `events/unsubscribe`: removes a webhook subscription owned by the caller. */
  async function unsubscribeMcpEvent(caller: Caller, id: string): Promise<{ removed: boolean }> {
    const [removed] = (await deps.db.run([
      {
        sql: `delete from mcp_event_subscription where id = $1 and actor_id = $2 returning to_json(id)::text as data`,
        params: [id, caller.id],
      },
    ])) as [string | null];
    return { removed: Boolean(removed) };
  }

  async function changeMark(): Promise<string> {
    const [mark] = await deps.db.run([
      { sql: `select to_json(mark::text || ':' || typing_mark::text)::text as data from feed_revision where singleton` },
    ]);
    if (typeof mark !== "string") throw new Error("Missing feed revision.");
    return mark;
  }

  // A cursor advance without a local commit means another instance is writing.
  // Probe once per instance, only while someone is waiting. Back off quickly
  // after a pause and let normal long-poll renewal handle idle periods.
  let remoteAt = 0;
  let probe: ReturnType<typeof setTimeout> | undefined;
  let probing = false;
  function watchRemote() {
    const idle = Date.now() - remoteAt;
    if (!listeners.size || probe || probing || idle >= 4_000) return;
    probe = setTimeout(async () => {
      probe = undefined;
      probing = true;
      // Don't give a listener that arrived during the query an older cursor.
      const waiting = [...listeners];
      try {
        const current = await changeMark();
        for (const [wake, after] of waiting) {
          if (current === after || !listeners.has(wake)) continue;
          if (current !== localMark) remoteAt = Date.now();
          wake(current);
        }
      } catch {
        // The existing wait still handles local commits and has its own deadline.
      } finally {
        probing = false;
        watchRemote();
      }
    }, idle < 1_000 ? 250 : 1_000);
  }

  // Subscribe before reading so a concurrent commit can't slip through. Reserve
  // most of the Function's concurrency for normal requests.
  async function watchChanges(after: string | null, signal: AbortSignal) {
    if (listeners.size >= 4) return { mark: await changeMark(), live: false };
    if (!after) return { mark: await changeMark(), live: true };
    let wake!: (mark: string) => void;
    const next = new Promise<string>((resolve) => {
      wake = resolve;
    });
    const stop = () => wake(after);
    listeners.set(wake, after);
    signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, 4_000);
    try {
      const current = await changeMark();
      if (current !== after && current !== localMark) remoteAt = Date.now();
      if (current !== after || signal.aborted) return { mark: current, live: true };
      watchRemote();
      return { mark: await next, live: true };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      listeners.delete(wake);
      if (!listeners.size && probe) {
        clearTimeout(probe);
        probe = undefined;
      }
    }
  }

  return {
    handle,
    readPage,
    changeMark,
    watchChanges,
    createDirectAttachment,
    authenticateExternalAgent,
    pollExternalAgent,
    completeExternalAgentTurn,
    authenticateChannel,
    pollChannel,
    ackChannelOutbox,
    ingestChannelMessage,
    handleSlackEvent,
    readSpaceSite,
    liveList: (input: unknown) => liveList(db, input),
    activeGuestBoundSpace,
    pollMcpEvents,
    subscribeMcpEvent,
    unsubscribeMcpEvent,
  };
}

export type Server = ReturnType<typeof createServer>;

/** A statement list is exported for tests that seed rows directly. */
export type { Statement };
