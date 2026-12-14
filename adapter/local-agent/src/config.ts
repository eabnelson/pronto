import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

export type LocalRuntime = "gemini" | "claude" | "codex";

export type AgentConfig = {
  id: string;
  name: string;
  runtime: LocalRuntime;
  endpoint: string;
  token: string;
  workspaceId: string;
  workspaceName: string;
  machineName: string;
  cwd: string;
  model?: string | null;
  accessMode: "full" | "contained";
  /** Bound during local setup only. A heartbeat cannot elevate an existing runner. */
  zoOwner?: { id: string; profile: string };
  containedOnly?: boolean;
  /** Optional Zo workspace bearer token (user or Service Account) for direct Zo Knowledge/DB/Function tools. */
  zoToken?: string | null;
  zoApiOrigin?: string | null;
  /** Explicit CLI binary path override (useful under launchd where PATH is minimal). */
  command?: string | null;
  /** On headless Macs, spawn the LaunchAgent in a new security audit session (avoids stale/locked GUI Keychain). */
  sessionCreate?: boolean;
};

export const CONFIG_ROOT = join(homedir(), ".config", "pronto-agent");
export const AGENTS_DIR = join(CONFIG_ROOT, "agents");
export const SESSIONS_DIR = join(CONFIG_ROOT, "sessions");
export const LOGS_DIR = join(CONFIG_ROOT, "logs");

export function ensureDirs() {
  for (const dir of [CONFIG_ROOT, AGENTS_DIR, SESSIONS_DIR, LOGS_DIR]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

export function agentConfigPath(id: string): string {
  return join(AGENTS_DIR, `${id}.json`);
}

export function saveAgentConfig(config: AgentConfig): string {
  ensureDirs();
  const path = agentConfigPath(config.id);
  writeFileSync(path, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

export function loadAgentConfig(idOrPath: string): AgentConfig {
  const path = existsSync(idOrPath) ? idOrPath : agentConfigPath(idOrPath);
  if (!existsSync(path)) throw new Error(`Agent config not found: ${idOrPath}`);
  return JSON.parse(readFileSync(path, "utf8")) as AgentConfig;
}

export function listAgentConfigs(): AgentConfig[] {
  if (!existsSync(AGENTS_DIR)) return [];
  return readdirSync(AGENTS_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(AGENTS_DIR, name), "utf8")) as AgentConfig);
}

export function removeAgentConfig(id: string): void {
  const path = agentConfigPath(id);
  if (existsSync(path)) rmSync(path, { force: true });
  const sessions = sessionPath(id);
  if (existsSync(sessions)) rmSync(sessions, { force: true });
}

export function sessionPath(agentId: string): string {
  return join(SESSIONS_DIR, `${agentId}.json`);
}

export function loadThreadSessions(agentId: string): Record<string, string> {
  const path = sessionPath(agentId);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveThreadSession(agentId: string, rootId: string, sessionId: string): void {
  ensureDirs();
  const map = loadThreadSessions(agentId);
  map[rootId] = sessionId;
  // Keep the most recent 500 thread sessions per agent.
  const entries = Object.entries(map);
  const trimmed = entries.length > 500 ? Object.fromEntries(entries.slice(-500)) : map;
  const path = sessionPath(agentId);
  writeFileSync(path, JSON.stringify(trimmed, null, 2) + "\n", { mode: 0o600 });
}

export function defaultMachineName(): string {
  return hostname().replace(/\.local$/u, "");
}

/** Rich PATH for launchd processes on macOS so bun, claude, codex, and agy are always found. */
export function runnerPath(): string {
  const home = homedir();
  const parts = [
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    ...(process.env.PATH ? process.env.PATH.split(":") : []),
  ];
  return [...new Set(parts.filter(Boolean))].join(":");
}
