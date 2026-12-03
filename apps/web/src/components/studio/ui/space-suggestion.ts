"use client";
import { useEffect, useRef } from "react";

/** Where `cloud.post.suggest_space` thinks a new post belongs. */
export type SpaceSuggestion = {
  /** A Space's profile id, or Home's when no Space clearly fits. */
  destinationId: string;
  /** False when the suggestion is Home. */
  suggested: boolean;
  /** A short reason shown beside a suggested Space. */
  reason: string | null;
};

/** Text shorter than this says too little to place, as on the server. */
export const MIN_SUGGESTION_TEXT = 8;
/** How long typing pauses before a suggestion is asked for. */
export const SUGGESTION_DELAY_MS = 700;

/** Only already-visible quoted content accompanies the draft, in a bounded excerpt. */
export function spaceSuggestionText(text: string, quotedText?: string): string {
  return quotedText ? `${text}\n\nQuoted post (context only):\n${quotedText.slice(0, 1_000)}` : text;
}

/**
 * The suggestion in an action result, or null when there is none: the
 * assistant couldn't judge, or the result is something else.
 */
export function parseSpaceSuggestion(data: unknown): SpaceSuggestion | null {
  if (typeof data !== "object" || data === null) return null;
  const { destinationId, suggested, reason, coverage } = data as Record<string, unknown>;
  if (typeof destinationId !== "string" || typeof suggested !== "boolean" || coverage === "unavailable") return null;
  return { destinationId, suggested, reason: typeof reason === "string" && reason ? reason : null };
}

/**
 * Asks where a new post belongs once typing pauses, and again whenever its
 * text or attachments change. `onSuggestion` gets null when there is no
 * suggestion, such as for a post too short to place; a failed or stale
 * request is dropped, since a suggestion is only advisory.
 */
export function useSpaceSuggestion({
  enabled,
  text,
  attachments,
  suggest,
  onSuggestion,
  scope,
  delay = SUGGESTION_DELAY_MS,
}: {
  enabled: boolean;
  /** Changes when a different draft or Studio opens, even with identical text. */
  scope?: string;
  /** The post as the server reads it, with tags as @handle. */
  text: string;
  /** Names of the files and items going with it. */
  attachments: readonly string[];
  suggest: (text: string, attachments: readonly string[]) => Promise<unknown>;
  onSuggestion: (suggestion: SpaceSuggestion | null, scope?: string) => void;
  delay?: number;
}) {
  const latest = useRef({ suggest, onSuggestion });
  useEffect(() => {
    latest.current = { suggest, onSuggestion };
  });
  const key = JSON.stringify(attachments);
  useEffect(() => {
    if (!enabled) return;
    // A placement belongs to this exact draft. Clear it before the debounce,
    // including when the next request fails or the person posts immediately.
    latest.current.onSuggestion(null);
    const names = JSON.parse(key) as string[];
    if (text.trim().length < MIN_SUGGESTION_TEXT && names.length === 0) {
      latest.current.onSuggestion(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      latest.current.suggest(text, names).then(
        (data) => {
          if (current) latest.current.onSuggestion(parseSpaceSuggestion(data), scope);
        },
        () => {
          if (current) latest.current.onSuggestion(null);
        },
      );
    }, delay);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [enabled, text, key, delay, scope]);
}
