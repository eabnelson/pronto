import { NextResponse } from "next/server";
import { freshSession, writeSession } from "@/src/server/session";
import { LOCAL, LOCAL_SESSION, look } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * What the app shell needs to start: who is signed in and which of their
 * workspaces have Zo Feed. With `?refresh=1` it looks again for servers, for a
 * workspace that was set up after sign-in. A workspace without one says whether
 * this person is an owner, who can set it up.
 */
export async function GET(request: Request) {
  if (LOCAL) return NextResponse.json({ signedIn: true, ...LOCAL_SESSION });
  let session = await freshSession();
  if (!session) return NextResponse.json({ signedIn: false });
  if (new URL(request.url).searchParams.has("refresh")) {
    const token = session.accessToken;
    const workspaces = await Promise.all(
      session.workspaces.map(async (workspace) => ({ ...workspace, ...(await look(token, workspace.id)) })),
    );
    session = { ...session, workspaces };
    await writeSession(session);
  }
  return NextResponse.json({
    signedIn: true,
    person: { id: session.person.id, name: session.person.name },
    workspaces: session.workspaces.map(({ id, name, host, installed, owner }) => ({
      id,
      name,
      ready: host !== null,
      installed: installed === true,
      owner: owner === true,
    })),
  });
}
