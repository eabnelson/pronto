// Single source of truth for every Zo Feed release/version constant.
// Derived manifests (plugin and marketplace manifests) are generated from
// these values by apps/web/scripts/generate-release-artifacts.ts.

// Wire protocol spoken between the `pronto` command and the service API.
export const CLI_PROTOCOL_VERSION = "2" as const;
export const CLI_VERSION = "0.1.8902" as const;
export const CLI_MINIMUM_VERSION = "0.1.8902" as const;

// Action catalog served to agents.
export const ACTION_CATALOG_VERSION = "2026-10-26.1";

// Plugin + marketplace manifests.
export const PLUGIN_VERSION = "0.6.8" as const;
export const MARKETPLACE_VERSION = "1.0.9" as const;

// Zo Feed for Mac: true once its first release has published the DMG that
// https://pronto.ooo/download redirects to. Until then web and iOS Connections
// show a note instead of the Download rows; `studio.overview.get`
// reports it as `prontoMacAvailable`, so flipping it needs no iOS release.
export const PRONTO_MAC_AVAILABLE = true;

// Hosted remote MCP endpoint every agent connects to (ADR 0016).
export const PRONTO_MCP_URL = "https://pronto.ooo/mcp" as const;

/** Orders dotted CLI versions numerically: negative, zero or positive. */
export function compareCliVersions(left: string, right: string): number {
  const parse = (value: string) => value.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
