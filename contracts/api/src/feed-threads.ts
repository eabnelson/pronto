import type { CloudPost, DeletedPost, ThreadPostEntry } from "./studio";

export interface FeedThread<Root extends ThreadPostEntry = CloudPost> {
  post: Root;
  replies: CloudPost[];
}

/** Cursor rows stay unchanged; related rows share one bounded presentation. */
export function groupFeedPosts(posts: readonly CloudPost[], parents?: readonly CloudPost[]): FeedThread[];
export function groupFeedPosts(
  posts: readonly CloudPost[],
  parents: readonly CloudPost[] | undefined,
  deletedRoots: readonly DeletedPost[] | undefined,
): FeedThread<ThreadPostEntry>[];
export function groupFeedPosts(
  posts: readonly CloudPost[],
  parents: readonly CloudPost[] = [],
  deletedRoots: readonly DeletedPost[] = [],
): FeedThread<ThreadPostEntry>[] {
  const known = new Map<string, ThreadPostEntry>(
    [...parents, ...posts, ...deletedRoots].map((post) => [post.id, post]),
  );
  const groups = new Map<string, FeedThread<ThreadPostEntry>>();
  for (const post of posts) {
    const current = known.get(post.id);
    if (current && "deleted" in current) continue;
    let root = known.get(post.rootId ?? "") ?? post;
    const seen = new Set([post.id]);
    while (
      !post.rootId &&
      !("deleted" in root) &&
      root.parentId &&
      known.has(root.parentId) &&
      !seen.has(root.parentId)
    ) {
      root = known.get(root.parentId)!;
      seen.add(root.id);
    }
    if (!groups.has(root.id)) groups.set(root.id, { post: root, replies: [] });
    if (root.id !== post.id) {
      const group = groups.get(root.id)!;
      if (group.replies.length < 2 && !group.replies.some((reply) => reply.id === post.id)) group.replies.push(post);
    }
  }
  return [...groups.values()];
}
