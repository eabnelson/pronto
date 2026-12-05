import { createHash } from "node:crypto";
import { seal, unseal } from "./seal";
import type { Session } from "./session";

/**
 * Signing in the Mac and iPhone apps (RFC 8252). The app opens the browser at
 * `/api/auth/native` with a loopback port, a state and a PKCE challenge. The
 * person approves Zo Feed at Zo as usual, which makes a Zo sign-in of the app's
 * own (so the browser's cookie and the app never share one refresh token). Zo
 * returns to this server, which sends the browser to the app's loopback address
 * with a short-lived code. The app trades the code and its PKCE verifier for a
 * token: the session, sealed so only this server can read it. The app keeps the
 * token in the Keychain and sends it as `Authorization: Bearer`. When a request
 * renews the Zo tokens inside it, the answer carries the new token in
 * `x-zo-feed-token` and the app keeps that one instead.
 */
export type NativeRequest = { port: number; state: string; challenge: string };

export const NATIVE_TOKEN_HEADER = "x-zo-feed-token";
const CODE_MS = 2 * 60_000;
const opaque = /^[A-Za-z0-9_-]{16,128}$/u;

export function parseNativeRequest(params: URLSearchParams): NativeRequest | null {
  const port = Number(params.get("port"));
  const state = params.get("state") ?? "";
  const challenge = params.get("challenge") ?? "";
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (!opaque.test(state) || !/^[A-Za-z0-9_-]{43}$/u.test(challenge)) return null;
  return { port, state, challenge };
}

/** Where the browser goes once Zo approved: the app's own listener on this computer. */
export async function loopbackRedirect(request: NativeRequest, session: Session): Promise<string> {
  const code = await seal({ kind: "native-code", session, challenge: request.challenge }, Date.now() + CODE_MS);
  const url = new URL(`http://127.0.0.1:${request.port}/callback`);
  url.search = new URLSearchParams({ code, state: request.state }).toString();
  return url.toString();
}

/** Where the browser goes when the sign-in failed or was cancelled, so the app can say so. */
export function loopbackFailure(request: NativeRequest, problem: string): string {
  const url = new URL(`http://127.0.0.1:${request.port}/callback`);
  url.search = new URLSearchParams({ error: problem, state: request.state }).toString();
  return url.toString();
}

/** The app's token for a code and the verifier only the app that asked knows, or null. */
export async function redeemNativeCode(code: string, verifier: string): Promise<string | null> {
  const found = await unseal<{ kind?: string; session?: Session; challenge?: string }>(code);
  if (found?.kind !== "native-code" || !found.session || typeof found.challenge !== "string") return null;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  if (challenge !== found.challenge) return null;
  return nativeToken(found.session);
}

export async function nativeToken(session: Session): Promise<string> {
  return seal({ kind: "native", session }, session.expiresAt);
}

export async function readNativeToken(token: string): Promise<Session | null> {
  const found = await unseal<{ kind?: string; session?: Session }>(token);
  if (found?.kind !== "native" || !found.session) return null;
  return found.session.expiresAt > Date.now() ? found.session : null;
}

/** The token in an `Authorization: Bearer` header, if the request has one. */
export function bearer(request: Request): string | null {
  return request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._-]+)$/u)?.[1] ?? null;
}
