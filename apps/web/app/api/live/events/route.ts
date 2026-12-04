import { subscribe } from "@/src/server/live";
import { readSession } from "@/src/server/session";
import { LOCAL, LOCAL_SESSION } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** A stream is closed after this long, and the app opens another, so a sign-in that has ended stops hearing. */
const STREAM_MS = 10 * 60_000;
const KEEPALIVE_MS = 25_000;

/**
 * Hints, as server-sent events, that something changed in one of the
 * signed-in person's workspaces. The app then reads again through its usual
 * actions; a hint carries nothing else.
 */
export async function GET(request: Request) {
  const session = LOCAL ? null : await readSession();
  if (!LOCAL && !session) return new Response("Sign in with Zo again.", { status: 401 });
  const workspaces = LOCAL
    ? LOCAL_SESSION.workspaces.map((workspace) => workspace.id)
    : session!.workspaces.filter((workspace) => workspace.host).map((workspace) => workspace.id);
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      const stops = workspaces.map((id) => subscribe(id, (hint) => send(`data: ${JSON.stringify(hint)}\n\n`)));
      const keepalive = setInterval(() => send(": here\n\n"), KEEPALIVE_MS);
      const end = setTimeout(() => close(), STREAM_MS);
      close = () => {
        if (!open) return;
        open = false;
        clearInterval(keepalive);
        clearTimeout(end);
        for (const stop of stops) stop();
        try {
          controller.close();
        } catch {
          // Already closed by the browser.
        }
      };
      request.signal.addEventListener("abort", close);
      send("retry: 3000\n: connected\n\n");
    },
    cancel() {
      close();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
