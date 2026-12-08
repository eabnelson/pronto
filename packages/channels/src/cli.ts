#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import {
  configPath,
  listChannelConfigs,
  loadChannelConfig,
  pollChannel,
  saveChannelConfig,
  type ChannelConfig,
} from "./client";
import { runIMessageRelay } from "./imessage";
import { runSlackSocketRelay } from "./slack-socket";
import { runWhatsAppRelay } from "./whatsapp";

function parseArgs(argv: string[]) {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (argv[i + 1] && !argv[i + 1]!.startsWith("--")) {
        flags[a.slice(2)] = argv[++i]!;
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function installLaunchAgent(cfg: ChannelConfig): string {
  const label = `ooo.pronto.channel.${cfg.id.replace(/[^A-Za-z0-9_-]/gu, "")}`;
  const agentsDir = join(homedir(), "Library", "LaunchAgents");
  const logsDir = join(homedir(), "Library", "Logs", "pronto-channels");
  mkdirSync(agentsDir, { recursive: true });
  mkdirSync(logsDir, { recursive: true });
  const plistPath = join(agentsDir, `${label}.plist`);
  const isBunRuntime = /(?:^|\/)bun$/u.test(process.execPath);
  const cliPath = resolve(import.meta.filename);
  const programArgs = isBunRuntime
    ? [process.execPath, cliPath, "start", cfg.id]
    : [process.execPath, "start", cfg.id];
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs.map((arg) => `    <string>${arg}</string>`).join("\n")}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${join(logsDir, `${cfg.id}.out.log`)}</string>
  <key>StandardErrorPath</key><string>${join(logsDir, `${cfg.id}.err.log`)}</string>
</dict>
</plist>
`;
  writeFileSync(plistPath, plist);
  try {
    execFileSync("launchctl", ["unload", plistPath], { stdio: "ignore" });
  } catch {}
  execFileSync("launchctl", ["load", "-w", plistPath], { stdio: "inherit" });
  return plistPath;
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0] ?? "help";

  if (cmd === "list") {
    const all = listChannelConfigs();
    if (!all.length) {
      console.log("No channels configured yet. Run `pronto-channel start --endpoint <url> --token <zfchan_...>`");
      return;
    }
    for (const c of all) {
      console.log(`${c.id}  ${c.kind.padEnd(9)}  ${c.name}  -> ${c.endpoint}`);
    }
    return;
  }

  if (cmd === "doctor") {
    const chatDb = join(homedir(), "Library", "Messages", "chat.db");
    console.log(`iMessage chat.db: ${existsSync(chatDb) ? "found" : "missing / no Full Disk Access"} (${chatDb})`);
    console.log(`Configured channels: ${listChannelConfigs().length}`);
    return;
  }

  if (cmd === "install") {
    const target = positionals[1];
    if (!target) throw new Error("Usage: pronto-channel install <channel-id>");
    const cfg = loadChannelConfig(target);
    const plist = installLaunchAgent(cfg);
    console.log(`Installed macOS background LaunchAgent: ${plist}`);
    return;
  }

  if (cmd === "start") {
    const endpoint = strFlag(flags, "endpoint");
    const token = strFlag(flags, "token");
    let cfg: ChannelConfig;
    if (endpoint && token) {
      const polled = await pollChannel(endpoint, token, { hostName: hostname() });
      cfg = {
        id: polled.channel.id,
        kind: polled.channel.kind,
        name: polled.channel.name,
        endpoint,
        token,
        hostName: hostname(),
        slackAppToken: strFlag(flags, "slack-app-token"),
        slackBotToken: strFlag(flags, "slack-bot-token"),
      };
      const saved = saveChannelConfig(cfg);
      console.log(`Saved channel config: ${saved}`);
      if (flags.install === true) {
        const plist = installLaunchAgent(cfg);
        console.log(`Installed background LaunchAgent: ${plist}`);
        return;
      }
    } else if (positionals[1]) {
      cfg = loadChannelConfig(positionals[1]!);
    } else {
      throw new Error(
        "Usage:\n  pronto-channel start --endpoint <url> --token <zfchan_...> [--install]\n  pronto-channel start <channel-id>",
      );
    }

    if (cfg.kind === "imessage") await runIMessageRelay(cfg);
    else if (cfg.kind === "whatsapp") await runWhatsAppRelay(cfg);
    else if (cfg.kind === "slack") await runSlackSocketRelay(cfg);
    return;
  }

  console.log(`Pronto Channels CLI (iMessage, WhatsApp, Slack)

Usage:
  pronto-channel start --endpoint <url> --token <zfchan_...> [--install]
  pronto-channel start <channel-id>
  pronto-channel install <channel-id>
  pronto-channel list
  pronto-channel doctor

Config path: ${configPath("<channel-id>")}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
