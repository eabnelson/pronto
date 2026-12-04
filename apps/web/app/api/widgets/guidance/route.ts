import { NextResponse } from "next/server";

/** Widgets are not part of Zo Feed yet. */
export function GET() {
  return NextResponse.json({ nativeWidgets: { enabled: false, conversionEnabled: false } });
}
