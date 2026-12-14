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
export type NativeRequest =
  | { mode?: "loopback"; port: number; state: string; challenge: string }
  | { mode: "copy"; state: string; challenge: string }
  | { mode: "ios"; state: string; challenge: string };

export const NATIVE_TOKEN_HEADER = "x-zo-feed-token";
const CODE_MS = 2 * 60_000;
const COPY_CODE_MS = 10 * 60_000;
const opaque = /^[A-Za-z0-9_-]{16,128}$/u;

export function parseNativeRequest(params: URLSearchParams): NativeRequest | null {
  const rawMode = params.get("mode");
  const mode = rawMode === "copy" ? "copy" : rawMode === "ios" ? "ios" : "loopback";
  const state = params.get("state") ?? "";
  const challenge = params.get("challenge") ?? "";
  if (!opaque.test(state) || !/^[A-Za-z0-9_-]{43}$/u.test(challenge)) return null;
  if (mode === "copy") return { mode: "copy", state, challenge };
  if (mode === "ios") return { mode: "ios", state, challenge };
  const port = Number(params.get("port"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  return { port, state, challenge };
}

/** Where the browser goes once Zo approved: the app's own listener on this computer. */
export async function loopbackRedirect(
  request: { port: number; state: string; challenge: string },
  session: Session,
): Promise<string> {
  const code = await seal({ kind: "native-code", session, challenge: request.challenge }, Date.now() + CODE_MS);
  const url = new URL(`http://127.0.0.1:${request.port}/callback`);
  url.search = new URLSearchParams({ code, state: request.state }).toString();
  return url.toString();
}

/** Where the browser goes when the sign-in failed or was cancelled, so the app can say so. */
export function loopbackFailure(request: { port: number; state: string; challenge: string }, problem: string): string {
  const url = new URL(`http://127.0.0.1:${request.port}/callback`);
  url.search = new URLSearchParams({ error: problem, state: request.state }).toString();
  return url.toString();
}

function escapeHtml(text: string): string {
  return text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
}

/** Self-contained HTML handoff that immediately returns to Pronto for iOS via `pronto://auth/callback`, with a manual tap fallback. */
export async function iosCallbackResponse(
  request: Extract<NativeRequest, { mode: "ios" }>,
  session: Session,
): Promise<Response> {
  const code = await seal({ kind: "native-code", session, challenge: request.challenge }, Date.now() + COPY_CODE_MS);
  const deepLink = `pronto://auth/callback?${new URLSearchParams({ code, state: request.state }).toString()}`;
  const who = session.person.name || session.person.email || "your Zo account";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Returning to Pronto…</title>
<style>
  :root { color-scheme: dark light; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #ffffff; color: #09090b; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
    padding: 28px; box-sizing: border-box;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #09090b; color: #f4f4f5; }
    p { color: #a1a1aa; }
    .btn { background: #ffffff; color: #09090b; }
    .copy { color: #a1a1aa; }
  }
  .wrap { width: 100%; max-width: 340px; text-align: center; }
  h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -.03em; }
  p { margin: 0 0 24px; color: #71717a; font-size: 15px; line-height: 1.45; }
  .btn {
    display: flex; align-items: center; justify-content: center; width: 100%; height: 50px;
    border-radius: 999px; background: #09090b; color: #ffffff; text-decoration: none;
    font-size: 16px; font-weight: 600;
  }
  .copy {
    display: inline-block; margin-top: 16px; background: none; border: 0; color: #71717a;
    font-size: 13px; cursor: pointer; padding: 6px 10px;
  }
</style>
</head>
<body>
  <div class="wrap">
    <h1>You&rsquo;re signed in</h1>
    <p>Approved as <strong>${escapeHtml(who)}</strong>. Returning to Pronto&hellip;</p>
    <a id="open" class="btn" href="${escapeHtml(deepLink)}">Open Pronto</a>
    <button id="copy" class="copy" type="button">Copy approval code instead</button>
  </div>
  <script>
    const link = ${JSON.stringify(deepLink)};
    const code = ${JSON.stringify(code)};
    window.location.replace(link);
    document.getElementById("copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code);
        document.getElementById("copy").textContent = "Copied approval code";
      } catch {}
    });
  </script>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

export function iosFailureResponse(
  request: Extract<NativeRequest, { mode: "ios" }>,
  problem: string,
): Response {
  const deepLink = `pronto://auth/callback?${new URLSearchParams({ error: problem, state: request.state }).toString()}`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Pronto Sign-In</title>
<style>
  :root { color-scheme: dark light; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #ffffff; color: #09090b; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 28px; text-align: center; }
  @media (prefers-color-scheme: dark) {
    body { background: #09090b; color: #f4f4f5; }
    .btn { background: #ffffff; color: #09090b; }
  }
  .btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 24px; height: 48px;
    border-radius: 999px; background: #09090b; color: #ffffff; text-decoration: none; font-weight: 600; margin-top: 16px; }
</style>
</head>
<body>
  <div>
    <h1>Sign-in didn&rsquo;t finish</h1>
    <a class="btn" href="${escapeHtml(deepLink)}">Return to Pronto</a>
  </div>
  <script>window.location.replace(${JSON.stringify(deepLink)});</script>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Self-contained HTML page showing a PKCE-bound one-time approval code to paste into Pronto on another device. */
export async function copyCodeResponse(
  request: Extract<NativeRequest, { mode: "copy" }>,
  session: Session,
): Promise<Response> {
  const code = await seal({ kind: "native-code", session, challenge: request.challenge }, Date.now() + COPY_CODE_MS);
  const who = session.person.name || session.person.email || "your Zo account";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Pronto Approval Code</title>
<style>
  :root { color-scheme: dark light; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0b0b0c; color: #f4f4f5; font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
    padding: 24px; box-sizing: border-box;
  }
  .card {
    width: 100%; max-width: 460px; background: #141416; border: 1px solid rgba(255,255,255,.1);
    border-radius: 22px; padding: 28px; box-shadow: 0 24px 60px rgba(0,0,0,.5);
  }
  h1 { margin: 0 0 8px; font-size: 22px; letter-spacing: -.02em; }
  p { margin: 0 0 18px; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
  .code {
    width: 100%; box-sizing: border-box; background: #0c0c0e; border: 1px solid rgba(255,255,255,.12);
    border-radius: 12px; padding: 12px; color: #f4f4f5; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px; line-height: 1.45; word-break: break-all; max-height: 120px; overflow: auto; user-select: all;
    margin-bottom: 14px;
  }
  button {
    width: 100%; height: 44px; border: 0; border-radius: 12px; background: #ffffff; color: #09090b;
    font-size: 15px; font-weight: 600; cursor: pointer; transition: opacity .15s;
  }
  button:hover { opacity: .9; }
  .note { margin-top: 14px; margin-bottom: 0; font-size: 12px; color: #71717a; text-align: center; }
</style>
</head>
<body>
  <div class="card">
    <h1>Approval code ready</h1>
    <p>Signed in as <strong>${escapeHtml(who)}</strong>. Copy this one-time code and paste it into <strong>Pronto</strong>.</p>
    <div id="code" class="code">${escapeHtml(code)}</div>
    <button id="copy" type="button">Copy approval code</button>
    <p class="note">Valid for 10 minutes · Bound to the device that started this sign-in.</p>
  </div>
  <script>
    const code = ${JSON.stringify(code)};
    const btn = document.getElementById("copy");
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code);
        btn.textContent = "Copied! Paste it into Pronto";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById("code"));
        const sel = window.getSelection();
        sel.removeAllRanges(); sel.addRange(range);
        document.execCommand("copy");
        btn.textContent = "Copied! Paste it into Pronto";
      }
    });
  </script>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

export function copyFailureResponse(problem: string): Response {
  const msg =
    problem === "cancelled"
      ? "Sign-in was cancelled."
      : problem === "expired"
        ? "That sign-in link expired. Generate a fresh one from Zo Feed."
        : problem === "no_workspace"
          ? "No Zo workspace was approved. Try again and approve at least one workspace."
          : "Sign-in could not be completed. Try again from Zo Feed.";
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Pronto Sign-In</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0b0b0c; color: #f4f4f5; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 24px; }
  .card { max-width: 420px; background: #141416; border: 1px solid rgba(255,255,255,.1); border-radius: 20px; padding: 26px; }
  h1 { margin: 0 0 8px; font-size: 20px; } p { margin: 0; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
</style></head>
<body><div class="card"><h1>Sign-in didn&rsquo;t finish</h1><p>${escapeHtml(msg)}</p></div></body></html>`;
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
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
