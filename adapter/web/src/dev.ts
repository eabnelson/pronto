/**
 * Local Bun server (`bun run dev` / `bun run start`).
 * Serves `public/` static assets with the same rewrite/cache rules as Vercel,
 * and hands all dynamic & API routes to the Hono app.
 */
import { statSync } from "node:fs";
import path from "node:path";
import app from "./server-app";

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_DIR = path.join(process.cwd(), "public");

const IMMUTABLE_RE = /^\/(?:app\/Inter-[A-Za-z]+\.ttf|Inter-[A-Za-z]+\.ttf)$/u;
const ROOT_FONT_RE = /^\/(Inter-(?:Regular|Medium|SemiBold)\.ttf)$/u;

function staticFileResponse(pathname: string, searchParams: URLSearchParams): Response | null {
  if (pathname === "/app/index.html" && !searchParams.has("sample")) {
    return Response.redirect("/", 307);
  }
  const fontMatch = ROOT_FONT_RE.exec(pathname);
  const rel = fontMatch ? `/app/${fontMatch[1]}` : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) return null;
  let stat;
  try {
    stat = statSync(resolved);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const file = Bun.file(resolved);
  const headers = new Headers();
  if (file.type) headers.set("content-type", file.type);
  if (IMMUTABLE_RE.test(pathname)) {
    headers.set("cache-control", "public, max-age=31536000, immutable");
  } else if (rel.startsWith("/app/")) {
    headers.set("cache-control", "no-cache");
  }
  return new Response(file, { headers });
}

const server = Bun.serve({
  port: PORT,
  // Live streams send a keepalive every 25 seconds.
  idleTimeout: 60,
  fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" || request.method === "HEAD") {
      const staticRes = staticFileResponse(url.pathname, url.searchParams);
      if (staticRes) return staticRes;
    }
    return app.fetch(request);
  },
});

console.log(`Pronto Hono server listening on http://127.0.0.1:${server.port}`);
