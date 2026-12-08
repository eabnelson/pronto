import { NextResponse } from "next/server";
import {
  copyCodeResponse,
  copyFailureResponse,
  iosCallbackResponse,
  iosFailureResponse,
  loopbackFailure,
  loopbackRedirect,
} from "@/src/server/native-sign-in";
import { takePendingSignIn, withTokens, writeSession, type Session } from "@/src/server/session";
import { look } from "@/src/server/workspace";
import { revoke, tokenRequest, ZO_AUTH, zoSession } from "@/src/server/zo";

export const dynamic = "force-dynamic";

/** Zo sends the person back here, from a sign-in on the web or one the Mac or iPhone app started. Exchanges the code, reads which workspaces they approved, and keeps the sign-in in the cookie. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const pending = await takePendingSignIn();
  const native = pending?.native;
  const returnPath = pending?.next && pending.next.startsWith("/") && !pending.next.startsWith("//") ? pending.next : "/";
  const back = (problem?: string) => {
    if (native?.mode === "copy") return copyFailureResponse(problem ?? "failed");
    if (native?.mode === "ios") return iosFailureResponse(native, problem ?? "failed");
    return NextResponse.redirect(
      native && problem
        ? loopbackFailure(native, problem)
        : new URL(problem ? `${returnPath}?signin=${problem}` : returnPath, url.origin),
    );
  };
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
        ...(await look(tokens.access_token, workspace.workspace_id)),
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
    const session = withTokens(empty, tokens);
    // The Mac or iPhone app asked: its own sign-in goes to it, and this browser's stays as it was.
    if (native) {
      if (native.mode === "copy") return copyCodeResponse(native, session);
      if (native.mode === "ios") return iosCallbackResponse(native, session);
      return NextResponse.redirect(await loopbackRedirect(native, session));
    }
    await writeSession(session);
    return back();
  } catch {
    return back("failed");
  }
}
