import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { LOGS_DIR, runnerPath, type AgentConfig } from "./config";

export function launchdLabel(agentId: string): string {
  const safe = agentId.replace(/[^a-zA-Z0-9._-]/gu, "_");
  return `ooo.pronto.zo-agent.${safe}`;
}

export function launchdPlistPath(agentId: string): string {
  return join(homedir(), "Library", "LaunchAgents", `${launchdLabel(agentId)}.plist`);
}

export function logFilePath(agentId: string): string {
  return join(LOGS_DIR, `${agentId}.log`);
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function installLaunchAgent(config: AgentConfig, cliEntryPath: string): { label: string; plist: string; log: string } {
  const dir = join(homedir(), "Library", "LaunchAgents");
  mkdirSync(dir, { recursive: true });
  mkdirSync(LOGS_DIR, { recursive: true, mode: 0o700 });
  const label = launchdLabel(config.id);
  const plist = launchdPlistPath(config.id);
  const log = logFilePath(config.id);
  const args = [process.execPath, cliEntryPath, "run", config.id];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(label)}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${xmlEscape(arg)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(config.cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xmlEscape(runnerPath())}</string>
    <key>HOME</key>
    <string>${xmlEscape(homedir())}</string>
    <key>USER</key>
    <string>${xmlEscape(process.env.USER ?? homedir().split("/").pop() ?? "")}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>${config.sessionCreate ? "\n  <key>SessionCreate</key>\n  <true/>" : ""}
  <key>StandardOutPath</key>
  <string>${xmlEscape(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(log)}</string>
</dict>
</plist>
`;

  writeFileSync(plist, xml, { mode: 0o644 });
  const uid = process.getuid?.();
  if (uid !== undefined) {
    spawnSync("launchctl", ["bootout", `gui/${uid}/${label}`], { stdio: "ignore" });
    const booted = spawnSync("launchctl", ["bootstrap", `gui/${uid}`, plist], { encoding: "utf8" });
    if (booted.status !== 0) {
      // Fallback for older/SSH sessions without GUI domain
      spawnSync("launchctl", ["unload", plist], { stdio: "ignore" });
      spawnSync("launchctl", ["load", "-w", plist], { stdio: "inherit" });
    }
  }
  return { label, plist, log };
}

export function uninstallLaunchAgent(agentId: string): void {
  const label = launchdLabel(agentId);
  const plist = launchdPlistPath(agentId);
  const uid = process.getuid?.();
  if (uid !== undefined) {
    spawnSync("launchctl", ["bootout", `gui/${uid}/${label}`], { stdio: "ignore" });
  }
  if (existsSync(plist)) {
    spawnSync("launchctl", ["unload", plist], { stdio: "ignore" });
    rmSync(plist, { force: true });
  }
}

export function isLaunchAgentLoaded(agentId: string): boolean {
  const label = launchdLabel(agentId);
  const uid = process.getuid?.();
  if (uid === undefined) return false;
  const check = spawnSync("launchctl", ["print", `gui/${uid}/${label}`], { stdio: "ignore" });
  return check.status === 0;
}
