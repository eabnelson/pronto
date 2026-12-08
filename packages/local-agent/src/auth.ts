import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_ROOT, ensureDirs } from "./config";

export const DEFAULT_APP_ORIGIN = "https://pronto.ooo";
export const OWNER_SESSION_PATH = join(CONFIG_ROOT, "session.json");

export type OwnerSession = {
  appOrigin: string;
  token: string;
  person?: { id: string; name: string };
  savedAt: string;
};

export type WorkspaceSummary = {
  id: string;
  name: string;
  ready: boolean;
  installed?: boolean;
  owner?: boolean;
};

export function saveOwnerSession(session: OwnerSession): void {
  ensureDirs();
  writeFileSync(OWNER_SESSION_PATH, JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
  chmodSync(OWNER_SESSION_PATH, 0o600);
}

export function loadOwnerSession(explicitApp?: string): OwnerSession {
  if (!existsSync(OWNER_SESSION_PATH)) {
    throw new Error("Not signed in yet. Run: pronto-agent login");
  }
  const parsed = JSON.parse(readFileSync(OWNER_SESSION_PATH, "utf8")) as OwnerSession;
  if (!parsed.token) throw new Error("Saved session is empty. Run: pronto-agent login");
  if (explicitApp) return { ...parsed, appOrigin: explicitApp.replace(/\/+$/u, "") };
  return parsed;
}

export async function ownerFetch<T>(
  session: OwnerSession,
  path: string,
  init: RequestInit = {},
): Promise<{ data: T; session: OwnerSession }> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${session.token}`);
  headers.set("x-studio-four-content", "1");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(`${session.appOrigin}${path}`, { ...init, headers });
  const renewed = res.headers.get("x-zo-feed-token");
  let nextSession = session;
  if (renewed && renewed !== session.token) {
    nextSession = { ...session, token: renewed, savedAt: new Date().toISOString() };
    saveOwnerSession(nextSession);
  }
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }
  if (!res.ok) {
    const msg =
      json && typeof json === "object" && "message" in json && typeof (json as { message?: unknown }).message === "string"
        ? (json as { message: string }).message
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return { data: json as T, session: nextSession };
}

/**
 * Signs in via the official Pronto native PKCE loopback OAuth flow
 * (`/api/auth/native` -> loopback `/callback` -> `/api/auth/native/token`).
 */
export async function loginWithBrowser(appOrigin = DEFAULT_APP_ORIGIN, openBrowser = true): Promise<OwnerSession> {
  const origin = appOrigin.replace(/\/+$/u, "");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");

  let resolveCode!: (code: string) => void;
  let rejectCode!: (err: Error) => void;
  const codePromise = new Promise<string>((res, rej) => {
    resolveCode = res;
    rejectCode = rej;
  });

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname !== "/callback") return new Response("Not found", { status: 404 });
      const returnedState = url.searchParams.get("state") ?? "";
      const error = url.searchParams.get("error");
      const code = url.searchParams.get("code");
      if (returnedState !== state) {
        rejectCode(new Error("Sign-in state did not match."));
        return new Response("State mismatch. Please try again from your terminal.", { status: 400 });
      }
      if (error || !code) {
        rejectCode(new Error(error ? `Sign-in failed: ${error}` : "Missing sign-in code."));
        return new Response("Sign-in was cancelled or failed. You can close this tab.", { status: 400 });
      }
      resolveCode(code);
      return new Response(
        `<!doctype html><html><body style="font-family:-apple-system,system-ui,sans-serif;padding:40px;text-align:center"><h2>Signed in to Pronto</h2><p>You can close this tab and return to your terminal.</p></body></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    },
  });

  const authUrl = `${origin}/api/auth/native?${new URLSearchParams({
    port: String(server.port),
    state,
    challenge,
  }).toString()}`;

  console.log(`Opening Pronto sign-in in your browser:\n  ${authUrl}\n`);
  if (openBrowser) {
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    try {
      Bun.spawn([opener, authUrl], { stdout: "ignore", stderr: "ignore" });
    } catch {
      // User can open the printed URL manually.
    }
  }

  const timer = setTimeout(() => {
    rejectCode(new Error("Timed out waiting for browser sign-in (5 minutes)."));
  }, 5 * 60_000);

  let code: string;
  try {
    code = await codePromise;
  } finally {
    clearTimeout(timer);
    server.stop(true);
  }

  const redeemRes = await fetch(`${origin}/api/auth/native/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  const redeemed = (await redeemRes.json().catch(() => ({}))) as { ok?: boolean; token?: string; message?: string };
  if (!redeemRes.ok || !redeemed.ok || !redeemed.token) {
    throw new Error(redeemed.message ?? "Could not redeem sign-in code.");
  }

  let session: OwnerSession = {
    appOrigin: origin,
    token: redeemed.token,
    savedAt: new Date().toISOString(),
  };
  saveOwnerSession(session);

  const info = await ownerFetch<{ signedIn: boolean; person?: { id: string; name: string }; workspaces?: WorkspaceSummary[] }>(
    session,
    "/api/session",
  );
  session = {
    ...info.session,
    ...(info.data.person ? { person: info.data.person } : {}),
  };
  saveOwnerSession(session);
  return session;
}

export async function listWorkspaces(session: OwnerSession): Promise<{
  person?: { id: string; name: string };
  workspaces: WorkspaceSummary[];
  session: OwnerSession;
}> {
  const res = await ownerFetch<{
    signedIn: boolean;
    person?: { id: string; name: string };
    workspaces?: WorkspaceSummary[];
  }>(session, "/api/session");
  if (!res.data.signedIn) throw new Error("Session expired. Run: pronto-agent login");
  return {
    ...(res.data.person ? { person: res.data.person } : {}),
    workspaces: res.data.workspaces ?? [],
    session: res.session,
  };
}

export async function resolveWorkspace(session: OwnerSession, requested?: string): Promise<{
  workspace: WorkspaceSummary;
  session: OwnerSession;
}> {
  const { workspaces, session: next } = await listWorkspaces(session);
  if (!workspaces.length) throw new Error("No workspaces found on this session.");
  if (requested) {
    const match = workspaces.find(
      (ws) => ws.id === requested || ws.name.toLowerCase() === requested.toLowerCase(),
    );
    if (!match) {
      throw new Error(
        `Workspace "${requested}" not found. Available: ${workspaces.map((w) => `${w.name} (${w.id})`).join(", ")}`,
      );
    }
    return { workspace: match, session: next };
  }
  const preferred = workspaces.find((ws) => ws.ready) ?? workspaces[0]!;
  return { workspace: preferred, session: next };
}

export async function updateWorkspaceServer(
  session: OwnerSession,
  workspaceId: string,
  options: { reset?: boolean; onStep?: (step: string) => void } = {},
): Promise<{ host: string; session: OwnerSession }> {
  let curSession = session;
  let cursor: string | null = null;
  if (options.reset) {
    options.onStep?.("reset");
    const resetRes = await ownerFetch<{ state: string; cursor?: string; message?: string }>(
      curSession,
      "/api/setup",
      {
        method: "POST",
        body: JSON.stringify({ workspaceId, reset: true }),
      },
    );
    curSession = resetRes.session;
    if (resetRes.data.state !== "reset" || !resetRes.data.cursor) {
      throw new Error(resetRes.data.message ?? `Reset failed (${resetRes.data.state}).`);
    }
    cursor = resetRes.data.cursor;
  }

  for (let i = 0; i < 200; i++) {
    const res = await ownerFetch<
      | { state: "working"; step: string; cursor: string; waitMs: number }
      | { state: "ready"; host: string }
      | { state: "not_owner" }
      | { state: "failed"; message: string; cursor?: string }
    >(curSession, "/api/setup", {
      method: "POST",
      body: JSON.stringify({ workspaceId, cursor }),
    });
    curSession = res.session;
    const ans = res.data;
    if (ans.state === "ready") return { host: ans.host ?? "", session: curSession };
    if (ans.state === "not_owner") throw new Error("Only a workspace owner can update the Pronto server.");
    if (ans.state === "failed") throw new Error(ans.message);
    options.onStep?.(ans.step);
    cursor = ans.cursor;
    if (ans.waitMs > 0) await new Promise((r) => setTimeout(r, ans.waitMs));
  }
  throw new Error("Timed out updating workspace server.");
}

export async function ownerAction<T>(
  session: OwnerSession,
  workspaceId: string,
  actionId: string,
  input: Record<string, unknown> = {},
): Promise<{ data: T; session: OwnerSession }> {
  const res = await ownerFetch<{ ok?: boolean; value?: { data?: T }; message?: string }>(
    session,
    "/api/studio/actions",
    {
      method: "POST",
      body: JSON.stringify({ studioId: workspaceId, actionId, input }),
    },
  );
  if (!res.data.ok || res.data.value?.data === undefined) {
    throw new Error(res.data.message ?? `Action ${actionId} failed.`);
  }
  return { data: res.data.value.data, session: res.session };
}
