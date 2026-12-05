"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { onPollWake, pollingPaused } from "./poll-activity";
import { useStudioClient } from "./studio-client";

/**
 * Hints from the server to this open app. The app holds one event stream on
 * its own server while someone is using it. A hint says only that something
 * changed, and each screen showing it then reads through its usual action.
 *
 * The stream hears changes made through this app. One made straight on the
 * workspace's server (an agent posting by itself) is not heard, so screens
 * keep their own checks as well and read sooner on a hint. The stream is
 * down in a hidden tab and after ten minutes without input, so a tab left
 * open costs nothing.
 *
 * Typing in a Chat (`sendTyping`, `useLiveTyping`) needs a way to speak to
 * the server on the same line, which a stream has not: nothing is sent, and
 * nobody shows as typing.
 */

/** What changed: anything in the workspace (`feed`), or one Chat or thread by the name its reader knows it by. */
export type LiveHint = { type: "feed" } | { type: "chat"; chatId: string } | { type: "thread"; rootId: string };

/**
 * The name a thread goes by in a hint and in a view: its root Post's id, with
 * anything a hint's id can't hold replaced (a generated entry's `history:…`).
 */
export function threadHintId(rootId: string): string {
  return rootId.replace(/[^A-Za-z0-9_-]/gu, "-").slice(0, 200);
}

/** How often a screen whose every change is hinted still checks while the stream is up. */
export const POLL_LIVE_MS = 5 * 60_000;

const EVENTS = "/api/live/events";
/** How often the stream is let go if nobody is here any more. */
const AWAY_CHECK_MS = 25_000;
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
/** How often the app says its person is still typing in a Chat, at most. */
export const TYPING_EVERY_MS = 3_000;
/** How long someone shows as typing after their last frame. */
export const TYPING_SHOWN_MS = 5_000;

/** Someone in a Chat is typing: the Chat as this app knows it, and the member (`person:…`). */
type Typing = { chatId: string; from: string };

let holders = 0;
let socket: EventSource | undefined;
let up = false;
/** Counts each time the stream comes up, so "up again" can be told from "still up". */
let ups = 0;
let failures = 0;
let stopWake: (() => void) | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let awayTimer: ReturnType<typeof setInterval> | undefined;
const hintListeners = new Set<(hint: LiveHint) => void>();
const typingListeners = new Set<(typing: Typing) => void>();
const statusListeners = new Set<() => void>();

function setUp(next: boolean) {
  if (up === next) return;
  up = next;
  if (next) ups += 1;
  for (const listener of [...statusListeners]) listener();
}

/** Closes the stream. With `retry`, tries again later unless nobody is here. */
function drop(retry: boolean) {
  const old = socket;
  socket = undefined;
  clearTimeout(retryTimer);
  clearInterval(awayTimer);
  retryTimer = awayTimer = undefined;
  if (old) {
    old.onopen = old.onmessage = old.onerror = null;
    old.close();
  }
  setUp(false);
  if (!retry || holders === 0) return;
  const delay = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.min(failures, 6));
  failures += 1;
  retryTimer = setTimeout(connect, delay);
}

function connect() {
  clearTimeout(retryTimer);
  if (socket || holders === 0 || typeof EventSource === "undefined") return;
  // Nobody is looking: stay down until they return (onPollWake).
  if (pollingPaused()) return;
  let opened: EventSource;
  try {
    opened = new EventSource(EVENTS);
  } catch {
    return drop(true);
  }
  socket = opened;
  // A hidden tab, or nobody here for ten minutes: let go, as the checks do.
  awayTimer = setInterval(() => socket === opened && pollingPaused() && drop(false), AWAY_CHECK_MS);
  opened.onopen = () => {
    if (socket !== opened) return;
    failures = 0;
    setUp(true);
  };
  opened.onmessage = (event) => {
    if (socket !== opened || typeof event.data !== "string") return;
    let hint: Partial<{ type: string; chatId: string; rootId: string }>;
    try {
      hint = JSON.parse(event.data) as typeof hint;
    } catch {
      return;
    }
    const known =
      hint?.type === "feed" ||
      (hint?.type === "chat" && typeof hint.chatId === "string") ||
      (hint?.type === "thread" && typeof hint.rootId === "string");
    // A newer server may say more; this app passes on only what it knows.
    if (known) for (const listener of [...hintListeners]) listener(hint as LiveHint);
  };
  opened.onerror = () => {
    if (socket !== opened) return;
    // The browser is already trying again by itself: no hints arrive until it is back.
    if (opened.readyState === EventSource.CONNECTING) return setUp(false);
    // The server refused it or ended it for good (signed out, or no stream here): ask again later.
    drop(true);
  };
}

/** Holds the stream open for as long as something on screen wants hints. */
function hold() {
  holders += 1;
  if (holders === 1) {
    stopWake = onPollWake((wake) => {
      // Back from a hidden tab or from being away: connect at once.
      if (wake === "return" && !socket) {
        failures = 0;
        connect();
      }
    });
    connect();
  }
  return () => {
    holders -= 1;
    if (holders > 0) return;
    stopWake?.();
    stopWake = undefined;
    failures = 0;
    drop(false);
  };
}

/**
 * Hears every hint, outside React, while the returned stop is not called. It
 * holds the stream like a screen does.
 */
export function listenForHints(listener: (hint: LiveHint) => void): () => void {
  if (typeof EventSource === "undefined") return () => {};
  hintListeners.add(listener);
  const release = hold();
  return () => {
    hintListeners.delete(listener);
    release();
  };
}

const subscribeStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => void statusListeners.delete(listener);
};

/** Zero while the socket is down; otherwise which time it has come up. */
function useLiveEpoch(enabled: boolean): number {
  const epoch = useSyncExternalStore(
    subscribeStatus,
    () => (up ? ups : 0),
    () => 0,
  );
  return enabled ? epoch : 0;
}

function useHeldSocket(onHint: (hint: LiveHint) => void): number {
  const client = useStudioClient();
  const enabled = !client.demo;
  const heard = useRef(onHint);
  useEffect(() => {
    heard.current = onHint;
  });
  useEffect(() => {
    if (!enabled) return;
    const listener = (hint: LiveHint) => heard.current(hint);
    hintListeners.add(listener);
    const release = hold();
    return () => {
      hintListeners.delete(listener);
      release();
    };
  }, [enabled]);
  return useLiveEpoch(enabled);
}

/**
 * Holds the socket while mounted and calls `onHint` for each hint. `view`
 * says what this screen shows, for hints that go only to its viewers.
 * Returns whether the socket is up, so the screen can slow its own checks.
 * The demo has no server and is never up.
 */
export function useLiveHints(onHint: (hint: LiveHint) => void, view: LiveHint | null = null): boolean {
  // Every hint goes to everyone with the workspace open, so what this screen shows need not be said.
  void view;
  return useHeldSocket(onHint) > 0;
}

/**
 * A stamp that moves whenever something of `type` may have changed: on each
 * such hint, each time the socket comes up, and on the slow check. Null while
 * the socket is down, when the caller follows its own signal instead.
 */
export function useLiveRevision(type: LiveHint["type"]): string | null {
  const [revision, setRevision] = useState(0);
  const epoch = useHeldSocket((hint) => {
    if (hint.type === type) setRevision((value) => value + 1);
  });
  useEffect(() => {
    if (epoch === 0) return;
    const timer = setInterval(() => !pollingPaused() && setRevision((value) => value + 1), POLL_LIVE_MS);
    return () => clearInterval(timer);
  }, [epoch]);
  return epoch === 0 ? null : `${epoch}:${revision}`;
}

/**
 * The person is typing in this Chat. Nothing is sent: an event stream only
 * listens, and Zo Feed has no Chats yet.
 */
export function sendTyping(chatId: string) {
  void chatId;
}

/**
 * The members typing in this Chat now, from the socket: each for
 * `TYPING_SHOWN_MS` after their last frame. `lastLine`, the Chat's newest
 * Message from someone else, ends its author's typing as it arrives. Empty
 * for no Chat, and in the demo, which has no socket (its people type through
 * `chat.read`'s `typing`).
 */
export function useLiveTyping(chatId: string | null, lastLine: { id: string; author: string } | null = null): string[] {
  /** Each member typing, with the Chat's newest line from someone else when their latest frame came. */
  const [typing, setTyping] = useState<{ chatId: string; members: Map<string, string | null> }>({
    chatId: "",
    members: new Map(),
  });
  const line = useRef<string | null>(null);
  useEffect(() => {
    line.current = lastLine?.id ?? null;
  });
  useEffect(() => {
    if (!chatId) return;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const listener = (frame: Typing) => {
      if (frame.chatId !== chatId) return;
      clearTimeout(timers.get(frame.from));
      timers.set(
        frame.from,
        setTimeout(() => {
          timers.delete(frame.from);
          setTyping((current) => {
            if (current.chatId !== chatId || !current.members.has(frame.from)) return current;
            const members = new Map(current.members);
            members.delete(frame.from);
            return { chatId, members };
          });
        }, TYPING_SHOWN_MS),
      );
      setTyping((current) => {
        const members = new Map(current.chatId === chatId ? current.members : []);
        members.set(frame.from, line.current);
        return { chatId, members };
      });
    };
    typingListeners.add(listener);
    return () => {
      typingListeners.delete(listener);
      for (const timer of timers.values()) clearTimeout(timer);
      setTyping({ chatId: "", members: new Map() });
    };
  }, [chatId]);
  if (typing.chatId !== chatId) return [];
  // Someone whose line arrived after their latest frame has finished typing it.
  return [...typing.members]
    .filter(([member, seenLine]) => !(lastLine && lastLine.author === member && lastLine.id !== seenLine))
    .map(([member]) => member);
}

/** For tests: forgets the stream and everyone holding it. */
export function resetLiveHintsForTest() {
  holders = 0;
  stopWake?.();
  stopWake = undefined;
  failures = 0;
  drop(false);
  hintListeners.clear();
  typingListeners.clear();
  statusListeners.clear();
}
