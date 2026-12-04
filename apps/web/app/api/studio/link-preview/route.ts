import { NextResponse } from "next/server";
import { getLinkPreview } from "@/src/server/link-preview";
import { readSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** What a link in a Post shows of its page. Only for someone signed in, and only for a public address. */
export async function POST(request: Request) {
  // A page on another site cannot send JSON here without being let, so a cross-site post is refused.
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return NextResponse.json({ message: "Not allowed." }, { status: 403 });
  if (!LOCAL && !(await readSession())) return NextResponse.json({ message: "Sign in with Zo." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  if (typeof body?.url !== "string") return NextResponse.json({ message: "No link." }, { status: 400 });
  try {
    return NextResponse.json(await getLinkPreview(body.url));
  } catch {
    // Not a public address: the link shows as itself.
    return NextResponse.json({ unavailable: true });
  }
}
