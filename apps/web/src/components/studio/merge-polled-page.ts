import type { CloudFeedState } from "@zo-feed/contracts";

/**
 * Combines a fresh first page from a poll with the pages already loaded below
 * it. Latest is in date order, so loaded posts older than the new first page
 * stay. A ranked feed (For you, topic feeds) isn't, so its first page is
 * replaced in place and what was loaded below it stays, with the cursor that
 * continues it.
 */
export function mergePolledPage(current: CloudFeedState, latest: CloudFeedState, ranked: boolean): CloudFeedState {
  if (!latest.nextCursor || !latest.posts.length) return latest;
  const shown = new Set(latest.posts.map((p) => p.id));
  if (ranked) {
    const below = current.posts.slice(latest.posts.length).filter((p) => !shown.has(p.id));
    return below.length ? { ...latest, posts: [...latest.posts, ...below], nextCursor: current.nextCursor } : latest;
  }
  const oldest = latest.posts.reduce((a, b) =>
    b.createdAt < a.createdAt || (b.createdAt === a.createdAt && b.id < a.id) ? b : a,
  );
  const older = current.posts.filter(
    (p) =>
      !shown.has(p.id) && (p.createdAt < oldest.createdAt || (p.createdAt === oldest.createdAt && p.id < oldest.id)),
  );
  return older.length ? { ...latest, posts: [...latest.posts, ...older], nextCursor: current.nextCursor } : latest;
}
