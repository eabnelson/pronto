import { NextResponse } from "next/server";
import { findFile } from "@/src/server/files";
import { NATIVE_TOKEN_HEADER } from "@/src/server/native-sign-in";
import { requestSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** What one of a Post's files is: its name and type, for the viewer. The bytes come from `/artifacts/<id>`. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const foundSession = LOCAL ? { session: null } : await requestSession(request);
  const session = foundSession.session;
  if (!LOCAL && !session) return NextResponse.json({ ok: false, message: "Sign in with Zo again." }, { status: 401 });
  const found = await findFile(session, id);
  if (!found) return NextResponse.json({ ok: false, message: "This file is unavailable." }, { status: 404 });
  return NextResponse.json(
    { ...found.details, avatarUrl: null },
    {
      headers: {
        "cache-control": "no-store",
        ...("token" in foundSession && foundSession.token ? { [NATIVE_TOKEN_HEADER]: foundSession.token } : {}),
      },
    },
  );
}
