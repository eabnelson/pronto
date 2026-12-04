import { NextResponse } from "next/server";
import { takePendingSignIn, withTokens, writeSession, type Session } from "@/src/server/session";
import { discover } from "@/src/server/workspace";
import { revoke, tokenRequest, ZO_AUTH, zoSession } from "@/src/server/zo";

export const dynamic = "force-dynamic";

/** Zo sends the person back here. Exchanges the code, reads which workspaces they approved, and keeps the sign-in in the cookie. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (problem?: string) => NextResponse.redirect(new URL(problem ? `/?signin=${problem}` : "/", url.origin));
  const pending = await takePendingSignIn();
  const params = url.searchParams;
  if (!pending || params.get("state") !== pending.state) return back("expired");
  if (params.get("iss") !== ZO_AUTH) return back("failed");
  const code = params.get("code");
  if (params.get("error") || !code) return back(params.get("error") === "access_denied" ? "cancelled" : "failed");
  try {
    const tokens = await tokenRequest({
      grant_type: "authorization_code",
      redirect_uri: pending.redirect,
      code,
      code_verifier: pending.verifier,
    });
    const zo = await zoSession(tokens.access_token);
    // The app acts as the person. A sign-in approved "as a service account" is not one Zo Feed can use.
    const mine = zo.workspaces.filter(
      (workspace) => workspace.subject?.type === "user" && workspace.subject.id === zo.approving_subject?.id,
    );
    if (zo.credential_kind !== "sign_in" || mine.length === 0) {
      await revoke(tokens.refresh_token);
      return back("no_workspace");
    }
    const workspaces = await Promise.all(
      mine.map(async (workspace) => ({
        id: workspace.workspace_id,
        name: workspace.name,
        host: await discover(tokens.access_token, workspace.workspace_id),
      })),
    );
    const empty: Session = {
      refreshToken: "",
      accessToken: "",
      idToken: "",
      tokensExpireAt: 0,
      expiresAt: Date.parse(zo.expires_at) || Date.now() + 29 * 86_400_000,
      person: { id: zo.approving_subject?.id ?? "", name: "", email: null },
      workspaces,
    };
    await writeSession(withTokens(empty, tokens));
    return back();
  } catch {
    return back("failed");
  }
}
