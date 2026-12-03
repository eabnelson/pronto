"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CloudChat, CloudChatHistory, CloudChatMemberId } from "@zo-feed/contracts";
import { POLL_LIVE_MS, sendTyping, useLiveHints, useLiveTyping } from "./live-hints";
import { pollBackoff, startPolling } from "./poll-activity";
import type { StudioActions } from "./use-studio-actions";

type Call = (...args: Parameters<StudioActions>) => Promise<{ data?: unknown; digest?: string; unchanged?: boolean }>;

/** Keeps what was shown and says whether it differs from last time. */
function changed(seen: { current: string }, shown: unknown) {
  const next = JSON.stringify(shown);
  const different = next !== seen.current;
  seen.current = next;
  return different;
}

/**
 * Messages' chats (ADR 0029): the list, one per Contact, and the open chat.
 * With no chat chosen the newest one opens. While Messages shows, it reads
 * at once when a hint says a Chat changed (live-hints) and keeps a slow check
 * in case one was lost. With no socket it checks every few seconds while
 * someone in the open chat is typing, which for an Agent is while it holds
 * the lease on a message, else it backs off and stops while nobody is looking
 * (poll-activity).
 *
 * Who is typing is `chat.read`'s `typing` (an Agent holding the lease) and,
 * from the socket, the Chat's people typing now (ticket 25), in one list.
 * `typed` says the person is typing in the open Chat.
 */
export function useChats(call: Call, options: { active: boolean; chatId: string | null }) {
  const { active, chatId } = options;
  const [chats, setChats] = useState<CloudChat[] | null>(null);
  const [transcript, setTranscript] = useState<CloudChatHistory | null>(null);
  const [shownRoute, setShownRoute] = useState("");
  const route = JSON.stringify([chatId]);
  const history = useRef<{ route: string; chat: string; oldest: string | null } | null>(null);
  const expanding = useRef<string | null>(null);
  const version = useRef(0);
  /** Someone in the open chat is typing, so its next line is due. */
  const typing = useRef(false);
  const seen = useRef("");
  /** Reads now, for a hint; set while Messages shows. */
  const hinted = useRef<() => void>(() => {});
  const [viewed, setViewed] = useState<string | null>(null);
  const live = useLiveHints(
    (hint) => {
      if (hint.type === "chat") hinted.current();
    },
    active && viewed ? { type: "chat", chatId: viewed } : null,
  );
  /** Each read's last answer and the digest it came with, by action and input. */
  const held = useRef(new Map<string, { digest: string; data: unknown }>());
  /**
   * One check of a chat read. It sends the digest of the answer it holds, and
   * the server answers "unchanged" without the read while nothing it shows
   * has changed (state-token.ts); then the answer held is still current.
   */
  const check = useCallback(
    async (actionId: "chat.list" | "chat.read", input: Record<string, unknown> = {}) => {
      const key = JSON.stringify([actionId, input]);
      const known = held.current.get(key);
      const answer = await call(actionId, input, undefined, undefined, known?.digest);
      const data = answer.unchanged === true && known ? known.data : answer.data;
      if (held.current.size >= 24) held.current.clear();
      if (answer.digest) held.current.set(key, { digest: answer.digest, data });
      else held.current.delete(key);
      return data;
    },
    [call],
  );
  /**
   * Resolves whether anything shown changed. `extend` adds one earlier page,
   * or, given a Message's id, every earlier page up to the one that holds it.
   */
  const load = useCallback(
    async (extend: boolean | string = false) => {
      if (!extend && expanding.current === route) return false;
      const mine = ++version.current;
      const listed = ((await check("chat.list")) as { chats: CloudChat[] }).chats;
      if (mine !== version.current) return false;
      setChats(listed);
      // A chat Messages doesn't show, such as a hidden person-to-person one (ADR 0052), opens the newest instead.
      const open =
        (chatId !== null && listed.some((chat) => chat.id === chatId) ? chatId : null) ?? listed[0]?.id ?? null;
      if (open === null) {
        setTranscript(null);
        return changed(seen, listed);
      }
      const target = { chatId: open };
      let read = (await check("chat.read", { ...target, history: {} })) as CloudChatHistory;
      if (mine !== version.current) return false;
      const retained =
        history.current?.route === route && history.current.chat === read.chat.id ? history.current : null;
      let extra = extend === true;
      while (read.previousCursor) {
        const restore = retained && (retained.oldest === null || BigInt(read.previousCursor) > BigInt(retained.oldest));
        const seek = typeof extend === "string" && !read.messages.some((message) => message.id === extend);
        if (!restore && !extra && !seek) break;
        if (!restore && !seek) extra = false;
        const older = (await check("chat.read", {
          ...target,
          history: { before: read.previousCursor },
        })) as CloudChatHistory;
        if (mine !== version.current) return false;
        read = {
          ...read,
          chat: older.chat,
          messages: [...older.messages, ...read.messages],
          previousCursor: older.previousCursor ?? null,
        };
      }
      if (extend) history.current = { route, chat: read.chat.id, oldest: read.previousCursor ?? null };
      setShownRoute(route);
      setViewed(read.chat.id);
      // A message can wait hours for its Agent; only a line being typed keeps checks fast.
      typing.current = (read.typing?.length ?? 0) > 0;
      setTranscript(read);
      // Reading marked it read.
      setChats((current) => current?.map((chat) => (chat.id === read.chat.id ? read.chat : chat)) ?? current);
      return changed(seen, [listed, read]);
    },
    [check, chatId, route],
  );
  useEffect(() => {
    if (!active) return;
    // The socket coming up or going down starts over with a check, which catches up whatever was missed.
    const stop = startPolling({
      check: load,
      // With the socket up a hint says when typing starts and stops, so only the slow check runs.
      delay: (quiet) => (live ? POLL_LIVE_MS : typing.current ? 4_000 : pollBackoff(quiet)),
    });
    // Hints that land during a read are answered by one more read after it.
    let reading = false,
      again = false;
    const read = () => {
      if (reading) return void (again = true);
      reading = true;
      void load()
        .catch(() => false)
        .finally(() => {
          reading = false;
          if (again) {
            again = false;
            read();
          }
        });
    };
    hinted.current = read;
    return () => {
      hinted.current = () => {};
      stop();
      version.current++;
    };
  }, [active, load, live]);
  const listedChat = chatId !== null && (chats === null || chats.some((chat) => chat.id === chatId)) ? chatId : null;
  const wanted = listedChat ?? chats?.[0]?.id ?? null;
  const shown = transcript !== null && transcript.chat.id === wanted && shownRoute === route;
  const newest = transcript?.messages.at(-1);
  const peopleTyping = useLiveTyping(
    active && shown ? transcript.chat.id : null,
    newest && !newest.mine ? { id: newest.id, author: newest.author } : null,
  );
  const peopleKey = peopleTyping.join(",");
  const withTyping = useMemo(() => {
    if (!transcript || !peopleKey) return transcript;
    return {
      ...transcript,
      typing: [...new Set([...(transcript.typing ?? []), ...(peopleKey.split(",") as CloudChatMemberId[])])],
    };
  }, [transcript, peopleKey]);
  const shownChatId = active && shown ? transcript.chat.id : null;
  return {
    chats,
    transcript: shown ? withTyping : null,
    /** The person is typing in the open Chat: the other people in it see so, if it is a Chat with people. */
    typed: useCallback(() => {
      if (shownChatId) sendTyping(shownChatId);
    }, [shownChatId]),
    /** The chat shown, or about to be. */
    openChatId: wanted,
    loading: chats === null || (wanted !== null && !shown),
    reload: load,
    /** One earlier page, or every earlier page through the one that holds the Message named. */
    loadEarlier: async (throughMessageId?: string) => {
      if (expanding.current === route) return;
      expanding.current = route;
      try {
        await load(throughMessageId ?? true);
      } finally {
        if (expanding.current === route) expanding.current = null;
      }
    },
  };
}
