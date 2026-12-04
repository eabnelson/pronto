import { zoInvoke, type ZoClient } from "./db";

/** A person in the workspace, as Zo lists them. */
export type Person = {
  id: string;
  name: string;
  email: string | null;
  picture: string | null;
  owner: boolean;
  defaultAgentId: string | null;
};
/** An agent the server can see. A person's default agent is theirs alone and is left out. */
export type AgentInfo = { id: string; name: string; description: string; model: string | null };

/**
 * What a person's or agent's role in the workspace makes them in every Space,
 * by id: an Editor or a Viewer. Someone with no role in the workspace is left
 * out, and is only in the Spaces they were added to.
 */
export type Standing = Record<string, "editor" | "viewer">;

export type DirectoryState = { workspaceName: string; people: Person[]; agents: AgentInfo[]; standing: Standing };

/** Who is in the workspace. The server asks with its own identity, because a plain member cannot list anyone. */
export interface Directory {
  load(): Promise<DirectoryState>;
  /** The ids of a Zo group's members: people and agents. */
  groupMembers(groupId: string): Promise<Set<string>>;
  /** Drops what is remembered of a group, after its members were changed. */
  forgetGroup(groupId: string): void;
}

export type GroupMember = { type: "user" | "agent"; id: string };

/**
 * Makes and changes the Zo groups behind a Space's Viewers and Editors. The
 * server does this with its own identity, and only ever to groups it made:
 * their ids are the ones kept on the Space.
 */
export interface GroupAdmin {
  create(name: string): Promise<string>;
  add(groupId: string, member: GroupMember): Promise<void>;
  remove(groupId: string, member: GroupMember): Promise<void>;
  /** Empties the group and deletes it. Zo keeps a group that still holds grants; that is not an error here. */
  retire(groupId: string): Promise<void>;
}

const TTL_MS = 60_000;
function cached<T>(read: () => Promise<T>): () => Promise<T> {
  let at = 0;
  let value: Promise<T> | null = null;
  return () => {
    if (!value || Date.now() - at > TTL_MS) {
      at = Date.now();
      const next = read();
      value = next;
      // A failed read is not kept, so the next call asks again.
      next.catch(() => {
        if (value === next) value = null;
      });
    }
    return value;
  };
}

async function pages<T>(zo: ZoClient, action: string, input: unknown, key: string, filter?: unknown): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await zoInvoke<Record<string, unknown>>(zo, action, input, {
      limit: 200,
      ...(filter ? { filter } : {}),
      ...(cursor ? { cursor } : {}),
    });
    rows.push(...((result[key] as T[] | undefined) ?? []));
    if (typeof result.next_cursor !== "string" || !result.next_cursor) break;
    cursor = result.next_cursor;
  }
  return rows;
}

type ZoMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  picture: string | null;
  default_agent_id: string | null;
};
type ZoAgent = {
  id: string;
  display_name: string;
  description?: string | null;
  configuration?: { model?: string | null } | null;
};
type ZoGroupMember = { member?: { type?: string; id?: string } };
type ZoGrant = { assignee?: { type?: string; id?: string }; expires_at?: string | null; activation?: string };

/**
 * Zo's workspace roles, as what they make someone in a Space. Edit, Create
 * and Full access change things, so they post; Read, View and Use look.
 */
const WORKSPACE_ROLES: Record<string, "editor" | "viewer"> = {
  role_zo_full_access: "editor",
  role_zo_edit: "editor",
  role_zo_create: "editor",
  role_zo_read_only: "viewer",
  role_zo_view: "viewer",
  role_zo_use: "viewer",
};

export function zoGroups(zo: ZoClient, workspaceId: string): GroupAdmin {
  const revision = async (groupId: string) =>
    (await zoInvoke<{ revision: number }>(zo, "zo.group.get", { group_id: groupId })).revision;
  // A change names the revision it expects, so one made at the same moment by someone else is tried once more.
  const change = async (action: string, groupId: string, member: GroupMember) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await zoInvoke(zo, action, { group_id: groupId, expected_revision: await revision(groupId), member });
        return;
      } catch (error) {
        if (attempt >= 1) throw error;
      }
    }
  };
  return {
    async create(name) {
      return (await zoInvoke<{ id: string }>(zo, "zo.group.create", { workspace_id: workspaceId, name })).id;
    },
    add: (groupId, member) => change("zo.group.add_member", groupId, member),
    remove: (groupId, member) => change("zo.group.remove_member", groupId, member),
    async retire(groupId) {
      const rows = await pages<ZoGroupMember>(zo, "zo.group.list_members", { group_id: groupId }, "members");
      for (const row of rows)
        if (row.member?.id && (row.member.type === "user" || row.member.type === "agent"))
          await change("zo.group.remove_member", groupId, { type: row.member.type, id: row.member.id });
      await zoInvoke(zo, "zo.group.delete", { group_id: groupId, expected_revision: await revision(groupId) });
    },
  };
}

export function zoDirectory(
  zo: ZoClient,
  config: { workspaceId: string; workspaceName: string; ownersGroupId: string },
): Directory {
  const groups = new Map<string, () => Promise<Set<string>>>();
  const groupMembers = (groupId: string) => {
    let read = groups.get(groupId);
    if (!read) {
      read = cached(async () => {
        const rows = await pages<ZoGroupMember>(zo, "zo.group.list_members", { group_id: groupId }, "members");
        return new Set(rows.map((row) => row.member?.id ?? "").filter(Boolean));
      });
      groups.set(groupId, read);
    }
    return read();
  };
  /**
   * Who holds a workspace role, directly or through a group. A role that
   * cannot be read gives nobody anything: each Space's own lists still apply.
   */
  const standing = async (): Promise<Standing> => {
    const scope = { type: "workspace", id: config.workspaceId };
    const held: Standing = {};
    const give = (id: string, role: "editor" | "viewer") => {
      if (held[id] !== "editor") held[id] = role;
    };
    await Promise.all(
      Object.entries(WORKSPACE_ROLES).map(async ([roleId, role]) => {
        const grants = await pages<ZoGrant>(zo, "zo.grant.list", { workspace_id: config.workspaceId }, "grants", {
          scope,
          role_id: roleId,
        }).catch((error) => {
          console.error("workspace role not read", roleId, error instanceof Error ? error.message : error);
          return [] as ZoGrant[];
        });
        for (const grant of grants) {
          const { type, id } = grant.assignee ?? {};
          if (!id || (grant.expires_at && Date.parse(grant.expires_at) <= Date.now())) continue;
          if (grant.activation && grant.activation !== "principal") continue;
          if (type === "user" || type === "agent") give(id, role);
          else if (type === "group")
            for (const member of await groupMembers(id).catch(() => new Set<string>())) give(member, role);
        }
      }),
    );
    return held;
  };
  const load = cached(async (): Promise<DirectoryState> => {
    const [members, agents, owners, roles] = await Promise.all([
      pages<ZoMember>(zo, "zo.workspace.member.list", { workspace_id: config.workspaceId }, "members"),
      pages<ZoAgent>(zo, "zo.agent.list", { workspace_id: config.workspaceId }, "agents"),
      groupMembers(config.ownersGroupId),
      standing(),
    ]);
    const defaults = new Set(members.map((member) => member.default_agent_id).filter(Boolean));
    return {
      workspaceName: config.workspaceName,
      standing: roles,
      people: members.map((member) => ({
        id: member.user_id,
        name: member.display_name?.trim() || member.email?.split("@")[0] || "Member",
        email: member.email,
        picture: member.picture,
        owner: owners.has(member.user_id),
        defaultAgentId: member.default_agent_id,
      })),
      agents: agents
        .filter((agent) => !defaults.has(agent.id))
        .map((agent) => ({
          id: agent.id,
          name: agent.display_name,
          description: agent.description ?? "",
          model: agent.configuration?.model ?? null,
        })),
    };
  });
  return { load, groupMembers, forgetGroup: (groupId) => void groups.delete(groupId) };
}
