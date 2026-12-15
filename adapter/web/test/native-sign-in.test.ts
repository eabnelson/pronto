import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import app from "../src/server-app";
import { CookieJar } from "../src/server/cookies";
import { publish, watch as watchFeed, subscribe } from "../src/server/live";
import {
  bearer,
  copyCodeResponse,
  iosCallbackResponse,
  loopbackFailure,
  loopbackRedirect,
  nativeToken,
  parseNativeRequest,
  readNativeToken,
  redeemNativeCode,
} from "../src/server/native-sign-in";
import { seal } from "../src/server/seal";
import { writeSession, type Session } from "../src/server/session";

const day = 86_400_000;
const session: Session = {
  refreshToken: "refresh-made-up",
  accessToken: "access-made-up",
  idToken: "id-made-up",
  tokensExpireAt: Date.now() + 3_600_000,
  expiresAt: Date.now() + 30 * day,
  person: { id: "usr_alex", name: "Alex Rivera", email: "alex@example.test" },
  workspaces: [{ id: "wsp_sample", name: "Sample workspace", host: "feed.example.test" }],
};
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const request = { port: 53682, state: "state-made-up-0123456789", challenge };

beforeAll(() => {
  process.env.ZO_FEED_SESSION_SECRET ??= "a-made-up-secret-for-tests-only-0123456789";
});

const codeFrom = (url: string) => {
  const parsed = new URL(url);
  expect(parsed.origin).toBe("http://127.0.0.1:53682");
  expect(parsed.pathname).toBe("/callback");
  expect(parsed.searchParams.get("state")).toBe(request.state);
  return parsed.searchParams.get("code")!;
};

describe("signing in the Mac and iPhone apps", () => {
  test("the live watch resumes from the committed cursor and publishes a content-free hint", async () => {
    const baseline = Promise.withResolvers<unknown>();
    const hint = Promise.withResolvers<unknown>();
    const fetcher = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ mark: "10:3", live: true }))
      .mockResolvedValueOnce(Response.json({ mark: "10:4", live: true }));
    let first = true;
    const unsubscribe = subscribe("wsp_live", (event) => {
      (first ? baseline : hint).resolve(event);
      first = false;
    });
    const stop = watchFeed("wsp_live", "feed.example.test", session.idToken);
    try {
      expect(await baseline.promise).toEqual({ type: "feed" });
      expect(await hint.promise).toEqual({ type: "typing" });
      expect(fetcher.mock.calls[1]?.[0]).toBe("https://feed.example.test/changes?after=10%3A3");
    } finally {
      stop();
      unsubscribe();
      fetcher.mockRestore();
    }
  });

  test("opening a Cloud selects only a ready Cloud from the session and keeps the demo anonymous", async () => {
    const jar = new CookieJar(new Request("https://app.example.test"));
    await writeSession(jar, {
      ...session,
      workspaces: [
        ...session.workspaces,
        { id: "other", name: "Other", host: "other.example.test" },
        { id: "pending", name: "Pending", host: null },
      ],
    });
    const cookie = jar.headers().map((header) => header.split(";")[0]).join("; ");
    for (const cloud of ["other", "pending", "unknown"]) {
      const page = await (await app.request("/?cloud=" + cloud, { headers: { cookie } })).text();
      const boot = JSON.parse(page.match(/const initialSession = (.+);/)![1]!);
      expect(boot.workspaces[0].id).toBe(cloud === "other" ? "other" : "wsp_sample");
      expect(boot.workspaces).toHaveLength(3);
    }
    const demo = await (await app.request("/demo", { headers: { cookie } })).text();
    expect(demo).toContain("Simulated activity");
    expect(demo).not.toContain("wsp_sample");
    expect(demo).not.toContain("initialSession =");
  });

  test("native and web streams share one watch and only hear the selected workspace", async () => {
    const url = "/api/live/events?workspace=wsp_sample";
    const account = {
      ...session,
      workspaces: [...session.workspaces, { id: "wsp_other", name: "Other", host: "other.example.test" }],
    };
    const authorization = `Bearer ${await nativeToken(account)}`;
    const jar = new CookieJar(new Request("https://app.example.test"));
    await writeSession(jar, account);
    const cookie = jar
      .headers()
      .map((header) => header.split(";")[0])
      .join("; ");
    const pending = Promise.withResolvers<Response>();
    const watch = spyOn(globalThis, "fetch").mockReturnValue(pending.promise);
    const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
    try {
      expect((await app.request(url)).status).toBe(401);
      expect((await app.request("/api/live/events?workspace=unknown", { headers: { authorization } })).status).toBe(
        404,
      );
      for (const headers of [{ authorization }, { cookie }]) {
        const response = await app.request(url, { headers });
        expect(response.status).toBe(200);
        const reader = response.body!.getReader();
        readers.push(reader);
        await reader.read(); // Opening comment.
      }
      expect(watch).toHaveBeenCalledTimes(1);
      expect(watch.mock.calls[0]?.[0]).toBe("https://feed.example.test/changes");
      const signal = watch.mock.calls[0]?.[1]?.signal;
      publish("wsp_other");
      publish("wsp_sample");
      for (let i = 0; i < 100; i++) {
        publish("wsp_sample", { type: i === 50 ? "feed" : "typing" });
      }
      for (const reader of readers) {
        expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: {"type":"feed"}\n\n');
        expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: {"type":"feed"}\n\n');
        const remaining = reader.read();
        await reader.cancel();
        expect((await remaining).done).toBe(true);
      }
      expect(signal?.aborted).toBe(true);
    } finally {
      pending.resolve(Response.json({ mark: "1" }));
      await Promise.all(readers.map((reader) => reader.cancel()));
      watch.mockRestore();
    }
  });

  test("takes only a loopback port, a state and an S256 challenge", () => {
    const params = (o: Record<string, string>) => new URLSearchParams(o);
    expect(parseNativeRequest(params({ port: "53682", state: request.state, challenge }))).toEqual(request);
    expect(parseNativeRequest(params({ port: "80", state: request.state, challenge }))).toBeNull();
    expect(parseNativeRequest(params({ port: "53682", state: "x", challenge }))).toBeNull();
    expect(parseNativeRequest(params({ port: "53682", state: request.state, challenge: "plain" }))).toBeNull();
    expect(parseNativeRequest(params({ port: "53682.5", state: request.state, challenge }))).toBeNull();
  });

  test("a code becomes a token only with the app's verifier", async () => {
    const code = codeFrom(await loopbackRedirect(request, session));
    expect(await redeemNativeCode(code, randomBytes(32).toString("base64url"))).toBeNull();
    const token = await redeemNativeCode(code, verifier);
    expect(token).toBeString();
    expect(await readNativeToken(token!)).toEqual(session);
  });

  test("a code, a cookie or a pending sign-in is not a token", async () => {
    const code = codeFrom(await loopbackRedirect(request, session));
    expect(await readNativeToken(code)).toBeNull();
    expect(await readNativeToken(await seal(session, session.expiresAt))).toBeNull();
    expect(await redeemNativeCode(await nativeToken(session), verifier)).toBeNull();
    expect(await readNativeToken("not-a-token")).toBeNull();
  });

  test("an ended sign-in's token is refused", async () => {
    const ended = { ...session, expiresAt: Date.now() - 1000 };
    expect(await readNativeToken(await seal({ kind: "native", session: ended }, Date.now() + day))).toBeNull();
  });

  test("a failure tells the app, without a code", () => {
    const url = new URL(loopbackFailure(request, "cancelled"));
    expect(url.searchParams.get("error")).toBe("cancelled");
    expect(url.searchParams.has("code")).toBeFalse();
  });

  test("supports cross-device copy-code mode without a loopback port", async () => {
    const params = new URLSearchParams({ mode: "copy", state: request.state, challenge });
    const parsed = parseNativeRequest(params);
    expect(parsed).toEqual({ mode: "copy", state: request.state, challenge });
    if (!parsed || parsed.mode !== "copy") throw new Error("expected copy mode");
    const res = await copyCodeResponse(parsed, session);
    expect(res.status).toBe(200);
    const html = await res.text();
    const match = html.match(/<div id="code" class="code">([^<]+)<\/div>/u);
    expect(match?.[1]).toBeString();
    const token = await redeemNativeCode(match![1]!, verifier);
    expect(token).toBeString();
    expect(await readNativeToken(token!)).toEqual(session);
  });

  test("supports one-tap iOS callback mode with pronto://auth/callback handoff", async () => {
    const params = new URLSearchParams({ mode: "ios", state: request.state, challenge });
    const parsed = parseNativeRequest(params);
    expect(parsed).toEqual({ mode: "ios", state: request.state, challenge });
    if (!parsed || parsed.mode !== "ios") throw new Error("expected ios mode");
    const res = await iosCallbackResponse(parsed, session);
    expect(res.status).toBe(200);
    const html = await res.text();
    const match = html.match(/href="(pronto:\/\/auth\/callback\?[^"]+)"/u);
    expect(match?.[1]).toBeString();
    const callbackUrl = new URL(match![1]!.replace(/&amp;/gu, "&"));
    expect(callbackUrl.searchParams.get("state")).toBe(request.state);
    const code = callbackUrl.searchParams.get("code")!;
    const token = await redeemNativeCode(code, verifier);
    expect(token).toBeString();
    expect(await readNativeToken(token!)).toEqual(session);
  });

  test("reads only a well-formed bearer header", () => {
    const with_ = (value: string) => new Request("https://feed.example.test", { headers: { authorization: value } });
    expect(bearer(with_("Bearer abc.def-ghi_jkl"))).toBe("abc.def-ghi_jkl");
    expect(bearer(with_("Basic abc"))).toBeNull();
    expect(bearer(new Request("https://feed.example.test"))).toBeNull();
  });
});
