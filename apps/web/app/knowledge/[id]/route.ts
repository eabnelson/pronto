import { knowledgeBytes } from "@/src/server/knowledge";
import { freshSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * A Knowledge file's bytes, read from Zo as the signed-in person. `?v=<version>`
 * names the version the page was shown, so the browser can keep it;
 * `?download=1` hands the file over instead of showing it.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const session = LOCAL ? null : await freshSession();
  if (!LOCAL && !session) return new Response("Sign in with Zo again.", { status: 401 });
  const asked = new URL(request.url).searchParams;
  try {
    const found = await knowledgeBytes(session, id, {
      workspace: asked.get("workspace"),
      range: request.headers.get("range"),
      download: asked.get("download") === "1",
      versioned: Boolean(asked.get("v")),
    });
    return found ?? new Response("This file is unavailable.", { status: 404 });
  } catch {
    return new Response("Zo didn't answer. Try again.", { status: 502 });
  }
}
