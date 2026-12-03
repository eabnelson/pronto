"use client";
import { useEffect, useRef, useState } from "react";
import type { CloudView } from "./ui/sidebar";

export type CloudLocation = {
  view: CloudView;
  scope: string | null;
  personId?: string | null;
  postId: string | null;
  artifactId: string | null;
  mode: "for-you" | "latest";
  /** A topic feed on Home, such as Tech; null for the whole Studio. */
  topic?: string | null;
  /** A person's Posts, Replies and Artifacts, or a Space's Posts, Apps, Media and Files. */
  profileTab: "posts" | "replies" | "apps" | "media" | "files" | "artifacts";
  activityFilter: "all" | "unread";
  searchFilter: string;
  query: string;
  /** An earlier thread of the open chat, or a thread a link names. */
  /** The open chat (ADR 0029): one per Contact. */
  chat?: string | null;
  /** A Message to bring into view in the open chat; cleared once it has been shown. */
  message?: string | null;
  /** The open Settings section, e.g. "notifications". */
  section?: string | null;
};
type Entry = {
  key: string;
  index: number;
  location: CloudLocation;
  scrollTop: number;
  scrollCaptured?: boolean;
  pages: number;
};
const fields = [
  "view",
  "person",
  "space",
  // Retired handle links (ADR 0055) are dropped, never resolved.
  "profile",
  "actor",
  "post",
  "artifact",
  "feed",
  "topic",
  "tab",
  "filter",
  "q",
  "chat",
  "message",
  "section",
];
const views: CloudView[] = [
  "home",
  "profile",
  "thread",
  "spaces",
  "people",
  "agent",
  "activity",
  "search",
  "liked",
  "connections",
  "settings",
];
export function readCloudLocation(search: string, fallback: CloudLocation): CloudLocation {
  const p = new URLSearchParams(search);
  const view = p.has("person") ? "people" : p.has("post") ? "thread" : p.has("actor") ? "profile" : p.get("view");
  return {
    ...fallback,
    view: views.includes(view as CloudView) ? (view as CloudView) : fallback.view,
    personId: p.get("person")?.slice(0, 160) ?? null,
    scope: (view === "people" ? p.get("space") : p.get("actor"))?.slice(0, 160) ?? fallback.scope,
    postId: p.get("post")?.slice(0, 160) ?? null,
    artifactId: p.get("artifact")?.slice(0, 160) ?? null,
    mode: p.get("feed") === "latest" ? "latest" : "for-you",
    topic: view ? null : (p.get("topic")?.slice(0, 80) ?? null),
    profileTab: ["replies", "apps", "media", "files", "artifacts"].includes(p.get("tab") ?? "")
      ? (p.get("tab") as CloudLocation["profileTab"])
      : "posts",
    activityFilter: p.get("filter") === "unread" ? "unread" : "all",
    searchFilter: ["space", "profile", "post", "artifact", "message"].includes(p.get("filter") ?? "")
      ? p.get("filter")!
      : "all",
    query: (p.get("q") ?? "").slice(0, 500),
    chat: p.get("chat")?.slice(0, 200) ?? null,
    message: p.get("message")?.slice(0, 160) ?? null,
    section: p.get("section")?.slice(0, 40) ?? null,
  };
}
export function cloudLocationUrl(location: CloudLocation, current: string) {
  const url = new URL(current);
  for (const field of fields) url.searchParams.delete(field);
  if (location.view === "profile") {
    if (location.scope) url.searchParams.set("actor", location.scope);
    else url.searchParams.set("view", "profile");
    if (location.profileTab !== "posts") url.searchParams.set("tab", location.profileTab);
  } else if (location.view === "thread" && location.postId) url.searchParams.set("post", location.postId);
  else if (location.view !== "home") url.searchParams.set("view", location.view);
  if (location.view === "people" && location.scope) url.searchParams.set("space", location.scope);
  if (location.view === "people" && location.personId) {
    url.searchParams.set("person", location.personId);
    // A contact's page keeps its profile tab like a profile does.
    if (location.profileTab !== "posts") url.searchParams.set("tab", location.profileTab);
  }
  if (location.artifactId) url.searchParams.set("artifact", location.artifactId);
  if (location.mode !== "for-you") url.searchParams.set("feed", location.mode);
  if (location.view === "home" && location.topic) url.searchParams.set("topic", location.topic);
  if (location.view === "search") {
    if (location.query) url.searchParams.set("q", location.query);
    if (location.searchFilter !== "all") url.searchParams.set("filter", location.searchFilter);
  }
  if (location.view === "activity" && location.activityFilter !== "all")
    url.searchParams.set("filter", location.activityFilter);
  if (location.view === "settings" && location.section) url.searchParams.set("section", location.section);
  if (location.view === "agent" && location.chat) url.searchParams.set("chat", location.chat);
  if (location.view === "agent" && location.message) url.searchParams.set("message", location.message);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** History contains navigation metadata only. Resource content is always reauthorized. */
export function useCloudNavigation(studioId: string, initial: CloudLocation, pageCount: { current: number }) {
  const [entry, setEntry] = useState<Entry>({
    key: "initial",
    index: 0,
    location: initial,
    scrollTop: 0,
    pages: 1,
  });
  const [ready, setReady] = useState(false);
  const current = useRef(entry);
  const memory = useRef(new Map<string, Entry>());
  const initialRef = useRef(initial);
  function capture() {
    const saved = {
      ...current.current,
      scrollTop: document.querySelector<HTMLElement>("[data-cloud-scroll]")?.scrollTop ?? 0,
      pages: pageCount.current,
      scrollCaptured: true,
    };
    memory.current.set(saved.key, saved);
    return saved;
  }
  function store(next: Entry, push: boolean) {
    const state = {
      ...window.history.state,
      studioFourCloud: { studioId, entry: next },
    };
    window.history[push ? "pushState" : "replaceState"](
      state,
      "",
      cloudLocationUrl(next.location, window.location.href),
    );
  }
  useEffect(() => {
    const previous = window.history.state?.studioFourCloud;
    const first: Entry =
      previous?.studioId === studioId && previous.entry?.key
        ? previous.entry
        : {
            key: crypto.randomUUID(),
            index: 0,
            location: readCloudLocation(window.location.search, initialRef.current),
            scrollTop: 0,
            pages: 1,
          };
    current.current = first;
    memory.current.set(first.key, first);
    window.history.replaceState({ ...window.history.state, studioFourCloud: { studioId, entry: first } }, "");
    setEntry(first);
    setReady(true);
    function pop(event: PopStateEvent) {
      capture();
      const saved = event.state?.studioFourCloud;
      const next: Entry =
        saved?.studioId === studioId && saved.entry?.key
          ? (memory.current.get(saved.entry.key) ?? saved.entry)
          : {
              key: crypto.randomUUID(),
              index: 0,
              location: readCloudLocation(window.location.search, initialRef.current),
              scrollTop: 0,
              pages: 1,
            };
      current.current = next;
      setEntry(next);
    }
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
    // The listener belongs to this mounted Studio; refs retain the current entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studioId]);
  function push(location: CloudLocation) {
    if (JSON.stringify(location) === JSON.stringify(current.current.location)) return;
    const previous = capture();
    store(previous, false);
    const overlay = !!location.artifactId && location.view === previous.location.view;
    const next: Entry = {
      key: crypto.randomUUID(),
      index: previous.index + 1,
      location,
      scrollTop: overlay ? previous.scrollTop : 0,
      scrollCaptured: overlay,
      pages: overlay ? previous.pages : 1,
    };
    current.current = next;
    store(next, true);
    setEntry(next);
  }
  function update(patch: Partial<CloudLocation>) {
    const reset = ["profileTab", "searchFilter", "activityFilter", "query"].some(
      (field) =>
        field in patch &&
        patch[field as keyof CloudLocation] !== current.current.location[field as keyof CloudLocation],
    );
    const next = {
      ...current.current,
      ...(reset ? { scrollTop: 0, pages: 1 } : {}),
      location: { ...current.current.location, ...patch },
    };
    current.current = next;
    store(next, false);
    setEntry(next);
  }
  function back() {
    if (current.current.index > 0) window.history.back();
    else {
      const next: Entry = {
        key: crypto.randomUUID(),
        index: 0,
        location: {
          ...initialRef.current,
          view: "home",
          scope: null,
          postId: null,
          artifactId: null,
        },
        scrollTop: 0,
        pages: 1,
      };
      current.current = next;
      store(next, false);
      setEntry(next);
    }
  }
  return { ...entry, ready, push, update, back, canGoBack: entry.index > 0 };
}
