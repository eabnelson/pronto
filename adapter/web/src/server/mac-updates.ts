import { createHash } from "node:crypto";
import { z } from "zod";
import { PROJECT_URL } from "../shared/pronto-mac-release";

const publisher = z.object({ login: z.literal("github-actions[bot]") });
const release = z.object({
  tag_name: z.string().regex(/^v0\.1\.[1-9]\d{0,7}$/u),
  draft: z.literal(false),
  prerelease: z.literal(false),
  author: publisher,
  assets: z.array(
    z.object({
      name: z.string(),
      state: z.literal("uploaded"),
      uploader: publisher,
      size: z.number().int().positive(),
      digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
      browser_download_url: z.string(),
    }),
  ),
});

// Match mac-release.yml. Never use a moving /latest URL for an offered update.
// This XML is for the Rust client only, separate from the signed Sparkle feed.
export function macUpdateXml(data: unknown): string {
  const { tag_name: tag, assets } = release.parse(data);
  const patch = tag.slice("v0.1.".length);
  const url = `${PROJECT_URL}/releases/download/${tag}/Pronto.dmg`;
  const dmg = assets.find((a) => a.name === "Pronto.dmg" && a.browser_download_url === url);
  const checksum = assets.find((a) => a.name === "Pronto.dmg.sha256" && a.browser_download_url === url + ".sha256");
  if (Number(patch) < 2006 || !dmg || !checksum) throw Error("Missing stable Mac release");

  // GitHub hashes both uploaded files. Reconstruct the exact shasum -a 256
  // output and check its digest without downloading the installer on every poll.
  const line = dmg.digest.slice("sha256:".length) + "  Pronto.dmg\n";
  if (checksum.digest !== "sha256:" + createHash("sha256").update(line).digest("hex"))
    throw Error("Mac release checksum mismatch");

  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Pronto for Mac</title>
    <link>https://pronto.ooo/download</link>
    <description>Stable releases of Pronto for Mac</description>
    <item>
      <title>Pronto ${tag.slice(1)}</title>
      <sparkle:version>${patch}01</sparkle:version>
      <sparkle:shortVersionString>${tag.slice(1)}</sparkle:shortVersionString>
      <enclosure url="${url}" length="${dmg.size}" type="application/octet-stream"/>
    </item>
  </channel>
</rss>
`;
}

export async function macUpdateFeed(): Promise<Response> {
  try {
    const response = await fetch("https://api.github.com/repos/eabnelson/pronto/releases/latest", {
      headers: { "User-Agent": "Mac-Release-Feed", Accept: "application/vnd.github+json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error("Release unavailable");
    return new Response(macUpdateXml(await response.json()), {
      headers: {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    // A partial upload or upstream failure must never redirect to another app.
    return new Response("Mac update feed temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "60" },
    });
  }
}
