import { NextResponse } from "next/server";
import { readSession } from "@/src/server/session";
import { LOCAL, LOCAL_SESSION } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/** Who is signed in, in the shape the settings screens read. */
export async function GET() {
  const person = LOCAL ? LOCAL_SESSION.person : (await readSession())?.person;
  return NextResponse.json(person ? { user: { id: person.id, name: person.name, emailVerified: true } } : null);
}
