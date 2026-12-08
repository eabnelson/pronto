import { NextResponse } from "next/server";
import { NATIVE_TOKEN_HEADER } from "@/src/server/native-sign-in";
import { requestSession, writeSession } from "@/src/server/session";
import { resetSetup, setupStep, updateReady } from "@/src/server/setup";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Sets up Zo Feed in one of the signed-in person's workspaces, a step at a
 * time. The setup screen (or signed-in CLI/Mac app) calls this until it answers `ready`.
 * Every Zo call is made as that person, so only a workspace owner gets anywhere.
 */
export async function POST(request: Request) {
  // The screens send this header; a form on another site cannot, so a cross-site post is refused.
  if (request.headers.get("x-studio-four-content") !== "1")
    return NextResponse.json({ state: "failed", message: "Not allowed." }, { status: 403 });
  if (LOCAL)
    return NextResponse.json({ state: "failed", message: "The sample workspace needs no setup." }, { status: 404 });
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: unknown;
    cursor?: unknown;
    reset?: unknown;
  } | null;
  const found = await requestSession(request);
  const session = found.session;
  const headers: Record<string, string> = found.token ? { [NATIVE_TOKEN_HEADER]: found.token } : {};
  if (!session) return NextResponse.json({ state: "failed", message: "Sign in again." }, { status: 401 });
  const workspace = session.workspaces.find((candidate) => candidate.id === body?.workspaceId);
  if (!workspace)
    return NextResponse.json(
      { state: "failed", message: "That workspace is not part of this sign-in." },
      { status: 404, headers },
    );
  const hasCookie = !request.headers.get("authorization");
  if (body?.reset === true) {
    const answer = await resetSetup(session, workspace.id);
    if (answer.state === "reset" && hasCookie)
      await writeSession({
        ...session,
        workspaces: session.workspaces.map((candidate) =>
          candidate.id === workspace.id ? { ...candidate, host: null, installed: false, owner: true } : candidate,
        ),
      });
    return NextResponse.json(answer, { headers });
  }
  const answer = await setupStep(session, workspace.id, body?.cursor);
  if (answer.state === "ready" && hasCookie)
    await writeSession({
      ...session,
      workspaces: session.workspaces.map((candidate) =>
        candidate.id === workspace.id ? { ...candidate, host: answer.host, installed: true, owner: false } : candidate,
      ),
    });
  return NextResponse.json(answer.state === "ready" ? { state: "ready" } : answer, { headers });
}

/** `?workspace=`: whether the signed-in owner can update that workspace's server to this app's newer one. */
export async function GET(request: Request) {
  if (LOCAL) return NextResponse.json({ update: false });
  const found = await requestSession(request);
  const session = found.session;
  const headers: Record<string, string> = found.token ? { [NATIVE_TOKEN_HEADER]: found.token } : {};
  const id = new URL(request.url).searchParams.get("workspace");
  const workspace = session?.workspaces.find((candidate) => candidate.id === id);
  if (!session || !workspace?.host) return NextResponse.json({ update: false }, { headers });
  return NextResponse.json({ update: await updateReady(session, workspace.id, workspace.host) }, { headers });
}
