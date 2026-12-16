import { expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import app from "../src/server-app";
import { macUpdateXml } from "../src/server/mac-updates";
import { PROJECT_URL, prontoMacAppcastBuild } from "../src/shared/pronto-mac-release";

function publication(tag = "v0.1.2345") {
  const author = { login: "github-actions[bot]" };
  const hash = "a".repeat(64);
  const asset = (name: string, size: number, digest: string) => ({
    name,
    size,
    digest: "sha256:" + digest,
    state: "uploaded",
    uploader: author,
    browser_download_url: `${PROJECT_URL}/releases/download/${tag}/${name}`,
  });
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    author,
    assets: [
      asset("Pronto.dmg", 45000000, hash),
      asset(
        "Pronto.dmg.sha256",
        77,
        createHash("sha256")
          .update(hash + "  Pronto.dmg\n")
          .digest("hex"),
      ),
    ],
  };
}

test("the Mac feed tracks stable releases and pins the offered installer to its tag", async () => {
  const fetchRelease = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(publication()))
    .mockResolvedValueOnce(Response.json(publication("v0.1.2346")))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ ...publication(), assets: [] }));
  try {
    const feed = await app.request("/download/mac.xml");
    expect(feed.status).toBe(200);
    expect(feed.headers.get("content-type")).toContain("application/rss+xml");
    expect(feed.headers.get("cache-control")).toContain("s-maxage=300");
    const xml = await feed.text();
    expect(prontoMacAppcastBuild(xml)).toBe(234501);
    expect(xml).toContain("<sparkle:shortVersionString>0.1.2345</sparkle:shortVersionString>");
    expect(xml).toContain(`<enclosure url="${PROJECT_URL}/releases/download/v0.1.2345/Pronto.dmg" length="45000000"`);
    expect(fetchRelease.mock.calls[0]?.[0]).toBe("https://api.github.com/repos/eabnelson/pronto/releases/latest");
    expect(prontoMacAppcastBuild(await (await app.request("/download/mac.xml")).text())).toBe(234601);
    for (let i = 0; i < 2; i++) {
      const failed = await app.request("/download/mac.xml");
      expect(failed.status).toBe(503);
      expect(failed.headers.get("cache-control")).toBe("no-store");
      expect(failed.headers.has("location")).toBe(false);
    }
  } finally {
    fetchRelease.mockRestore();
  }
});

test("the Mac feed excludes unrelated builds, incomplete uploads and mismatched assets", () => {
  const valid = publication();
  const [dmg, checksum] = valid.assets;
  for (const invalid of [
    publication("v0.1.2004"),
    publication("v0.1.2345-build.2"),
    publication("v0.1.2345</item>"),
    { ...valid, prerelease: true },
    { ...valid, draft: true },
    { ...valid, author: { login: "example" } },
    { ...valid, assets: [dmg] },
    { ...valid, assets: [checksum] },
    { ...valid, assets: [{ ...dmg, state: "starter" }, checksum] },
    { ...valid, assets: [{ ...dmg, uploader: { login: "example" } }, checksum] },
    { ...valid, assets: [{ ...dmg, browser_download_url: "https://example.test/Pronto.dmg" }, checksum] },
    { ...valid, assets: [{ ...dmg, digest: "sha256:" + "b".repeat(64) }, checksum] },
  ])
    expect(() => macUpdateXml(invalid)).toThrow();
});
