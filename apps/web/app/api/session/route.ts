import { NextResponse } from "next/server";
import { bearer, NATIVE_TOKEN_HEADER, nativeToken } from "@/src/server/native-sign-in";
import { requestSession, writeSession } from "@/src/server/session";
import { LOCAL, LOCAL_SESSION, look } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * What the app shell needs to start: who is signed in and which of their
 * workspaces have Zo Feed. With `?refresh=1` it looks again for servers, for a
 * workspace that was set up after sign-in. A workspace without one says whether
 * this person is an owner, who can set it up. The Mac and iPhone apps ask with
 * their token; when it changed, the answer carries the new one.
 */
export async function GET(request: Request) {
  if (LOCAL) return NextResponse.json({ signedIn: true, ...LOCAL_SESSION });
  const found = await requestSession(request);
  let session = found.session;
  let token = found.token;
  if (!session) return NextResponse.json({ signedIn: false });
  if (new URL(request.url).searchParams.has("refresh")) {
    const access = session.accessToken;
    const workspaces = await Promise.all(
      session.workspaces.map(async (workspace) => ({ ...workspace, ...(await look(access, workspace.id)) })),
    );
    session = { ...session, workspaces };
    if (bearer(request)) token = await nativeToken(session);
    else await writeSession(session);
  }
  return NextResponse.json(
    {
      signedIn: true,
      person: { id: session.person.id, name: session.person.name },
      workspaces: session.workspaces.map(({ id, name, host, installed, owner }) => ({
        id,
        name,
        ready: host !== null,
        installed: installed === true,
        owner: owner === true,
      })),
    },
    { headers: { "cache-control": "no-store", ...(token ? { [NATIVE_TOKEN_HEADER]: token } : {}) } },
  );
}
