import { FeedApp } from "@/src/components/feed-app";
import { Landing } from "@/src/components/studio/landing";
import { readSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

const SIGN_IN_PROBLEMS: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in took too long. Try again.",
  no_workspace: "Choose yourself under “acts as” for at least one workspace, then allow.",
  failed: "Zo could not complete the sign-in. Try again.",
};

/**
 * Root entry: signed-in users with a ready workspace are rewritten directly to the
 * standalone Rune WebGPU canvas (`/api/canvas`) so the URL stays `pronto.ooo`.
 * Signed-out visitors render the landing page immediately from SSR with zero splash delay.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const legacy = params.legacy === "1";
  const signin = typeof params.signin === "string" ? params.signin : null;
  if (!LOCAL && !legacy) {
    const session = await readSession();
    if (!session) {
      return <Landing problem={signin ? (SIGN_IN_PROBLEMS[signin] ?? SIGN_IN_PROBLEMS.failed ?? null) : null} />;
    }
  }
  return <FeedApp />;
}
