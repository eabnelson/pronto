import { Hono } from "hono";
import { waitUntil } from "@vercel/functions";
import { gifBudgetProblem } from "@zo-feed/media-metadata";
import { scheduleUpdate, shouldCheckAdapter, updateAdapter } from "./server/auto-update";
import { renderAgentsHtml } from "./pages/agents";
import { renderCanvasHtml, type CanvasBootstrapSession } from "./pages/canvas";
import { DOCS } from "./pages/docs";
import { docResponse } from "./server/documentation";
import { renderLandingHtml } from "./pages/landing";
import { renderSetupHtml } from "./pages/setup";
import { CookieJar } from "./server/cookies";
import { fileHeaders, findFile, MAX_UPLOAD_BYTES, spacePicture, storeUpload, storeUploadPiece } from "./server/files";
import { knowledgeBytes, previewKnowledge } from "./server/knowledge";
import { getLinkPreview } from "./server/link-preview";
import { subscribe, watch, type LiveHint } from "./server/live";
import { macUpdateFeed } from "./server/mac-updates";
import { issuePushHandle, parseRelayBatch, relayPushNotes } from "./server/push-relay";
import {
  bearer,
  copyCodeResponse,
  copyFailureResponse,
  iosCallbackResponse,
  iosFailureResponse,
  loopbackFailure,
  loopbackRedirect,
  NATIVE_TOKEN_HEADER,
  nativeToken,
  parseNativeRequest,
  readNativeToken,
  redeemNativeCode,
} from "./server/native-sign-in";
import {
  clearSession,
  freshSession,
  readSession,
  requestSession,
  takePendingSignIn,
  withTokens,
  writeSession,
  type Session,
} from "./server/session";
import { resetSetup, setupStep, adapterHealth, setupDeps } from "./server/setup";
import { beginSignIn, elsewhere } from "./server/sign-in";
import { act, LOCAL, LOCAL_SESSION, look } from "./server/workspace";
import { CALLBACK_PATH, CLIENT_ID, ORIGIN, revoke, tokenRequest, ZO_AUTH, zoSession } from "./server/zo";
import {
  PRONTO_MAC_APPCAST_URL,
  PRONTO_MAC_DOWNLOAD_PATH,
  macInstaller,
  PRONTO_MAC_FEED_PATH,
} from "./shared/pronto-mac-release";

// Rotate live connections periodically to renew sessions and recover from disconnects.
const STREAM_MS = 105_000;
const KEEPALIVE_MS = 25_000;

const html = (body: string, status = 200, cacheControl = "private, no-store") =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": cacheControl },
  });

const json = (data: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });

export const app = new Hono();

// The developer host never enters sign-in, workspace setup or the application API.
app.use("*", async (c, next) => {
  const path = c.req.path.replace(/\/+$/, "") || "/";
  if (new URL(c.req.url).origin === "https://zo.pronto.ooo") {
    if (!["GET", "HEAD"].includes(c.req.method)) return c.notFound();
    return docResponse("developer", path);
  }
  if (
    path === "/docs" ||
    path.startsWith("/docs/") ||
    ["/docs.md", "/agent-setup.md", "/llms.txt", "/llms-full.txt", "/capabilities.json"].includes(path)
  ) {
    if (!["GET", "HEAD"].includes(c.req.method)) return c.notFound();
    return docResponse("client", path);
  }
  return next();
});

// ---------------------------------------------------------------------------
// Root, Canvas, Landing, Setup, Demo & Download redirects
// ---------------------------------------------------------------------------

function toBootstrapSession(session: Session, preferred?: string): CanvasBootstrapSession {
  // Choose from the authorized session only. Prefetch and the client use the same first ready Cloud.
  const chosen = session.workspaces.find((w) => w.id === preferred && w.host !== null);
  const ordered = chosen ? [chosen, ...session.workspaces.filter((w) => w !== chosen)] : session.workspaces;
  return {
    signedIn: true,
    person: { id: session.person.id, name: session.person.name },
    workspaces: ordered.map(({ id, name, host, installed, owner }) => ({
      id,
      name,
      ready: host !== null,
      installed: installed === true,
      owner: owner === true,
    })),
  };
}

const LOCAL_BOOTSTRAP_SESSION: CanvasBootstrapSession = {
  signedIn: true,
  person: { id: LOCAL_SESSION.person.id, name: LOCAL_SESSION.person.name },
  workspaces: LOCAL_SESSION.workspaces.map(({ id, name, ready }) => ({
    id,
    name,
    ready,
    installed: true,
    owner: true,
  })),
};

app.get("/", async (c) => {
  const url = new URL(c.req.url);
  if (url.searchParams.has("setup")) return html(renderSetupHtml());
  if (LOCAL) return html(renderCanvasHtml(undefined, LOCAL_BOOTSTRAP_SESSION));

  const jar = new CookieJar(c.req.raw);
  const signin = url.searchParams.get("signin");
  if (signin) return html(renderLandingHtml(signin));

  const session = await readSession(jar);
  if (!session) {
    if (jar.get("zf_session.0")) clearSession(jar);
    return jar.apply(html(renderLandingHtml()));
  }
  if (!session.workspaces.some((workspace) => workspace.host !== null)) {
    return html(renderSetupHtml());
  }
  return html(renderCanvasHtml(undefined, toBootstrapSession(session, c.req.query("cloud"))));
});

app.get("/api/canvas", async (c) => {
  if (LOCAL) return html(renderCanvasHtml(undefined, LOCAL_BOOTSTRAP_SESSION));
  const jar = new CookieJar(c.req.raw);
  const session = await readSession(jar);
  if (!session) {
    clearSession(jar);
    return jar.apply(Response.redirect(new URL("/", c.req.url), 307));
  }
  if (!session.workspaces.some((workspace) => workspace.host !== null)) {
    return Response.redirect(new URL("/?setup=1", c.req.url), 307);
  }
  return html(renderCanvasHtml(undefined, toBootstrapSession(session, c.req.query("cloud"))));
});

app.get("/demo", () => html(renderLandingHtml(null, true)));

app.get("/app", (c) => {
  const url = new URL(c.req.url);
  if (url.searchParams.has("sample")) return c.redirect(`/app/index.html${url.search}`, 307);
  return c.redirect("/", 307);
});

app.get(PRONTO_MAC_DOWNLOAD_PATH, async (c) => {
  c.header("Cache-Control", "no-store");
  return c.redirect(await macInstaller(), 307);
});
// Shipped Rust clients use fetch_bytes (ureq's default user agent). The original
// Sparkle bundle shares this URL but requires its own signed feed and identity.
const macFeedPath = "/download/mac.xml";
app.get(PRONTO_MAC_FEED_PATH, (c) => {
  c.header("Cache-Control", "private, no-store");
  c.header("Vary", "User-Agent");
  const desktop = /^ureq\/\d+\.\d+\.\d+$/u.test(c.req.header("User-Agent") ?? "");
  return c.redirect(desktop ? macFeedPath : PRONTO_MAC_APPCAST_URL, 307);
});
app.get(macFeedPath, () => macUpdateFeed());

// ---------------------------------------------------------------------------
// Public Docs & Agents Pages
// ---------------------------------------------------------------------------

app.get("/agents", () => html(renderAgentsHtml()));

// ---------------------------------------------------------------------------
// OAuth Client Metadata & Auth Routes (Web, Mac, iOS)
// ---------------------------------------------------------------------------

app.get("/oauth/client-metadata.json", () => {
  if (!ORIGIN) return new Response("Not found.", { status: 404 });
  return json(
    {
      client_id: CLIENT_ID,
      client_name: "Pronto",
      client_uri: ORIGIN,
      redirect_uris: [`${ORIGIN}${CALLBACK_PATH}`],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_methods_supported: ["none"],
    },
    200,
    { "cache-control": "public, max-age=300" },
  );
});

app.get("/api/auth/start", async (c) => {
  const here = new URL(c.req.url);
  if (LOCAL) return Response.redirect(new URL("/", here.origin), 307);
  const jar = new CookieJar(c.req.raw);
  return elsewhere(here) ?? beginSignIn(jar, here);
});

app.get("/api/auth/native", async (c) => {
  const here = new URL(c.req.url);
  const native = parseNativeRequest(here.searchParams);
  if (!native) return new Response("This sign-in link is not complete. Start again from the app.", { status: 400 });
  if (LOCAL) {
    const day = 86_400_000;
    const localSession: Session = {
      refreshToken: "",
      accessToken: "",
      idToken: "",
      tokensExpireAt: Date.now() + 30 * day,
      expiresAt: Date.now() + 30 * day,
      person: { ...LOCAL_SESSION.person, email: null },
      workspaces: [],
    };
    if (native.mode === "copy") return copyCodeResponse(native, localSession);
    if (native.mode === "ios") return iosCallbackResponse(native, localSession);
    return Response.redirect(await loopbackRedirect(native, localSession), 307);
  }
  const jar = new CookieJar(c.req.raw);
  return elsewhere(here) ?? beginSignIn(jar, here, native);
});

app.post("/api/auth/native/token", async (c) => {
  const body = (await c.req.raw.json().catch(() => null)) as { code?: unknown; verifier?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  const verifier = typeof body?.verifier === "string" ? body.verifier : "";
  const token = code && /^[A-Za-z0-9_-]{43,128}$/u.test(verifier) ? await redeemNativeCode(code, verifier) : null;
  if (!token) return json({ ok: false, message: "Sign in again from the app." }, 400);
  return json({ ok: true, token }, 200, { "cache-control": "no-store" });
});

app.get("/api/auth/callback", async (c) => {
  const url = new URL(c.req.url);
  const jar = new CookieJar(c.req.raw);
  const pending = await takePendingSignIn(jar);
  const native = pending?.native;
  const returnPath =
    pending?.next && pending.next.startsWith("/") && !pending.next.startsWith("//") ? pending.next : "/";
  const back = (problem?: string) => {
    if (native?.mode === "copy") return jar.apply(copyFailureResponse(problem ?? "failed"));
    if (native?.mode === "ios") return jar.apply(iosFailureResponse(native, problem ?? "failed"));
    return jar.apply(
      Response.redirect(
        native && problem
          ? loopbackFailure(native, problem)
          : new URL(problem ? `${returnPath}?signin=${problem}` : returnPath, url.origin),
        307,
      ),
    );
  };
  const params = url.searchParams;
  if (!pending || params.get("state") !== pending.state) return back("expired");
  if (params.get("iss") !== ZO_AUTH) return back("failed");
  const code = params.get("code");
  if (params.get("error") || !code) return back(params.get("error") === "access_denied" ? "cancelled" : "failed");
  try {
    const tokens = await tokenRequest({
      grant_type: "authorization_code",
      redirect_uri: pending.redirect,
      code,
      code_verifier: pending.verifier,
    });
    const zo = await zoSession(tokens.access_token);
    const mine = zo.workspaces.filter(
      (workspace) => workspace.subject?.type === "user" && workspace.subject.id === zo.approving_subject?.id,
    );
    if (zo.credential_kind !== "sign_in" || mine.length === 0) {
      await revoke(tokens.refresh_token);
      return back("no_workspace");
    }
    const workspaces = await Promise.all(
      mine.map(async (workspace) => ({
        id: workspace.workspace_id,
        name: workspace.name,
        ...(await look(tokens.access_token, workspace.workspace_id)),
      })),
    );
    const empty: Session = {
      refreshToken: "",
      accessToken: "",
      idToken: "",
      tokensExpireAt: 0,
      expiresAt: Date.parse(zo.expires_at) || Date.now() + 29 * 86_400_000,
      person: { id: zo.approving_subject?.id ?? "", name: "", email: null },
      workspaces,
    };
    const session = withTokens(empty, tokens);
    if (native) {
      if (native.mode === "copy") return jar.apply(await copyCodeResponse(native, session));
      if (native.mode === "ios") return jar.apply(await iosCallbackResponse(native, session));
      return jar.apply(Response.redirect(await loopbackRedirect(native, session), 307));
    }
    await writeSession(jar, session);
    return back();
  } catch {
    return back("failed");
  }
});

app.get("/api/auth/get-session", async (c) => {
  const jar = new CookieJar(c.req.raw);
  const person = LOCAL ? LOCAL_SESSION.person : (await readSession(jar))?.person;
  return json(person ? { user: { id: person.id, name: person.name, emailVerified: true } } : null);
});

app.post("/api/auth/sign-out", async (c) => {
  const token = bearer(c.req.raw);
  if (token) {
    const session = await readNativeToken(token);
    if (session?.refreshToken) await revoke(session.refreshToken);
    return json({ success: true });
  }
  const jar = new CookieJar(c.req.raw);
  const session = await readSession(jar);
  if (session) await revoke(session.refreshToken);
  clearSession(jar);
  return jar.apply(json({ success: true }));
});

// ---------------------------------------------------------------------------
// Session, Setup & Live SSE
// ---------------------------------------------------------------------------

app.get("/api/session", async (c) => {
  if (LOCAL) return json({ signedIn: true, ...LOCAL_SESSION }, 200, { "cache-control": "no-store" });
  const jar = new CookieJar(c.req.raw);
  const found = await requestSession(c.req.raw, jar);
  let session = found.session;
  let token = found.token;
  if (!session) return jar.apply(json({ signedIn: false }, 200, { "cache-control": "no-store" }));
  if (new URL(c.req.url).searchParams.has("refresh")) {
    const access = session.accessToken;
    const workspaces = await Promise.all(
      session.workspaces.map(async (workspace) => ({ ...workspace, ...(await look(access, workspace.id)) })),
    );
    session = { ...session, workspaces };
    if (bearer(c.req.raw)) token = await nativeToken(session);
    else await writeSession(jar, session);
  }
  return jar.apply(
    json(
      toBootstrapSession(session),
      200,
      { "cache-control": "no-store", ...(token ? { [NATIVE_TOKEN_HEADER]: token } : {}) },
    ),
  );
});

app.post("/api/setup", async (c) => {
  if (c.req.header("x-studio-four-content") !== "1") return json({ state: "failed", message: "Not allowed." }, 403);
  if (LOCAL) return json({ state: "failed", message: "The sample Cloud needs no setup." }, 404);
  const body = (await c.req.raw.json().catch(() => null)) as {
    workspaceId?: unknown;
    cursor?: unknown;
    reset?: unknown;
  } | null;
  const jar = new CookieJar(c.req.raw);
  const found = await requestSession(c.req.raw, jar);
  const session = found.session;
  const headers: Record<string, string> = found.token ? { [NATIVE_TOKEN_HEADER]: found.token } : {};
  if (!session) return jar.apply(json({ state: "failed", message: "Sign in again." }, 401));
  const workspace = session.workspaces.find((candidate) => candidate.id === body?.workspaceId);
  if (!workspace)
    return jar.apply(json({ state: "failed", message: "That Cloud is not part of this sign-in." }, 404, headers));
  const hasCookie = !c.req.header("authorization");
  if (body?.reset === true) {
    const answer = await resetSetup(session, workspace.id);
    if (answer.state === "reset" && hasCookie) {
      await writeSession(jar, {
        ...session,
        workspaces: session.workspaces.map((candidate) =>
          candidate.id === workspace.id ? { ...candidate, host: null, installed: false, owner: true } : candidate,
        ),
      });
    }
    return jar.apply(json(answer, 200, headers));
  }
  const answer = await setupStep(session, workspace.id, body?.cursor);
  if (answer.state === "ready" && hasCookie) {
    await writeSession(jar, {
      ...session,
      workspaces: session.workspaces.map((candidate) =>
        candidate.id === workspace.id ? { ...candidate, host: answer.host, installed: true, owner: false } : candidate,
      ),
    });
  }
  return jar.apply(json(answer.state === "ready" ? { state: "ready" } : answer, 200, headers));
});

app.get("/api/setup", async (c) => {
  if (LOCAL) return json({ update: false });
  const jar = new CookieJar(c.req.raw);
  const found = await requestSession(c.req.raw, jar);
  const session = found.session;
  const headers: Record<string, string> = found.token ? { [NATIVE_TOKEN_HEADER]: found.token } : {};
  const id = new URL(c.req.url).searchParams.get("workspace");
  const workspace = session?.workspaces.find((candidate) => candidate.id === id);
  if (!session || !workspace?.host) return jar.apply(json({ update: false }, 200, headers));
  return jar.apply(json(await adapterHealth(session, workspace.id, workspace.host), 200, headers));
});

app.get("/api/live/events", async (c) => {
  const jar = new CookieJar(c.req.raw);
  const { session, token } = LOCAL ? { session: null, token: null } : await requestSession(c.req.raw, jar);
  if (!LOCAL && !session) return jar.apply(new Response("Sign in with Zo again.", { status: 401 }));
  // Keep the unfiltered stream for older clients. New clients watch only the workspace on screen.
  const selected = c.req.query("workspace");
  const workspaces = (session ? session.workspaces.filter((w) => w.host) : LOCAL_SESSION.workspaces).filter(
    (w) => selected === undefined || w.id === selected,
  );
  if (!workspaces.length) return jar.apply(new Response("Cloud unavailable.", { status: 404 }));
  const encoder = new TextEncoder();
  let close = () => {};
  let pending: LiveHint | undefined;
  const emit = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (pending && (controller.desiredSize ?? 0) > 0) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(pending)}\n\n`));
      pending = undefined;
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      // Slow readers only need one pending wake. Never replace a content change with typing.
      const stops = workspaces.map(({ id }) =>
        subscribe(id, (hint) => {
          if (pending?.type !== "feed") pending = hint;
          emit(controller);
        }),
      );
      for (const workspace of workspaces)
        if (session && "host" in workspace && workspace.host)
          stops.push(watch(workspace.id, workspace.host, session.idToken));
      const keepalive = setInterval(() => {
        if ((controller.desiredSize ?? 0) > 0) send(": here\n\n");
      }, KEEPALIVE_MS);
      const life = session
        ? Math.max(1_000, Math.min(STREAM_MS, session.tokensExpireAt - Date.now() - 30_000))
        : STREAM_MS;
      const end = setTimeout(() => close(), life);
      close = () => {
        if (!open) return;
        open = false;
        c.req.raw.signal.removeEventListener("abort", close);
        clearInterval(keepalive);
        clearTimeout(end);
        for (const stop of stops) stop();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };
      if (c.req.raw.signal.aborted) return close();
      c.req.raw.signal.addEventListener("abort", close, { once: true });
      send("retry: 3000\n: connected\n\n");
    },
    pull: emit,
    cancel() {
      close();
    },
  });
  return jar.apply(
    new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store, no-transform",
        "x-accel-buffering": "no",
        ...(token ? { [NATIVE_TOKEN_HEADER]: token } : {}),
      },
    }),
  );
});

// ---------------------------------------------------------------------------
// Studio Actions, Link Previews, Uploads, Artifacts & Knowledge Proxy
// ---------------------------------------------------------------------------

app.post("/api/studio/actions", async (c) => {
  if (c.req.header("x-studio-four-content") !== "1") return json({ ok: false, message: "Not allowed." }, 403);
  const body = (await c.req.raw.json().catch(() => null)) as {
    studioId?: unknown;
    actionId?: unknown;
    input?: unknown;
    knownDigest?: unknown;
    knownPosts?: unknown;
    knownDirectory?: unknown;
    feedFirst?: unknown;
    preload?: unknown;
    as?: unknown;
  } | null;
  if (!body || typeof body.studioId !== "string" || typeof body.actionId !== "string")
    return json({ ok: false, message: "That request was not understood." }, 400);
  const started = Date.now();
  const jar = new CookieJar(c.req.raw);
  const found = LOCAL ? { session: null } : await requestSession(c.req.raw, jar);
  const reply = await act(found.session, body.studioId, body);
  // All three clients use this read, including versions that predate automatic updates.
  // Only the canonical production host may roll out its template, never a preview URL.
  const session = found.session;
  if (
    session &&
    body.actionId === "studio.state.read" &&
    body.preload !== true &&
    process.env.VERCEL_ENV === "production" &&
    process.env.ZO_FEED_AUTO_UPDATE !== "0" &&
    ORIGIN === new URL(c.req.url).origin &&
    shouldCheckAdapter(reply, session.tokensExpireAt - Date.now())
  ) {
    const workspace = session.workspaces.find((w) => w.id === body.studioId);
    const host = workspace?.host;
    if (workspace && host) {
      const task = scheduleUpdate(workspace.id, session.person.id, () =>
        updateAdapter(setupDeps(session, workspace.id, true), workspace.id, host, {
          // A failed read can use 45 seconds. Leave time to roll back before the host's five minutes end.
          expiresAt: Math.min(session.tokensExpireAt, started + 300_000),
        }),
      );
      if (task) waitUntil(task);
    }
  }
  const responseHeaders: Record<string, string> = {
    "server-timing": [reply.serverTiming, `gw;dur=${Math.max(0, Date.now() - started)}`].filter(Boolean).join(", "),
  };
  if ("token" in found && found.token) responseHeaders[NATIVE_TOKEN_HEADER] = found.token;
  return jar.apply(json(reply.body, reply.status, responseHeaders));
});

// Stateless zero-knowledge push relay (no central DB: handles are sealed APNs targets).
app.post("/api/push/handles", async (c) => {
  const jar = new CookieJar(c.req.raw);
  const found = LOCAL ? { session: null, token: undefined } : await requestSession(c.req.raw, jar);
  if (!LOCAL && !found.session) return jar.apply(json({ ok: false, message: "Sign in with Zo." }, 401));
  const body = (await c.req.raw.json().catch(() => null)) as {
    token?: unknown;
    env?: unknown;
    app?: unknown;
  } | null;
  if (!body) return jar.apply(json({ ok: false, message: "Invalid JSON." }, 400));
  const issued = await issuePushHandle(body);
  const headers: Record<string, string> = "token" in found && found.token ? { [NATIVE_TOKEN_HEADER]: found.token } : {};
  if (!issued.ok) return jar.apply(json({ ok: false, message: issued.message }, issued.status, headers));
  return jar.apply(json({ ok: true, handle: issued.handle }, 201, headers));
});

for (const [route, mode] of [
  ["/api/push/send", "alert"],
  ["/api/push/quiet", "quiet"],
] as const) {
  app.post(route, async (c) => {
    const body = await c.req.raw.json().catch(() => null);
    const parsed = parseRelayBatch(body);
    if (!Array.isArray(parsed)) return json({ message: parsed.error }, 400);
    const outcome = await relayPushNotes(parsed, mode);
    return json(outcome, 200);
  });
}

// Optional TestFlight build feed for iOS beta update nudges.
app.get("/download/ios.json", () => {
  const build = Number(process.env.PRONTO_IOS_BUILD ?? "");
  const version = (process.env.PRONTO_IOS_VERSION ?? "").trim() || String(build);
  const url = process.env.PRONTO_IOS_TESTFLIGHT_URL?.trim() ?? "";
  if (!Number.isInteger(build) || build <= 0 || !url.startsWith("https://testflight.apple.com/")) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=300" } });
  }
  return json({ version, build, url, link: url }, 200, { "cache-control": "public, max-age=300" });
});

app.post("/api/studio/link-preview", async (c) => {
  if (!c.req.header("content-type")?.toLowerCase().startsWith("application/json"))
    return json({ message: "Not allowed." }, 403);
  const jar = new CookieJar(c.req.raw);
  const auth = LOCAL ? { session: null, token: undefined } : await requestSession(c.req.raw, jar);
  if (!LOCAL && !auth.session) return jar.apply(json({ message: "Sign in with Zo." }, 401));
  const headers: Record<string, string> = auth.token ? { [NATIVE_TOKEN_HEADER]: auth.token } : {};
  const body = (await c.req.raw.json().catch(() => null)) as { url?: unknown } | null;
  if (typeof body?.url !== "string") return jar.apply(json({ message: "No link." }, 400, headers));
  try {
    return jar.apply(json(await getLinkPreview(body.url), 200, headers));
  } catch {
    return jar.apply(json({ unavailable: true }, 200, headers));
  }
});

app.put("/api/studio/uploads/:id", async (c) => {
  const id = c.req.param("id");
  const workspaceId = new URL(c.req.url).searchParams.get("studio");
  const refuse = (status: number, message: string) => json({ ok: false, message }, status);
  if (!workspaceId) return refuse(400, "That request was not understood.");
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return refuse(413, "Choose files smaller than 50 MB.");
  const jar = new CookieJar(c.req.raw);
  const foundSession = LOCAL ? { session: null } : await requestSession(c.req.raw, jar);
  const session = foundSession.session;
  if (!LOCAL && !session) return jar.apply(refuse(401, "Sign in with Zo again."));
  const tokenHeaders =
    "token" in foundSession && foundSession.token ? { [NATIVE_TOKEN_HEADER]: foundSession.token } : {};
  const range = c.req.header("x-upload-range");
  const bytes = new Uint8Array(await c.req.raw.arrayBuffer());
  if (bytes.length === 0) return jar.apply(refuse(400, "That file is empty."));
  if (range !== undefined) {
    const match = /^(\d{1,9})-(\d{1,9})\/(\d{1,9})$/.exec(range);
    const [first, last, total] = match ? match.slice(1).map(Number) : [NaN, NaN, NaN];
    const block = 256 * 1024;
    if (
      !match ||
      total! > MAX_UPLOAD_BYTES ||
      last! - first! + 1 !== bytes.length ||
      last! >= total! ||
      first! % block !== 0 ||
      (last! + 1 !== total! && bytes.length % block !== 0)
    )
      return jar.apply(refuse(400, "That request was not understood."));
    if (first === 0) {
      const gifProblem = gifBudgetProblem(bytes);
      if (gifProblem === "gif_too_wide") {
        return jar.apply(refuse(400, "Choose a GIF up to 1,280 pixels wide."));
      }
      if (gifProblem === "gif_too_long") {
        return jar.apply(refuse(400, "That GIF has too many frames to play safely."));
      }
    }
    const stored = await storeUploadPiece(session, workspaceId, id, bytes, {
      first: first!,
      last: last!,
      total: total!,
    });
    if ("status" in stored) return jar.apply(refuse(stored.status, stored.message));
    return jar.apply(new Response(null, { status: 204, headers: tokenHeaders }));
  }
  if (bytes.length > MAX_UPLOAD_BYTES) return jar.apply(refuse(413, "Choose files smaller than 50 MB."));
  const gifProblem = gifBudgetProblem(bytes);
  if (gifProblem === "gif_too_wide") {
    return jar.apply(refuse(400, "Choose a GIF up to 1,280 pixels wide."));
  }
  if (gifProblem === "gif_too_long") {
    return jar.apply(refuse(400, "That GIF has too many frames to play safely."));
  }
  const stored = await storeUpload(session, workspaceId, id, bytes);
  if ("status" in stored) return jar.apply(refuse(stored.status, stored.message));
  return jar.apply(new Response(null, { status: 204, headers: tokenHeaders }));
});

app.get("/api/studio/avatars/:id", async (c) => {
  const jar = new CookieJar(c.req.raw);
  const found = LOCAL ? { session: null } : await requestSession(c.req.raw, jar);
  if (!LOCAL && !found.session) return jar.apply(new Response("Sign in with Zo again.", { status: 401 }));
  const picture = await spacePicture(
    found.session,
    c.req.query("studio") ?? "",
    c.req.param("id"),
    c.req.query("v") ?? null,
  );
  if ("token" in found && found.token) picture.headers.set(NATIVE_TOKEN_HEADER, found.token);
  return jar.apply(picture);
});

app.get("/api/studio/artifacts/:id", async (c) => {
  const id = c.req.param("id");
  const jar = new CookieJar(c.req.raw);
  const foundSession = LOCAL ? { session: null } : await requestSession(c.req.raw, jar);
  const session = foundSession.session;
  if (!LOCAL && !session) return jar.apply(json({ ok: false, message: "Sign in with Zo again." }, 401));
  const workspaceId = new URL(c.req.url).searchParams.get("w")?.trim() || undefined;
  const found = await findFile(session, id, undefined, undefined, { appUrl: true, workspaceId });
  if (!found) return jar.apply(json({ ok: false, message: "This file is unavailable." }, 404));
  return jar.apply(
    json({ ...found.details, avatarUrl: null }, 200, {
      "cache-control": "no-store",
      ...("token" in foundSession && foundSession.token ? { [NATIVE_TOKEN_HEADER]: foundSession.token } : {}),
    }),
  );
});

app.get("/artifacts/:id", async (c) => {
  const id = c.req.param("id");
  const jar = new CookieJar(c.req.raw);
  const foundSession = LOCAL ? { session: null } : await requestSession(c.req.raw, jar);
  const session = foundSession.session;
  if (!LOCAL && !session) return jar.apply(new Response("Sign in with Zo again.", { status: 401 }));
  const asked = new URL(c.req.url).searchParams;
  const workspaceId = asked.get("w")?.trim() || undefined;
  if (asked.get("open") === "1") {
    const meta = await findFile(session, id, undefined, undefined, { appUrl: true, workspaceId });
    const appUrl = meta?.details.appUrl;
    if (typeof appUrl === "string" && appUrl.startsWith("https://")) {
      return jar.apply(Response.redirect(appUrl, 307));
    }
  }
  const variant = asked.get("v") === "preview" ? "preview" : undefined;
  const found = await findFile(session, id, { range: c.req.header("range") ?? null }, variant, { workspaceId });
  if (!found?.content) return jar.apply(new Response("This file is unavailable.", { status: 404 }));
  const headers = fileHeaders(found.details, asked.get("download") === "1");
  if ("token" in foundSession && foundSession.token) headers.set(NATIVE_TOKEN_HEADER, foundSession.token);
  const packed = found.content.headers.has("content-encoding");
  for (const name of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = found.content.headers.get(name);
    if (value && !(packed && name === "content-length")) headers.set(name, value);
  }
  return jar.apply(new Response(found.content.body, { status: found.content.status === 206 ? 206 : 200, headers }));
});

app.get("/api/studio/knowledge/:id", async (c) => {
  const id = c.req.param("id");
  const jar = new CookieJar(c.req.raw);
  const session = LOCAL ? null : await freshSession(jar);
  if (!LOCAL && !session) return jar.apply(json({ ok: false, message: "Sign in with Zo again." }, 401));
  const workspace = new URL(c.req.url).searchParams.get("workspace");
  try {
    const found = await previewKnowledge(session, id, workspace);
    if (!found) return jar.apply(json({ ok: false, message: "This file is unavailable." }, 404));
    return jar.apply(json(found, 200, { "cache-control": "private, max-age=30" }));
  } catch {
    return jar.apply(json({ ok: false, message: "Zo didn't answer. Try again." }, 502));
  }
});

app.get("/knowledge/:id", async (c) => {
  const id = c.req.param("id");
  const jar = new CookieJar(c.req.raw);
  const session = LOCAL ? null : await freshSession(jar);
  if (!LOCAL && !session) return jar.apply(new Response("Sign in with Zo again.", { status: 401 }));
  const asked = new URL(c.req.url).searchParams;
  try {
    const found = await knowledgeBytes(session, id, {
      workspace: asked.get("workspace"),
      range: c.req.header("range") ?? null,
      download: asked.get("download") === "1",
      versioned: Boolean(asked.get("v")),
    });
    return jar.apply(found ?? new Response("This file is unavailable.", { status: 404 }));
  } catch {
    return jar.apply(new Response("Zo didn't answer. Try again.", { status: 502 }));
  }
});

export { DOCS };
export default app;
