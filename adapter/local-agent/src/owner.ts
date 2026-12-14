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
    throw new Error("Could not verify the agent's workspace owner. Update the workspace adapter or choose --access contained.");
  }
  if (!Bun.which("zo", { PATH: runnerPath() })) throw new Error("Install the Zo CLI for owner access, or use --access contained.");
  const profile = requested ?? "pronto-" + workspace;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error("Invalid Zo profile name.");
  const owner = { id, profile };
  try {
    await verifyOwnerProfile(workspace, owner);
  } catch (error) {
    if (requested || !process.stdin.isTTY) throw error;
    console.log("Sign in to Zo as the owner who added this agent. Choose your personal identity for this workspace.");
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
    ).catch(() => { throw new Error("Zo could not verify the workspace's Pronto site."); });
    if (page.items.some(site => site.slug === "zo-feed" && endpoint === "https://" + site.generated_hostname)) return owner;
    cursor = page.next_cursor;
  } while (cursor);
  throw new Error("This endpoint is not the signed-in workspace's Pronto site.");
}

export function checkOwnerTurn(config: AgentConfig, poll: PollResponse, turn: PollTurn) {
  const owner = config.zoOwner;
  if (!owner || poll.agent.createdBy !== owner.id || poll.agent.id !== config.id ||
      poll.workspaceId !== config.workspaceId || config.accessMode !== "full" || poll.agent.accessMode !== "full" ||
      turn.askedBy !== owner.id || turn.directPost !== true || turn.channelId || turn.guestMode || turn.boundSpaceId) {
    throw new Error("This personal agent accepts direct Pronto requests from its workspace owner only.");
  }
}
