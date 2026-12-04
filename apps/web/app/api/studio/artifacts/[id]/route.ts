import { NextResponse } from "next/server";
import { findFile } from "@/src/server/files";
import { freshSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** What one of a Post's files is: its name and type, for the viewer. The bytes come from `/artifacts/<id>`. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const session = LOCAL ? null : await freshSession();
  if (!LOCAL && !session) return NextResponse.json({ ok: false, message: "Sign in with Zo again." }, { status: 401 });
  const found = await findFile(session, id);
  if (!found) return NextResponse.json({ ok: false, message: "This file is unavailable." }, { status: 404 });
  return NextResponse.json({ ...found.details, avatarUrl: null }, { headers: { "cache-control": "no-store" } });
}
