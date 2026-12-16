#!/usr/bin/env bun
/**
 * pronto-agent: Run local Gemini (agy), Claude Code, or Codex agents connected
 * to your Zo Feed & Zo Cloud, or run the stdio Pronto+Zo MCP bridge.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  DEFAULT_APP_ORIGIN,
  listWorkspaces,
  loadOwnerSession,
  loginWithBrowser,
  ownerAction,
  ownerFetch,
  resolveWorkspace,
  updateWorkspaceServer,
} from "./auth";
import {
  defaultMachineName,
  listAgentConfigs,
  loadAgentConfig,
  removeAgentConfig,
  saveAgentConfig,
  type AgentConfig,
  type LocalRuntime,
} from "./config";
import { installLaunchAgent, isLaunchAgentLoaded, logFilePath, uninstallLaunchAgent } from "./launchd";
import { runStdioMcp } from "./mcp-stdio";
import { pollOnce, runLoop } from "./runner";
import { agentSpaces, connectOwner, localAccess } from "./owner";

const CLI_ENTRY = resolve(import.meta.filename);

function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const key = arg.slice(2, eq === -1 ? undefined : eq);
      if (["spaces", "role", "access"].includes(key) && key in flags) {
        throw new Error("Specify each access option only once. Use comma-separated IDs for --spaces.");
      }
      if (eq !== -1) {
        flags[key] = arg.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function strFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const value = flags[name];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function usage() {
  console.log(`pronto-agent — Connect local agents (Gemini, Claude Code, Codex) & Muse to your Zo Feed

Commands:
  login      Sign in to Pronto via your browser (PKCE loopback)
             [--app https://pronto.ooo] [--no-open]
  workspaces List your Zo Clouds and check for adapter updates
  update-server Update a Cloud's Pronto server to the latest template
             [--workspace <id|name>] [--reset]
  create     Register an agent in your Zo Cloud (and optionally connect it here)
             --name <name> --runtime <gemini|claude|codex|muse|custom>
             [--workspace <id|name>] [--model <model>] [--machine <name>]
             [--cwd <directory>] [--description <bio>] [--connect] [--install]
             [--spaces <id,id,...>] [--role <editor|viewer>] or [--no-everywhere]
             Defaults to Editor in all current and future Spaces.
  connect    Register and verify a local agent on this machine
             --endpoint <https://zo-feed-...zo.site>
             --token <zfagent_...>
             --runtime <gemini|claude|codex>
             [--cwd <directory>] [--model <model>] [--machine <name>]
             [--access <owner|contained|full>] [--command <cli-path>]
             [--zo-token <token>] [--install]
  access <id> Change access for an existing runner
  Local create, connect and access accept --access owner (default), contained or full.
  Owner uses your Zo CLI sign-in for your direct Pronto posts. Codex and Claude
  answer other people and channels in contained mode. Choose a saved profile
  with --zo-profile <name>. Full keeps legacy local execution without a Zo sign-in.
  run <id>   Run the agent poll loop in the foreground
  mcp <id>   Run the stdio Pronto + Zo Cloud MCP bridge
  list       List configured local agents and their launchd status
  start <id> Install and start the macOS LaunchAgent for <id>
  stop <id>  Stop the macOS LaunchAgent for <id>
  remove <id> Stop and delete local config for <id>
  logs <id>  Print recent log lines for <id>
  muse-setup Print ready-to-paste Muse MCP setup details (--endpoint, --token)`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseArgs(rest);

  switch (command) {
    case "login": {
      const appOrigin = strFlag(flags, "app") ?? DEFAULT_APP_ORIGIN;
      const session = await loginWithBrowser(appOrigin, !flags["no-open"]);
      const { person, workspaces } = await listWorkspaces(session);
      console.log(`Signed in as ${person?.name ?? "Cloud member"} (${session.appOrigin}).`);
      for (const ws of workspaces) {
        console.log(`  - ${ws.name} (${ws.id}) [${ws.ready ? "ready" : "needs setup"}]`);
      }
      break;
    }
    case "workspaces": {
      const session = loadOwnerSession(strFlag(flags, "app"));
      const { person, workspaces, session: s2 } = await listWorkspaces(session);
      console.log(`Signed in as ${person?.name ?? "member"} on ${s2.appOrigin}:`);
      for (const ws of workspaces) {
        const up = await ownerFetch<{ update?: boolean }>(
          s2,
          `/api/setup?workspace=${encodeURIComponent(ws.id)}`,
        ).catch(() => ({ data: { update: false }, session: s2 }));
        const status = !ws.ready ? "needs setup" : up.data.update ? "update available" : "up to date";
        console.log(`  ${ws.id}  ${ws.name}  [${status}]`);
      }
      break;
    }
    case "update-server": {
      const session = loadOwnerSession(strFlag(flags, "app"));
      const { workspace, session: s2 } = await resolveWorkspace(session, strFlag(flags, "workspace"));
      console.log(`Updating Pronto server for ${workspace.name} (${workspace.id})…`);
      let lastStep = "";
      const { host } = await updateWorkspaceServer(s2, workspace.id, {
        reset: Boolean(flags.reset),
        onStep(step) {
          if (step !== lastStep) {
            lastStep = step;
            console.log(`  step: ${step}`);
          }
        },
      });
      console.log(`Ready! Cloud adapter host: https://${host}`);
      break;
    }
    case "create": {
      const supported = new Set([
        "name", "runtime", "workspace", "app", "model", "machine", "cwd", "description", "connect", "install",
        "access", "zo-token", "zo-profile", "command", "json", "spaces", "role", "no-everywhere",
      ]);
      if (positional.length || Object.keys(flags).some((flag) => !supported.has(flag))) {
        throw new Error("Unknown create option. To restrict access, use --spaces with comma-separated Space IDs and --role editor or viewer.");
      }
      const spaces = agentSpaces(flags);
      const name = strFlag(flags, "name");
      const runtime = (strFlag(flags, "runtime") ?? "").toLowerCase();
      if (!name || !["gemini", "claude", "codex", "muse", "custom"].includes(runtime)) {
        console.error("Provide --name <name> and --runtime <gemini|claude|codex|muse|custom>.");
        process.exit(1);
      }
      const session = loadOwnerSession(strFlag(flags, "app"));
      const { workspace, session: s2 } = await resolveWorkspace(session, strFlag(flags, "workspace"));
      const access = localAccess(flags.access, Boolean(flags["zo-token"]));
      const cwd = strFlag(flags, "cwd") ? resolve(strFlag(flags, "cwd")!) : undefined;
      const machineName =
        strFlag(flags, "machine") ?? (runtime === "muse" || runtime === "custom" ? undefined : defaultMachineName());
      const model = strFlag(flags, "model");
      const description = strFlag(flags, "description") ?? "";
      const { data: created } = await ownerAction<{
        agent: { id: string; name: string; handle: string; runtime: string; model: string | null };
        token: string;
        endpoint: string | null;
        mcpUrl: string | null;
      }>(s2, workspace.id, spaces.spaceIds ? "cloud.local_agent.create_scoped" : "cloud.local_agent.create", {
        name,
        runtime,
        description,
        ...(machineName ? { machineName } : {}),
        ...(cwd ? { cwd } : {}),
        ...(model ? { model } : {}),
        accessMode: access === "contained" ? "contained" : "full",
        ...spaces,
      });
      const endpoint = created.endpoint ?? "";
      const mcpUrl = created.mcpUrl ?? (endpoint ? `${endpoint}/mcp` : "");
      if (flags.json) {
        console.log(JSON.stringify(created, null, 2));
        break;
      }
      console.log(`Created ${created.agent.runtime} agent "${created.agent.name}" (@${created.agent.handle}, ${created.agent.id}) in ${workspace.name}.`);
      if (runtime === "muse" || runtime === "custom") {
        console.log(`\nOne-message setup for ${created.agent.name}:`);
        console.log(`---`);
        console.log(`Set up Pronto (Zo Feed) as ${created.agent.name} by following ${s2.appOrigin}/agent-setup.md#muse.\n`);
        console.log(`MCP URL: ${mcpUrl}`);
        console.log(`Authorization header: Bearer ${created.token}\n`);
        console.log(`Once connected, call pronto_guide, check pronto_mentions_pending, and set up a recurring 1-minute task to check pronto_mentions_pending and answer any @mentions with pronto_turn_reply.`);
        console.log(`---`);
        break;
      }
      if ((flags.connect || flags.install) && endpoint) {
        const localCwd = cwd ?? homedir();
        const localMachine = machineName ?? defaultMachineName();
        const config: AgentConfig = {
          id: created.agent.id,
          name: created.agent.name,
          runtime: runtime as LocalRuntime,
          endpoint,
          token: created.token,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          machineName: localMachine,
          cwd: localCwd,
          model: model ?? created.agent.model ?? null,
          accessMode: access === "contained" ? "contained" : "full",
          containedOnly: access === "contained",
          zoToken: strFlag(flags, "zo-token") ?? null,
          command: strFlag(flags, "command") ?? null,
        };
        // Keep the one-time registration recoverable if Zo sign-in is interrupted.
        if (access === "owner") {
          saveAgentConfig({ ...config, containedOnly: true, accessMode: "contained" });
          try {
            config.zoOwner = await connectOwner(await pollOnce(config, false), endpoint, strFlag(flags, "zo-profile"));
          } catch (error) {
            console.error(`Registration saved. Finish with pronto-agent access ${config.id}, then start it.`);
            throw error;
          }
        } else await pollOnce(config, false);
        const path = saveAgentConfig(config);
        console.log(`Connected locally & saved config: ${path}`);
        if (flags.install) {
          const installed = installLaunchAgent(config, CLI_ENTRY);
          console.log(`LaunchAgent installed & started: ${installed.label}`);
          console.log(`Logs: ${installed.log}`);
        }
      } else {
        const cwdPart = cwd ? ` --cwd ${JSON.stringify(cwd)}` : "";
        const modelPart = model ? ` --model ${JSON.stringify(model)}` : "";
        const machinePart = machineName ? ` --machine ${JSON.stringify(machineName)}` : "";
        console.log(`Endpoint: ${endpoint}`);
        console.log(`Token:    ${created.token}`);
        console.log(`Connect:  pronto-agent connect --endpoint ${endpoint} --token ${created.token} --runtime ${runtime}${machinePart}${cwdPart}${modelPart} --access ${access} --install`);
      }
      break;
    }
    case "connect": {
      const endpoint = strFlag(flags, "endpoint")?.replace(/\/+$/u, "");
      const token = strFlag(flags, "token");
      const runtimeRaw = (strFlag(flags, "runtime") ?? "").toLowerCase();
      if (!endpoint || !token) {
        console.error("Missing --endpoint and/or --token.");
        process.exit(1);
      }
      const cwd = resolve(strFlag(flags, "cwd") ?? homedir());
      const machineName = strFlag(flags, "machine") ?? defaultMachineName();
      const model = strFlag(flags, "model") ?? null;
      const access = localAccess(flags.access, Boolean(flags["zo-token"]));
      const accessMode = access === "contained" ? "contained" : "full";
      const zoToken = strFlag(flags, "zo-token") ?? null;
      const zoApiOrigin = strFlag(flags, "zo-api") ?? null;
      const explicitCmd = strFlag(flags, "command") ?? null;

      // Verify token against the workspace server immediately (claim=false so nothing is consumed yet).
      const probe: AgentConfig = {
        id: "probe",
        name: "probe",
        runtime: (["gemini", "claude", "codex"].includes(runtimeRaw) ? runtimeRaw : "claude") as LocalRuntime,
        endpoint,
        token,
        workspaceId: "",
        workspaceName: "",
        machineName,
        cwd,
        model,
        accessMode,
      };
      const polled = await pollOnce(probe, false);
      const contained = access === "contained" || polled.agent.accessMode === "contained";
      const resolvedRuntime = (
        ["gemini", "claude", "codex"].includes(runtimeRaw)
          ? runtimeRaw
          : ["gemini", "claude", "codex"].includes(polled.agent.runtime)
            ? polled.agent.runtime
            : "claude"
      ) as LocalRuntime;

      const config: AgentConfig = {
        id: polled.agent.id,
        name: polled.agent.name,
        runtime: resolvedRuntime,
        endpoint,
        token,
        workspaceId: polled.workspaceId,
        workspaceName: polled.workspaceName,
        machineName,
        cwd,
        model: model ?? polled.agent.model ?? null,
        accessMode: contained ? "contained" : "full",
        containedOnly: contained,
        ...(!contained && access === "owner"
          ? { zoOwner: await connectOwner(polled, endpoint, strFlag(flags, "zo-profile")) } : {}),
        zoToken: contained ? null : zoToken,
        zoApiOrigin,
        command: explicitCmd,
      };
      const path = saveAgentConfig(config);
      console.log(`Connected ${config.runtime} agent "${config.name}" (${config.id}) to ${config.workspaceName}.`);
      console.log(`Config saved: ${path}`);
      if (flags.install) {
        const installed = installLaunchAgent(config, CLI_ENTRY);
        console.log(`LaunchAgent installed & started: ${installed.label}`);
        console.log(`Logs: ${installed.log}`);
      } else {
        console.log(`Run now:    bun ${CLI_ENTRY} run ${config.id}`);
        console.log(`Background: bun ${CLI_ENTRY} start ${config.id}`);
      }
      break;
    }
    case "access": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id.");
      const config = loadAgentConfig(id);
      const access = localAccess(flags.access);
      if (access === "owner") {
        const poll = await pollOnce(config, false);
        if (poll.agent.id !== config.id || poll.workspaceId !== config.workspaceId) throw new Error("Agent identity changed.");
        config.zoOwner = await connectOwner(poll, config.endpoint, strFlag(flags, "zo-profile"));
      } else delete config.zoOwner;
      config.containedOnly = access === "contained";
      config.accessMode = config.containedOnly ? "contained" : "full";
      config.zoToken = null;
      saveAgentConfig(config);
      if (isLaunchAgentLoaded(config.id)) installLaunchAgent(config, CLI_ENTRY);
      console.log(`Access set to ${access}. Restart any foreground runner to apply the change.`);
      break;
    }
    case "run": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id or config path.");
      const config = loadAgentConfig(id);
      await runLoop(config, CLI_ENTRY);
      break;
    }
    case "shared-mcp": {
      const [path, spaceId, rootId, kind] = positional;
      if (!path || !spaceId || !rootId || (kind !== "guest" && kind !== "member")) {
        throw new Error("Missing shared turn scope.");
      }
      await runStdioMcp(loadAgentConfig(path), { spaceId, rootId, guest: kind === "guest" });
      break;
    }
    case "mcp": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id or config path.");
      const config = loadAgentConfig(id);
      await runStdioMcp(config);
      break;
    }
    case "list": {
      const agents = listAgentConfigs();
      if (!agents.length) {
        console.log("No local agents configured yet.");
        return;
      }
      for (const a of agents) {
        const running = isLaunchAgentLoaded(a.id) ? "running (launchd)" : "stopped";
        console.log(`${a.id}  ${a.runtime.padEnd(7)}  ${a.name}  [${running}, ${a.zoOwner ? "owner" : a.accessMode}]  ${a.workspaceName}  ${a.cwd}`);
      }
      break;
    }
    case "start": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id.");
      const config = loadAgentConfig(id);
      if (flags["session-create"]) {
        config.sessionCreate = true;
        saveAgentConfig(config);
      }
      const installed = installLaunchAgent(config, CLI_ENTRY);
      console.log(`Started ${installed.label} (logs: ${installed.log})`);
      break;
    }
    case "stop": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id.");
      uninstallLaunchAgent(id);
      console.log(`Stopped LaunchAgent for ${id}.`);
      break;
    }
    case "remove": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id.");
      uninstallLaunchAgent(id);
      removeAgentConfig(id);
      console.log(`Removed local agent ${id}.`);
      break;
    }
    case "logs": {
      const id = positional[0];
      if (!id) throw new Error("Provide an agent id.");
      const file = logFilePath(id);
      if (!existsSync(file)) {
        console.log(`No log file yet at ${file}`);
        return;
      }
      const lines = readFileSync(file, "utf8").split("\n").slice(-80).join("\n");
      console.log(lines);
      break;
    }
    case "muse-setup": {
      const endpoint = strFlag(flags, "endpoint")?.replace(/\/+$/u, "");
      const token = strFlag(flags, "token");
      if (!endpoint || !token) {
        console.error("Provide --endpoint <https://zo-feed-...zo.site> and --token <zfagent_...>.");
        process.exit(1);
      }
      console.log(`Muse MCP Connection Details:
  MCP URL:  ${endpoint}/mcp
  Header:   Authorization: Bearer ${token}

Suggested Muse instructions / scheduled task prompt:
  1. Call pronto_guide to orient yourself in this Zo Cloud.
  2. Call pronto_mentions_pending to check for any unanswered @mentions or thread replies.
  3. For each pending turn, do the requested work and call pronto_turn_reply with its turnId and your reply (or "(no reply)" if nothing is asked).`);
      break;
    }
    default:
      usage();
      if (command && command !== "--help" && command !== "-h") process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
