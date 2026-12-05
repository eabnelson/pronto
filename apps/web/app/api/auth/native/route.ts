import { NextResponse } from "next/server";
import { loopbackRedirect, parseNativeRequest } from "@/src/server/native-sign-in";
import { beginSignIn, elsewhere } from "@/src/server/sign-in";
import { LOCAL, LOCAL_SESSION } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

/**
 * Starts a sign-in for the Mac or iPhone app (see `native-sign-in.ts`): the
 * same Zo approval as the web, ending at the app's loopback listener instead of
 * this browser's cookie.
 */
export async function GET(request: Request) {
  const here = new URL(request.url);
  const native = parseNativeRequest(here.searchParams);
  if (!native) return new NextResponse("This sign-in link is not complete. Start again from the app.", { status: 400 });
  if (LOCAL) {
    // The sample workspace has no Zo sign-in: the app gets a token for the made-up owner.
    const day = 86_400_000;
    return NextResponse.redirect(
      await loopbackRedirect(native, {
        refreshToken: "",
        accessToken: "",
        idToken: "",
        tokensExpireAt: Date.now() + 30 * day,
        expiresAt: Date.now() + 30 * day,
        person: { ...LOCAL_SESSION.person, email: null },
        workspaces: [],
      }),
    );
  }
  return elsewhere(here) ?? beginSignIn(here, native);
}
