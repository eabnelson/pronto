import { NextResponse } from "next/server";
import { beginSignIn, elsewhere } from "@/src/server/sign-in";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** Starts a sign-in with Zo: authorization code with PKCE, sent to Zo's approval page. */
export async function GET(request: Request) {
  const here = new URL(request.url);
  if (LOCAL) return NextResponse.redirect(new URL("/", here.origin));
  return elsewhere(here) ?? beginSignIn(here);
}
