import { NextResponse } from "next/server";
import { previewKnowledge } from "@/src/server/knowledge";
import { freshSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** What a Knowledge file a Post points at holds, for the person looking: its type, version and first page of text. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const session = LOCAL ? null : await freshSession();
  if (!LOCAL && !session) return NextResponse.json({ ok: false, message: "Sign in with Zo again." }, { status: 401 });
  const workspace = new URL(request.url).searchParams.get("workspace");
  try {
    const found = await previewKnowledge(session, id, workspace);
    if (!found) return NextResponse.json({ ok: false, message: "This file is unavailable." }, { status: 404 });
    return NextResponse.json(found, { headers: { "cache-control": "private, max-age=30" } });
  } catch {
    return NextResponse.json({ ok: false, message: "Zo didn't answer. Try again." }, { status: 502 });
  }
}
