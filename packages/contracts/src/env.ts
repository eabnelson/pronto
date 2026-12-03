/**
 * Environment variables are named PRONTO_*. Each one that had an earlier name
 * is listed here, and the earlier name is still read when the new one is not
 * set, so a deployment, a CI secret or a Mac that still sets the old name
 * keeps working. Read these variables through `readEnv`, never directly.
 */
export const LEGACY_ENV_NAMES = {
  PRONTO_ENV: "STUDIO_FOUR_ENV",
  PRONTO_SERVICE_URL: "S4_SERVICE_URL",
  // A channel turn's tools, set by the Channel Host for the Agent's process.
  PRONTO_TOOL_URL: "STUDIO_FOUR_TOOL_URL",
  PRONTO_TOOL_HANDLE: "STUDIO_FOUR_TOOL_HANDLE",
  PRONTO_EVENT_ID: "STUDIO_FOUR_EVENT_ID",
  PRONTO_ATTEMPT_ID: "STUDIO_FOUR_ATTEMPT_ID",
  PRONTO_ALLOWED_ACTIONS: "STUDIO_FOUR_ALLOWED_ACTIONS",
  PRONTO_LOCAL_TOOLS: "STUDIO_FOUR_LOCAL_TOOLS",
  PRONTO_CORE_CAPABILITIES: "STUDIO_FOUR_CORE_CAPABILITIES",
  // Scripts.
  PRONTO_CHANNEL_CONTRACT_TEST_BYPASS: "STUDIO_FOUR_CHANNEL_CONTRACT_TEST_BYPASS",
  PRONTO_PREVIEW_FIXTURE_BUNDLE: "STUDIO_FOUR_PREVIEW_FIXTURE_BUNDLE",
  PRONTO_ORIGIN: "STUDIO_FOUR_ORIGIN",
  PRONTO_COOKIE: "STUDIO_FOUR_COOKIE",
  // The Mac release publisher.
  PRONTO_CLI_R2_ACCOUNT_ID: "STUDIO_FOUR_CLI_R2_ACCOUNT_ID",
  PRONTO_CLI_R2_ACCESS_KEY_ID: "STUDIO_FOUR_CLI_R2_ACCESS_KEY_ID",
  PRONTO_CLI_R2_SECRET_ACCESS_KEY: "STUDIO_FOUR_CLI_R2_SECRET_ACCESS_KEY",
  PRONTO_CLI_R2_BUCKET: "STUDIO_FOUR_CLI_R2_BUCKET",
} as const;

export type ProntoEnvName = keyof typeof LEGACY_ENV_NAMES;

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * The variable's value: the PRONTO_* name when it is set to something, else
 * its earlier name. An empty string counts as not set, as it does for a
 * variable a hosting dashboard leaves blank.
 */
export function readEnv(name: ProntoEnvName, env: Environment = process.env): string | undefined {
  const current = env[name];
  if (current !== undefined && current !== "") return current;
  const legacy = env[LEGACY_ENV_NAMES[name]];
  return legacy !== undefined && legacy !== "" ? legacy : current;
}

/**
 * A copy of `env` in which every PRONTO_* name carries the value `readEnv`
 * would return, for code that validates the whole environment at once.
 */
export function withProntoEnv<T extends Environment>(env: T): T & Partial<Record<ProntoEnvName, string>> {
  const result: Record<string, string | undefined> = { ...env };
  for (const name of Object.keys(LEGACY_ENV_NAMES) as ProntoEnvName[]) {
    const value = readEnv(name, env);
    if (value !== undefined) result[name] = value;
  }
  return result as T & Partial<Record<ProntoEnvName, string>>;
}

/**
 * The same value under both names, for a process this one starts that may be
 * an older build which only knows the earlier name.
 */
export function bothEnvNames(values: Partial<Record<ProntoEnvName, string>>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(values) as Array<[ProntoEnvName, string]>) {
    result[name] = value;
    result[LEGACY_ENV_NAMES[name]] = value;
  }
  return result;
}
