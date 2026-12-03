"use client";
import { useCallback, type ReactNode } from "react";
import { groupFeedPosts, type ThreadPostEntry, type SpaceTopic } from "@zo-feed/contracts";
import { Icon } from "../icons";
import { useStudioFeed, readStudioFeed } from "../use-studio-feed";
import { useStudioClient } from "../studio-client";
import { InfiniteScroll } from "./infinite-scroll";
import { LoadingPlaceholder } from "./loading-placeholder";
import { RefreshNotice } from "./refresh-notice";
import { Menu } from "./menu";
import { ScrollPanel } from "./scroll-panel";
import s from "../studio-app.module.css";

/** What a column shows: one of Home's feeds (For you, Latest, a topic) or a Space's posts. */
export type FeedColumnSource =
  { kind: "feed"; mode: "for-you" | "latest"; topic?: SpaceTopic } | { kind: "space"; actorId: string };

/** How a column is remembered in this browser. Latest keeps its original value. */
export function storedFeedColumn(source: FeedColumnSource): string {
  return source.kind === "feed" && source.mode === "latest" && !source.topic ? "latest" : JSON.stringify(source);
}

/** A remembered column, or null when nothing (or nothing readable) is stored. */
export function parseFeedColumn(stored: string | null): FeedColumnSource | null {
  if (!stored) return null;
  if (stored === "latest") return { kind: "feed", mode: "latest" };
  try {
    const value = JSON.parse(stored) as Partial<{ kind: string; mode: string; topic: string; actorId: string }>;
    if (value.kind === "space" && typeof value.actorId === "string" && value.actorId)
      return { kind: "space", actorId: value.actorId };
    if (value.kind === "feed" && (value.mode === "for-you" || value.mode === "latest")) {
      const topic =
        typeof value.topic === "string" && value.topic.trim() && value.topic.length <= 80 ? value.topic : undefined;
      return { kind: "feed", mode: value.mode, ...(topic ? { topic } : {}) };
    }
  } catch {
    // Not a column this version knows.
  }
  return null;
}

export function sameFeedColumn(a: FeedColumnSource | null, b: FeedColumnSource): boolean {
  return a !== null && storedFeedColumn(a) === storedFeedColumn(b);
}

/** One feed you can open. */
export interface FeedChoice {
  label: string;
  mode: "for-you" | "latest";
  topic?: SpaceTopic;
}

/**
 * Every feed, in the order the iOS sidebar lists them: For you, Latest, then
 * the topic feeds your Spaces cover. The header's feed menu and Add a feed
 * both offer exactly this list.
 */
export function feedChoices(topics: readonly SpaceTopic[]): FeedChoice[] {
  return [
    { label: "For you", mode: "for-you" },
    { label: "Latest", mode: "latest" },
    ...topics.map((topic): FeedChoice => ({ label: topic, mode: "for-you", topic })),
  ];
}

function columnInput(source: FeedColumnSource, studioFilter: string | null) {
  return source.kind === "space"
    ? { mode: "latest", postFilter: "posts", scopeId: source.actorId }
    : {
        mode: source.mode,
        postFilter: "all",
        ...(source.topic ? { topic: source.topic } : {}),
        // A feed column follows the Studio filter like the main feed (ADR 0054).
        ...(studioFilter ? { studioFilter } : {}),
      };
}

/**
 * A second column beside the main feed showing any feed you have: For you,
 * Latest, a topic, or a Space. It loads its own pages and reloads whenever
 * the main feed refreshes, so a like or reply made in either column shows
 * in both.
 */
export function FeedColumn({
  source,
  title,
  postCard,
  refreshKey,
  onRemove,
  studioId,
  principalId,
  studioFilter = null,
}: {
  studioId: string;
  /** The Studio filter: null for Everything, `own`, or another Studio's id. */
  studioFilter?: string | null;
  principalId: string;
  source: FeedColumnSource;
  /** The feed's name, such as Latest, Sports or a Space's name. */
  title: string;
  postCard: (post: ThreadPostEntry) => ReactNode;
  /** Changes whenever the main feed refreshes. */
  refreshKey: number;
  onRemove: () => void;
}) {
  const client = useStudioClient();
  const sourceKey = storedFeedColumn(source);
  const read = useCallback(
    (input: Record<string, unknown>, digest?: string) => readStudioFeed(studioId, input, digest, client.request),
    [studioId, client],
  );
  const feed = useStudioFeed(
    {
      studioId,
      principalId,
      input: { ...columnInput(source, studioFilter), includeDeleted: true },
      refreshKey,
    },
    read,
  );
  const posts = feed.loaded ? (feed.state?.posts ?? null) : null;
  const cursor = feed.loaded ? feed.state?.nextCursor : null;
  const failed = Boolean(feed.error);
  const threads = groupFeedPosts(posts ?? [], feed.state?.postParents, feed.state?.deletedPostRoots);
  const loadMore = () => feed.loadMore();
  return (
    <section
      className={s.column}
      data-column={source.kind === "space" ? "space" : (source.topic ?? source.mode)}
      aria-label={`${title} column`}
    >
      <header className={s.header}>
        <strong className={s.feedTitle}>{title}</strong>
        <Menu
          label="Column options"
          className={s.iconButton}
          items={[{ label: "Remove column", icon: "columnRemove", onSelect: onRemove }]}
        >
          <Icon name="more" />
        </Menu>
      </header>
      <ScrollPanel scrollKey={`column:${sourceKey}`}>
        {posts !== null && failed && (
          <RefreshNotice message={feed.error} onRetry={() => void feed.refresh().catch(() => {})} />
        )}
        {posts === null ? (
          failed ? (
            <p className={`${s.bio} ${s.muted}`}>{title} could not be loaded.</p>
          ) : (
            <LoadingPlaceholder />
          )
        ) : posts.length ? (
          threads.map((group) => (
            <div key={group.post.id}>
              {postCard(group.post)}
              {group.replies.map((reply) => (
                <div key={reply.id} className={s.threadReply}>
                  {postCard(reply)}
                </div>
              ))}
            </div>
          ))
        ) : (
          <p className={`${s.bio} ${s.muted}`}>No posts yet.</p>
        )}
        {cursor &&
          ((posts?.length ?? 0) > threads.length * 3 ? (
            <button className={s.button} onClick={() => void loadMore().catch(() => {})}>
              More posts
            </button>
          ) : (
            <InfiniteScroll cursor={cursor} enabled onLoad={loadMore} />
          ))}
      </ScrollPanel>
    </section>
  );
}
