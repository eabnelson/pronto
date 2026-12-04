import { FeedApp } from "@/src/components/feed-app";

export const dynamic = "force-dynamic";

/** The app: sign in with Zo, then the feed of a workspace that has Zo Feed. The sample workspace lives at /demo. */
export default function Page() {
  return <FeedApp />;
}
