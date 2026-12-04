import { NextResponse } from "next/server";
import { freshSession } from "@/src/server/session";
import { act, LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** Every action the screens take: forwarded to the workspace's own server as the signed-in person. */
export async function POST(request: Request) {
  // The screens send this header; a form on another site cannot, so a cross-site post is refused.
  if (request.headers.get("x-studio-four-content") !== "1")
    return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as {
    studioId?: unknown;
    actionId?: unknown;
    input?: unknown;
    knownDigest?: unknown;
    as?: unknown;
  } | null;
  if (!body || typeof body.studioId !== "string" || typeof body.actionId !== "string")
    return NextResponse.json({ ok: false, message: "That request was not understood." }, { status: 400 });
  const session = LOCAL ? null : await freshSession();
  const reply = await act(session, body.studioId, body);
  return NextResponse.json(reply.body, { status: reply.status });
}
