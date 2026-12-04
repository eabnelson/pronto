import { fileHeaders, findFile } from "@/src/server/files";
import { freshSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * A Post's file, for a signed-in person who may see the Post. The workspace's
 * server decides that and says where the bytes are; they pass through here so
 * the page never holds an address into the store. `?download=1` hands the
 * file over instead of showing it.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const session = LOCAL ? null : await freshSession();
  if (!LOCAL && !session) return new Response("Sign in with Zo again.", { status: 401 });
  const found = await findFile(session, id, { range: request.headers.get("range") });
  if (!found?.content) return new Response("This file is unavailable.", { status: 404 });
  const headers = fileHeaders(found.details, new URL(request.url).searchParams.get("download") === "1");
  // A body the store sent compressed arrives here unpacked, so its stated length would be wrong.
  const packed = found.content.headers.has("content-encoding");
  for (const name of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = found.content.headers.get(name);
    if (value && !(packed && name === "content-length")) headers.set(name, value);
  }
  return new Response(found.content.body, { status: found.content.status === 206 ? 206 : 200, headers });
}
