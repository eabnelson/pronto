"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { onPollWake, pollingPaused } from "./poll-activity";
import { useStudioClient } from "./studio-client";

/**
 * Hints from the server to this open app (platform plan ticket 24). The app
 * holds one socket on the live worker while someone is using it. A hint says
 * only what changed ("this Chat"), and the screen showing it then reads
 * through its usual action. iOS follows the same rules (LiveHints.swift).
 *
 * While the socket is up, screens that have hints stop their frequent checks
 * and keep a slow one (`POLL_LIVE_MS`) in case a hint was lost. While it is
 * down they check as before (poll-activity). It is down in a hidden tab and
 * after ten minutes without input, so a tab left open costs nothing.
 *
 * The same socket carries typing (ticket 25): while the person's composer
 * changes, the app says so for the open Chat (`sendTyping`), at most every
 * three seconds; the worker passes it to the Chat's other people, and their
 * apps show them typing for five seconds after the last frame
 * (`useLiveTyping`). Nothing of it is stored, and it says nothing but which
 * Chat.
 */

/** What changed. A Chat goes by the name its reader knows it by (`CloudChat.id`). */
export type LiveHint = { type: "chat"; chatId: string } | { type: "thread"; rootId: string };

/**
 * The name a thread goes by in a hint and in a view: its root Post's id, with
 * anything a hint's id can't hold replaced (a generated entry's `history:…`).
 * The same as Zo Feed's `threadHintId` (`@zo-feed/coordination`), which this app
 * doesn't load, and iOS's `LiveHint.threadId`.
 */
export function threadHintId(rootId: string): string {
  return rootId.replace(/[^A-Za-z0-9_-]/gu, "-").slice(0, 200);
}

/** How often a screen with hints still checks while the socket is up. */
export const POLL_LIVE_MS = 5 * 60_000;

const PROTOCOL = "pronto-people-v1";
/** The worker answers `ping` with `pong` without waking anything; silence past this means the socket is gone. */
const PING_MS = 25_000;
const PONG_WAIT_MS = 10_000;
/** The token lasts ten minutes; it is renewed on the open socket this long before it runs out. */
const RENEW_BEFORE_MS = 90_000;
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
/** The server sends no hints (an older deployment, or coordination is off): ask again this much later. */
const UNAVAILABLE_RETRY_MS = 10 * 60_000;
const VIEW_LIMIT = 8;
/** The worker closed this socket because the person's newer apps took its place (`PEOPLE_CLOSE.replaced`). */
const CLOSE_REPLACED = 4001;
/** How often the app says its person is still typing in a Chat, at most (`PEOPLE_TYPING_EVERY_MS`). */
export const TYPING_EVERY_MS = 3_000;
/** How long someone shows as typing after their last frame (`PEOPLE_TYPING_SHOWN_MS`). */
export const TYPING_SHOWN_MS = 5_000;

/** Someone in a Chat is typing: the Chat as this app knows it, and the member (`person:…`). */
type Typing = { chatId: string; from: string };

interface Grant {
  url: string;
  protocol?: string;
  token: string;
  expiresAt: number;
}

let request: typeof fetch | undefined;
let holders = 0;
let socket: WebSocket | undefined;
let connecting = false;
let up = false;
/** Counts each time the socket comes up, so "up again" can be told from "still up". */
let ups = 0;
let failures = 0;
/**
 * The worker holds twelve sockets a person and closed this one for a newer
 * app. Connecting again would only close the next oldest, and that one would
 * do the same, without end. So this app stays down, on its timers, until the
 * person comes back to it.
 */
let replaced = false;
let stopWake: (() => void) | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let renewTimer: ReturnType<typeof setTimeout> | undefined;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let pongTimer: ReturnType<typeof setTimeout> | undefined;
const hintListeners = new Set<(hint: LiveHint) => void>();
const typingListeners = new Set<(typing: Typing) => void>();
/** When this app last said its person was typing, by Chat. */
const typingSent = new Map<string, number>();
const statusListeners = new Set<() => void>();
const views = new Map<symbol, LiveHint>();

function setUp(next: boolean) {
  if (up === next) return;
  up = next;
  if (next) ups += 1;
  for (const listener of [...statusListeners]) listener();
}

async function grant(): Promise<Grant | "signed-out" | "unavailable" | undefined> {
  try {
    const response = await request!("/api/live/socket", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (response.status === 401) return "signed-out";
    if (response.status === 404) return "unavailable";
    if (!response.ok) return undefined;
    const body = (await response.json()) as Partial<Grant>;
    return typeof body.url === "string" && typeof body.token === "string" && typeof body.expiresAt === "number"
      ? (body as Grant)
      : undefined;
  } catch {
    return undefined;
  }
}

function sendViews() {
  if (socket?.readyState !== WebSocket.OPEN) return;
  const seen = new Set<string>();
  const unique = [...views.values()].filter((view) => {
    const key = JSON.stringify(view);
    return !seen.has(key) && seen.add(key);
  });
  socket.send(JSON.stringify({ type: "view", views: unique.slice(0, VIEW_LIMIT) }));
}

function clearTimers() {
  clearTimeout(retryTimer);
  clearTimeout(renewTimer);
  clearTimeout(pongTimer);
  clearInterval(pingTimer);
  retryTimer = renewTimer = pongTimer = pingTimer = undefined;
}

/** Closes the socket. With `retry`, tries again later unless nobody is here. */
function drop(retry: boolean, wait?: number) {
  const old = socket;
  socket = undefined;
  clearTimers();
  if (old) {
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try {
      old.close();
    } catch {}
  }
  setUp(false);
  if (!retry || holders === 0) return;
  const delay = wait ?? Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.min(failures, 6));
  failures += 1;
  retryTimer = setTimeout(() => void connect(), delay);
}

function scheduleRenewal(expiresAt: number) {
  clearTimeout(renewTimer);
  renewTimer = setTimeout(
    async () => {
      const current = socket;
      if (!current) return;
      const next = pollingPaused() ? undefined : await grant();
      if (socket !== current) return;
      if (typeof next === "object" && current.readyState === WebSocket.OPEN) {
        current.send(JSON.stringify({ type: "auth", token: next.token }));
        scheduleRenewal(next.expiresAt);
        // Not renewed: the worker stops sending when the token runs out, so stop counting on it first.
      } else drop(next === undefined && !pollingPaused());
    },
    Math.max(1_000, expiresAt - Date.now() - RENEW_BEFORE_MS),
  );
}

async function connect() {
  clearTimeout(retryTimer);
  if (socket || connecting || replaced || holders === 0 || !request || typeof WebSocket === "undefined") return;
  // Nobody is looking: stay down until they return (onPollWake).
  if (pollingPaused()) return;
  connecting = true;
  const granted = await grant();
  connecting = false;
  if (holders === 0 || socket || pollingPaused()) return;
  if (granted === "signed-out") return;
  if (granted === "unavailable") return drop(true, UNAVAILABLE_RETRY_MS);
  if (granted === undefined) return drop(true);
  let opened: WebSocket;
  try {
    opened = new WebSocket(granted.url, [granted.protocol ?? PROTOCOL, granted.token]);
  } catch {
    return drop(true);
  }
  socket = opened;
  opened.onopen = () => {
    if (socket !== opened) return;
    failures = 0;
    sendViews();
    scheduleRenewal(granted.expiresAt);
    pingTimer = setInterval(() => {
      if (socket !== opened) return;
      // A hidden tab, or nobody here for ten minutes: let go, as the checks do.
      if (pollingPaused()) return drop(false);
      try {
        opened.send("ping");
      } catch {
        return drop(true);
      }
      clearTimeout(pongTimer);
      pongTimer = setTimeout(() => socket === opened && drop(true), PONG_WAIT_MS);
    }, PING_MS);
    setUp(true);
  };
  opened.onmessage = (event) => {
    if (socket !== opened || typeof event.data !== "string") return;
    if (event.data === "pong") return void clearTimeout(pongTimer);
    let hint: Partial<{ type: string; chatId: string; rootId: string; from: string }>;
    try {
      hint = JSON.parse(event.data) as typeof hint;
    } catch {
      return;
    }
    if (hint?.type === "typing" && typeof hint.chatId === "string" && typeof hint.from === "string") {
      const typing = { chatId: hint.chatId, from: hint.from };
      for (const listener of [...typingListeners]) listener(typing);
      return;
    }
    const known =
      (hint?.type === "chat" && typeof hint.chatId === "string") ||
      (hint?.type === "thread" && typeof hint.rootId === "string");
    // A newer server may say more; this app passes on only what it knows.
    if (known) for (const listener of [...hintListeners]) listener(hint as LiveHint);
  };
  opened.onclose = (event) => {
    if (socket !== opened) return;
    replaced = event?.code === CLOSE_REPLACED;
    drop(!replaced);
  };
  opened.onerror = () => {
    if (socket === opened) drop(true);
  };
}

/** Holds the socket open for as long as something on screen wants hints. */
function hold(send: typeof fetch) {
  request = send;
  holders += 1;
  if (holders === 1) {
    stopWake = onPollWake((wake) => {
      // Back from a hidden tab or from being away: connect at once, also after giving way to a newer app.
      if (wake === "return" && !socket) {
        failures = 0;
        replaced = false;
        void connect();
      }
    });
    void connect();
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

function useHeldSocket(onHint: (hint: LiveHint) => void, view: LiveHint | null): number {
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
    const release = hold(client.request);
    return () => {
      hintListeners.delete(listener);
      release();
    };
  }, [enabled, client.request]);
  const viewKey = view ? JSON.stringify(view) : "";
  useEffect(() => {
    if (!enabled || !viewKey) return;
    const key = Symbol("view");
    views.set(key, JSON.parse(viewKey) as LiveHint);
    sendViews();
    return () => {
      views.delete(key);
      sendViews();
    };
  }, [enabled, viewKey]);
  return useLiveEpoch(enabled);
}

/**
 * Holds the socket while mounted and calls `onHint` for each hint. `view`
 * says what this screen shows, for hints that go only to its viewers.
 * Returns whether the socket is up, so the screen can slow its own checks.
 * The demo has no server and is never up.
 */
export function useLiveHints(onHint: (hint: LiveHint) => void, view: LiveHint | null = null): boolean {
  return useHeldSocket(onHint, view) > 0;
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
  }, null);
  useEffect(() => {
    if (epoch === 0) return;
    const timer = setInterval(() => !pollingPaused() && setRevision((value) => value + 1), POLL_LIVE_MS);
    return () => clearInterval(timer);
  }, [epoch]);
  return epoch === 0 ? null : `${epoch}:${revision}`;
}

/**
 * The person is typing in this Chat: says so on the socket, at most every
 * `TYPING_EVERY_MS`. Only for a Chat with a person, since an Agent has no app
 * to show it. Nothing is sent while the socket is down; the frame carries the
 * Chat's id and nothing else.
 */
export function sendTyping(chatId: string) {
  if (!chatId.startsWith("person:") || socket?.readyState !== WebSocket.OPEN || !up) return;
  const now = Date.now();
  const last = typingSent.get(chatId);
  if (last !== undefined && now - last < TYPING_EVERY_MS) return;
  typingSent.set(chatId, now);
  if (typingSent.size > 16) typingSent.delete(typingSent.keys().next().value!);
  try {
    socket.send(JSON.stringify({ type: "typing", chatId }));
  } catch {}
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

/** For tests: forgets the socket and everyone holding it. */
export function resetLiveHintsForTest() {
  holders = 0;
  stopWake?.();
  stopWake = undefined;
  failures = 0;
  replaced = false;
  connecting = false;
  drop(false);
  hintListeners.clear();
  typingListeners.clear();
  typingSent.clear();
  statusListeners.clear();
  views.clear();
  request = undefined;
}
