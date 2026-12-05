import { PGlite } from "@electric-sql/pglite";
import type { AgentOutcome, AgentRunner } from "./agents";
import { createServer, type Server } from "./core";
import { migrate, SqlError, type Db, type Statement } from "./db";
import type { Directory, DirectoryState, GroupAdmin } from "./directory";
import { UploadNotFinished, type FileStore } from "./files";
import type { TagSource, WorkspaceTag } from "./tags";

/**
 * The workspace server on this computer: Postgres in memory and a made-up
 * workspace. For tests and for trying the screens without Zo; nothing leaves
 * the process and nothing is kept between runs.
 */
export function localDb(): Db {
  const pg = new PGlite();
  const run = async (statements: readonly Statement[]) => {
    try {
      return await pg.transaction(async (tx) => {
        const out: unknown[] = [];
        for (const { sql, params } of statements) {
          const result = await tx.query<{ data?: unknown }>(sql, [...(params ?? [])]);
          const value = result.rows[0]?.data;
          out.push(typeof value === "string" ? JSON.parse(value) : (value ?? null));
        }
        return out;
      });
    } catch (error) {
      const pgError = error as { code?: string; message?: string; constraint?: string };
      if (typeof pgError.code === "string" && pgError.code.length === 5)
        throw new SqlError(pgError.code, pgError.message ?? "", pgError.constraint ?? null);
      throw error;
    }
  };
  return { run, migrate: async (statements) => void (await run(statements)) };
}

/** A sample workspace of made-up people and agents. */
export const SAMPLE_WORKSPACE: DirectoryState = {
  workspaceName: "Sample workspace",
  people: [
    {
      id: "usr_alex",
      name: "Alex Rivera",
      email: "alex@example.test",
      picture: null,
      owner: true,
      defaultAgentId: null,
    },
    { id: "usr_sam", name: "Sam Okafor", email: "sam@example.test", picture: null, owner: false, defaultAgentId: null },
    {
      id: "usr_jo",
      name: "Jo Lindqvist",
      email: "jo@example.test",
      picture: null,
      owner: false,
      defaultAgentId: "agt_jo_own",
    },
  ],
  agents: [
    { id: "agt_scout", name: "Scout", description: "Finds things out and reports back.", model: null },
    { id: "agt_ledger", name: "Ledger", description: "Keeps the numbers straight.", model: null },
  ],
};

export function localDirectory(
  state: DirectoryState = SAMPLE_WORKSPACE,
  groups: Record<string, string[]> = {},
): Directory {
  return {
    load: async () => state,
    groupMembers: async (groupId) => new Set(groups[groupId] ?? []),
    forgetGroup: () => {},
  };
}

/** Stand-in Zo groups, kept in `groups`: the same record a `localDirectory` reads. */
export function localGroups(groups: Record<string, string[]> = {}): GroupAdmin & { groups: Record<string, string[]> } {
  return {
    groups,
    async create(name) {
      const id = `grp_${Object.keys(groups).length + 1}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
      groups[id] = [];
      return id;
    },
    async add(groupId, member) {
      if (!groups[groupId]) throw new Error("no such group");
      if (!groups[groupId].includes(member.id)) groups[groupId].push(member.id);
    },
    async remove(groupId, member) {
      if (!groups[groupId]) throw new Error("no such group");
      groups[groupId] = groups[groupId].filter((id) => id !== member.id);
    },
    async retire(groupId) {
      delete groups[groupId];
    },
  };
}

/**
 * Stand-in agents: each message is answered by `reply`, once `delayMs` has
 * passed. `reply` returns the agent's words, or throws to fail the turn.
 * `sent` keeps what each agent was sent, for tests to read.
 */
export function localAgents(
  reply: (agentId: string, text: string) => string = (_agent, text) =>
    `Here is what I can add (a sample agent's answer). You sent ${text.length} characters.`,
  delayMs = 0,
): AgentRunner & { sent: { agentId: string; sessionId: string; text: string }[] } {
  const sessions = new Map<string, { turnId: string; at: number; agentId: string; text: string }[]>();
  const sent: { agentId: string; sessionId: string; text: string }[] = [];
  return {
    sent,
    async send(agentId, text, sessionId) {
      const id = sessionId ?? `ses_${crypto.randomUUID()}`;
      const turns = sessions.get(id) ?? [];
      const turnId = `turn_${crypto.randomUUID()}`;
      turns.push({ turnId, at: Date.now(), agentId, text });
      sessions.set(id, turns);
      sent.push({ agentId, sessionId: id, text });
      return { sessionId: id, messageId: `msg_${turnId}` };
    },
    async outcome(sessionId, settledTurnIds): Promise<AgentOutcome> {
      const turn = (sessions.get(sessionId) ?? []).find((candidate) => !settledTurnIds.includes(candidate.turnId));
      if (!turn || Date.now() - turn.at < delayMs) return { state: "running" };
      try {
        return { state: "completed", turnId: turn.turnId, text: reply(turn.agentId, turn.text) };
      } catch (error) {
        return { state: "failed", turnId: turn.turnId, reason: error instanceof Error ? error.message : "failed" };
      }
    },
  };
}

/**
 * Stand-in file store: bytes kept in memory. `put` is what sending an
 * upload's bytes does, and `bytes` what fetching a file's address returns.
 */
export type LocalFiles = FileStore & {
  put(uploadId: string, bytes: Uint8Array): boolean;
  /** One piece of a big upload, which must come in order, as the store takes them. */
  putPiece(uploadId: string, bytes: Uint8Array, range: { first: number; last: number; total: number }): boolean;
  bytes(fileId: string): Uint8Array | null;
  /** Puts a file in the store as if an earlier install had kept it. */
  keep(fileId: string, bytes: Uint8Array): void;
};
export function localFiles(): LocalFiles {
  const uploads = new Map<string, { size: number; bytes: Uint8Array | null; pieces?: Uint8Array[]; got?: number }>();
  const kept = new Map<string, Uint8Array>();
  const files: LocalFiles = {
    place: "local_folder",
    async prepare(file) {
      const uploadId = `upl_${file.id}`;
      uploads.set(uploadId, { size: file.size, bytes: null });
      return { uploadId, uploadUrl: `local-upload:${uploadId}` };
    },
    async save(uploadId) {
      const upload = uploads.get(uploadId);
      if (!upload?.bytes) throw new UploadNotFinished("The upload has not finished.");
      const fileId = `fil_${uploadId.slice(4)}`;
      kept.set(fileId, upload.bytes);
      uploads.delete(uploadId);
      return { fileId };
    },
    async address(fileId) {
      if (!kept.has(fileId)) throw new Error("not_found");
      return `local-file:${fileId}`;
    },
    async remove(fileId) {
      if (!kept.delete(fileId)) throw new Error("not_found");
    },
    put(uploadId, bytes) {
      const upload = uploads.get(uploadId);
      if (!upload || upload.size !== bytes.length) return false;
      upload.bytes = bytes;
      return true;
    },
    putPiece(uploadId, bytes, range) {
      const upload = uploads.get(uploadId);
      if (!upload || upload.size !== range.total || (upload.got ?? 0) !== range.first) return false;
      upload.pieces = [...(upload.pieces ?? []), bytes];
      upload.got = range.last + 1;
      if (upload.got === upload.size) {
        const whole = new Uint8Array(upload.size);
        let at = 0;
        for (const piece of upload.pieces) whole.set(piece, (at += piece.length) - piece.length);
        upload.bytes = whole;
      }
      return true;
    },
    bytes: (fileId) => kept.get(fileId) ?? null,
    async read(fileId) {
      const bytes = kept.get(fileId);
      if (!bytes) throw new Error("not_found");
      return bytes;
    },
    async write(file, bytes) {
      const reserved = await files.prepare(file);
      files.put(reserved.uploadId, bytes);
      return files.save(reserved.uploadId);
    },
    keep(fileId, bytes) {
      kept.set(fileId, bytes);
    },
  };
  return files;
}

/** The sample workspace's tags, as Zo would list them: some one word, some not. */
export const SAMPLE_TAGS: WorkspaceTag[] = [
  { id: "tag_launch", name: "launch" },
  { id: "tag_branding", name: "branding" },
  { id: "tag_design", name: "design" },
  { id: "tag_research", name: "research" },
  { id: "tag_onboarding", name: "onboarding" },
  { id: "tag_brand_refresh", name: "Brand refresh" },
  { id: "tag_type_note", name: "type:note" },
  { id: "tag_q4_planning", name: "Q4 planning" },
];

/** Stand-in workspace tags, kept in `tags`: change the list as someone would change tags in Zo. */
export function localTags(tags: WorkspaceTag[] = SAMPLE_TAGS.map((tag) => ({ ...tag }))): TagSource & {
  tags: WorkspaceTag[];
} {
  return { tags, list: async () => tags.map((tag) => ({ ...tag })) };
}

export const LOCAL_WORKSPACE_ID = "wsp_local";

/** Who the sample workspace's owner has put in every Space, so its feed has more than one voice. */
export const SAMPLE_EVERYWHERE = { editors: ["usr_sam", "agt_scout"], viewers: ["usr_jo"] };

export async function createLocalServer(
  options: {
    directory?: Directory;
    agents?: AgentRunner;
    groups?: GroupAdmin & { groups?: Record<string, string[]> };
    files?: LocalFiles;
    /**
     * People and agents in every Space from the start, as an owner would put
     * them. Kept in the groups record, so pass the same one to a `directory`
     * of your own.
     */
    everywhere?: { editors?: string[]; viewers?: string[] };
    agentsGroupId?: string;
    tags?: TagSource;
    tagsTtlMs?: number;
  } = {},
): Promise<{ server: Server; db: Db; files: LocalFiles }> {
  const db = localDb();
  await migrate(db);
  const groups = localGroups();
  const files = options.files ?? localFiles();
  if (options.everywhere) {
    const record = options.groups?.groups ?? groups.groups;
    record.grp_every_editors = [...(options.everywhere.editors ?? [])];
    record.grp_every_viewers = [...(options.everywhere.viewers ?? [])];
    await db.run([
      {
        sql: `insert into workspace_role (role, group_id)
              values ('editor', 'grp_every_editors'), ('viewer', 'grp_every_viewers')`,
      },
    ]);
  }
  const server = createServer({
    db,
    directory: options.directory ?? localDirectory(SAMPLE_WORKSPACE, groups.groups),
    config: { workspaceId: LOCAL_WORKSPACE_ID, agentsGroupId: options.agentsGroupId, tagsTtlMs: options.tagsTtlMs },
    agents: options.agents ?? localAgents(undefined, 4000),
    groups: options.groups ?? groups,
    files,
    tags: options.tags ?? localTags(),
  });
  return { server, db, files };
}
