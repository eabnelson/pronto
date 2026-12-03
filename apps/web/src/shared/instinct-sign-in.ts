export const INSTINCT_RETURN_PATH = "/oauth/instinct";
export const INSTINCT_ICON = "/agent-icons/instinct.png";

/** Recognizes the display names from the old Instinct handoff for recovery copy only. */
export function usesInstinctClientName(name: string): boolean {
  return /^instinct(?:\s+\(.+\))?$/iu.test(name.trim());
}

export function instinctUsesHomepageCallback(
  name: string,
  redirectUri: string | null | undefined,
  origin: string,
): boolean {
  return usesInstinctClientName(name) && redirectUri === new URL("/", origin).href;
}

/** The provider preserves state across browser sign-in and validates its signed continuation. */
export function instinctSetupTarget(params: URLSearchParams, origin: string): string | undefined {
  if (params.get("redirect_uri") !== new URL(INSTINCT_RETURN_PATH, origin).href) return undefined;
  return params.get("state")?.match(/^pronto-instinct:([0-9a-f-]{36}):[A-Za-z0-9_-]{22,128}$/u)?.[1];
}
