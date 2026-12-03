"use client";
import { useEffect, useState } from "react";
import { useLiveRevision } from "./live-hints";
import { keepsContent } from "./read-failure";
import type { StudioActions } from "./use-studio-actions";
import s from "./studio-app.module.css";

export function MessageCount({ unread }: { unread: number }) {
  return unread > 0 ? (
    <span className={s.navBadge} aria-label={`${unread} unread ${unread === 1 ? "message" : "messages"}`}>
      {unread > 99 ? "99+" : unread}
    </span>
  ) : null;
}

/**
 * The unread count beside Messages. With the socket up it is read again when
 * a hint says a Chat changed (live-hints). Without one it follows the feed's
 * checks, and skips the read while the feed's digest is unchanged.
 */
export function ChatBadge({
  call,
  feed,
}: {
  call: StudioActions;
  feed: { digest?: string | undefined; revision: number };
}) {
  const [badge, setBadge] = useState<{ stamp: string; unread: number } | null>(null);
  const live = useLiveRevision("chat");
  const stamp = live === null ? (feed.digest ?? String(feed.revision)) : `live:${live}`;
  useEffect(() => {
    if (badge?.stamp === stamp) return;
    let active = true;
    void call("chat.list", { view: "unread" })
      .then(({ data }) => {
        const unread = (data as { unread?: number } | undefined)?.unread;
        if (active && unread !== undefined) setBadge({ stamp, unread });
      })
      .catch((error: unknown) => {
        if (active && !keepsContent(error)) setBadge(null);
      });
    return () => {
      active = false;
    };
  }, [call, feed, stamp, badge?.stamp]);
  return <MessageCount unread={badge?.unread ?? 0} />;
}
