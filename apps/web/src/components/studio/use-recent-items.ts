"use client";

import { createContext, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import type { CloudActor } from "@zo-feed/contracts";

const day = 24 * 60 * 60_000;
const itemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("space"), id: z.string() }),
  z.object({
    kind: z.enum(["artifact", "widget"]),
    id: z.string(),
    name: z.string(),
    spaceId: z.string().optional(),
    artifactKind: z.string().optional(),
    mimeType: z.string().optional(),
  }),
]);
const historySchema = z.array(
  z.object({
    item: itemSchema,
    lastUsed: z.number(),
    visits: z.array(z.number()),
  }),
);
export type RecentItem = z.infer<typeof itemSchema>;
export type RecentHistory = z.infer<typeof historySchema>;

export const RecentItemContext = createContext<(item: RecentItem) => void>(() => {});
export const RecentItemSpaceContext = createContext<string | undefined>(undefined);

function parseHistory(value: string): RecentHistory {
  try {
    const parsed = historySchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("pronto:recent-items", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("pronto:recent-items", listener);
  };
}

function readHistory(key: string | null) {
  try {
    return key ? (localStorage.getItem(key) ?? "") : "";
  } catch {
    return "";
  }
}

export function useRecentItems(key: string | null, seed?: RecentHistory) {
  const stored = useSyncExternalStore(
    subscribe,
    () => readHistory(key),
    () => "",
  );
  const [local, setLocal] = useState<{ key: string | null; history: RecentHistory } | null>(() =>
    seed ? { key, history: seed } : null,
  );
  const fallback = useRef(local);
  const history = useMemo(() => (local?.key === key ? local.history : parseHistory(stored)), [key, local, stored]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (history.length === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [history.length]);

  const record = useCallback(
    (item: RecentItem) => {
      const now = Date.now();
      const local = fallback.current;
      const current = local?.key === key ? local.history : parseHistory(readHistory(key));
      const previous = current.find(
        (entry) => entry.item.id === item.id && (entry.item.kind === "space") === (item.kind === "space"),
      );
      if (item.kind !== "space" && !item.spaceId && previous?.item.kind !== "space" && previous?.item.spaceId) {
        item = { ...item, spaceId: previous.item.spaceId };
      }
      const next = [
        {
          item,
          lastUsed: now,
          visits: item.kind === "space" ? [...(previous?.visits ?? []).filter((time) => time > now - day), now] : [],
        },
        ...current.filter((entry) => entry !== previous),
      ]
        .filter((entry) => entry.lastUsed > now - day)
        .slice(0, 200);
      if (key && local?.key !== key) {
        try {
          localStorage.setItem(key, JSON.stringify(next));
          window.dispatchEvent(new Event("pronto:recent-items"));
          setNow(now);
          return;
        } catch {
          // Keep shortcuts usable for this session when browser storage is unavailable.
        }
      }
      fallback.current = { key, history: next };
      setLocal(fallback.current);
      setNow(now);
    },
    [key],
  );

  const results = useCallback(
    (spaces: readonly CloudActor[]) => {
      const byId = new Map(spaces.map((space) => [space.id, space]));
      const recent = history.filter((entry) => entry.lastUsed > now - day);
      const recentSpaces = recent
        .flatMap((entry) => {
          const space = entry.item.kind === "space" ? byId.get(entry.item.id) : undefined;
          return space
            ? [{ space, count: entry.visits.filter((time) => time > now - day).length, lastUsed: entry.lastUsed }]
            : [];
        })
        .sort((a, b) => b.count - a.count || b.lastUsed - a.lastUsed)
        .slice(0, 4)
        .map((entry) => entry.space);
      const recentItems = recent
        .map((entry) => entry.item)
        .filter((item) => (item.kind === "space" ? byId.has(item.id) : !item.spaceId || byId.has(item.spaceId)))
        .slice(0, 8);
      return { recentSpaces, recentItems };
    },
    [history, now],
  );
  return { record, results };
}
