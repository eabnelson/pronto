import { createHash, randomBytes } from "node:crypto";
import type { CookieJar } from "./cookies";
import type { NativeRequest } from "./native-sign-in";
import { writePendingSignIn } from "./session";
import { CALLBACK_PATH, CLIENT_ID, ORIGIN, ZO_AUTH, ZO_RESOURCE } from "./zo";

function safeNextPath(value: string | null): string | undefined {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return undefined;
  return value;
}

/** Sends the browser to Zo's approval page: authorization code with PKCE, back to `CALLBACK_PATH`. */
export async function beginSignIn(jar: CookieJar, here: URL, native?: NativeRequest): Promise<Response> {
  const origin = ORIGIN ?? here.origin;
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const redirect = `${origin}${CALLBACK_PATH}`;
  const next = native ? undefined : safeNextPath(here.searchParams.get("next"));
  await writePendingSignIn(jar, {
    state,
    verifier,
    redirect,
    ...(next ? { next } : {}),
    ...(native ? { native } : {}),
  });
  const url = new URL("/zo-system-api/oauth/authorize", ZO_AUTH);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirect,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state,
    resource: ZO_RESOURCE,
    scope: "openid profile email offline_access",
  }).toString();
  return jar.apply(Response.redirect(url, 307));
}

/**
 * A hosted app signs in at its one address, the only one Zo lets a sign-in
 * return to. A request on another address of the same deployment (a preview,
 * say) is sent there first; null when this is the right address.
 */
export function elsewhere(here: URL): Response | null {
  if (!ORIGIN || new URL(ORIGIN).host === here.host) return null;
  return Response.redirect(`${ORIGIN}${here.pathname}${here.search}`, 307);
}
