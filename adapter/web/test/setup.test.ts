import { managedGuide } from "../src/server/agent-guide";
import { workspaceProtocol } from "@zo-feed/contracts/feed";
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";
import { SERVER_DIGEST, SERVER_TEMPLATE, SERVER_VERSION } from "../src/server/server-template.generated";
import { websiteHost, type ZoWebsite } from "../src/server/zo";
import { scheduleUpdate, shouldCheckAdapter, updateAdapter } from "../src/server/auto-update";
import {
  advanceSetup,
  resetWorkspace,
  zipOne,
  type SetupCursor,
  type SetupDeps,
  type SetupProgress,
} from "../src/server/setup-core";

const WORKSPACE = "wsp_test";
const APP = "https://feed.example.test/oauth/client-metadata.json";

/** Reads the one file out of an archive made by `zipOne`. */
function unzipOne(archive: Uint8Array): { name: string; text: string } {
  const bytes = Buffer.from(archive);
  expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
  const packed = bytes.readUInt32LE(18);
  const nameLength = bytes.readUInt16LE(26);
  const name = bytes.subarray(30, 30 + nameLength).toString("utf8");
  const text = inflateRawSync(bytes.subarray(30 + nameLength, 30 + nameLength + packed)).toString("utf8");
  expect(text.length).toBe(bytes.readUInt32LE(22));
  return { name, text };
}

type Row = Record<string, unknown> & { id: string };
type Grant = {
  id?: string;
  revision?: number;
  assignee: { type: string; id: string };
  scope: { type: string; id: string };
  policy_ids: string[];
};

/** A made-up Zo workspace that answers the actions setup uses, and counts what it was asked to make. */
function fakeZo(options: { membership?: string; buildFails?: number } = {}) {
  let next = 0;
  const id = (prefix: string) => `${prefix}_${++next}`;
  const state = {
    databases: [] as Row[],
    functions: [] as (Row & {
      revision: number;
      active_deployment_id: string | null;
      contract: boolean;
      sources: Map<string, { archive?: Uint8Array; done: boolean }>;
      builds: { id: string; status: string; source_id: string; polls: number }[];
      deployments: { id: string; status: string; build_id: string; polls: number }[];
    })[],
    groups: [
      { id: "res_owners", display_name: "Workspace owners" },
      { id: "res_members", display_name: "Workspace members" },
    ] as Row[],
    policies: [{ id: "policy_zo_functions_use", workspace_id: null, display_name: "Use functions" }] as Row[],
    folders: [] as { id: string; name: string; visibility: string; search?: string }[],
    files: [] as { id: string; name: string; parent: string; content: string; revision: number }[],
    sites: [] as (Row & ZoWebsite & { revision: number })[],
    routes: [] as { id: string; website_id: string; path: string; revision: number; state: string; target: any }[],
    grants: [] as Grant[],
    made: [] as string[],
    uploads: new Map<string, { functionId: string; sourceId: string }>(),
    failNext: new Map<string, number>(),
    deployConflicts: 1,
    /** Files an earlier install kept, which the server moves two at a time. */
    filesLeft: 0,
    copiedFrom: new Set<string>(),
    /** Protected things only their maker sees; the person setting up now is someone else. */
    hidden: new Set<string>(),
    /** Something wrote to the old database after the copy began. */
    oldWritten: false,
    healthDown: false,
    invoked: [] as string[],
    background: false,
    polls: [] as string[],
    buildFails: options.buildFails ?? 0,
  };
  const refuse = (status: number, code: string) => Object.assign(new Error(code), { status, code });
  const page = <T>(key: string, rows: T[], query: Record<string, unknown> | undefined) => {
    // Two rows a page, so the listing's cursor is followed.
    const from = Number(query?.cursor ?? 0);
    const slice = rows.slice(from, from + 2);
    return { [key]: slice, next_cursor: from + 2 < rows.length ? String(from + 2) : null };
  };

  const ask = async (action: string, input: Record<string, unknown>, query?: Record<string, unknown>) => {
    const left = state.failNext.get(action) ?? 0;
    if (left > 0) {
      state.failNext.set(action, left - 1);
      throw refuse(503, "unavailable");
    }
    if (/\.(create|build|deploy|activate|publish|update)$|upload_source|publish_contract/u.test(action))
      state.made.push(action);
    const fn = () => state.functions.find((row) => row.id === input.function_id)!;
    switch (action) {
      case "zo.workspace.get":
        return { display_name: "Test workspace", caller: { workspace_membership: options.membership ?? "owner" } };
      case "zo.database.list":
        return page(
          "databases",
          state.databases.filter((row) => !state.hidden.has(row.id)),
          query,
        );
      case "zo.database.get":
        return { ...state.databases.find((row) => row.id === input.database_id)!, revision: 3 };
      case "zo.database.delete": {
        expect(input.expected_revision).toBe(3);
        state.databases = state.databases.filter((row) => row.id !== input.database_id);
        state.made.push(action);
        return {};
      }
      case "zo.folder.update_search_policy": {
        const folder = state.folders.find((row) => row.id === input.folder_id)!;
        folder.search = String(input.mode);
        return {};
      }
      case "zo.folder.delete": {
        state.folders = state.folders.filter((row) => row.id !== input.folder_id);
        state.made.push(action);
        return {};
      }
      case "zo.database.create": {
        const row = { id: id("db"), display_name: input.display_name, visibility: input.visibility };
        state.databases.push(row);
        return row;
      }
      case "zo.function.list":
        return page(
          "functions",
          state.functions.filter((row) => !state.hidden.has(row.id)),
          query,
        );
      case "zo.function.invoke": {
        // Starting the server copies an earlier install's rows, as the real one does before it answers.
        const config = configOf(String(input.function_id));
        if (typeof config?.movingFrom === "string") state.copiedFrom.add(config.movingFrom);
        state.invoked.push(String(input.function_id));
        if (state.background) return { run_id: "run_test", status: "accepted", state: "queued", result: null };
        if ((input.input as { action: string }).action === "cloud.state.read")
          return { status: "succeeded", result: { ok: true, result: { studioId: config?.workspaceId, posts: [] } } };
        return { run_id: id("run"), status: "succeeded", state: "succeeded", result: { ok: true } };
      }
      case "zo.function.get_run": {
        state.polls.push(String(input.run_id));
        const available = state.polls.length >= 3;
        return {
          id: "run_test",
          state: state.polls.length === 1 ? "running" : "succeeded",
          result_available: available,
          result: available ? { ok: true, result: { studioId: WORKSPACE, posts: [] } } : null,
        };
      }
      case "zo.function.create": {
        const row = {
          id: id("fn"),
          display_name: input.display_name,
          description: input.description,
          visibility: input.visibility,
          revision: 1,
          active_deployment_id: null,
          contract: false,
          sources: new Map(),
          builds: [],
          deployments: [],
        };
        state.functions.push(row);
        return row;
      }
      case "zo.function.publish_contract": {
        if (fn().contract) throw refuse(409, "conflict");
        fn().contract = true;
        return {};
      }
      case "zo.function.upload_source": {
        const sourceId = id("src");
        fn().sources.set(sourceId, { done: false });
        const url = `https://uploads.example.test/${sourceId}`;
        state.uploads.set(url, { functionId: fn().id, sourceId });
        return { source_id: sourceId, upload_url: url, upload_method: "PUT", upload_headers: { "x-test": "1" } };
      }
      case "zo.function.complete_source": {
        const source = fn().sources.get(String(input.source_id))!;
        expect(source.archive?.length).toBe(Number(input.size_bytes));
        expect(String(input.digest)).toMatch(/^[0-9a-f]{64}$/u);
        source.done = true;
        return {};
      }
      case "zo.function.build": {
        expect(fn().sources.get(String(input.source_id))?.done).toBe(true);
        const build = { id: id("build"), status: "building", source_id: String(input.source_id), polls: 0 };
        fn().builds.unshift(build);
        return { build_id: build.id, status: "building" };
      }
      case "zo.function.get": {
        const row = fn();
        if (!row) throw refuse(404, "resource_not_found");
        for (const build of row.builds)
          if (build.status === "building" && ++build.polls >= 2)
            build.status = state.buildFails-- > 0 ? "failed" : "succeeded";
        for (const deployment of row.deployments)
          if (deployment.status === "queued" && ++deployment.polls >= 2) deployment.status = "ready";
        return {
          revision: row.revision,
          active_deployment_id: row.active_deployment_id,
          builds: row.builds,
          deployments: row.deployments,
        };
      }
      case "zo.function.deploy": {
        if (state.deployConflicts-- > 0) throw refuse(409, "conflict");
        expect(fn().builds.find((build) => build.id === input.build_id)?.status).toBe("succeeded");
        const deployment = { id: id("dep"), status: "queued", build_id: String(input.build_id), polls: 0 };
        fn().deployments.unshift(deployment);
        return { deployment_id: deployment.id, status: "queued" };
      }
      case "zo.function.activate": {
        const row = fn();
        if (input.expected_revision !== row.revision) throw refuse(409, "conflict");
        row.active_deployment_id = String(input.deployment_id);
        row.revision++;
        return { revision: row.revision };
      }
      case "zo.group.list":
        return page("resources", state.groups, query);
      case "zo.group.create": {
        const row = { id: id("group"), display_name: input.name };
        state.groups.push(row);
        return row;
      }
      case "zo.policy.list":
        return page("resources", state.policies, query);
      case "zo.policy.get":
        return state.policies.find((row) => row.id === input.policy_id)!;
      case "zo.policy.create": {
        const row = {
          id: id("policy"),
          workspace_id: input.workspace_id,
          display_name: "",
          cedar_text: input.cedar_text,
          template_ids: input.template_ids,
        };
        state.policies.push(row);
        return row;
      }
      case "zo.kb.list":
        return page(
          "entries",
          [
            ...state.folders.map((folder) => ({
              kind: "folder",
              effective_visibility: folder.visibility,
              folder: { id: folder.id, name: folder.name },
            })),
            ...state.files.map((file) => ({ kind: "file", file: { id: file.id, name: file.name } })),
          ],
          query,
        );
      case "zo.file.create": {
        const file = {
          id: id("file"),
          name: String(input.name),
          parent: String(input.parent_path),
          content: String(input.content),
          revision: 1,
        };
        state.files.push(file);
        return { id: file.id };
      }
      case "zo.file.read": {
        const file = state.files.find((row) => row.parent + "/" + row.name === input.path);
        if (!file) throw refuse(404, "missing");
        return {
          content: { format: "text", text: file.content },
          file: { ...file, byte_length: Buffer.byteLength(file.content), current_version_id: "v1" },
          version_id: "v1",
        };
      }
      case "zo.file.get_metadata": {
        const file = state.files.find((row) => row.id === input.file_id)!;
        return { revision: file.revision, byte_length: new TextEncoder().encode(file.content).length };
      }
      case "zo.file.update": {
        const file = state.files.find((row) => row.id === input.file_id)!;
        if (input.expected_revision !== file.revision) throw refuse(409, "conflict");
        file.content = String(input.content);
        file.revision += 1;
        return { id: file.id };
      }
      case "zo.function.delete": {
        if (input.expected_revision !== fn().revision) throw refuse(409, "conflict");
        state.functions = state.functions.filter((row) => row.id !== input.function_id);
        state.made.push(action);
        return {};
      }
      case "zo.function.update": {
        const row = fn();
        if (input.expected_revision !== row.revision) throw refuse(409, "conflict");
        Object.assign(row, { description: input.description, revision: row.revision + 1 });
        return row;
      }
      case "zo.folder.create": {
        const folder = { id: id("folder"), name: String(input.name), visibility: String(input.visibility) };
        state.folders.push(folder);
        return { id: folder.id };
      }
      case "zo.website.list":
        return page("items", state.sites, query);
      case "zo.website.get":
        return state.sites.find((row) => row.id === input.website_id)!;
      case "zo.website.create": {
        const row = {
          id: id("site"),
          slug: String(input.slug),
          generated_hostname: `${input.slug}-test.example.test`,
          custom_hostname: null,
          revision: 1,
        };
        state.sites.push(row);
        return row;
      }
      case "zo.website_route.list":
        return page(
          "items",
          state.routes.filter((route) => route.website_id === input.website_id),
          query,
        );
      case "zo.website_route.create": {
        const route = {
          id: id("route"),
          website_id: String(input.website_id),
          path: String(input.path),
          revision: 1,
          state: "unpublished",
          target: input.target,
        };
        state.routes.push(route);
        return route;
      }
      case "zo.website_route.update": {
        const route = state.routes.find((row) => row.id === input.route_id)!;
        if (input.expected_revision !== route.revision) throw refuse(409, "conflict");
        route.target = input.target;
        route.revision++;
        return route;
      }
      case "zo.website_route.publish": {
        const route = state.routes.find((row) => row.id === input.route_id)!;
        if (input.expected_revision !== route.revision) throw refuse(409, "conflict");
        route.state = "published";
        route.revision++;
        return route;
      }
      case "zo.grant.list": {
        const filter = (query?.filter as { assignee?: Grant["assignee"] } | undefined)?.assignee;
        return page(
          "grants",
          state.grants.filter(
            (grant) => !filter || (grant.assignee.type === filter.type && grant.assignee.id === filter.id),
          ),
          query,
        );
      }
      case "zo.grant.update": {
        const grant = state.grants.find((row) => row.id === input.grant_id)!;
        if (input.expected_revision !== grant.revision) throw refuse(409, "conflict");
        grant.policy_ids = input.policy_ids as string[];
        grant.revision = grant.revision! + 1;
        return { id: grant.id, revision: grant.revision };
      }
      case "zo.grant.create": {
        state.grants.push({
          assignee: input.assignee as Grant["assignee"],
          scope: input.scope as Grant["scope"],
          policy_ids: input.policy_ids as string[],
        });
        return { id: id("grant") };
      }
      default:
        throw new Error(`The made-up Zo does not know ${action}.`);
    }
  };
  const zo = ask as SetupDeps["zo"];

  /** The config of a Function's active deployment, read out of its archive. */
  const configOf = (functionId: string) => {
    const fn = state.functions.find((row) => row.id === functionId);
    if (!fn?.active_deployment_id) return null;
    return configIn(fn, fn.active_deployment_id);
  };
  /** The config of the deployment the Website's route points at. */
  const serving = () => {
    const route = state.routes.find((row) => row.path === "/" && row.state === "published");
    const fn = state.functions.find((row) => row.id === route?.target?.function_id);
    if (!route || !fn || fn.active_deployment_id !== route.target.deployment_id) return null;
    return configIn(fn, route.target.deployment_id);
  };
  const configIn = (fn: (typeof state.functions)[number], deploymentId: string) => {
    const deployment = fn.deployments.find((row) => row.id === deploymentId);
    const build = fn.builds.find((row) => row.id === deployment?.build_id);
    const archive = fn.sources.get(build?.source_id ?? "")?.archive;
    if (!archive) return null;
    const { name, text } = unzipOne(archive);
    expect(name).toBe("main.mjs");
    const first = text.slice(0, text.indexOf("\n"));
    return JSON.parse(first.replace(/^const __ZO_FEED_INSTALL__ = /u, "").replace(/;$/u, "")) as {
      workspaceId: string;
      clientIds: string[];
      version: string;
      [key: string]: unknown;
    };
  };

  const deps = (clientId = APP, template = "export default 1;\n"): SetupDeps => ({
    zo,
    async put(url, headers, body) {
      const upload = state.uploads.get(url)!;
      expect(headers["x-test"]).toBe("1");
      state.functions.find((row) => row.id === upload.functionId)!.sources.get(upload.sourceId)!.archive = body;
    },
    async health(host, workspaceId) {
      const config = serving();
      if (state.healthDown || !config || host !== state.sites[0]?.generated_hostname) return null;
      const database = state.databases.find((row) => row.id === config.databaseId);
      return {
        version: config.version,
        template: String(config.template),
        serves: config.workspaceId === workspaceId,
        clients: config.clientIds,
        shared: database?.visibility === "workspace",
        moving: state.filesLeft > 0,
      };
    },
    async move() {
      state.filesLeft = Math.max(0, state.filesLeft - 2);
      // The server names an earlier database only while nothing has been written to it since the copy.
      return { left: state.filesLeft, copiedFrom: state.oldWritten ? [] : [...state.copiedFrom] };
    },
    clientId,
    template: { version: "9.9.9", digest: `digest of ${template}`, source: template },
    now: () => 0,
  });
  return { state, zo, deps, serving };
}

/** Calls setup as the setup screen does, until it stops. */
async function run(deps: SetupDeps, cursor: SetupCursor = {}) {
  const seen: SetupProgress[] = [];
  for (let turn = 0; turn < 40; turn++) {
    const progress = await advanceSetup(deps, WORKSPACE, cursor);
    seen.push(progress);
    if (progress.state !== "working") return { progress, seen };
    cursor = progress.cursor;
  }
  throw new Error("Setup did not finish.");
}

const policiesAt = (grants: Grant[], assignee: string, scope: string) =>
  grants
    .filter((grant) => grant.assignee.id === assignee && grant.scope.id === scope)
    .flatMap((grant) => grant.policy_ids)
    .sort();

describe("automatic adapter updates", () => {
  const pause = async () => {};
  test("checks owner and cached reads on a five-minute sign-in, defers expiring sessions", () => {
    const ok = (body: unknown) => ({ status: 200, body });
    const feed = (isOwner: boolean) => ok({ ok: true, value: { data: { isOwner } } });
    expect(shouldCheckAdapter(feed(true), 299_000)).toBe(true);
    expect(shouldCheckAdapter(ok({ ok: true, unchanged: true }), 299_000)).toBe(true);
    expect(shouldCheckAdapter(feed(false), 299_000)).toBe(false);
    expect(shouldCheckAdapter(feed(true), 50_000)).toBe(false);
    expect(shouldCheckAdapter(ok({ ok: false }), 299_000)).toBe(false);
  });

  test("checks when the server fails to answer, but not when it refuses the person", () => {
    const failed = (status: number) => ({ status, body: { ok: false, error: { code: "execution_failed" } } });
    for (const status of [500, 502, 504]) expect(shouldCheckAdapter(failed(status), 299_000)).toBe(true);
    expect(shouldCheckAdapter({ status: 502, body: null }, 299_000)).toBe(true);
    for (const status of [400, 401, 403, 404, 429]) expect(shouldCheckAdapter(failed(status), 299_000)).toBe(false);
    expect(shouldCheckAdapter(failed(502), 50_000)).toBe(false);
  });
  async function installed() {
    const options = { membership: "owner" };
    const { deps, state, serving } = fakeZo(options);
    expect((await run(deps())).progress.state).toBe("ready");
    state.made.length = 0;
    const host = state.sites[0]!.generated_hostname;
    const next = deps(APP, "export default 2;");
    return { state, serving, options, host, next, original: serving()! };
  }

  test("refreshes a managed guide without a server upgrade and keeps owner notes", async () => {
    const { state, next, host, options } = await installed();
    await updateAdapter(next, WORKSPACE, host, { pause });
    const file = state.files[0]!;
    const prior = "Keep this note\n" + managedGuide("Old guide\n") + "My notes\n";
    file.content = prior;
    state.made.length = 0;
    options.membership = "member";
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(file.content).toBe(prior);
    options.membership = "owner";
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(file.content).toStartWith("Keep this note\n");
    expect(file.content).toEndWith("My notes\n");
    expect(file.content).toContain("/llms.txt");
    expect(state.made).toEqual(["zo.file.update"]);
    file.content = file.content.replace("Pronto", "Custom");
    const custom = file.content;
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(file.content).toBe(custom);
    file.content = "A personal guide";
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(file.content).toBe("A personal guide");
    expect(state.made).toEqual(["zo.file.update"]);
  });

  test("verifies the same background run until the feed result is available", async () => {
    const { state, next, serving, original, host } = await installed();
    state.background = true;
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(state.polls).toEqual(["run_test", "run_test", "run_test"]);
    expect(state.invoked).toHaveLength(1);
    expect(serving()?.version).not.toBe(original.version);
  });

  test("upgrades once in place, preserving clients, resources and grants", async () => {
    const { state, next, serving, original, host } = await installed();
    const grants = structuredClone(state.grants);
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(serving()!.version).not.toBe(original.version);
    expect(serving()).toMatchObject({
      databaseId: original.databaseId,
      clientIds: original.clientIds,
      uploadsFolderId: original.uploadsFolderId,
      ownersGroupId: original.ownersGroupId,
    });
    expect(state.grants).toEqual(grants);
    expect(state.made.some((a) => /delete|create|grant|file|folder/.test(a))).toBe(false);
    state.made.length = 0;
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(state.made).toEqual([]);
  });

  test("members, moves, missing grants and changed installations require manual setup", async () => {
    const { state, next, serving, original, options, host } = await installed();
    options.membership = "member";
    await updateAdapter(next, WORKSPACE, host, { pause });
    options.membership = "owner";
    state.filesLeft = 1;
    await updateAdapter(next, WORKSPACE, host, { pause });
    state.filesLeft = 0;
    const grant = state.grants.pop()!;
    await expect(updateAdapter(next, WORKSPACE, host, { pause })).rejects.toThrow("Manual setup");
    state.grants.push(grant);
    const readHealth = next.health;
    next.health = async (...args) => ({ ...(await readHealth(...args))!, version: "unrecognized" });
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(state.made).toEqual([]);
    expect(serving()).toEqual(original);
  });

  test.each(["zo.function.build", "zo.function.invoke", "zo.website_route.update", "health"])(
    "keeps the previous working deployment after a %s failure",
    async (action) => {
      const { state, next, serving, original, host } = await installed();
      if (action === "health") {
        const health = next.health;
        next.health = async (...args) => (serving()?.version === original.version ? health(...args) : null);
      } else state.failNext.set(action, 1);
      await expect(updateAdapter(next, WORKSPACE, host, { pause })).rejects.toThrow();
      expect(serving()).toEqual(original);
    },
  );

  test("allows a newer version but never downgrades a later installation", async () => {
    const { next, serving, host, state } = await installed();
    next.template.version = "9.9.8";
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(state.made).toEqual([]);
    next.template.version = "9.10.0";
    await updateAdapter(next, WORKSPACE, host, { pause });
    expect(serving()!.version.startsWith("9.10.0+")).toBe(true);
  });

  test("a concurrent deployment wins without being overwritten", async () => {
    const { state, next, host } = await installed();
    await updateAdapter(next, WORKSPACE, host, {
      pause: async () => {
        if (state.functions[0]!.deployments.length > 1) state.functions[0]!.active_deployment_id = "other";
      },
    });
    expect(state.functions[0]!.active_deployment_id).toBe("other");
    expect(state.made).not.toContain("zo.function.activate");
  });

  test("coalesces simultaneous reads and avoids checking on every refresh", async () => {
    let calls = 0;
    const trigger = () =>
      scheduleUpdate(WORKSPACE, "reader", async () => {
        calls++;
      });
    await Promise.all([trigger(), trigger()]);
    await trigger();
    expect(calls).toBe(1);
  });
});

describe("the archive", () => {
  test("is a zip other tools can open", () => {
    const dir = mkdtempSync(join(tmpdir(), "zo-feed-zip-"));
    try {
      const text = "export const greeting = 'héllo';\n".repeat(400);
      writeFileSync(join(dir, "server.zip"), zipOne("main.mjs", Buffer.from(text, "utf8")));
      expect(spawnSync("unzip", ["-tq", join(dir, "server.zip")]).status).toBe(0);
      const out = spawnSync("unzip", ["-p", join(dir, "server.zip"), "main.mjs"]);
      expect(out.stdout.toString("utf8")).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the server this app carries starts with a workspace's ids put in front", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zo-feed-template-"));
    try {
      const config = {
        workspaceId: WORKSPACE,
        workspaceName: "Test workspace",
        databaseId: "db_1",
        ownersGroupId: "res_owners",
        clientIds: [APP],
        version: `${SERVER_VERSION}+test`,
        template: SERVER_DIGEST.slice(0, 16),
      };
      expect(SERVER_DIGEST).toMatch(/^[0-9a-f]{64}$/u);
      const path = join(dir, "main.mjs");
      writeFileSync(path, `const __ZO_FEED_INSTALL__ = ${JSON.stringify(config)};\n${SERVER_TEMPLATE}`);
      const server = (await import(pathToFileURL(path).href)) as {
        default(request: Request, ctx: unknown): Promise<Response>;
        invoke: unknown;
      };
      expect(typeof server.invoke).toBe("function");
      const mine = await server.default(new Request(`https://feed.example.test/health?workspace=${WORKSPACE}`), {});
      expect(await mine.json()).toEqual({
        service: "zo-feed",
        version: config.version,
        protocol: workspaceProtocol,
        template: config.template,
        serves: true,
        clients: [APP],
        shared: true,
        moving: false,
      });
      const other = await server.default(new Request("https://feed.example.test/health?workspace=wsp_other"), {});
      expect(((await other.json()) as { serves: boolean }).serves).toBe(false);

      // A second request arriving during startup must not take over the
      // first run's database calls. Both wait for the same migration.
      const migrations: string[] = [];
      const poll = (runId: string) =>
        server.default(new Request("https://feed.example.test/agent/poll", { method: "POST" }), {
          runId,
          zo: {
            async request(_method: string, _path: string, { action }: { action: string }) {
              if (action === "zo.database.migrate") migrations.push(runId);
              return { result: { results: [{ rows: [{ data: "[]" }] }] } };
            },
          },
        });
      const responses = await Promise.all([poll("first"), poll("second")]);
      expect(responses.map((response) => response.status)).toEqual([401, 401]);
      expect([...new Set(migrations)]).toEqual(["first"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("setting up a workspace", () => {
  test("an owner's first sign-in makes everything and ends with a server that answers", async () => {
    const zo = fakeZo();
    const { progress, seen } = await run(zo.deps());
    expect(progress.state).toBe("ready");
    expect(seen.filter((step) => step.state === "working").map((step) => step.step)).toContain("build");

    const { state } = zo;
    expect(state.databases).toHaveLength(1);
    // Everything is the workspace's, so the feed outlasts whoever set it up.
    expect(state.databases[0]!.visibility).toBe("workspace");
    expect(state.functions).toHaveLength(1);
    // Any owner keeps the server up to date and shares it, so it is the workspace's, not one person's.
    expect(state.functions[0]!.visibility).toBe("workspace");
    expect(state.folders).toEqual([
      { id: expect.any(String), name: "Zo Feed files", visibility: "workspace", search: "excluded" },
    ]);
    expect(state.sites.map((site) => site.slug)).toEqual(["zo-feed"]);
    expect(state.groups.map((group) => group.display_name)).toEqual([
      "Workspace owners",
      "Workspace members",
      "Zo Feed participants",
    ]);
    expect(state.routes).toHaveLength(1);
    expect(state.routes[0]!.state).toBe("published");
    expect(state.routes[0]!.target.deployment_id).toBe(state.functions[0]!.active_deployment_id);

    const config = zo.serving()!;
    expect(config).toMatchObject({
      workspaceId: WORKSPACE,
      workspaceName: "Test workspace",
      databaseId: state.databases[0]!.id,
      ownersGroupId: "res_owners",
      uploadsFolderId: state.folders[0]!.id,
      agentsGroupId: state.groups[2]!.id,
      clientIds: [APP],
    });
    expect(config.version).toMatch(/^9\.9\.9\+[0-9a-f]{12}$/u);
    if (progress.state === "ready") expect(progress.version).toBe(config.version);

    // The server reaches its database, its folder and the workspace; members can find it; nobody else gets anything.
    const fn = state.functions[0]!.id;
    const custom = Object.fromEntries(
      state.policies
        .filter((row) => row.workspace_id === WORKSPACE)
        .map((row) => [(row.template_ids as string[])[0], row.id]),
    );
    expect(Object.keys(custom).sort()).toEqual([
      "zo_feed_data_locked",
      "zo_feed_find_server",
      "zo_feed_participants",
      "zo_feed_read_groups",
      "zo_feed_server_locked",
      "zo_feed_sign_in",
      "zo_feed_uploads_create",
      "zo_feed_uploads_keep",
    ]);
    // Only owners change the server.
    const locked = state.policies.find((row) => row.id === custom.zo_feed_server_locked)!;
    expect(String(locked.cedar_text)).toContain(
      'forbid(principal in ?principal, action in [Zo::Action::"zo.function.update@v1"',
    );
    expect(policiesAt(state.grants, fn, state.databases[0]!.id)).toEqual([
      "policy_zo_database_execute",
      "policy_zo_database_migrate",
    ]);
    expect(policiesAt(state.grants, fn, fn)).toEqual(["policy_zo_functions_read"]);
    expect(policiesAt(state.grants, fn, state.folders[0]!.id)).toEqual(
      [custom.zo_feed_uploads_create, custom.zo_feed_uploads_keep].sort(),
    );
    expect(policiesAt(state.grants, fn, WORKSPACE)).toEqual(
      [
        "policy_zo_agents_use",
        "policy_zo_agents_view",
        "policy_zo_permissions_read",
        "policy_zo_tags_read",
        "policy_zo_workspace_view",
        custom.zo_feed_read_groups,
        custom.zo_feed_uploads_create,
      ].sort(),
    );
    expect(policiesAt(state.grants, fn, state.groups[2]!.id)).toEqual([custom.zo_feed_participants]);
    const participant = state.policies.find((row) => row.id === custom.zo_feed_participants)!;
    expect(String(participant.cedar_text)).toContain("zo.group.add_member");
    expect(JSON.stringify(state.policies)).not.toMatch(/zo\.group\.(create|delete|remove_member)/);
    expect(policiesAt(state.grants, state.groups[2]!.id, fn)).toEqual([
      "policy_zo_functions_use",
      "policy_zo_functions_view",
    ]);
    expect(policiesAt(state.grants, "res_members", state.sites[0]!.id)).toEqual([custom.zo_feed_find_server]);
    expect(policiesAt(state.grants, "res_members", WORKSPACE)).toEqual([custom.zo_feed_sign_in]);
    expect(policiesAt(state.grants, "res_members", state.functions[0]!.id)).toEqual(
      ["policy_zo_functions_use", "policy_zo_functions_view", custom.zo_feed_server_locked].sort(),
    );
    // Only owners and the server open the feed's data and files.
    expect(policiesAt(state.grants, "res_members", state.databases[0]!.id)).toEqual([custom.zo_feed_data_locked]);
    expect(policiesAt(state.grants, "res_members", state.folders[0]!.id)).toEqual([custom.zo_feed_data_locked]);
    expect(state.grants).toHaveLength(12);
    expect(state.files.map((file) => [file.parent, file.name])).toEqual([
      ["/workspace", "Zo Feed guide for agents.md"],
    ]);
  });

  test("setting up again changes nothing", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const site = zo.state.sites[0]!;
    site.custom_hostname = { hostname: "feed.example.test", state: "pending_ssl" };
    expect(websiteHost(site)).toBe(site.generated_hostname);
    site.custom_hostname.state = "active";
    expect(websiteHost(site)).toBe("feed.example.test");
    const before = JSON.stringify([zo.state.grants, zo.state.routes, zo.state.policies.length]);
    zo.state.made.length = 0;
    const { progress, seen } = await run(zo.deps());
    expect(progress).toMatchObject({ state: "ready", host: site.generated_hostname });
    expect(seen).toHaveLength(2);
    // The contract is offered again and refused as already there; nothing else is asked for.
    expect(zo.state.made).toEqual(["zo.function.publish_contract"]);
    expect(JSON.stringify([zo.state.grants, zo.state.routes, zo.state.policies.length])).toBe(before);
  });

  test("a setup that stopped half way is finished by starting it again", async () => {
    const zo = fakeZo();
    zo.state.failNext.set("zo.folder.create", 1);
    const first = await run(zo.deps());
    expect(first.progress.state).toBe("failed");
    expect(zo.state.databases).toHaveLength(1);
    expect(zo.state.folders).toHaveLength(0);

    const second = await run(zo.deps());
    expect(second.progress.state).toBe("ready");
    expect(zo.state.databases).toHaveLength(1);
    expect(zo.state.functions).toHaveLength(1);
    expect(zo.state.folders).toHaveLength(1);
    expect(zo.state.groups).toHaveLength(3);
    expect(zo.state.policies.filter((row) => row.workspace_id === WORKSPACE)).toHaveLength(8);
    expect(zo.state.grants).toHaveLength(12);
  });

  test("upgrading drops only the old Function group-management permission", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const grant = zo.state.grants.find((row) => row.assignee.type === "function" && row.scope.type === "workspace")!;
    const keep = [...grant.policy_ids];
    zo.state.policies.push({ id: "old_groups", workspace_id: WORKSPACE, template_ids: ["zo_feed_space_groups"] });
    Object.assign(grant, { id: "legacy_grant", revision: 1 });
    grant.policy_ids.push("old_groups");
    expect((await run(zo.deps())).progress.state).toBe("ready");
    expect(grant.policy_ids).toEqual(keep);
    expect(grant.revision).toBe(2);
  });

  test("a grant that lost a policy gets only that policy back", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const grant = zo.state.grants.find((row) => row.policy_ids.includes("policy_zo_database_migrate"))!;
    grant.policy_ids = ["policy_zo_database_execute"];
    await run(zo.deps());
    expect(zo.state.grants).toHaveLength(13);
    expect(zo.state.grants[12]!.policy_ids).toEqual(["policy_zo_database_migrate"]);
  });

  test("another app's first owner sign-in teaches the server to take both apps", async () => {
    const zo = fakeZo();
    await run(zo.deps("zo-feed-dev"));
    expect(zo.serving()!.clientIds).toEqual(["zo-feed-dev"]);
    const first = zo.state.functions[0]!.active_deployment_id;

    const { progress } = await run(zo.deps(APP));
    expect(progress.state).toBe("ready");
    expect(zo.serving()!.clientIds).toEqual([APP, "zo-feed-dev"].sort());
    expect(zo.state.functions[0]!.active_deployment_id).not.toBe(first);
    expect(zo.state.routes).toHaveLength(1);
    expect(zo.state.routes[0]!.target.deployment_id).toBe(zo.state.functions[0]!.active_deployment_id);
    expect(zo.state.databases).toHaveLength(1);
    expect(zo.state.grants).toHaveLength(12);

    // The first app still works, and asking from it again does not build anything.
    zo.state.made.length = 0;
    expect((await run(zo.deps("zo-feed-dev"))).progress.state).toBe("ready");
    expect(zo.state.made).toEqual(["zo.function.publish_contract"]);
  });

  test("a newer server replaces the installed one and keeps the workspace's things", async () => {
    const zo = fakeZo();
    await run(zo.deps(APP, "export default 1;\n"));
    const before = zo.serving()!.version;
    await run(zo.deps(APP, "export default 2;\n"));
    expect(zo.serving()!.version).not.toBe(before);
    expect(zo.state.databases).toHaveLength(1);
    expect(zo.state.functions[0]!.deployments).toHaveLength(2);
  });

  test("a server an earlier setup made protected moves to a workspace Function, and the old one goes", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const old = zo.state.functions[0]!;
    old.visibility = "protected";
    const { progress } = await run(zo.deps());
    expect(progress.state).toBe("ready");
    expect(zo.state.functions.map((row) => row.visibility)).toEqual(["workspace"]);
    const moved = zo.state.functions[0]!;
    expect(moved.id).not.toBe(old.id);
    expect(zo.state.routes[0]!.target.function_id).toBe(moved.id);
    expect(zo.state.routes[0]!.target.deployment_id).toBe(moved.active_deployment_id);
    expect(zo.state.made).toContain("zo.function.delete");
    expect(policiesAt(zo.state.grants, moved.id, zo.state.databases[0]!.id)).toEqual([
      "policy_zo_database_execute",
      "policy_zo_database_migrate",
    ]);
  });

  test("someone who is not an owner makes nothing", async () => {
    const zo = fakeZo({ membership: "member" });
    const { progress } = await run(zo.deps());
    expect(progress.state).toBe("not_owner");
    expect(zo.state.made).toEqual([]);
  });

  test("a build Zo could not finish is reported, and trying again builds afresh", async () => {
    const zo = fakeZo({ buildFails: 1 });
    const first = await run(zo.deps());
    expect(first.progress).toMatchObject({ state: "failed", step: "build" });
    if (first.progress.state !== "failed") throw new Error("unreachable");
    expect(first.progress.cursor.buildId).toBeUndefined();

    const second = await run(zo.deps(), first.progress.cursor);
    expect(second.progress.state).toBe("ready");
    expect(zo.state.functions[0]!.builds).toHaveLength(2);
    expect(zo.state.databases).toHaveLength(1);
  });

  test("someone's private folder of the same name is not used", async () => {
    const zo = fakeZo();
    zo.state.folders.push({ id: "folder_private", name: "Zo Feed files", visibility: "protected" });
    const { progress } = await run(zo.deps());
    expect(progress).toMatchObject({ state: "failed", step: "prepare" });
    expect(zo.state.functions[0]?.builds ?? []).toHaveLength(0);
  });

  test("keeps the copy run across pending migration polls", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    zo.state.databases[0]!.visibility = "protected";
    zo.state.functions[0]!.visibility = "protected";
    zo.state.background = true;
    expect((await run(zo.deps())).progress.state).toBe("ready");
    expect(zo.state.invoked).toHaveLength(1);
    expect(zo.state.polls).toEqual(["run_test", "run_test"]);
  });

  test("an earlier setup's protected database and folder move into the workspace's own, then go", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    // As an earlier setup left them: everything belonged to the person who set it up.
    const [oldDb] = zo.state.databases;
    const [oldFolder] = zo.state.folders;
    const [oldFn] = zo.state.functions;
    oldDb!.visibility = "protected";
    oldFolder!.visibility = "protected";
    oldFolder!.name = "Zo Feed uploads";
    oldFn!.visibility = "protected";
    zo.state.filesLeft = 3;

    const { progress, seen } = await run(zo.deps());
    expect(progress.state).toBe("ready");
    expect(seen.filter((step) => step.state === "working" && step.step === "move").length).toBeGreaterThan(1);
    // The new server was started, and so copied the old database, before the Website moved to it.
    expect(zo.state.invoked).toEqual([zo.state.functions[0]!.id]);
    expect(zo.state.copiedFrom).toEqual(new Set([oldDb!.id]));
    expect(zo.state.filesLeft).toBe(0);
    expect(zo.state.databases.map((row) => row.visibility)).toEqual(["workspace"]);
    expect(zo.state.folders.map((row) => [row.name, row.visibility])).toEqual([["Zo Feed files", "workspace"]]);
    expect(zo.state.functions.map((row) => row.visibility)).toEqual(["workspace"]);
    // The new server was let into the old database and folder, which only their maker could do.
    const fn = zo.state.functions[0]!.id;
    expect(policiesAt(zo.state.grants, fn, oldDb!.id)).toContain("policy_zo_database_execute");
    expect(policiesAt(zo.state.grants, fn, oldFolder!.id)).toHaveLength(1);
    expect(zo.serving()).toMatchObject({
      databaseId: zo.state.databases[0]!.id,
      uploadsFolderId: zo.state.folders[0]!.id,
      movingFrom: oldDb!.id,
    });
  });

  test("files left to move are finished the next time an owner opens the app", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    zo.state.filesLeft = 4;
    const { progress, seen } = await run(zo.deps());
    expect(progress.state).toBe("ready");
    expect(seen.map((step) => (step.state === "working" ? step.step : step.state))).toEqual([
      "upload",
      "move",
      "move",
      "ready",
    ]);
    expect(zo.state.filesLeft).toBe(0);
  });

  test("another owner can't start moving data only its maker can see, and makes nothing", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const [oldDb] = zo.state.databases;
    oldDb!.visibility = "protected";
    zo.state.hidden.add(oldDb!.id);
    zo.state.made.length = 0;
    const { progress } = await run(zo.deps());
    expect(progress).toMatchObject({ state: "failed", step: "prepare" });
    if (progress.state === "failed") expect(progress.message).toContain("Ask them to open Zo Feed");
    expect(zo.state.databases).toHaveLength(1);
    expect(zo.state.made).toEqual([]);
  });

  test("an old database written to after the copy began is kept", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const [oldDb] = zo.state.databases;
    oldDb!.visibility = "protected";
    zo.state.oldWritten = true;
    const { progress } = await run(zo.deps());
    expect(progress.state).toBe("ready");
    expect(zo.state.databases.map((row) => row.visibility).sort()).toEqual(["protected", "workspace"]);
  });

  test("another owner is stopped by the route's hidden server even when it doesn't answer", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const [oldDb] = zo.state.databases;
    const [oldFn] = zo.state.functions;
    oldDb!.visibility = "protected";
    oldFn!.visibility = "protected";
    zo.state.hidden.add(oldDb!.id);
    zo.state.hidden.add(oldFn!.id);
    zo.state.healthDown = true;
    zo.state.made.length = 0;
    const { progress } = await run(zo.deps());
    expect(progress).toMatchObject({ state: "failed", step: "prepare" });
    expect(zo.state.made).toEqual([]);
  });

  test("files that won't move leave the update finished and the old folder in place", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    zo.state.folders[0]!.visibility = "protected";
    zo.state.folders[0]!.name = "Zo Feed uploads";
    zo.state.filesLeft = 1;
    const deps = zo.deps();
    deps.move = async () => ({ left: 1, copiedFrom: [] });
    const { progress } = await run(deps);
    expect(progress.state).toBe("ready");
    expect(zo.state.folders.map((row) => row.name).sort()).toEqual(["Zo Feed files", "Zo Feed uploads"]);
  });

  test("resetting a workspace removes old databases, functions and folders and allows a fresh setup without copying", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const [oldDb] = zo.state.databases;
    const [oldFn] = zo.state.functions;
    const [oldFolder] = zo.state.folders;
    oldDb!.visibility = "protected";
    oldFn!.visibility = "protected";
    oldFolder!.visibility = "protected";
    oldFolder!.name = "Zo Feed uploads";
    // Also simulate a partial workspace database/function left over from a failed migration.
    zo.state.databases.push({ id: "db_partial", display_name: "Zo Feed", visibility: "workspace" });
    zo.state.folders.push({ id: "folder_partial", name: "Zo Feed files", visibility: "workspace" });

    const deps = zo.deps();
    const reset = await resetWorkspace(deps, WORKSPACE);
    expect(reset).toEqual({ state: "reset" });
    expect(zo.state.databases).toHaveLength(0);
    expect(zo.state.functions).toHaveLength(0);
    expect(zo.state.folders).toHaveLength(0);

    const { progress } = await run(deps, { fresh: true });
    expect(progress.state).toBe("ready");
    expect(zo.state.databases.map((row) => row.visibility)).toEqual(["workspace"]);
    expect(zo.state.functions.map((row) => row.visibility)).toEqual(["workspace"]);
    expect(zo.state.invoked).toEqual([]);
    expect(zo.serving()?.movingFrom).toBeUndefined();
  });

  test("reset still completes fresh setup when Zo keeps the routed function until the route moves", async () => {
    const zo = fakeZo();
    await run(zo.deps());
    const [oldDb] = zo.state.databases;
    const [oldFn] = zo.state.functions;
    oldDb!.visibility = "protected";
    oldFn!.visibility = "protected";
    zo.state.failNext.set("zo.function.delete", 1);

    const deps = zo.deps();
    expect(await resetWorkspace(deps, WORKSPACE)).toEqual({ state: "reset" });
    expect(zo.state.databases).toHaveLength(0);
    expect(zo.state.functions.map((row) => row.id)).toEqual([oldFn!.id]);

    const { progress } = await run(deps, { fresh: true });
    expect(progress.state).toBe("ready");
    expect(zo.state.databases.map((row) => row.visibility)).toEqual(["workspace"]);
    expect(zo.state.functions.map((row) => row.visibility)).toEqual(["workspace"]);
    expect(zo.state.functions[0]!.id).not.toBe(oldFn!.id);
    expect(zo.serving()?.movingFrom).toBeUndefined();
  });

  test("reset refuses non-owners and refuses wiping another owner's live hidden server", async () => {
    const memberZo = fakeZo({ membership: "member" });
    expect(await resetWorkspace(memberZo.deps(), WORKSPACE)).toEqual({ state: "not_owner" });

    const zo = fakeZo();
    await run(zo.deps());
    const [oldDb] = zo.state.databases;
    const [oldFn] = zo.state.functions;
    oldDb!.visibility = "protected";
    oldFn!.visibility = "protected";
    zo.state.hidden.add(oldDb!.id);
    zo.state.hidden.add(oldFn!.id);
    const result = await resetWorkspace(zo.deps(), WORKSPACE);
    expect(result.state).toBe("failed");
    expect(zo.state.databases).toHaveLength(1);
    expect(zo.state.functions).toHaveLength(1);
  });
});
