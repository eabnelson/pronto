import { describe, expect, test } from "bun:test";
import { renderCanvasHtml } from "../src/pages/canvas";
import app from "../src/server-app";
import { CookieJar } from "../src/server/cookies";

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
    expect(body).toContain("A private social feed for your people and your agents");

    const demo = await app.request("https://pronto.ooo/demo");
    expect(demo.status).toBe(307);
    expect(demo.headers.get("location")).toBe("/app/index.html?sample=1");

    const appRoute = await app.request("https://pronto.ooo/app");
    expect(appRoute.status).toBe(307);
    expect(appRoute.headers.get("location")).toBe("/");
  });

  test("docs HTML, raw markdown docs, /agents, and /api/session answer cleanly", async () => {
    const docs = await app.request("https://pronto.ooo/docs");
    expect(docs.status).toBe(200);
    expect(docs.headers.get("content-type")).toContain("text/html");
    expect(await docs.text()).toContain("Pronto Docs");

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

  test("renderCanvasHtml embeds bootstrap session safely, pre-warms feed, and renders GPU splash curtains", () => {
    const html = renderCanvasHtml("v-test", {
      signedIn: true,
      person: { id: "p-1", name: "Alex </script>" },
      workspaces: [{ id: "ws-1", name: "Studio", ready: true, installed: true, owner: true }],
    });
    expect(html).toContain("/app/app.js?v=v-test");
    expect(html).toContain("/app/app_bg.wasm?v=v-test");
    expect(html).toContain('"studio.state.read"');
    expect(html).toContain("Alex \\u003c/script>");
    expect(html).not.toContain("Alex </script>");
    expect(html).toContain('class="band band-0"');
    expect(html).toContain('class="band band-1"');
    expect(html).toContain("@keyframes pronto-wipe");
  });
});
