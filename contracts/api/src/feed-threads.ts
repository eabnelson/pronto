import type { CloudPost, DeletedPost, ThreadPostEntry } from "./studio";

export interface FeedThreadBehind {
  count: number;
  actorIds: string[];
}

export interface FeedThread<Root extends ThreadPostEntry = CloudPost> {
  post: Root;
  /** Consecutive self-replies by the root author (oldest first, up to 20). */
  run: CloudPost[];
  /** Non-run replies shown inline (0 to 2, oldest first; newest brings its immediate parent when >2). */
  replies: CloudPost[];
  /** Replies collapsed between the root/run and the shown replies. */
  behind: FeedThreadBehind;
}

const MAX_RUN = 20;
const MAX_BEHIND_ACTORS = 5;

function byOldest(a: CloudPost, b: CloudPost): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/**
 * Groups feed rows into one conversation stack per root post:
 * - Collapses consecutive oldest self-replies by the root author into `run`.
 * - Shows 1–2 other replies oldest-first; with >2, shows the newest reply together
 *   with its immediate parent when replying to another reply, and summarizes the rest in `behind`.
 */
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
  const buckets = new Map<string, { root: ThreadPostEntry; allReplies: CloudPost[]; seen: Set<string> }>();
  for (const post of posts) {
    const current = known.get(post.id);
    if (current && "deleted" in current) continue;
    let root = known.get(post.rootId ?? "") ?? post;
    const walked = new Set([post.id]);
    while (
      !post.rootId &&
      !("deleted" in root) &&
      root.parentId &&
      known.has(root.parentId) &&
      !walked.has(root.parentId)
    ) {
      root = known.get(root.parentId)!;
      walked.add(root.id);
    }
    let bucket = buckets.get(root.id);
    if (!bucket) {
      bucket = { root, allReplies: [], seen: new Set() };
      buckets.set(root.id, bucket);
    }
    if (root.id !== post.id && !bucket.seen.has(post.id)) {
      bucket.seen.add(post.id);
      bucket.allReplies.push(post);
    }
  }

  const out: FeedThread<ThreadPostEntry>[] = [];
  for (const { root, allReplies } of buckets.values()) {
    const sorted = [...allReplies].sort(byOldest);
    const run: CloudPost[] = [];
    const runIds = new Set<string>();
    if (!("deleted" in root)) {
      let tailId = root.id;
      const authorId = root.author.id;
      while (run.length < MAX_RUN) {
        const next = sorted.find(
          (r) => !runIds.has(r.id) && r.author.id === authorId && (r.parentId ?? r.rootId) === tailId,
        );
        if (!next) break;
        run.push(next);
        runIds.add(next.id);
        tailId = next.id;
      }
    }

    const others = sorted.filter((r) => !runIds.has(r.id));
    let replies: CloudPost[];
    if (others.length <= 2) {
      replies = others;
    } else {
      const newest = others[others.length - 1]!;
      const parent =
        newest.parentId && newest.parentId !== root.id && !runIds.has(newest.parentId)
          ? others.find((r) => r.id === newest.parentId) ??
            (() => {
              const p = known.get(newest.parentId!);
              return p && !("deleted" in p) ? p : undefined;
            })()
          : undefined;
      replies = parent && parent.id !== newest.id ? [parent, newest] : [newest];
    }

    const shownIds = new Set(replies.map((r) => r.id));
    const hidden = others.filter((r) => !shownIds.has(r.id));
    const actorIds: string[] = [];
    for (let i = hidden.length - 1; i >= 0 && actorIds.length < MAX_BEHIND_ACTORS; i--) {
      const aid = hidden[i]!.author.id;
      if (!actorIds.includes(aid)) actorIds.push(aid);
    }
    out.push({
      post: root,
      run,
      replies,
      behind: { count: hidden.length, actorIds },
    });
  }
  return out;
}
