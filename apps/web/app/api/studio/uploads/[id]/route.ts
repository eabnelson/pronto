import { NextResponse } from "next/server";
import { MAX_UPLOAD_BYTES, storeUpload, storeUploadPiece } from "@/src/server/files";
import { NATIVE_TOKEN_HEADER } from "@/src/server/native-sign-in";
import { requestSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

const refuse = (status: number, message: string) => NextResponse.json({ ok: false, message }, { status });

/**
 * The bytes of one file on its way into a Post. The workspace's server
 * reserved the upload for the signed-in person; this passes the bytes on to
 * the store, which takes them only from a server. A file too big for one
 * request comes in pieces, each with `x-upload-range: first-last/total`.
 */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const workspaceId = new URL(request.url).searchParams.get("studio");
  if (!workspaceId) return refuse(400, "That request was not understood.");
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return refuse(413, "Choose files smaller than 50 MB.");
  const foundSession = LOCAL ? { session: null } : await requestSession(request);
  const session = foundSession.session;
  if (!LOCAL && !session) return refuse(401, "Sign in with Zo again.");
  const tokenHeaders =
    "token" in foundSession && foundSession.token ? { [NATIVE_TOKEN_HEADER]: foundSession.token } : {};
  const range = request.headers.get("x-upload-range");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return refuse(400, "That file is empty.");
  if (range !== null) {
    const match = /^(\d{1,9})-(\d{1,9})\/(\d{1,9})$/.exec(range);
    const [first, last, total] = match ? match.slice(1).map(Number) : [NaN, NaN, NaN];
    const block = 256 * 1024;
    if (
      !match ||
      total! > MAX_UPLOAD_BYTES ||
      last! - first! + 1 !== bytes.length ||
      last! >= total! ||
      first! % block !== 0 ||
      (last! + 1 !== total! && bytes.length % block !== 0)
    )
      return refuse(400, "That request was not understood.");
    const stored = await storeUploadPiece(session, workspaceId, id, bytes, {
      first: first!,
      last: last!,
      total: total!,
    });
    return stored.ok ? new NextResponse(null, { status: 204, headers: tokenHeaders }) : refuse(stored.status, stored.message);
  }
  if (bytes.length > MAX_UPLOAD_BYTES) return refuse(413, "Choose files smaller than 50 MB.");
  const stored = await storeUpload(session, workspaceId, id, bytes);
  return stored.ok ? new NextResponse(null, { status: 204, headers: tokenHeaders }) : refuse(stored.status, stored.message);
}
