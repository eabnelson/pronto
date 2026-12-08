import { fileHeaders, findFile } from "@/src/server/files";
import { NATIVE_TOKEN_HEADER } from "@/src/server/native-sign-in";
import { requestSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * A Post's file, for a signed-in person who may see the Post. The workspace's
 * server decides that and says where the bytes are; they pass through here so
 * the page never holds an address into the store. `?download=1` hands the
 * file over instead of showing it, and `?v=preview` serves its display copy.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const foundSession = LOCAL ? { session: null } : await requestSession(request);
  const session = foundSession.session;
  if (!LOCAL && !session) return new Response("Sign in with Zo again.", { status: 401 });
  const asked = new URL(request.url).searchParams;
  // `?v=preview` is the display copy the feed shows: a smaller photo, or a video's still frame.
  const variant = asked.get("v") === "preview" ? "preview" : undefined;
  const found = await findFile(session, id, { range: request.headers.get("range") }, variant);
  if (!found?.content) return new Response("This file is unavailable.", { status: 404 });
  const headers = fileHeaders(found.details, asked.get("download") === "1");
  if ("token" in foundSession && foundSession.token) headers.set(NATIVE_TOKEN_HEADER, foundSession.token);
  // A body the store sent compressed arrives here unpacked, so its stated length would be wrong.
  const packed = found.content.headers.has("content-encoding");
  for (const name of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = found.content.headers.get(name);
    if (value && !(packed && name === "content-length")) headers.set(name, value);
  }
  return new Response(found.content.body, { status: found.content.status === 206 ? 206 : 200, headers });
}
