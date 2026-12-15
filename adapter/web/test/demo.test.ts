import { expect, test } from "bun:test";
import { renderLandingHtml } from "../src/pages/landing";
import { renderSetupHtml } from "../src/pages/setup";

function runScript(html: string, scope: Record<string, unknown>) {
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
  new Function(...Object.keys(scope), script)(...Object.values(scope));
}

test("only the embedded sample enables the tour, and only a confirmed reset remounts it", () => {
  const events = new EventTarget();
  const location = new URL("https://app.example.test");
  const calls: string[] = [];
  const loads: string[] = [];
  const dataset = { theme: "", full: "" };
  const nodes = new Map<string, EventTarget>();
  let confirmed = false;
  const get = (key: string) => {
    if (!nodes.has(key))
      nodes.set(
        key,
        Object.assign(new EventTarget(), {
          disabled: true,
          setAttribute() {},
          focus() {},
          parentElement: { scrollIntoView() {} },
          selectedOptions: [{ dataset: { hint: "Sample hint" } }],
        }),
      );
    return nodes.get(key)!;
  };
  const frame = get("demo-frame");
  const source = { __sampleAction: (id: string) => calls.push(id) };
  Object.defineProperties(frame, {
    src: { get: () => loads.at(-1), set: (url: string) => loads.push(url) },
    contentWindow: { value: source },
  });
  runScript(renderLandingHtml(), {
    document: {
      documentElement: { dataset },
      getElementById: (id: string) => (id.endsWith("-avatars") ? null : get(id)),
    },
    location,
    window: events,
    matchMedia: () => ({ matches: false }),
    history: {
      pushState(_: unknown, __: string, path: string) {
        location.pathname = path;
      },
    },
    confirm: () => confirmed,
    setTimeout() {},
    clearTimeout() {},
  });
  const ready = (origin: string, from: object) =>
    events.dispatchEvent(Object.assign(new Event("message"), { data: "sample-ready", origin, source: from }));
  ready("https://other.example.test", source);
  ready(location.origin, {});
  expect(calls).toEqual([]);
  ready(location.origin, source);
  const click = (id: string) => get(id).dispatchEvent(new Event("click"));
  click("demo-start");
  click("theme-btn");
  click("demo-size");
  expect(dataset.full).toBe("true");
  expect(calls).toEqual(["dark", "groceries", "light"]);
  click("demo-reset");
  expect(loads).toEqual(["/app/index.html?sample=1&theme=dark"]);
  confirmed = true;
  click("demo-reset");
  expect(loads[1]).toBe("/app/index.html?sample=1&theme=light");
});

test("only an eligible owner sees setup, and members can discover newly connected Clouds", async () => {
  const urls: string[] = [];
  const refresh = new EventTarget();
  const root = { innerHTML: "", querySelectorAll: () => [] };
  const requests: string[] = [];
  runScript(renderSetupHtml(), {
    document: { getElementById: (id: string) => (id === "root" ? root : id === "refresh" ? refresh : null) },
    location: { search: "", replace: (url: string) => urls.push(url) },
    localStorage: { getItem: () => "saved" },
    fetch: async (url: string) => {
      requests.push(url);
      return Response.json({
        signedIn: true,
        workspaces: [
          { id: "member", name: "Team", owner: false, ready: url.includes("refresh=1") },
          { id: "owner", name: "<Studio>", owner: true, ready: false },
        ],
      });
    },
  });
  await Bun.sleep(0);
  expect(root.innerHTML).toContain("Ask an owner");
  expect(root.innerHTML).not.toContain("data-setup='member'");
  expect(root.innerHTML).toContain("data-setup='owner'>Resume");
  expect(root.innerHTML).toContain("&lt;Studio&gt;");
  refresh.dispatchEvent(new Event("click"));
  await Bun.sleep(0);
  expect(requests).toEqual(["/api/session", "/api/session?refresh=1"]);
  expect(urls).toEqual(["/?cloud=member"]);
});

test("a ready Cloud opens immediately while update checks are pending", async () => {
  const open = Object.assign(new EventTarget(), { getAttribute: () => "studio" });
  const root = {
    innerHTML: "",
    querySelectorAll: (query: string) => (query === "[data-open]" ? [open] : []),
  };
  const urls: string[] = [];
  const health = Promise.withResolvers<Response>();
  runScript(renderSetupHtml(), {
    document: { getElementById: (id: string) => (id === "root" ? root : null) },
    location: { search: "?manage=1", replace: (url: string) => urls.push(url) },
    fetch: async (url: string) =>
      url === "/api/session"
        ? Response.json({ signedIn: true, workspaces: [{ id: "studio", name: "Studio", ready: true }] })
        : health.promise,
  });
  await Bun.sleep(0);
  expect(root.innerHTML).toContain("data-open='studio'");
  expect(root.innerHTML).not.toContain("data-setup='studio'");
  open.dispatchEvent(new Event("click"));
  expect(urls).toEqual(["/?cloud=studio"]);
  health.resolve(Response.json({ reachable: true, update: true }));
  await Bun.sleep(0);
  expect(root.innerHTML).toContain("data-setup='studio'>Update");
});
