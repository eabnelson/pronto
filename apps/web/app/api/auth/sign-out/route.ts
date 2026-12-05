import { NextResponse } from "next/server";
import { bearer, readNativeToken } from "@/src/server/native-sign-in";
import { clearSession, readSession } from "@/src/server/session";
import { revoke } from "@/src/server/zo";

export const dynamic = "force-dynamic";

/**
 * Ends the Zo sign-in itself, not only this browser's copy of it. The Mac or
 * iPhone app signs out with its token, which ends only the app's sign-in.
 */
export async function POST(request: Request) {
  const token = bearer(request);
  if (token) {
    const session = await readNativeToken(token);
    if (session?.refreshToken) await revoke(session.refreshToken);
    return NextResponse.json({ success: true });
  }
  const session = await readSession();
  if (session) await revoke(session.refreshToken);
  await clearSession();
  return NextResponse.json({ success: true });
}
