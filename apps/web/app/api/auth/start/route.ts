import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { writePendingSignIn } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";
import { CLIENT_ID, ZO_AUTH, ZO_RESOURCE } from "@/src/server/zo";

export const dynamic = "force-dynamic";

/** Starts a sign-in with Zo: authorization code with PKCE, sent to Zo's approval page. */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  if (LOCAL) return NextResponse.redirect(new URL("/", origin));
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const redirect = `${origin}/api/auth/callback`;
  await writePendingSignIn({ state, verifier, redirect });
  const url = new URL("/zo-system-api/oauth/authorize", ZO_AUTH);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirect,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state,
    resource: ZO_RESOURCE,
    scope: "openid profile email offline_access",
  }).toString();
  return NextResponse.redirect(url);
}
