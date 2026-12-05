import { NextResponse } from "next/server";
import { redeemNativeCode } from "@/src/server/native-sign-in";

export const dynamic = "force-dynamic";

/** The Mac or iPhone app trades the code its listener received, and its PKCE verifier, for its token. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { code?: unknown; verifier?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  const verifier = typeof body?.verifier === "string" ? body.verifier : "";
  const token = code && /^[A-Za-z0-9_-]{43,128}$/u.test(verifier) ? await redeemNativeCode(code, verifier) : null;
  if (!token) return NextResponse.json({ ok: false, message: "Sign in again from the app." }, { status: 400 });
  return NextResponse.json({ ok: true, token }, { headers: { "cache-control": "no-store" } });
}
