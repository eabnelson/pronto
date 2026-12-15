import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { bundles } from "./docs-content.generated";

type Site = "client" | "developer";
const snapshot = z.object({
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  timestamp: z.number().int().positive(),
  files: z.record(z.string(), z.string()),
});
type Snapshot = z.infer<typeof snapshot>;
const cache = new Map<Site, { current: Snapshot; refreshAt: number; pending?: Promise<void> }>();

// No credentials, incoming headers, path parameters or cookies leave the gateway.
// A deployment contains its own validated copy for offline use and upstream outages.
export async function documentation(site: Site): Promise<Snapshot> {
  if (!cache.has(site)) {
    const local = JSON.parse(gunzipSync(Buffer.from(bundles[site], "base64")).toString());
    cache.set(site, { current: snapshot.parse(local), refreshAt: 0 });
  }
  const entry = cache.get(site)!;
  if (process.env.VERCEL_ENV === "production" && Date.now() >= entry.refreshAt) {
    entry.pending ??= (async () => {
      try {
        const response = await fetch(
          "https://raw.githubusercontent.com/eabnelson/pronto/published-docs/" + site + ".json",
          {
            redirect: "error",
            signal: AbortSignal.timeout(2500),
          },
        );
        if (!response.ok) throw Error("Missing publication");
        const next = snapshot.parse(await response.json());
        const required =
          site === "client"
            ? ["/docs", "/docs/agents.md", "/docs/workspace.md", "/agent-setup.md"]
            : ["/", "/quickstart", "/reference"];
        const essential = [...required, "/llms.txt", "/llms-full.txt", "/capabilities.json"];
        if (
          !essential.every((path) => next.files[path]) ||
          JSON.parse(next.files["/capabilities.json"]!).revision !== next.revision
        )
          throw Error("Incomplete documentation publication");
        if (next.timestamp >= entry.current.timestamp) entry.current = next;
      } catch {
        console.warn("Documentation refresh deferred. Serving the last verified build.");
      } finally {
        entry.refreshAt = Date.now() + 120_000;
        delete entry.pending;
      }
    })();
    await entry.pending;
  }
  return entry.current;
}

export async function docResponse(site: Site, path: string) {
  const { revision, files } = await documentation(site);
  const body = Object.hasOwn(files, path) ? files[path] : undefined;
  if (!body) return new Response("Page not found", { status: 404 });
  const mime = path.endsWith(".svg")
    ? "image/svg+xml"
    : path.endsWith(".md")
      ? "text/markdown"
      : path.endsWith(".txt")
        ? "text/plain"
        : path.endsWith(".json")
          ? "application/json"
          : "text/html";
  return new Response(body, {
    headers: {
      "content-type": mime + "; charset=utf-8",
      "cache-control": "public, max-age=60, s-maxage=120",
      "x-docs-revision": revision,
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
