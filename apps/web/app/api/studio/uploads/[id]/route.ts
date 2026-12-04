import { NextResponse } from "next/server";
import { MAX_UPLOAD_BYTES, storeUpload } from "@/src/server/files";
import { freshSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

const refuse = (status: number, message: string) => NextResponse.json({ ok: false, message }, { status });

/**
 * The bytes of one file on its way into a Post. The workspace's server
 * reserved the upload for the signed-in person; this passes the bytes on to
 * the store, which takes them only from a server.
 */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const workspaceId = new URL(request.url).searchParams.get("studio");
  if (!workspaceId) return refuse(400, "That request was not understood.");
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return refuse(413, "Choose files smaller than 50 MB.");
  const session = LOCAL ? null : await freshSession();
  if (!LOCAL && !session) return refuse(401, "Sign in with Zo again.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return refuse(400, "That file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) return refuse(413, "Choose files smaller than 50 MB.");
  const stored = await storeUpload(session, workspaceId, id, bytes);
  return stored.ok ? new NextResponse(null, { status: 204 }) : refuse(stored.status, stored.message);
}
