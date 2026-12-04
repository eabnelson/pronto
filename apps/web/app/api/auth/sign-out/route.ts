import { NextResponse } from "next/server";
import { clearSession, readSession } from "@/src/server/session";
import { revoke } from "@/src/server/zo";

export const dynamic = "force-dynamic";

/** Ends the Zo sign-in itself, not only this browser's copy of it. */
export async function POST() {
  const session = await readSession();
  if (session) await revoke(session.refreshToken);
  await clearSession();
  return NextResponse.json({ success: true });
}
