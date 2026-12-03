"use client";
import { useCallback, useMemo, useState } from "react";
import {
  cloudStudioFilterOptions,
  cloudStudioFilterValid,
  type CloudActor,
  type CloudStudioFilter,
} from "@zo-feed/contracts";

/** The address's Studio filter, `?studio=own` or `?studio=<Studio id>`; `space` is taken. */
export const STUDIO_FILTER_PARAM = "studio";
/** The filter is remembered per browser and per signed-in Studio. */
export const studioFilterStorageKey = (studioId: string, ownerId: string) =>
  `studiofour:studio-filter:${studioId}:${ownerId}`;

function stored(key: string, remember: boolean): string | null {
  if (typeof window === "undefined") return null;
  const named = new URLSearchParams(window.location.search).get(STUDIO_FILTER_PARAM);
  if (named) return named.slice(0, 160);
  if (!remember) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The Studio filter (ADR 0054): Everything, your own Studio, or one other Studio's
 * Spaces shared with you. A view filter inside your own Studio, kept in the address
 * and, outside the demo, in this browser. A choice that no longer names a Studio you
 * hold a Space in reads as Everything.
 */
export function useStudioFilter({
  studioId,
  ownerId,
  studioName,
  actors,
  remember,
}: {
  studioId: string;
  ownerId: string;
  studioName: string;
  actors: readonly CloudActor[];
  /** The demo keeps no choices in the browser. */
  remember: boolean;
}) {
  const key = studioFilterStorageKey(studioId, ownerId);
  const [chosen, setChosen] = useState<string | null>(() => stored(key, remember));
  const options = useMemo(() => cloudStudioFilterOptions(studioName, actors), [studioName, actors]);
  const filter = cloudStudioFilterValid(chosen, options);
  const setFilter = useCallback(
    (next: CloudStudioFilter | null) => {
      setChosen(next);
      if (remember) {
        try {
          if (next) localStorage.setItem(key, next);
          else localStorage.removeItem(key);
        } catch {
          // The filter still applies on this page.
        }
      }
      const url = new URL(window.location.href);
      if (next) url.searchParams.set(STUDIO_FILTER_PARAM, next);
      else url.searchParams.delete(STUDIO_FILTER_PARAM);
      // History entries keep their own navigation state; only the address changes.
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    },
    [key, remember],
  );
  /** Only worth offering when some other Studio has shared a Space with you. */
  const available = options.length > 2;
  return { filter: available ? filter : null, options, setFilter, available };
}
