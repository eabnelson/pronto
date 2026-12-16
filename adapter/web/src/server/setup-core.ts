/**
 * Setting up Zo Feed in a workspace, as the owner who signed in.
 *
 * Everything is made with the owner's own Zo access: a database, a Function
 * (the workspace server), the Website the app reaches it through, a Knowledge
 * folder for files, one group for agents, and the grants that let the server
 * do its work and let members find it. All of it belongs to the workspace, so
 * the feed keeps working when whoever set it up leaves, and any owner can keep
 * it up to date. Policies keep everyone else out of the raw data.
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

import { AGENT_GUIDE_NAME, agentGuide, managedGuide, refreshGuide } from "./agent-guide";
import type { ZoWebsite } from "./zo";

export type Zo = <T = unknown>(
  action: string,
  input: Record<string, unknown>,
  query?: Record<string, unknown>,
) => Promise<T>;

/** What a workspace server says about itself at `/health`. */
export type Health = {
  version: string;
  template?: string | null;
  serves: boolean;
  clients?: string[];
  /** Its database and files are the workspace's own. Servers an earlier setup made say nothing. */
  shared?: boolean;
  /** Files an earlier install kept are still to be moved into the workspace's folder. */
  moving?: boolean;
};

export type SetupDeps = {
  publishedGuide?: () => Promise<string>;
  zo: Zo;
  /** Sends the server's archive to the address Zo gave for it. */
  put(url: string, headers: Record<string, string>, body: Uint8Array): Promise<void>;
  /** A workspace server's own answer, or null when nothing answers there. */
  health(host: string, workspaceId: string): Promise<Health | null>;
  /** Asks the workspace server, as this owner, to move some of an earlier install's files. */
  move(host: string, workspaceId: string): Promise<{ left: number; copiedFrom: string[] }>;
  /** The sign-in client the installed server must accept: this app's. */
  clientId: string;
  /** The server this app carries, built once for every workspace. */
  template: { version: string; digest: string; source: string };
  now?: () => number;
};

type Ids = {
  databaseId: string;
  legacyGroupPolicy?: string;
  functionId: string;
  /** Earlier protected servers, removed once the Website points at the new one. */
  retiring?: string[];
  /** An earlier setup's protected database, which the server copies into `databaseId`, then removed. */
  movingFrom?: string;
  /** An earlier setup's protected uploads folder, removed once its files are moved. */
  retiringFolder?: string;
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
  /** Set only right after an explicit reset, so a dangling route from the deleted server does not block setup. */
  fresh?: boolean;
  version?: string;
  buildId?: string;
  deploymentId?: string;
  /** When the build was asked for, to give up on one that never finishes. */
  since?: number;
  /** The run that starts the new server, and so copies an earlier install's rows, before the Website moves. */
  copyRun?: string | undefined;
  copyTries?: number;
  copied?: boolean;
  /** Files left at the last move, and how many moves since made no headway. */
  moveLeft?: number;
  moveStuck?: number;
};

export type ResetResult = { state: "reset" } | { state: "not_owner" } | { state: "failed"; message: string };

export const SETUP_STEPS = ["prepare", "upload", "build", "start", "connect", "move"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export type SetupProgress =
  | { state: "working"; step: SetupStep; cursor: SetupCursor; waitMs: number }
  | { state: "ready"; host: string; version: string }
  | { state: "not_owner" }
  | { state: "failed"; step: SetupStep; message: string; cursor: SetupCursor };

const NAMES = {
  database: "Zo Feed",
  function: "Pronto server",
  legacyFunction: "Zo Feed server",
  website: "Zo Feed",
  slug: "zo-feed",
  folder: "Zo Feed files",
  /** Where an earlier setup kept files, in a folder that belonged to one person. */
  oldFolder: "Zo Feed uploads",
  agents: "Zo Feed participants",
};
const isServerFunction = (row: { display_name?: string }) =>
  row.display_name === NAMES.function || row.display_name === NAMES.legacyFunction;
const DESCRIPTIONS = {
  database:
    "Shared data for Pronto and compatible clients in this Zo Cloud. Only the adapter and Cloud owners can open the database directly.",
  function:
    'Shared adapter for Pronto and compatible clients in this Zo Cloud. Members and agents can invoke this Function with {"action": "<name>", "input": {...}}. Start with {"action": "guide"} to list your Spaces and available actions. Pronto connects through the zo-feed Website.',
  website:
    "The address the Pronto app uses to reach this Zo Cloud's server. It checks each request's Zo sign-in itself; there is nothing to browse here.",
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
  // Owners and legacy group members are read from Zo. Only the participants group can be changed.
  zo_feed_read_groups: permit("zo_feed_read_groups", ["zo.group.list_members"]),
  zo_feed_participants: permit("zo_feed_participants", ["zo.group.get", "zo.group.add_member"]),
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
  // The database and the files folder belong to the workspace, so the feed outlasts whoever set it up. Only
  // owners (exempt from a forbid) and the server may open them: a Space's Posts stay with its people.
  zo_feed_data_locked: `@id("zo_feed_data_locked") forbid(principal in ?principal, action in [${[
    "zo.database.query",
    "zo.database.execute",
    "zo.database.migrate",
    "zo.database.describe",
    "zo.database.update",
    "zo.database.delete",
    "zo.kb.list",
    "zo.file.read",
    "zo.file.read_version",
    "zo.file.list_versions",
    "zo.file.get_metadata",
    "zo.file.create",
    "zo.file.prepare_create",
    "zo.file.update",
    "zo.file.prepare_update",
    "zo.file.delete",
    "zo.file.purge",
    "zo.file.restore",
    "zo.file.restore_version",
    "zo.file.update_search_policy",
    "zo.folder.create",
    "zo.folder.update",
    "zo.folder.delete",
    "zo.folder.update_search_policy",
  ]
    .map(action)
    .join(", ")}], resource in ?resource);`,
};
/**
 * Changes when setup's own steps do (what it makes and grants), so an owner's
 * app updates a workspace whose server code is unchanged. Raise it with them.
 */
export const SETUP_REVISION = 4;
/** What a server reports as its template: the server's code and the setup that installed it. */
export function installMark(serverDigest: string): string {
  return createHash("sha256").update(`${serverDigest}:${SETUP_REVISION}`).digest("hex").slice(0, 16);
}
type PolicyName = keyof typeof POLICIES;

const SETUP_OWNER_NEEDED =
  "Zo Feed is moving its data from the owner who set it up to the Cloud. Ask them to open Zo Feed once to finish.";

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
function sourceFor(
  deps: SetupDeps,
  ids: Ids,
  workspaceId: string,
  clientIds: string[],
  template = installMark(deps.template.digest),
) {
  const config = {
    workspaceId,
    workspaceName: ids.workspaceName,
    databaseId: ids.databaseId,
    ownersGroupId: ids.ownersGroupId,
    uploadsFolderId: ids.folderId,
    agentsGroupId: ids.agentsGroupId,
    clientIds,
    ...(ids.movingFrom ? { movingFrom: ids.movingFrom } : {}),
  };
  // The Function is part of it, so a server moved to a new Function is deployed there.
  const mark = createHash("sha256")
    .update(template)
    .update(JSON.stringify(config))
    .update(ids.functionId)
    .digest("hex")
    .slice(0, 12);
  const version = `${deps.template.version}+${mark}`;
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
async function prepare(
  deps: SetupDeps,
  workspaceId: string,
  workspaceName: string,
  fresh = false,
  inventoryOnly = false,
): Promise<Ids> {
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
    all<ZoWebsite>(zo, "zo.website.list", { workspace_id: workspaceId }, "items"),
  ]);

  const existingSite = sites.find((row) => row.slug === NAMES.slug);
  const site =
    existingSite ??
    (await zo<(typeof sites)[number]>("zo.website.create", {
      workspace_id: workspaceId,
      slug: NAMES.slug,
      display_name: NAMES.website,
      description: DESCRIPTIONS.website,
      access: "public",
    }));
  const host = site.generated_hostname;
  if (!host) throw new Error("Zo gave the Zo Feed Website no address.");

  // The workspace's own database. An earlier setup's protected one is copied into it by the server and then
  // removed. Only the person who made that one can see it, so only they can start the copy.
  const ourDatabases = databases.filter((row) => row.display_name === NAMES.database);
  const oldDatabase = ourDatabases.find((row) => row.visibility === "protected");
  // An earlier setup by someone else: its server and database are theirs, and hidden from this owner. The
  // Website's route names the server; one this owner can't see is someone else's. Its own answer says too.
  const route = existingSite
    ? (await all<Route>(zo, "zo.website_route.list", { website_id: existingSite.id }, "items")).find(
        (row) => row.path === "/",
      )
    : undefined;
  const target = route?.target?.function_id;
  const running = await deps.health(host, workspaceId);
  if (
    !fresh &&
    ((target && !functions.some((row) => row.id === target)) || (running?.serves && !running.shared && !oldDatabase))
  )
    throw new Error(SETUP_OWNER_NEEDED);
  const database =
    ourDatabases.find((row) => row.visibility === "workspace") ??
    (await zo<Named>("zo.database.create", {
      workspace_id: workspaceId,
      display_name: NAMES.database,
      description: DESCRIPTIONS.database,
      visibility: "workspace",
      postgres: { compute: { min_memory_mib: 1024, max_memory_mib: 1024, idle_timeout_seconds: 300 } },
    }));

  // A workspace resource, so any owner can update it and share it (a protected one answers only to the
  // person who made it). One made protected by an earlier setup is replaced, and retired once the Website
  // points at the new one.
  const ours = functions.filter(isServerFunction);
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
  // Agents find Pronto by this name and description, so an older install gets renamed/updated in place.
  if (
    installed?.revision &&
    (installed.display_name !== NAMES.function || installed.description !== DESCRIPTIONS.function)
  )
    await zo("zo.function.update", {
      function_id: fn.id,
      expected_revision: installed.revision,
      display_name: NAMES.function,
      description: DESCRIPTIONS.function,
    });

  // Zo's own two groups keep their built-in ids; a group someone else gave the same name does not have one.
  const builtIn = (name: string) =>
    groups.find((row) => row.display_name === name && row.id.startsWith("res_")) ??
    groups.find((row) => row.display_name === name);
  const owners = builtIn("Workspace owners");
  const members = builtIn("Workspace members");
  if (!owners || !members) throw new Error("This Zo Cloud's owners and members groups could not be found.");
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
  const folderNamed = (name: string) => entries.find((entry) => entry.kind === "folder" && entry.folder?.name === name);
  const existing = folderNamed(NAMES.folder);
  if (existing && existing.effective_visibility === "protected")
    throw new Error(
      `Knowledge already has a private folder named “${NAMES.folder}”. Rename or remove it, then try again.`,
    );
  const folder =
    existing?.folder ??
    (await zo<{ id: string }>("zo.folder.create", {
      name: NAMES.folder,
      parent_home: "workspace",
      visibility: "workspace",
    }));
  // Its files are a feed's attachments, found through their Posts: workspace search lists names only.
  await zo("zo.folder.update_search_policy", { folder_id: folder.id, mode: "excluded" });
  const oldFolder = folderNamed(NAMES.oldFolder);
  const retiringFolder = oldFolder?.effective_visibility === "protected" ? oldFolder.folder?.id : undefined;

  // A short guide in the workspace's Knowledge, so any agent that searches for the feed finds how to use it.
  if (!inventoryOnly) await syncGuide(deps, entries);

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
        policy.zo_feed_read_groups,
        // Zo checks a new file at the workspace as well as at its folder.
        policy.zo_feed_uploads_create,
      ],
    },
    {
      assignee: server,
      scope: { type: "folder", id: folder.id },
      policies: [policy.zo_feed_uploads_create, policy.zo_feed_uploads_keep],
    },
    { assignee: server, scope: { type: "group", id: agents.id }, policies: [policy.zo_feed_participants] },
    // An earlier setup's protected database and folder: the server reads them to copy everything across, and
    // removes each old file it has moved. Only their maker sees them, and only they can grant this.
    ...(oldDatabase
      ? [
          {
            assignee: server,
            scope: { type: "database", id: oldDatabase.id },
            // It brings the old database up to its own schema first, as its own server would have.
            policies: ["policy_zo_database_execute", "policy_zo_database_migrate"],
          },
        ]
      : []),
    ...(retiringFolder
      ? [{ assignee: server, scope: { type: "folder", id: retiringFolder }, policies: [policy.zo_feed_uploads_keep] }]
      : []),
    // Nobody but owners and the server opens the feed's data: a Space's Posts and files stay with its people.
    { assignee: everyone, scope: { type: "database", id: database.id }, policies: [policy.zo_feed_data_locked] },
    { assignee: everyone, scope: { type: "folder", id: folder.id }, policies: [policy.zo_feed_data_locked] },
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
  const legacy = known.get("zo_feed_space_groups");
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
    await zo("zo.grant.create", { assignee: grant.assignee, scope: grant.scope, policy_ids: missing });
  }

  return {
    databaseId: database.id,
    ...(legacy && held.get(key(server, workspace))?.has(legacy) ? { legacyGroupPolicy: legacy } : {}),
    functionId: fn.id,
    ...(retiring.length ? { retiring } : {}),
    ...(oldDatabase ? { movingFrom: oldDatabase.id } : {}),
    ...(retiringFolder ? { retiringFolder } : {}),
    websiteId: site.id,
    host,
    ownersGroupId: owners.id,
    agentsGroupId: agents.id,
    folderId: folder.id,
    workspaceName,
  };
}

export type FunctionState = {
  revision: number;
  active_deployment_id: string | null;
  builds?: { id: string; status: string; error_code?: string | null }[];
  deployments?: { id: string; status: string; build_id: string; error_code?: string | null }[];
};
export type Route = {
  id: string;
  path: string;
  revision: number;
  state: string;
  target?: { deployment_id?: string; function_id?: string };
};

type GuideEntry = { kind: string; file?: { id: string; name: string } };
async function syncGuide(deps: SetupDeps, entries?: GuideEntry[]) {
  const origin = /^https?:\/\//u.test(deps.clientId) ? new URL(deps.clientId).origin : null;
  const matches = entries?.filter((e) => e.kind === "file" && e.file?.name === AGENT_GUIDE_NAME);
  if (matches && matches.length > 1) return;
  const guide =
    origin === "https://pronto.ooo" && deps.publishedGuide ? await deps.publishedGuide() : agentGuide(origin);
  if (!entries || matches?.length) {
    if (origin) await refreshGuide(deps.zo, origin, guide);
  } else
    await deps.zo("zo.file.create", {
      parent_path: "/workspace",
      name: AGENT_GUIDE_NAME,
      content: managedGuide(guide),
    });
}

export async function refreshInstalledGuide(deps: SetupDeps) {
  try {
    await syncGuide(deps);
  } catch {
    console.warn("Agent guide refresh deferred.");
  }
}

/** Discover an existing installation without creating resources, changing access or retiring legacy data. */
export async function planUpdate(deps: SetupDeps, workspaceId: string, host: string) {
  const health = await deps.health(host, workspaceId);
  if (
    !health?.serves ||
    !health.shared ||
    health.moving ||
    !health.template ||
    !health.clients?.includes(deps.clientId)
  )
    return;
  const workspace = await deps.zo<{ display_name: string; caller?: { workspace_membership?: string } }>(
    "zo.workspace.get",
    { workspace_id: workspaceId },
  );
  if (workspace.caller?.workspace_membership !== "owner") return;

  if (health.template === installMark(deps.template.digest)) {
    await refreshInstalledGuide(deps);
    return;
  }

  // Reuse setup's inventory and grant checks. Metadata refreshes can wait for
  // manual setup. Any missing resource or grant requires an owner's attention.
  const inspect: Zo = async <T>(action: string, input: Record<string, unknown>, query?: Record<string, unknown>) => {
    if (/\.(list|get|get_metadata)$/u.test(action)) return deps.zo<T>(action, input, query);
    if (
      [
        "zo.function.publish_contract",
        "zo.function.update",
        "zo.folder.update_search_policy",
        "zo.file.update",
      ].includes(action)
    )
      return {} as T;
    throw new Error("Manual setup required");
  };
  const ids = await prepare({ ...deps, zo: inspect }, workspaceId, workspace.display_name, false, true);
  if (ids.host !== host || ids.movingFrom || ids.legacyGroupPolicy) return;
  delete ids.retiring;
  delete ids.retiringFolder;
  // Recompute the installed version using the previous template. A mismatch
  // means the database, folder, client list or other installation inputs changed.
  const clients = clientsFor(deps, health);
  const installed = health.version.match(/^(\d+)\.(\d+)\.(\d+)\+([a-f0-9]{12})$/u);
  if (!installed || !/^\d+\.\d+\.\d+$/u.test(deps.template.version)) return;
  const releases = deps.template.version.split(".").map(Number);
  const difference = releases.map((part, i) => part - Number(installed[i + 1])).find((n) => n !== 0);
  if (difference !== undefined && difference < 0) return;
  if (!sourceFor(deps, ids, workspaceId, clients, health.template).version.endsWith("+" + installed[4])) return;
  const route = await rootRoute(deps.zo, ids.websiteId);
  const previous = route?.target?.deployment_id;
  if (!previous || !route || route.state !== "published" || route.target?.function_id !== ids.functionId) return;
  const fn = await deps.zo<FunctionState>("zo.function.get", { function_id: ids.functionId });
  if (fn.active_deployment_id !== previous || fn.builds?.some((b) => /queued|building|pending/.test(b.status))) return;
  return { ids, previous, route, health };
}

export async function rootRoute(zo: Zo, websiteId: string) {
  const routes = await all<Route>(zo, "zo.website_route.list", { website_id: websiteId }, "items");
  return routes.find((row) => row.path === "/");
}

/** Points the Website's one route at a deployment, making and publishing the route the first time. */
async function connect(zo: Zo, ids: Ids, deploymentId: string) {
  const target = {
    kind: "function",
    function_id: ids.functionId,
    deployment_id: deploymentId,
    input_mapping: { handler: "http", strip_prefix: false },
  };
  let route = await rootRoute(zo, ids.websiteId);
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

async function deleteFunction(zo: Zo, function_id: string) {
  const { revision } = await zo<{ revision: number }>("zo.function.get", { function_id });
  await zo("zo.function.delete", { function_id, expected_revision: revision });
}

/**
 * The new server serves the workspace's own database, with every row of an
 * earlier install copied in before it answered anyone. What is left is moving
 * that install's files, a batch per call, then removing what only its maker
 * owned: the old server, database and folder. Only they can remove those; for
 * anyone else they stay, unused, until that person opens the app.
 */
async function move(deps: SetupDeps, workspaceId: string, ids: Ids, cursor: SetupCursor): Promise<SetupProgress> {
  const { zo } = deps;
  const version = cursor.version!;
  const moved = await deps.move(ids.host, workspaceId);
  const gone = () => undefined;
  // After the new Function takes over, remove only its old workspace-wide group management
  // policy. Preserve every other policy, boundary and expiry on a shared grant.
  if (ids.legacyGroupPolicy) {
    const assignee = { type: "function", id: ids.functionId };
    const scope = { type: "workspace", id: workspaceId };
    type Grant = {
      id: string;
      revision: number;
      scope: Ref;
      assignee: Ref;
      policy_ids: string[];
      role_ids?: string[];
      activation?: string;
      expires_at?: string | null;
      boundary_policy_ids?: string[];
      local_boundary_policy_ids?: string[];
    };
    const grants = await all<Grant>(zo, "zo.grant.list", { workspace_id: workspaceId }, "grants", {
      filter: { assignee, scope },
    });
    for (const grant of grants) {
      if (
        grant.scope.type !== scope.type ||
        grant.scope.id !== scope.id ||
        grant.assignee.type !== assignee.type ||
        grant.assignee.id !== assignee.id ||
        !grant.policy_ids.includes(ids.legacyGroupPolicy)
      )
        continue;
      const policy_ids = grant.policy_ids.filter((id) => id !== ids.legacyGroupPolicy);
      const { role_ids, activation, expires_at, boundary_policy_ids, local_boundary_policy_ids } = grant;
      const ref = { grant_id: grant.id, expected_revision: grant.revision, scope };
      if (policy_ids.length || role_ids?.length || boundary_policy_ids?.length || local_boundary_policy_ids?.length)
        await zo("zo.grant.update", {
          ...ref,
          assignee,
          policy_ids,
          role_ids,
          activation,
          expires_at,
          boundary_policy_ids,
          local_boundary_policy_ids,
        });
      else await zo("zo.grant.revoke", ref);
    }
  }
  if (moved.left > 0) {
    const stuck = moved.left >= (cursor.moveLeft ?? Infinity) ? (cursor.moveStuck ?? 0) + 1 : 0;
    // Files that won't move stay where they are, still served, and are tried again on the next visit.
    if (stuck >= 3) return { state: "ready", host: ids.host, version };
    return {
      state: "working",
      step: "move",
      cursor: { ids, version, moveLeft: moved.left, moveStuck: stuck },
      waitMs: stuck ? 2000 : 0,
    };
  }
  for (const old of ids.retiring ?? []) await deleteFunction(zo, old).catch(gone);
  // A database is removed for good: only once the server says every row of it came over and nothing has
  // been written to it since.
  if (ids.movingFrom && moved.copiedFrom.includes(ids.movingFrom))
    await zo<{ revision: number }>("zo.database.get", { database_id: ids.movingFrom })
      .then((old) => zo("zo.database.delete", { database_id: ids.movingFrom, expected_revision: old.revision }))
      .catch(gone);
  if (ids.retiringFolder) await zo("zo.folder.delete", { folder_id: ids.retiringFolder }).catch(gone);
  return { state: "ready", host: ids.host, version };
}

/** A build or deployment that takes longer than this is given up on. */
const GIVE_UP_MS = 20 * 60_000;

export function runPending(state: string) {
  return ["accepted", "queued", "starting", "running", "cancel_requested"].includes(state);
}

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
      cursor = { ids: await prepare(deps, workspaceId, workspace.display_name ?? "Zo Cloud", Boolean(cursor.fresh)) };
      return working(cursor, "upload");
    }
    const ids = cursor.ids;

    if (!cursor.version) {
      step = "upload";
      const health = await deps.health(ids.host, workspaceId);
      const { version, source } = sourceFor(deps, ids, workspaceId, clientsFor(deps, health));
      // Already this server, for this workspace, accepting this app: only an unfinished move is left, if that.
      if (health?.serves && health.version === version)
        return health.moving || ids.legacyGroupPolicy || ids.movingFrom || ids.retiringFolder || ids.retiring?.length
          ? working({ ids, version }, "move")
          : { state: "ready", host: ids.host, version };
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

    if (!cursor.buildId) {
      step = "move";
      return await move(deps, workspaceId, ids, cursor);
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
    if (ids.movingFrom && !cursor.copied) {
      // The new server copies an earlier install's rows when it first starts. Starting it here, before the
      // Website points at it, means nobody is shown a half-copied feed, and a copy that fails leaves the
      // old server serving.
      type Run = {
        run_id?: string;
        status?: string;
        state?: string;
        error_code?: string | null;
        error_message?: string | null;
        error?: unknown;
        output?: unknown;
      };
      const run = cursor.copyRun
        ? await zo<Run>("zo.function.get_run", { function_id: ids.functionId, run_id: cursor.copyRun })
        : await zo<Run>("zo.function.invoke", {
            function_id: ids.functionId,
            contract_version: CONTRACT.contract_version,
            input: { action: "guide" },
          });
      const state = run.state ?? run.status ?? "";
      const pending = runPending(state);
      if (state !== "succeeded" && !pending) {
        const detail = [
          run.error_code,
          run.error_message,
          typeof run.error === "string"
            ? run.error
            : run.error && typeof run.error === "object"
              ? JSON.stringify(run.error)
              : null,
        ]
          .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
          .join(": ")
          .slice(0, 220);
        if (detail) console.error("zo-feed copy run failed", { state, detail, runId: run.run_id ?? cursor.copyRun });
        const tries = (cursor.copyTries ?? 0) + 1;
        // A copy cut short by the Function's minute carries on from where it got to.
        if (tries >= 5)
          return {
            state: "failed",
            step,
            message: detail
              ? `The new server could not copy the feed's data (${detail}). The old one is still serving; try again later.`
              : "The new server could not copy the feed's data. The old one is still serving; try again later.",
            cursor: { ids },
          };
        return working({ ...cursor, copyRun: undefined, copyTries: tries }, "connect", 3000);
      }
      if (pending) {
        // Only invoke returns run_id. Polling get_run must never restart a copy.
        const copyRun = cursor.copyRun ?? run.run_id;
        if (!copyRun) throw new Error("Zo did not return a copy run ID.");
        return working({ ...cursor, copyRun }, "connect", 3000);
      }
      cursor = { ...cursor, copied: true, copyRun: undefined };
    }
    await connect(zo, ids, deployment.id);
    const health = await deps.health(ids.host, workspaceId);
    // The address takes a moment to follow the new deployment.
    if (!health?.serves || health.version !== cursor.version) return working(cursor, "connect", 3000);
    // Nothing reaches an earlier server now; removing it at once stops it writing to the old database.
    for (const old of ids.retiring ?? []) await deleteFunction(zo, old).catch(() => undefined);
    return working({ ids, version: cursor.version }, "move");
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

/**
 * Deletes an existing Zo Feed database, server functions and attachment folders
 * in a workspace so the owner can start over with a clean setup. Leaves the
 * Website in place so the next setup keeps the same address.
 */
export async function resetWorkspace(
  deps: Pick<SetupDeps, "zo" | "health">,
  workspaceId: string,
): Promise<ResetResult> {
  const { zo } = deps;
  type Named = { id: string; display_name?: string };
  type Entry = { kind: string; folder?: { id: string; name: string } };
  const isGone = (error: unknown) => failure(error).status === 404 || failure(error).code === "not_found";
  try {
    const workspace = await zo<{ caller?: { workspace_membership?: string } }>("zo.workspace.get", {
      workspace_id: workspaceId,
    });
    if (workspace.caller?.workspace_membership !== "owner") return { state: "not_owner" };

    const [databases, functions, sites, entries] = await Promise.all([
      all<Named>(zo, "zo.database.list", { workspace_id: workspaceId }, "databases"),
      all<Named>(zo, "zo.function.list", { workspace_id: workspaceId }, "functions"),
      all<ZoWebsite>(zo, "zo.website.list", { workspace_id: workspaceId }, "items"),
      all<Entry>(zo, "zo.kb.list", { path: "/workspace" }, "entries"),
    ]);

    const existingSite = sites.find((row) => row.slug === NAMES.slug);
    const host = existingSite?.generated_hostname ?? null;
    if (existingSite && host) {
      const route = (await all<Route>(zo, "zo.website_route.list", { website_id: existingSite.id }, "items")).find(
        (row) => row.path === "/",
      );
      const target = route?.target?.function_id;
      if (target && !functions.some((row) => row.id === target)) {
        const running = await deps.health(host, workspaceId);
        if (running?.serves) return { state: "failed", message: SETUP_OWNER_NEEDED };
      }
    }

    for (const db of databases.filter((row) => row.display_name === NAMES.database)) {
      try {
        const current = await zo<{ revision: number }>("zo.database.get", { database_id: db.id });
        await zo("zo.database.delete", { database_id: db.id, expected_revision: current.revision });
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    }

    // If Zo refuses to delete a Function while the Website route still targets it, the next setup retires it
    // right after moving the route to the new server.
    for (const fn of functions.filter(isServerFunction))
      await deleteFunction(zo, fn.id).catch(() => undefined);

    for (const entry of entries) {
      if (
        entry.kind === "folder" &&
        entry.folder &&
        (entry.folder.name === NAMES.oldFolder || entry.folder.name === NAMES.folder)
      )
        await zo("zo.folder.delete", { folder_id: entry.folder.id }).catch(() => undefined);
    }

    return { state: "reset" };
  } catch (error) {
    const { code, message } = failure(error);
    return {
      state: "failed",
      message:
        code === "permission_denied"
          ? "Zo refused to remove the existing setup. Sign in again and choose yourself under “acts as”, then try again."
          : message || "Could not remove the existing setup. Try again.",
    };
  }
}
