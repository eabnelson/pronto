import { NextResponse } from "next/server";

/** Link previews are not fetched yet; a link shows as its address. */
export function POST() {
  return NextResponse.json({});
}
