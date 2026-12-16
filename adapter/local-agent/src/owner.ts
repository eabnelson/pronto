import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runnerPath, type AgentConfig } from "./config";
import type { PollResponse, PollTurn } from "./runner";

type Owner = NonNullable<AgentConfig["zoOwner"]>;
type Subject = { type: string; id: string };
type Membership = {
  workspace_id: string;
  caller?: { workspace_membership: string; principal: Subject; authorizes_as: Subject };
};
export function localAccess(access: unknown, hasToken = false) {
  if (access === undefined) return hasToken ? "full" : "owner";
  if (access !== "owner" && access !== "contained" && access !== "full") {
    throw new Error("Choose --access owner, full or contained.");
  }
  if (hasToken && access !== "full") throw new Error("--zo-token requires --access full.");
  return access;
}

export function agentSpaces(flags: Record<string, string | boolean>) {
  const role = flags.role ?? "editor";
  if (role !== "editor" && role !== "viewer") throw new Error("Choose --role editor or viewer.");
  if (flags["no-everywhere"] !== undefined) {
    if (flags["no-everywhere"] !== true) throw new Error("--no-everywhere takes no value.");
    if (flags.spaces !== undefined || flags.role !== undefined) throw new Error("Use --no-everywhere on its own.");
    return { everywhereRole: null };
  }
  if (flags.spaces === undefined) return { everywhereRole: role };
  const spaceIds = typeof flags.spaces === "string" ? flags.spaces.split(",").map((id) => id.trim()) : [];
  if (!spaceIds.length || spaceIds.some((id) => !id || id === "*")) throw new Error("Provide --spaces with comma-separated Space IDs.");
  return { spaceIds, role };
}

export function zoEnvironment() {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: runnerPath() };
  // A bearer in the parent environment takes precedence even over an explicit profile.
  delete env.ZO_CLOUD_ACCESS_TOKEN;
  delete env.ZO_SYSTEM_API_ORIGIN;
  return env;
}

export function ownerMatches(status: Membership, workspace: string, owner: Owner) {
  const caller = status.caller;
  return status.workspace_id === workspace && caller?.workspace_membership === "owner" &&
    caller.principal?.type === "user" && caller.principal.id === owner.id &&
    caller.authorizes_as?.type === "user" && caller.authorizes_as.id === owner.id;
}
async function zoJson<T>(args: string[], workspace: string, profile: string): Promise<T> {
  const { stdout } = await promisify(execFile)("zo", [...args, "--workspace", workspace, "--profile", profile, "--json"], {
    env: zoEnvironment(), timeout: 15_000, maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout) as T;
}

export async function verifyOwnerProfile(workspace: string, owner: Owner) {
  // One live lookup checks both the effective identity and current ownership.
  const status = await zoJson<Membership>(["workspace", "get"], workspace, owner.profile).catch(() => null);
  if (!status || !ownerMatches(status, workspace, owner)) {
    throw new Error("Zo owner sign-in required. Run zo login --profile " + owner.profile + " --workspace " + workspace +
      " as the person who added this agent, then retry.");
  }
}
/** Zo owns the sign-in, renewal and revocation. Never copy the person's token into Pronto. */
export async function connectOwner(poll: PollResponse, endpoint: string, requested?: string): Promise<Owner> {
  const workspace = poll.workspaceId;
  const id = poll.agent.createdBy;
  if (!id || poll.agent.accessMode !== "full" || !["gemini", "claude", "codex"].includes(poll.agent.runtime) ||
      !/^wsp_[a-zA-Z0-9_-]+$/.test(workspace)) {
    throw new Error("Could not verify the agent's Cloud owner. Update the Cloud adapter or choose --access contained.");
  }
  if (!Bun.which("zo", { PATH: runnerPath() })) throw new Error("Install the Zo CLI for owner access, or use --access contained.");
  const profile = requested ?? "pronto-" + workspace;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error("Invalid Zo profile name.");
  const owner = { id, profile };
  try {
    await verifyOwnerProfile(workspace, owner);
  } catch (error) {
    if (requested || !process.stdin.isTTY) throw error;
    console.log("Sign in to Zo as the owner who added this agent. Choose your personal identity for this Zo Cloud.");
    const login = Bun.spawn(["zo", "login", "--profile", profile, "--workspace", workspace], {
      env: zoEnvironment(), stdin: "inherit", stdout: "inherit", stderr: "inherit",
    });
    if (await login.exited !== 0) throw error;
    await verifyOwnerProfile(workspace, owner);
  }
  // Never let an arbitrary poll endpoint supply prompts to an owner process.
  type Site = { slug: string; generated_hostname: string };
  let cursor: string | null = null;
  do {
    const page: { items: Site[]; next_cursor: string | null } = await zoJson<{ items: Site[]; next_cursor: string | null }>(
      ["website", "list", ...(cursor ? ["--cursor", cursor] : [])], workspace, profile,
    ).catch(() => { throw new Error("Zo could not verify the Cloud's Pronto site."); });
    if (page.items.some(site => site.slug === "zo-feed" && endpoint === "https://" + site.generated_hostname)) return owner;
    cursor = page.next_cursor;
  } while (cursor);
  throw new Error("This endpoint is not the signed-in Cloud's Pronto site.");
}

/** Select privileges afresh for every claimed turn, including follow-ups and fallbacks. */
export function routeTurn(config: AgentConfig, poll: PollResponse, turn: PollTurn) {
  if (!poll.ok || poll.workspaceId !== config.workspaceId || poll.agent.id !== config.id ||
      poll.agent.runtime !== config.runtime || poll.agent.paused || !turn.spaceId || !turn.rootId ||
      (turn.boundSpaceId && turn.boundSpaceId !== turn.spaceId)) {
    throw new Error("Agent identity or turn scope changed.");
  }
  const owner = config.zoOwner;
  if (owner && (!owner.id || poll.agent.createdBy !== owner.id)) throw new Error("Agent creator changed.");
  const full = !config.containedOnly && config.accessMode === "full" && poll.agent.accessMode === "full";
  const shared = turn.guestMode || turn.channelId || turn.channelKind || turn.boundSpaceId;
  if (owner && full && !shared && turn.askedBy === owner.id && turn.directPost === true) {
    return { config, sessionKey: `owner:${owner.id}:${turn.rootId}`, scope: null };
  }
  if (!owner && full && !shared) return { config, sessionKey: turn.rootId, scope: null };
  if (owner && config.runtime === "gemini") throw new Error("Gemini owner runners require a direct owner post.");
  const contained: AgentConfig = { ...config, accessMode: "contained", zoToken: null, containedOnly: true };
  delete contained.zoOwner;
  return {
    config: contained,
    sessionKey: null,
    scope: { spaceId: turn.spaceId, rootId: turn.rootId, guest: Boolean(turn.guestMode || turn.boundSpaceId) },
  };
}
