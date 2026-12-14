import { describe, expect, spyOn, test } from "bun:test";
import { renderCanvasHtml } from "../src/pages/canvas";
import { DOCS } from "../src/pages/docs";
import app from "../src/server-app";
import { CookieJar } from "../src/server/cookies";
import { fileHeaders } from "../src/server/files";

describe("Hono web host routes", () => {
  test("CookieJar parses incoming cookies and appends multiple Set-Cookie headers", () => {
    const req = new Request("https://pronto.ooo/", { headers: { cookie: "a=hello%20world; b=2" } });
    const jar = new CookieJar(req);
    expect(jar.get("a")).toBe("hello world");
    expect(jar.get("b")).toBe("2");
    jar.set("c", "one", { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    jar.delete("b", { httpOnly: true, path: "/" });
    const res = jar.apply(new Response("ok"));
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.length).toBe(2);
    expect(setCookies.some((c) => c.startsWith("c=one;") && c.includes("HttpOnly"))).toBe(true);
    expect(setCookies.some((c) => c.startsWith("b=;") && c.includes("Max-Age=0"))).toBe(true);
  });

  test("signed-out root renders landing HTML, /demo redirects to Rust sample, /app redirects to /", async () => {
    const root = await app.request("https://pronto.ooo/");
    expect(root.status).toBe(200);
    const body = await root.text();
    expect(body).toContain('data-slot="landing"');
    expect(body).toContain('property="og:image" content="https://pronto.ooo/og.png"');
    expect(body).toContain('property="og:video" content="https://pronto.ooo/og.mp4"');
    expect(body).toContain('property="og:video:type" content="video/mp4"');
    expect(body).toContain('name="twitter:card" content="summary_large_image"');

    const demo = await app.request("https://pronto.ooo/demo");
    expect(demo.status).toBe(307);
    expect(demo.headers.get("location")).toBe("/app/index.html?sample=1");

    const appRoute = await app.request("https://pronto.ooo/app");
    expect(appRoute.status).toBe(307);
    expect(appRoute.headers.get("location")).toBe("/");
  });

  test("docs HTML, raw markdown docs, /agents, and /api/session answer cleanly", async () => {
    for (const { href } of Object.values(DOCS)) {
      const docs = await app.request(`https://pronto.ooo${href}`);
      expect(docs.status).toBe(200);
      expect(docs.headers.get("content-type")).toContain("text/html");
      const html = await docs.text();
      expect(html).toContain("Pronto Docs");
      for (const [, id] of html.matchAll(/href="#([^"]+)"/gu)) {
        expect(html.includes(` id="${id}"`), `${href}#${id}`).toBe(true);
      }
    }

    const raw = await app.request("https://pronto.ooo/docs.md");
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toContain("text/markdown");

    const agents = await app.request("https://pronto.ooo/agents");
    expect(agents.status).toBe(200);
    expect(await agents.text()).toContain("Connected Agents");

    const session = await app.request("https://pronto.ooo/api/session");
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({ signedIn: false });
  });

  test("canvas loads versioned assets and escapes inline session data", () => {
    const html = renderCanvasHtml("v-test", {
      signedIn: true,
      person: { id: "p-1", name: "Alex </script>" },
      workspaces: [{ id: "ws-1", name: "Studio", ready: true, installed: true, owner: true }],
    });
    expect(html).toContain("/app/app.js?v=v-test");
    expect(html).toContain("/app/app_bg.wasm?v=v-test");
    expect(html).toContain("Alex \\u003c/script>");
    expect(html).not.toContain("Alex </script>");
  });

  test("Mac downloads switch when the disk image goes public and preserve the older signed appcast", async () => {
    const check = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { headers: { "content-disposition": "attachment; filename=Pronto.dmg" } }));
    try {
      const before = await app.request("/download");
      expect(before.headers.get("location")).toBe("https://downloads.pronto.ooo/mac/Pronto.dmg");
      const after = await app.request("/download");
      expect(after.status).toBe(307);
      const latest = "https://github.com/eabnelson/pronto/releases/latest/download/Pronto.dmg";
      expect(after.headers.get("location")).toBe(latest);
      expect(check.mock.calls[1]?.[0]).toBe(latest);
      expect(check.mock.calls[1]?.[1]?.method).toBe("HEAD");
      const feed = await app.request("/download/appcast.xml");
      expect(feed.headers.get("location")).toBe("https://downloads.pronto.ooo/mac/appcast.xml");
    } finally {
      check.mockRestore();
    }
  });

  test("fileHeaders lets inline video/image play without scripts while forcing sandbox on downloads", () => {
    const video = fileHeaders(
      { id: "v1", name: "reel.mp4", kind: "uploaded_file", mimeType: "video/mp4", size: 100, versionId: null },
      false,
    );
    expect(video.get("content-type")).toBe("video/mp4");
    expect(video.get("content-disposition")).toContain("inline");
    expect(video.get("content-security-policy")).toContain("media-src 'self'");
    expect(video.get("content-security-policy")).not.toContain("sandbox");

    const dl = fileHeaders(
      { id: "v1", name: "reel.mp4", kind: "uploaded_file", mimeType: "video/mp4", size: 100, versionId: null },
      true,
    );
    expect(dl.get("content-type")).toBe("application/octet-stream");
    expect(dl.get("content-disposition")).toContain("attachment");
    expect(dl.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });
});
