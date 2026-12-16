import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentSpaces, routeTurn, localAccess, ownerMatches } from "../src/owner";
import { createStdioMcpSession } from "../src/mcp-stdio";
import { runAgentTurn } from "../src/runtimes";
import type { PollResponse, PollTurn } from "../src/runner";
import type { AgentConfig } from "../src/config";

const owner = { id: "usr_alex", profile: "pronto-wsp_sample" };
const config: AgentConfig = {
  id: "ext_sample", name: "Sample", runtime: "codex", accessMode: "full", zoOwner: owner,
  machineName: "test", workspaceName: "Sample", workspaceId: "wsp_sample",
  token: "example", endpoint: "https://feed.example.test", cwd: ".",
};
const poll: PollResponse = {
  ok: true, workspaceId: config.workspaceId, workspaceName: "Sample", turns: [],
  agent: { id: config.id, name: config.name, runtime: "codex", accessMode: "full", paused: false,
    createdBy: owner.id, machineName: null, model: null, cwd: null },
};
const turn: PollTurn = {
  turnId: "t", rootId: "p", postId: "p", spaceId: "s", spaceName: "Sample",
  askedBy: owner.id, prompt: "Example", directPost: true, createdAt: "", isFollowUp: false,
};

test("Space selection is independent of local runner access", () => {
  expect(agentSpaces({ access: "contained" })).toEqual({ everywhereRole: "editor" });
  expect(agentSpaces({ "no-everywhere": true })).toEqual({ everywhereRole: null });
  expect(agentSpaces({ spaces: "a, b", role: "viewer" })).toEqual({ spaceIds: ["a", "b"], role: "viewer" });
  for (const spaces of [true, "", "a,", "*"]) expect(() => agentSpaces({ spaces })).toThrow();
  expect(() => agentSpaces({ role: "owner" })).toThrow();
  expect(() => agentSpaces({ spaces: "a", "no-everywhere": true })).toThrow();
  expect(() => agentSpaces({ "no-everywhere": "" })).toThrow();
});

test("create rejects ambiguous access options before signing in", () => {
  for (const args of [["--space", "a"], ["--spaces", "a", "--spaces=b"], ["--role=viewer", "--role=editor"]]) {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../src/cli.ts"), "create", ...args]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("--spaces");
  }
});

test("new local runners default to owner and respect explicit restrictions", () => {
  expect(localAccess(undefined)).toBe("owner");
  expect(localAccess("contained")).toBe("contained");
  expect(localAccess(undefined, true)).toBe("full");
  expect(() => localAccess("owner", true)).toThrow();
  expect(() => localAccess("typo")).toThrow();
});

test("Codex and Claude route each turn independently, even within one thread", () => {
  for (const runtime of ["codex","claude"] as const) {
    const local = { ...config, runtime };
    const response = { ...poll, agent: { ...poll.agent, runtime } };
    for (const change of [{ askedBy: "usr_other" }, { directPost: false }, { guestMode: true },
      { channelId: "channel" }, { channelKind: "imessage" as const }, { boundSpaceId: "s" }]) {
      const shared = routeTurn(local, response, { ...turn, ...change, isFollowUp: true });
      expect(shared.config.accessMode).toBe("contained");
      expect(shared.config.zoOwner).toBeUndefined();
      expect(shared.config.zoToken).toBeNull();
      expect(shared.scope?.rootId).toBe(turn.rootId);
      expect(shared.sessionKey).toBeNull();
    }
    const direct = routeTurn(local, response, turn);
    expect(direct.sessionKey).toBe("owner:usr_alex:p");
    expect(direct.config.zoOwner).toEqual(owner);
    expect(direct.scope).toBeNull();
  }
});

test("missing proof, a downgrade or a mismatched identity never grants owner access", () => {
  const legacy = { ...turn };
  delete legacy.directPost;
  expect(routeTurn(config, poll, legacy).sessionKey).toBeNull();
  expect(routeTurn({ ...config, containedOnly: true }, poll, turn).sessionKey).toBeNull();
  expect(routeTurn(config, { ...poll, agent: { ...poll.agent, accessMode: "contained" } }, turn).sessionKey).toBeNull();
  expect(() => routeTurn(config, { ...poll, workspaceId: "other" }, turn)).toThrow();
  expect(() => routeTurn(config, poll, { ...turn, boundSpaceId: "other" })).toThrow();
  for (const change of [{ createdBy: "usr_other" }, { id: "other" }, { runtime: "claude" }, { paused: true }] as const) {
    expect(() => routeTurn(config, { ...poll, agent: { ...poll.agent, ...change } }, turn)).toThrow();
  }
});

test("shared MCP blocks privileged calls and pins reads and replies to the current thread", async () => {
  const calls: unknown[] = [];
  const session = createStdioMcpSession(config, {
    scope: { spaceId: "s", rootId: "p", guest: false }, allowZoTools: true,
    write() {}, async callRemote(req) { calls.push(req.params); return {}; },
  });
  for (const name of ["pronto_mentions_pending", "pronto_channel_send", "pronto_agent_create", "zo_function_list",
    "pronto_thread_read", "pronto_post_create"]) {
    await session.handleMessage({ method: "tools/call", params: { name, arguments: {
      text: "example", postId: "other", parentId: "other", destinationId: "other", artifactIds: ["other"],
    } } });
  }
  await session.handleMessage({ method: "events/list" });
  expect(calls).toEqual([
    { name: "pronto_thread_read", arguments: { postId: "p" } },
    { name: "pronto_post_create", arguments: { destinationId: "s", parentId: "p", text: "example" } },
  ]);
});

test("machine, service and mismatched CLI identities cannot stand in for the owner", () => {
  const user = { type: "user", id: owner.id };
  const caller = { workspace_membership: "owner", principal: user, authorizes_as: user };
  const status = { workspace_id: config.workspaceId, caller };
  expect(ownerMatches(status, config.workspaceId, owner)).toBe(true);
  for (const subject of [{ type: "machine", id: owner.id }, { type: "service_account", id: owner.id },
    { type: "user", id: "usr_other" }]) {
    expect(ownerMatches({ ...status, caller: { ...caller, principal: subject } }, config.workspaceId, owner)).toBe(false);
    expect(ownerMatches({ ...status, caller: { ...caller, authorizes_as: subject } }, config.workspaceId, owner)).toBe(false);
  }
  expect(ownerMatches(status, "other", owner)).toBe(false);
  expect(ownerMatches({ ...status, caller: { ...caller, workspace_membership: "member" } }, config.workspaceId, owner)).toBe(false);
});

test("shared CLI launches have no owner credentials, personal session or general machine tools", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shared-turn-"));
  try {
    const command = join(dir, "mock-model");
    await writeFile(command, `#!/bin/sh
set -e
test -z "$PRONTO_AGENT_TOKEN$PRONTO_ZO_PROFILE$PRONTO_ZO_CLI$ZO_WORKSPACE_ID$ZO_CLOUD_ACCESS_TOKEN"
test "$PRONTO_GUEST_MODE" = "1"
case "$1" in
  exec)
    echo "$*" | grep -q 'shared-mcp.*space.*root.*guest'
    echo "$*" | grep -q -- '--disable shell_tool'
    echo "$*" | grep -q -- '--ignore-user-config'
    while [ "$1" != "-o" ]; do shift; done
    echo OK > "$2"
    ;;
  -p)
    echo "$*" | grep -q -- '--no-session-persistence'
    echo "$*" | grep -q -- '--strict-mcp-config'
    if echo "$*" | grep -Eq 'Bash|Read|Write|resume'; then exit 4; fi
    while [ "$1" != "--mcp-config" ]; do shift; done
    grep -q 'shared-mcp.*space.*root.*guest' "$2"
    echo '{"result":"OK","session_id":"never-save"}'
    ;;
esac
`, { mode: 0o700 });
    for (const runtime of ["claude", "codex"] as const) {
      const local = { ...config, runtime, command };
      const routed = routeTurn(local, { ...poll, agent: { ...poll.agent, runtime } },
        { ...turn, spaceId: "space", rootId: "root", guestMode: true, channelKind: "imessage" });
      const out = await runAgentTurn(routed.config, { scope: routed.scope, prompt: "Example", rootId: "root",
        cliEntryPath: "runner", configPath: "test", sessionId: "private" });
      expect(out.text).toBe("OK");
      expect(out.sessionId).toBeNull();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("a signed-in local turn selects the owner profile for Zo function commands without a bearer", async () => {
  const home = await mkdtemp(join(tmpdir(), "local-owner-"));
  try {
    const bin = join(home, ".local/bin");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "zo"), `#!/bin/sh
set -e
test -z "$ZO_CLOUD_ACCESS_TOKEN" || exit 4
case "$1 $2" in
  'workspace get') echo '{"workspace_id":"wsp_sample","caller":{"workspace_membership":"owner","principal":{"type":"user","id":"usr_alex"},"authorizes_as":{"type":"user","id":"usr_alex"}}}' ;;
  'website list') echo '{"items":[{"slug":"zo-feed","generated_hostname":"feed.example.test"}]}' ;;
  'function list') echo "$*" ;;
  *) exit 5 ;;
esac
`, { mode: 0o700 });
    const command = join(bin, "test-runner");
    await writeFile(command, `#!/bin/sh
set -e
while [ "$1" != "-o" ]; do shift; done
zo function list > "$2"
`, { mode: 0o700 });
    const script = `
      import { connectOwner } from "./src/owner";
      import { runAgentTurn } from "./src/runtimes";
      const config = ${JSON.stringify({ ...config, command })};
      config.zoOwner = await connectOwner(${JSON.stringify(poll)}, config.endpoint);
      const reply = await runAgentTurn(config, { prompt: "Example", rootId: "p", configPath: "", cliEntryPath: "", sessionId: null });
      console.log(reply.text);
    `;
    const child = Bun.spawn([process.execPath, "-e", script], {
      cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe",
      env: { HOME: home, PATH: bin + ":/usr/bin:/bin", ZO_CLOUD_ACCESS_TOKEN: "unused-example" },
    });
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(output.trim()).toBe("function list --profile pronto-wsp_sample --workspace wsp_sample");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
