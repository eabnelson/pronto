/**
 * Setting up Zo Feed in a workspace, as the owner who signed in.
 *
 * Everything is made with the owner's own Zo access: one protected database,
 * one protected Function (the workspace server), the Website the app reaches
 * it through, a protected Knowledge folder for files, one group for agents,
 * and the grants that let the server do its work and let members find it.
 *
 * Nothing is remembered here. Each step looks at what the workspace already
 * has and makes only what is missing, so a setup that stopped half way is
 * finished by starting it again, and running it on a workspace that is already
 * set up changes nothing. The same steps bring an installed server up to the
 * one this app carries, or teach it to accept this app's sign-in.
 *
 * This file knows nothing of Next.js or of a session, so it can be tested
 * against a made-up Zo.
 */
import { createHash } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";

import { AGENT_GUIDE_NAME, agentGuide } from "./agent-guide";

export type Zo = <T = unknown>(
  action: string,
  input: Record<string, unknown>,
  query?: Record<string, unknown>,
) => Promise<T>;

/** What a workspace server says about itself at `/health`. */
export type Health = { version: string; serves: boolean; clients?: string[] };

export type SetupDeps = {
  zo: Zo;
  /** Sends the server's archive to the address Zo gave for it. */
  put(url: string, headers: Record<string, string>, body: Uint8Array): Promise<void>;
  /** A workspace server's own answer, or null when nothing answers there. */
  health(host: string, workspaceId: string): Promise<Health | null>;
  /** The sign-in client the installed server must accept: this app's. */
  clientId: string;
  /** The server this app carries, built once for every workspace. */
  template: { version: string; digest: string; source: string };
  now?: () => number;
};

type Ids = {
  databaseId: string;
  functionId: string;
  /** Earlier protected servers, removed once the Website points at the new one. */
  retiring?: string[];
  websiteId: string;
  host: string;
  ownersGroupId: string;
  agentsGroupId: string;
  folderId: string;
  workspaceName: string;
};

/**
 * Where a setup has got to. The app hands it back with each call so a step is
 * not looked up twice. It holds ids only, and every call is made with the
 * person's own Zo access, so a made-up one can do nothing they could not.
 */
export type SetupCursor = {
  ids?: Ids;
  version?: string;
  buildId?: string;
  deploymentId?: string;
  /** When the build was asked for, to give up on one that never finishes. */
  since?: number;
};

export const SETUP_STEPS = ["prepare", "upload", "build", "start", "connect"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export type SetupProgress =
  | { state: "working"; step: SetupStep; cursor: SetupCursor; waitMs: number }
  | { state: "ready"; host: string; version: string }
  | { state: "not_owner" }
  | { state: "failed"; step: SetupStep; message: string; cursor: SetupCursor };

const NAMES = {
  database: "Zo Feed",
  function: "Zo Feed server",
  website: "Zo Feed",
  slug: "zo-feed",
  folder: "Zo Feed uploads",
  agents: "Zo Feed participants",
};
const DESCRIPTIONS = {
  database:
    "Zo Feed's own data for this workspace: Spaces, Posts, replies, likes, Topics and notifications. Only the Zo Feed server reads and writes it.",
  function:
    'Zo Feed, this workspace\'s social feed of Posts in Spaces. Anyone in the workspace, and their agents, can read the feed and post to it by invoking this Function with {"action": "<name>", "input": {...}}; start with {"action": "guide"}, which lists your Spaces and every action. The Zo Feed app reaches it through the zo-feed Website.',
  website:
    "The address the Zo Feed app uses to reach this workspace's feed server. It checks each request's Zo sign-in itself; there is nothing to browse here.",
};
const REQUIREMENTS = {
  runtime: "node22",
  cpu: 1,
  memory_mb: 512,
  timeout_seconds: 60,
  min_instances: 0,
  max_instances: 2,
  concurrency: 20,
};
const ENTRYPOINTS = {
  invoke: { module: "main.mjs", callable: "invoke" },
  http: { module: "main.mjs", callable: "default" },
};
const CONTRACT = {
  contract_version: 1,
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: { action: { type: "string" }, input: { "x-zo-json-value": true } },
    required: ["action"],
  },
  output_schema: {
    type: "object",
    additionalProperties: false,
    properties: { ok: { type: "boolean" }, result: { "x-zo-json-value": true } },
    required: ["ok"],
  },
};

const action = (name: string) => `Zo::Action::"${name}@v1"`;
const permit = (id: string, actions: string[], when = "") =>
  `@id("${id}") permit(principal in ?principal, action in [${actions.map(action).join(", ")}], resource in ?resource)${when};`;
/** The narrow policies setup makes, each found again by its template id. */
const POLICIES = {
  // The server makes and changes the two groups behind each Space.
  zo_feed_space_groups: permit("zo_feed_space_groups", [
    "zo.group.create",
    "zo.group.add_member",
    "zo.group.remove_member",
    "zo.group.delete",
    "zo.group.get",
    "zo.group.list_members",
  ]),
  // The server puts a Post's files in the uploads folder, reads them back and removes them.
  zo_feed_uploads_create: permit("zo_feed_uploads_create", ["zo.file.prepare_create", "zo.file.create"]),
  zo_feed_uploads_keep: permit("zo_feed_uploads_keep", ["zo.file.read", "zo.file.delete"]),
  // A member with no workspace role can approve the sign-in and be shown what Zo already lets them see.
  zo_feed_sign_in: permit(
    "zo_feed_sign_in",
    [
      "zo.service_account.list",
      "zo.website.list",
      "zo.agent.list",
      "zo.workspace.list_resources",
      "zo.kb.search",
      "zo.kb.list",
      "zo.tag.of",
    ],
    " when { resource is Zo::Workspace }",
  ),
  // Any member's app can find the server's address.
  zo_feed_find_server: permit("zo_feed_find_server", ["zo.website.get", "zo.website.list"]),
  // The server is a workspace resource, so any owner can keep it up to date and share it. Owners are
  // exempt from a forbid; nobody else may change it. (Zo's own "use" already lets each caller read back only
  // the runs they started.)
  zo_feed_server_locked: `@id("zo_feed_server_locked") forbid(principal in ?principal, action in [${[
    "zo.function.update",
    "zo.function.delete",
    "zo.function.upload_source",
    "zo.function.complete_source",
    "zo.function.build",
    "zo.function.deploy",
    "zo.function.activate",
    "zo.function.publish_contract",
    "zo.function.get_source",
    "zo.function.read_source",
    "zo.function.cancel_run",
  ]
    .map(action)
    .join(", ")}], resource in ?resource);`,
};
/**
 * Changes when setup's own steps do (what it makes and grants), so an owner's
 * app updates a workspace whose server code is unchanged. Raise it with them.
 */
export const SETUP_REVISION = 2;
/** What a server reports as its template: the server's code and the setup that installed it. */
export function installMark(serverDigest: string): string {
  return createHash("sha256").update(`${serverDigest}:${SETUP_REVISION}`).digest("hex").slice(0, 16);
}
type PolicyName = keyof typeof POLICIES;

type Ref = { type: string; id: string };
type Failure = { status?: number; code?: string; message?: string };
const failure = (error: unknown): Failure => (error && typeof error === "object" ? (error as Failure) : {});
/** Zo says a thing is already so, or is not ready to be changed yet. */
const isConflict = (error: unknown) => failure(error).status === 409 || failure(error).code === "conflict";

/** Every row of a Zo listing, following its cursor. */
async function all<T>(zo: Zo, name: string, input: Record<string, unknown>, key: string, query = {}): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const result = await zo<Record<string, unknown>>(name, input, {
      limit: 100,
      ...query,
      ...(cursor ? { cursor } : {}),
    });
    rows.push(...((result[key] as T[] | undefined) ?? []));
    if (typeof result.next_cursor !== "string" || !result.next_cursor) break;
    cursor = result.next_cursor;
  }
  return rows;
}

/** A zip archive holding one file, as Zo takes a Function's source. */
export function zipOne(name: string, content: Uint8Array): Uint8Array {
  const file = Buffer.from(name, "utf8");
  const packed = deflateRawSync(content, { level: 9 });
  const sum = crc32(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8);
  // A fixed date (1 January 2026), so the same server always makes the same archive.
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(((2026 - 1980) << 9) | (1 << 5) | 1, 12);
  local.writeUInt32LE(sum, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  local.copy(central, 8, 6, 30);
  central.writeUInt32LE(0, 42);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + file.length, 12);
  end.writeUInt32LE(local.length + file.length + packed.length, 16);
  return Buffer.concat([local, file, packed, central, file, end]);
}

/** The server's source for one workspace: the template with that workspace's ids in front. */
function sourceFor(deps: SetupDeps, ids: Ids, workspaceId: string, clientIds: string[]) {
  const config = {
    workspaceId,
    workspaceName: ids.workspaceName,
    databaseId: ids.databaseId,
    ownersGroupId: ids.ownersGroupId,
    uploadsFolderId: ids.folderId,
    agentsGroupId: ids.agentsGroupId,
    clientIds,
  };
  // The Function is part of it, so a server moved to a new Function is deployed there.
  const mark = createHash("sha256")
    .update(installMark(deps.template.digest))
    .update(JSON.stringify(config))
    .update(ids.functionId)
    .digest("hex")
    .slice(0, 12);
  const version = `${deps.template.version}+${mark}`;
  const template = installMark(deps.template.digest);
  const source = `const __ZO_FEED_INSTALL__ = ${JSON.stringify({ ...config, version, template })};\n${deps.template.source}`;
  return { version, source };
}

/** The sign-in clients the installed server should accept: the ones it already does, and this app's. */
const clientsFor = (deps: SetupDeps, health: Health | null) =>
  [...new Set([...(health?.serves ? (health.clients ?? []) : []), deps.clientId])].sort();

/**
 * Finds or makes everything the server needs, and its grants. Listing comes
 * first each time, so a create whose answer was lost is not made twice.
 */
async function prepare(deps: SetupDeps, workspaceId: string, workspaceName: string): Promise<Ids> {
  const { zo } = deps;
  const workspace: Ref = { type: "workspace", id: workspaceId };
  type Named = { id: string; display_name?: string };

  const [databases, functions, groups, policies, sites] = await Promise.all([
    all<Named & { visibility?: string }>(zo, "zo.database.list", { workspace_id: workspaceId }, "databases"),
    all<Named & { visibility?: string; description?: string; revision?: number }>(
      zo,
      "zo.function.list",
      { workspace_id: workspaceId },
      "functions",
    ),
    all<Named>(zo, "zo.group.list", { workspace_id: workspaceId }, "resources"),
    all<Named & { workspace_id?: string }>(zo, "zo.policy.list", { workspace_id: workspaceId }, "resources"),
    all<{ id: string; slug: string; generated_hostname: string | null; custom_hostname: string | null }>(
      zo,
      "zo.website.list",
      { workspace_id: workspaceId },
      "items",
    ),
  ]);

  const database =
    databases.find((row) => row.display_name === NAMES.database && row.visibility === "protected") ??
    (await zo<Named>("zo.database.create", {
      workspace_id: workspaceId,
      display_name: NAMES.database,
      description: DESCRIPTIONS.database,
      visibility: "protected",
      postgres: { compute: { min_memory_mib: 1024, max_memory_mib: 1024, idle_timeout_seconds: 300 } },
    }));

  // A workspace resource, so any owner can update it and share it (a protected one answers only to the
  // person who made it). One made protected by an earlier setup is replaced, and retired once the Website
  // points at the new one.
  const ours = functions.filter((row) => row.display_name === NAMES.function);
  const installed = ours.find((row) => row.visibility === "workspace");
  const retiring = ours.filter((row) => row.visibility === "protected").map((row) => row.id);
  const fn =
    installed ??
    (await zo<Named>("zo.function.create", {
      workspace_id: workspaceId,
      display_name: NAMES.function,
      description: DESCRIPTIONS.function,
      visibility: "workspace",
    }));
  // The contract is published once. A Function that was already there is offered it again in case an
  // earlier setup stopped before this; Zo refuses a version it already has, and that refusal is passed
  // over. Were the contract truly missing, starting the server would say so.
  await zo("zo.function.publish_contract", { function_id: fn.id, ...CONTRACT }).catch((error: unknown) => {
    if (!installed) throw error;
  });
  // Agents find the feed by this description, so an older install gets the current one.
  if (installed?.revision && installed.description !== DESCRIPTIONS.function)
    await zo("zo.function.update", {
      function_id: fn.id,
      expected_revision: installed.revision,
      description: DESCRIPTIONS.function,
    });

  // Zo's own two groups keep their built-in ids; a group someone else gave the same name does not have one.
  const builtIn = (name: string) =>
    groups.find((row) => row.display_name === name && row.id.startsWith("res_")) ??
    groups.find((row) => row.display_name === name);
  const owners = builtIn("Workspace owners");
  const members = builtIn("Workspace members");
  if (!owners || !members) throw new Error("This workspace's owners and members groups could not be found.");
  const agents =
    groups.find((row) => row.display_name === NAMES.agents) ??
    (await zo<Named>("zo.group.create", { workspace_id: workspaceId, name: NAMES.agents }));

  // The workspace's own policies carry no name in a listing, so each is read to see which one it is.
  const own = policies.filter((row) => row.workspace_id === workspaceId);
  const known = new Map<string, string>();
  for (let index = 0; index < own.length; index += 6)
    await Promise.all(
      own.slice(index, index + 6).map(async (row) => {
        const policy = await zo<{ template_ids?: string[] }>("zo.policy.get", { policy_id: row.id }).catch(() => null);
        for (const template of policy?.template_ids ?? []) if (!known.has(template)) known.set(template, row.id);
      }),
    );
  const policy = {} as Record<PolicyName, string>;
  for (const name of Object.keys(POLICIES) as PolicyName[])
    policy[name] =
      known.get(name) ??
      (
        await zo<Named>("zo.policy.create", {
          workspace_id: workspaceId,
          cedar_text: POLICIES[name],
          template_ids: [name],
        })
      ).id;

  type Entry = {
    kind: string;
    effective_visibility?: string;
    folder?: { id: string; name: string };
    file?: { id: string; name: string };
  };
  const entries = await all<Entry>(zo, "zo.kb.list", { path: "/workspace" }, "entries");
  const existing = entries.find((entry) => entry.kind === "folder" && entry.folder?.name === NAMES.folder);
  if (existing && existing.effective_visibility !== "protected")
    throw new Error(
      `Knowledge already has a folder named “${NAMES.folder}” that everyone in the workspace can open. Rename or remove it, then try again.`,
    );
  const folder =
    existing?.folder ??
    (await zo<{ id: string }>("zo.folder.create", {
      name: NAMES.folder,
      parent_home: "workspace",
      visibility: "protected",
    }));

  // A short guide in the workspace's Knowledge, so any agent that searches for the feed finds how to use it.
  const origin = /^https?:\/\//u.test(deps.clientId) ? new URL(deps.clientId).origin : null;
  const guide = agentGuide(origin);
  const guideFile = entries.find((entry) => entry.kind === "file" && entry.file?.name === AGENT_GUIDE_NAME)?.file;
  if (!guideFile) await zo("zo.file.create", { parent_path: "/workspace", name: AGENT_GUIDE_NAME, content: guide });
  // A copy of the app with no web address of its own (a local one) leaves the guide's link as it was.
  else if (origin) {
    const held = await zo<{ revision: number; byte_length?: number }>("zo.file.get_metadata", {
      file_id: guideFile.id,
    });
    if (held.byte_length !== new TextEncoder().encode(guide).length)
      await zo("zo.file.update", { file_id: guideFile.id, expected_revision: held.revision, content: guide });
  }

  const site =
    sites.find((row) => row.slug === NAMES.slug) ??
    (await zo<(typeof sites)[number]>("zo.website.create", {
      workspace_id: workspaceId,
      slug: NAMES.slug,
      display_name: NAMES.website,
      description: DESCRIPTIONS.website,
      access: "public",
    }));
  const host = site.custom_hostname ?? site.generated_hostname;
  if (!host) throw new Error("Zo gave the Zo Feed Website no address.");

  // Each grant names who, where and what. Only the policies still missing there are granted.
  const server: Ref = { type: "function", id: fn.id };
  const everyone: Ref = { type: "group", id: members.id };
  const wanted: { assignee: Ref; scope: Ref; policies: string[] }[] = [
    {
      assignee: server,
      scope: { type: "database", id: database.id },
      policies: ["policy_zo_database_execute", "policy_zo_database_migrate"],
    },
    // It reads its own run to learn who called it.
    { assignee: server, scope: server, policies: ["policy_zo_functions_read"] },
    {
      assignee: server,
      scope: workspace,
      policies: [
        "policy_zo_workspace_view",
        "policy_zo_agents_view",
        "policy_zo_agents_use",
        "policy_zo_permissions_read",
        "policy_zo_tags_read",
        policy.zo_feed_space_groups,
        // Zo checks a new file at the workspace as well as at its folder.
        policy.zo_feed_uploads_create,
      ],
    },
    {
      assignee: server,
      scope: { type: "folder", id: folder.id },
      policies: [policy.zo_feed_uploads_create, policy.zo_feed_uploads_keep],
    },
    // Agents given a place in a Space are added to this group, and so may call the server themselves.
    {
      assignee: { type: "group", id: agents.id },
      scope: server,
      policies: ["policy_zo_functions_use", "policy_zo_functions_view"],
    },
    // Everyone in the workspace may call it too, so a person's own Zo agent, or any app signed in as them,
    // uses the feed as them. Zo lets each caller read back only the runs they started.
    { assignee: everyone, scope: server, policies: ["policy_zo_functions_use", "policy_zo_functions_view"] },
    { assignee: everyone, scope: server, policies: [policy.zo_feed_server_locked] },
    { assignee: everyone, scope: { type: "website", id: site.id }, policies: [policy.zo_feed_find_server] },
    { assignee: everyone, scope: workspace, policies: [policy.zo_feed_sign_in] },
  ];
  type Grant = { assignee: Ref; scope: Ref; policy_ids?: string[] };
  const held = new Map<string, Set<string>>();
  const key = (assignee: Ref, scope: Ref) => `${assignee.type}:${assignee.id}>${scope.type}:${scope.id}`;
  for (const assignee of [server, everyone, { type: "group", id: agents.id }])
    for (const grant of await all<Grant>(zo, "zo.grant.list", { workspace_id: workspaceId }, "grants", {
      filter: { assignee },
    })) {
      const at = key(grant.assignee, grant.scope);
      held.set(at, new Set([...(held.get(at) ?? []), ...(grant.policy_ids ?? [])]));
    }
  for (const grant of wanted) {
    const missing = grant.policies.filter((id) => !held.get(key(grant.assignee, grant.scope))?.has(id));
    if (!missing.length) continue;
    try {
      await zo("zo.grant.create", { assignee: grant.assignee, scope: grant.scope, policy_ids: missing });
    } catch (error) {
      // The database and the uploads folder are protected: only the owner who set Zo Feed up can grant on them.
      if (failure(error).code === "permission_denied" && ["database", "folder"].includes(grant.scope.type))
        throw new Error(
          "Zo Feed's database and uploads folder belong to the owner who set Zo Feed up. Ask them to open Zo Feed once to finish this update.",
        );
      throw error;
    }
  }

  return {
    databaseId: database.id,
    functionId: fn.id,
    ...(retiring.length ? { retiring } : {}),
    websiteId: site.id,
    host,
    ownersGroupId: owners.id,
    agentsGroupId: agents.id,
    folderId: folder.id,
    workspaceName,
  };
}

type FunctionState = {
  revision: number;
  active_deployment_id: string | null;
  builds?: { id: string; status: string; error_code?: string | null }[];
  deployments?: { id: string; status: string; build_id: string; error_code?: string | null }[];
};
type Route = { id: string; path: string; revision: number; state: string; target?: { deployment_id?: string } };

/** Points the Website's one route at a deployment, making and publishing the route the first time. */
async function connect(zo: Zo, ids: Ids, deploymentId: string) {
  const target = {
    kind: "function",
    function_id: ids.functionId,
    deployment_id: deploymentId,
    input_mapping: { handler: "http", strip_prefix: false },
  };
  const routes = await all<Route>(zo, "zo.website_route.list", { website_id: ids.websiteId }, "items");
  let route = routes.find((row) => row.path === "/");
  if (!route) {
    const site = await zo<{ revision: number }>("zo.website.get", { website_id: ids.websiteId });
    route = await zo<Route>("zo.website_route.create", {
      website_id: ids.websiteId,
      expected_revision: site.revision,
      path: "/",
      access: "public",
      target,
    });
  } else if (route.target?.deployment_id !== deploymentId) {
    route = await zo<Route>("zo.website_route.update", {
      website_id: ids.websiteId,
      route_id: route.id,
      expected_revision: route.revision,
      target,
    });
  }
  if (route.state !== "published")
    await zo("zo.website_route.publish", {
      website_id: ids.websiteId,
      route_id: route.id,
      expected_revision: route.revision,
    });
}

/** A build or deployment that takes longer than this is given up on. */
const GIVE_UP_MS = 20 * 60_000;

/**
 * Does the next piece of a setup and says where it stands. The app calls it
 * again, with the cursor it was given, until the answer is `ready`.
 */
export async function advanceSetup(
  deps: SetupDeps,
  workspaceId: string,
  given: SetupCursor = {},
): Promise<SetupProgress> {
  const { zo } = deps;
  const now = deps.now ?? Date.now;
  let cursor = given;
  let step: SetupStep = "prepare";
  const working = (next: SetupCursor, at: SetupStep, waitMs = 0): SetupProgress => ({
    state: "working",
    step: at,
    cursor: next,
    waitMs,
  });
  try {
    if (!cursor.ids) {
      const workspace = await zo<{ display_name?: string; caller?: { workspace_membership?: string } }>(
        "zo.workspace.get",
        { workspace_id: workspaceId },
      );
      if (workspace.caller?.workspace_membership !== "owner") return { state: "not_owner" };
      cursor = { ids: await prepare(deps, workspaceId, workspace.display_name ?? "Workspace") };
      return working(cursor, "upload");
    }
    const ids = cursor.ids;

    if (!cursor.buildId || !cursor.version) {
      step = "upload";
      const health = await deps.health(ids.host, workspaceId);
      const { version, source } = sourceFor(deps, ids, workspaceId, clientsFor(deps, health));
      // Already this server, for this workspace, accepting this app: nothing to do.
      if (health?.serves && health.version === version) return { state: "ready", host: ids.host, version };
      const archive = zipOne("main.mjs", Buffer.from(source, "utf8"));
      const upload = await zo<{ source_id: string; upload_url: string; upload_headers?: Record<string, string> }>(
        "zo.function.upload_source",
        { function_id: ids.functionId },
      );
      await deps.put(upload.upload_url, upload.upload_headers ?? {}, archive);
      await zo("zo.function.complete_source", {
        function_id: ids.functionId,
        source_id: upload.source_id,
        digest: createHash("sha256").update(archive).digest("hex"),
        size_bytes: archive.length,
      });
      const build = await zo<{ build_id: string }>("zo.function.build", {
        function_id: ids.functionId,
        source_id: upload.source_id,
        requirements: REQUIREMENTS,
      });
      return working({ ids, version, buildId: build.build_id, since: now() }, "build", 5000);
    }

    const late = now() - (cursor.since ?? now()) > GIVE_UP_MS;
    const fn = await zo<FunctionState>("zo.function.get", { function_id: ids.functionId });

    if (!cursor.deploymentId) {
      step = "build";
      const build = fn.builds?.find((row) => row.id === cursor.buildId);
      // A build that is gone or failed is started over: the upload step finds nothing to reuse.
      if (!build || /fail|cancel|error/u.test(build.status) || late) {
        const why = build?.error_code ? ` (${build.error_code})` : "";
        return {
          state: "failed",
          step,
          message: late ? "Zo did not finish building the server." : `Zo could not build the server${why}.`,
          cursor: { ids },
        };
      }
      if (build.status !== "succeeded") return working(cursor, "build", 5000);
      try {
        const deployment = await zo<{ deployment_id: string }>("zo.function.deploy", {
          function_id: ids.functionId,
          build_id: build.id,
          contract_version: CONTRACT.contract_version,
          requirements: REQUIREMENTS,
          entrypoints: ENTRYPOINTS,
          http_enabled: true,
          invoke_enabled: true,
        });
        return working({ ...cursor, deploymentId: deployment.deployment_id }, "start", 5000);
      } catch (error) {
        // Zo answers `conflict` for a moment after a build succeeds.
        if (isConflict(error)) return working(cursor, "build", 5000);
        throw error;
      }
    }

    step = "start";
    const deployment = fn.deployments?.find((row) => row.id === cursor.deploymentId);
    if (!deployment || /fail|cancel|error/u.test(deployment.status) || late) {
      const why = deployment?.error_code ? ` (${deployment.error_code})` : "";
      return {
        state: "failed",
        step,
        message: late ? "Zo did not finish starting the server." : `Zo could not start the server${why}.`,
        cursor: { ids },
      };
    }
    if (deployment.status !== "ready" && fn.active_deployment_id !== deployment.id)
      return working(cursor, "start", 5000);

    step = "connect";
    if (fn.active_deployment_id !== deployment.id) {
      try {
        await zo("zo.function.activate", {
          function_id: ids.functionId,
          deployment_id: deployment.id,
          expected_revision: fn.revision,
        });
      } catch (error) {
        if (isConflict(error)) return working(cursor, "start", 5000);
        throw error;
      }
    }
    await connect(zo, ids, deployment.id);
    const health = await deps.health(ids.host, workspaceId);
    // The address takes a moment to follow the new deployment.
    if (!health?.serves || health.version !== cursor.version) return working(cursor, "connect", 3000);
    // Nothing reaches an earlier protected server now. Only the owner who made it can remove it; for anyone
    // else it stays, unused, until they open the app.
    for (const old of ids.retiring ?? []) await zo("zo.function.delete", { function_id: old }).catch(() => undefined);
    return { state: "ready", host: ids.host, version: cursor.version };
  } catch (error) {
    const { code, message } = failure(error);
    return {
      state: "failed",
      step,
      message:
        code === "permission_denied"
          ? "Zo refused part of the setup. Sign in again and choose yourself under “acts as”, then try again."
          : message || "Zo did not finish the setup. Try again.",
      cursor,
    };
  }
}
