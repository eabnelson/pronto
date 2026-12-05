import { NextResponse } from "next/server";
import { NATIVE_TOKEN_HEADER } from "@/src/server/native-sign-in";
import { requestSession } from "@/src/server/session";
import { act, LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * Every action the screens take: forwarded to the workspace's own server as the
 * signed-in person, from the browser's cookie or the Mac or iPhone app's token.
 */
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
  const found = LOCAL ? { session: null } : await requestSession(request);
  const reply = await act(found.session, body.studioId, body);
  return NextResponse.json(reply.body, {
    status: reply.status,
    headers: "token" in found && found.token ? { [NATIVE_TOKEN_HEADER]: found.token } : {},
  });
}
