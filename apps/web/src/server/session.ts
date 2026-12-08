import "server-only";
import { cookies } from "next/headers";
import { bearer, nativeToken, readNativeToken, type NativeRequest } from "./native-sign-in";
import { seal, unseal } from "./seal";
import { claims, tokenRequest, ZoError, type TokenSet } from "./zo";

export { seal, unseal };

/**
 * The Zo sign-in, kept only in the browser as an encrypted httpOnly cookie.
 * The server stores nothing. Tokens never reach page scripts.
 */
export type Session = {
  refreshToken: string;
  accessToken: string;
  idToken: string;
  /** When the access and ID tokens stop working, in ms. */
  tokensExpireAt: number;
  /** When Zo ends the whole sign-in (30 days after approval), in ms. */
  expiresAt: number;
  person: { id: string; name: string; email: string | null };
  /**
   * The approved workspaces, and where each one's Zo Feed server answers (null:
   * not set up for this app). `installed` says a server is there that does not
   * take this app yet; `owner` says the person can set it up themselves.
   */
  workspaces: { id: string; name: string; host: string | null; installed?: boolean; owner?: boolean }[];
};

const COOKIE = "zf_session";
const PKCE_COOKIE = "zf_signin";
const CHUNK = 3500;
const secure = process.env.NODE_ENV === "production";

const base = { httpOnly: true, secure, sameSite: "lax", path: "/" } as const;

export async function readSession(): Promise<Session | null> {
  const jar = await cookies();
  let sealed = "";
  for (let n = 0; n < 4; n++) {
    const part = jar.get(`${COOKIE}.${n}`)?.value;
    if (!part) break;
    sealed += part;
  }
  if (!sealed) return null;
  const session = await unseal<Session>(sealed);
  return session && session.expiresAt > Date.now() ? session : null;
}

export async function writeSession(session: Session): Promise<void> {
  const jar = await cookies();
  const sealed = await seal(session, session.expiresAt);
  const expires = new Date(session.expiresAt);
  for (let n = 0; n < 4; n++) {
    const part = sealed.slice(n * CHUNK, (n + 1) * CHUNK);
    if (part) jar.set(`${COOKIE}.${n}`, part, { ...base, expires });
    else jar.delete(`${COOKIE}.${n}`);
  }
}

export async function clearSession(): Promise<void> {
  const jar = await cookies();
  for (let n = 0; n < 4; n++) jar.delete(`${COOKIE}.${n}`);
}

export type PendingSignIn = {
  state: string;
  verifier: string;
  redirect: string;
  /** Optional safe same-origin path (e.g. `/app`) to return to after browser sign-in. */
  next?: string;
  /** Set when the Mac or iPhone app asked for this sign-in; it goes to the app, not this browser's cookie. */
  native?: NativeRequest;
};
export async function writePendingSignIn(pending: PendingSignIn): Promise<void> {
  const expiresAt = Date.now() + 10 * 60_000;
  (await cookies()).set(PKCE_COOKIE, await seal(pending, expiresAt), { ...base, expires: new Date(expiresAt) });
}
export async function takePendingSignIn(): Promise<PendingSignIn | null> {
  const jar = await cookies();
  const sealed = jar.get(PKCE_COOKIE)?.value;
  jar.delete(PKCE_COOKIE);
  return sealed ? unseal<PendingSignIn>(sealed) : null;
}

export function withTokens(session: Session, tokens: TokenSet): Session {
  const id = claims(tokens.id_token);
  return {
    ...session,
    refreshToken: tokens.refresh_token,
    accessToken: tokens.access_token,
    idToken: tokens.id_token,
    tokensExpireAt: Date.now() + tokens.expires_in * 1000,
    person: {
      id: typeof id.sub === "string" ? id.sub.replace(/^user:/, "") : session.person.id,
      name: typeof id.name === "string" && id.name ? id.name : session.person.name,
      email: typeof id.email === "string" ? id.email : session.person.email,
    },
  };
}

/** One refresh per refresh token at a time; every waiting request gets the same new tokens. */
const refreshing = new Map<string, Promise<TokenSet>>();

/**
 * The session with tokens good for at least 30 more seconds: the same one, a
 * renewed one, or null when Zo ended the sign-in. Writes nothing.
 */
async function renew(session: Session): Promise<Session | null | "ended"> {
  if (session.tokensExpireAt - Date.now() > 30_000) return session;
  let pending = refreshing.get(session.refreshToken);
  if (!pending) {
    pending = tokenRequest({ grant_type: "refresh_token", refresh_token: session.refreshToken });
    refreshing.set(session.refreshToken, pending);
    const settled = pending;
    void settled
      .catch(() => undefined)
      .finally(() => setTimeout(() => refreshing.delete(session.refreshToken), 30_000));
  }
  try {
    return withTokens(session, await pending);
  } catch (error) {
    // Zo ended the sign-in (revoked, expired, or the token was reused): the person signs in again.
    return error instanceof ZoError && error.status >= 400 && error.status < 500 ? "ended" : null;
  }
}

/**
 * The signed-in session with tokens good for at least 30 more seconds, or null
 * when signed out. A refreshed session is written back to the cookie, so call
 * this from a route handler, never while rendering a page.
 */
export async function freshSession(): Promise<Session | null> {
  const session = await readSession();
  if (!session) return null;
  const next = await renew(session);
  if (next === "ended") await clearSession();
  if (next === null || next === "ended") return null;
  if (next !== session) await writeSession(next);
  return next;
}

/**
 * The session a request carries: the Mac or iPhone app's token, or else this
 * browser's cookie. `token` is set when the app's token was renewed; the route
 * returns it in `NATIVE_TOKEN_HEADER` for the app to keep.
 */
export async function requestSession(request: Request): Promise<{ session: Session | null; token?: string }> {
  const sent = bearer(request);
  if (!sent) return { session: await freshSession() };
  const session = await readNativeToken(sent);
  if (!session) return { session: null };
  const next = await renew(session);
  if (next === null || next === "ended") return { session: null };
  return next === session ? { session } : { session: next, token: await nativeToken(next) };
}
