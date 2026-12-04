import { NextResponse } from "next/server";
import { freshSession, writeSession } from "@/src/server/session";
import { discover, LOCAL, LOCAL_SESSION } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * What the app shell needs to start: who is signed in and which of their
 * workspaces have Zo Feed. With `?refresh=1` it looks again for servers, for a
 * workspace that was set up after sign-in.
 */
export async function GET(request: Request) {
  if (LOCAL) return NextResponse.json({ signedIn: true, ...LOCAL_SESSION });
  let session = await freshSession();
  if (!session) return NextResponse.json({ signedIn: false });
  if (new URL(request.url).searchParams.has("refresh")) {
    const token = session.accessToken;
    const workspaces = await Promise.all(
      session.workspaces.map(async (workspace) => ({ ...workspace, host: await discover(token, workspace.id) })),
    );
    session = { ...session, workspaces };
    await writeSession(session);
  }
  return NextResponse.json({
    signedIn: true,
    person: { id: session.person.id, name: session.person.name },
    workspaces: session.workspaces.map(({ id, name, host }) => ({ id, name, ready: host !== null })),
  });
}
