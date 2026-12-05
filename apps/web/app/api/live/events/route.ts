import { subscribe, watch } from "@/src/server/live";
import { freshSession } from "@/src/server/session";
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
  const session = LOCAL ? null : await freshSession();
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
      // Changes made elsewhere, by agents or through another copy of this app, are heard by watching each server.
      if (session)
        for (const workspace of session.workspaces)
          if (workspace.host) stops.push(watch(workspace.id, workspace.host, session.idToken));
      const keepalive = setInterval(() => send(": here\n\n"), KEEPALIVE_MS);
      // The stream ends before its sign-in does, so the app reconnects with a fresh one and the watch keeps reading.
      const life = session
        ? Math.max(60_000, Math.min(STREAM_MS, session.tokensExpireAt - Date.now() - 30_000))
        : STREAM_MS;
      const end = setTimeout(() => close(), life);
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
