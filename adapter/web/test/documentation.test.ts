import { expect, test } from "bun:test";
import { workspaceProtocol } from "@zo-feed/contracts/feed";
import { MCP_TOOLS } from "../../server/src/mcp";
import app from "../src/server-app";
import { developerPages } from "../src/pages/developers";

const zo = "https://zo.pronto.ooo";
const client = "https://pronto.ooo";

test("the developer host isolates workspace routes and serves every chapter in both formats", async () => {
  const overview = await (await app.request(client + "/docs")).text();
  const theme = overview.match(/<style>[\s\S]*?<\/style>/)?.[0];
  expect(theme).toBeDefined();
  for (const doc of developerPages) {
    const page = await app.request(zo + doc.href);
    const raw = await app.request(zo + doc.raw);
    expect(page.status).toBe(200);
    expect(raw.headers.get("content-type")).toContain("text/markdown");
    expect(await raw.text()).toStartWith("# ");
    const html = await page.text();
    expect(html).toContain("Building clients on Zo");
    expect(html).toContain(theme!);
    expect(html).toContain(`rel="canonical" href="${zo}${doc.href}"`);
    expect(html).toContain(`href="${doc.href}" class="active" aria-current="page"`);
    expect(html).toContain(`href="${doc.raw}">Raw Markdown`);
    expect(html).toContain(`href="${client}/demo"`);
    if (doc.key === "index" || doc.key === "architecture") expect(html).toContain('src="/zo-cloud.svg"');
  }
  const diagram = await app.request(zo + "/zo-cloud.svg");
  expect(diagram.headers.get("content-type")).toContain("image/svg+xml");
  expect(await diagram.text()).toContain("One Zo Cloud powers multiple clients");
  for (const path of ["/api/session", "/docs", "/agent-setup.md", "/api/auth/start"])
    expect((await app.request(zo + path)).status).toBe(404);
  expect((await app.request(zo + "/api/studio/actions", { method: "POST" })).status).toBe(404);
  expect((await app.request(client + "/framework")).status).toBe(404);
});

test("agent discovery separates shipped tools from developer schemas", async () => {
  const read = async (origin: string) => {
    const manifest = await (await app.request(origin + "/capabilities.json")).json();
    const index = await (await app.request(origin + "/llms.txt")).text();
    for (const page of manifest.pages) {
      expect(index).toContain(page);
      expect(new URL(page).origin).toBe(origin);
      expect((await app.request(page)).status).toBe(200);
    }
    return { manifest, body: await (await app.request(origin + "/llms-full.txt")).text() };
  };
  const how = await read(client);
  const build = await read(zo);
  expect(how.body).not.toContain("bun run create-client");
  expect(build.body).toContain("bun run create-client");
  const landing = await (await app.request(client + "/")).text();
  expect(landing).toContain(`href="${zo}/">Clients</a>`);
  expect(await (await app.request(zo + "/quickstart.md")).text()).toContain("bun run remix my-feed");
  expect(how.manifest.revision).toBe(build.manifest.revision);
  expect(how.manifest.tools).toEqual(JSON.parse(JSON.stringify(MCP_TOOLS)));
  expect(build.manifest.protocol).toEqual(workspaceProtocol);
  expect(build.manifest.operations).toContain("artifact.upload.prepare");
  expect(build.manifest.actions["cloud.post.create"].required).not.toContain("studioId");
  expect(build.manifest.actions["cloud.post.create"].properties.clientId).toBeDefined();
  expect(build.manifest.actions["cloud.local_agent.create_scoped"].required).toEqual(
    expect.arrayContaining(["role", "spaceIds"]),
  );
  expect(how.manifest.tools.some((tool: { name: string }) => tool.name === "feed_agent_create_scoped")).toBe(true);
});
