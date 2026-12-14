import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkOwnerTurn, localAccess, ownerMatches } from "../src/owner";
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

test("new local runners default to owner and respect explicit restrictions", () => {
  expect(localAccess(undefined)).toBe("owner");
  expect(localAccess("contained")).toBe("contained");
  expect(localAccess(undefined, true)).toBe("full");
  expect(() => localAccess("owner", true)).toThrow();
  expect(() => localAccess("typo")).toThrow();
});

test("owner turns require a verified direct post by the same creator in the bound workspace", () => {
  expect(() => checkOwnerTurn(config, poll, turn)).not.toThrow();
  for (const change of [{ askedBy: "usr_other" }, { directPost: false }, { guestMode: true },
    { channelId: "channel" }, { boundSpaceId: "s" }]) {
    expect(() => checkOwnerTurn(config, poll, { ...turn, ...change })).toThrow();
  }
  const legacy = { ...turn };
  delete legacy.directPost;
  expect(() => checkOwnerTurn(config, poll, legacy)).toThrow();
  expect(() => checkOwnerTurn(config, { ...poll, workspaceId: "other" }, turn)).toThrow();
  for (const change of [{ createdBy: "usr_other" }, { id: "other" }, { accessMode: "contained" }] as const) {
    expect(() => checkOwnerTurn(config, { ...poll, agent: { ...poll.agent, ...change } }, turn)).toThrow();
  }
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
