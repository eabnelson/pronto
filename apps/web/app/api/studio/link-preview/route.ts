import { NextResponse } from "next/server";
import { getLinkPreview } from "@/src/server/link-preview";
import { NATIVE_TOKEN_HEADER } from "@/src/server/native-sign-in";
import { requestSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** What a link in a Post shows of its page. Only for someone signed in, and only for a public address. */
export async function POST(request: Request) {
  // A page on another site cannot send JSON here without being let, so a cross-site post is refused.
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return NextResponse.json({ message: "Not allowed." }, { status: 403 });
  const auth = LOCAL ? { session: null, token: undefined } : await requestSession(request);
  if (!LOCAL && !auth.session) return NextResponse.json({ message: "Sign in with Zo." }, { status: 401 });
  const headers: Record<string, string> = auth.token ? { [NATIVE_TOKEN_HEADER]: auth.token } : {};
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  if (typeof body?.url !== "string") return NextResponse.json({ message: "No link." }, { status: 400, headers });
  try {
    return NextResponse.json(await getLinkPreview(body.url), { headers });
  } catch {
    // Not a public address: the link shows as itself.
    return NextResponse.json({ unavailable: true }, { headers });
  }
}
