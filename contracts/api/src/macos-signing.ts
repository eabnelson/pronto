/**
 * Zo Feed's Apple Developer Team ID. Zo Feed.app's helper is signed with it and
 * its own identifier (`ooo.pronto.app.host`), and macOS TCC keys the helper's
 * Full Disk Access and Automation grants on that identity, so
 * `pronto channels doctor` checks the helper against it.
 */
export const MACOS_TEAM_IDENTIFIER = "9YCNUWK84C";

export interface MacosExecutableIdentity {
  readonly identifier: string;
  readonly teamIdentifier: string;
}

/** The one comparison every identity check uses: exact identifier and team. */
export function sameMacosExecutableIdentity(
  actual: MacosExecutableIdentity,
  expected: MacosExecutableIdentity,
): boolean {
  return actual.identifier === expected.identifier && actual.teamIdentifier === expected.teamIdentifier;
}
