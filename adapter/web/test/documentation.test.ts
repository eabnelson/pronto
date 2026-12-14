import { expect, test } from "bun:test";
import { workspaceProtocol } from "@zo-feed/contracts/feed";
import { MCP_TOOLS } from "../../server/src/mcp";
import app from "../src/server-app";
import { developerPages, route } from "../src/pages/developers";

const zo = "https://zo.pronto.ooo";
const client = "https://pronto.ooo";

test("the developer host isolates workspace routes and serves every chapter in both formats", async () => {
  for (const key of Object.keys(developerPages)) {
    const page = await app.request(zo + route(key));
    const raw = await app.request(zo + "/" + key + ".md");
    expect(page.status).toBe(200);
    expect(raw.headers.get("content-type")).toContain("text/markdown");
    expect(await raw.text()).toStartWith("# ");
    expect(await page.text()).toContain("Building clients on Zo");
  }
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
  expect(how.manifest.revision).toBe(build.manifest.revision);
  expect(how.manifest.tools).toEqual(JSON.parse(JSON.stringify(MCP_TOOLS)));
  expect(build.manifest.protocol).toEqual(workspaceProtocol);
  expect(build.manifest.operations).toContain("artifact.upload.prepare");
  expect(build.manifest.actions["cloud.post.create"].required).not.toContain("studioId");
  expect(build.manifest.actions["cloud.post.create"].properties.clientId).toBeDefined();
});
