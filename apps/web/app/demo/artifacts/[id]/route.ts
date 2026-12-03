import { demoFixtures } from "@/src/components/studio/demo/fixtures";

/** Sample downloads contain authored demo content, never stored Studio data. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const item = demoFixtures().artifacts.get((await params).id);
  if (!item) return new Response("File unavailable", { status: 404 });
  const content = item.content.content;
  if (item.attachment.kind === "app" && content && typeof content === "object") {
    const app = content as { html: string; css: string; javascript: string };
    return new Response(
      `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>${app.css}</style></head><body>${app.html}<script>${app.javascript}</script></body></html>`,
      {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
        },
      },
    );
  }
  return new Response(
    typeof content === "string"
      ? content
      : typeof item.content.extractedText === "string"
        ? item.content.extractedText
        : "Preview unavailable.",
    { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } },
  );
}
