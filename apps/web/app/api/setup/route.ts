import { NextResponse } from "next/server";
import { freshSession, writeSession } from "@/src/server/session";
import { setupStep, updateReady } from "@/src/server/setup";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Sets up Zo Feed in one of the signed-in person's workspaces, a step at a
 * time. The setup screen calls this until it answers `ready`. Every Zo call
 * is made as that person, so only a workspace owner gets anywhere.
 */
export async function POST(request: Request) {
  // The screens send this header; a form on another site cannot, so a cross-site post is refused.
  if (request.headers.get("x-studio-four-content") !== "1")
    return NextResponse.json({ state: "failed", message: "Not allowed." }, { status: 403 });
  if (LOCAL)
    return NextResponse.json({ state: "failed", message: "The sample workspace needs no setup." }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { workspaceId?: unknown; cursor?: unknown } | null;
  const session = await freshSession();
  if (!session) return NextResponse.json({ state: "failed", message: "Sign in again." }, { status: 401 });
  const workspace = session.workspaces.find((candidate) => candidate.id === body?.workspaceId);
  if (!workspace)
    return NextResponse.json(
      { state: "failed", message: "That workspace is not part of this sign-in." },
      { status: 404 },
    );
  const answer = await setupStep(session, workspace.id, body?.cursor);
  if (answer.state === "ready")
    await writeSession({
      ...session,
      workspaces: session.workspaces.map((candidate) =>
        candidate.id === workspace.id ? { ...candidate, host: answer.host, installed: true, owner: false } : candidate,
      ),
    });
  return NextResponse.json(answer.state === "ready" ? { state: "ready" } : answer);
}

/** `?workspace=`: whether the signed-in owner can update that workspace's server to this app's newer one. */
export async function GET(request: Request) {
  if (LOCAL) return NextResponse.json({ update: false });
  const session = await freshSession();
  const id = new URL(request.url).searchParams.get("workspace");
  const workspace = session?.workspaces.find((candidate) => candidate.id === id);
  if (!session || !workspace?.host) return NextResponse.json({ update: false });
  return NextResponse.json({ update: await updateReady(session, workspace.id, workspace.host) });
}
