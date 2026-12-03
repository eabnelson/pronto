"use client";
import { useCallback } from "react";
import { ServerUnreachableError } from "./read-failure";
import { useStudioClient } from "./studio-client";

export type Envelope = {
  ok: boolean;
  value?: { data?: unknown; resourceId?: string };
  error?: { code?: string; message?: string };
};

/**
 * What an action answers. A repeated read the server can check (the chat
 * list and the open chat) also carries a `digest`; sent back as
 * `knownDigest`, it can come back `unchanged` with no `data`.
 */
export type ActionAnswer = NonNullable<Envelope["value"]> & { digest?: string; unchanged?: boolean };

/** Calls one canonical action, in this Studio unless another is named. */
export type StudioActions = (
  actionId: string,
  input?: Record<string, unknown>,
  key?: string,
  studioId?: string,
  knownDigest?: string,
) => Promise<ActionAnswer>;

/**
 * The Studio app's way to call canonical actions. A failure throws with the
 * whole error attached as `actionError`, for callers that offer a next step.
 * No answer (offline, a gateway page, rate limited) throws ServerUnreachableError.
 */
export function useStudioActions(defaultStudioId: string): StudioActions {
  const { request } = useStudioClient();
  return useCallback(
    async (
      actionId: string,
      input: Record<string, unknown> = {},
      key?: string,
      studioId: string = defaultStudioId,
      knownDigest?: string,
    ) => {
      let response: Response;
      let result: Envelope & {
        error?: { message?: string; code?: string } | string;
        digest?: string;
        unchanged?: boolean;
      };
      try {
        response = await request("/api/studio/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-studio-four-content": "1" },
          body: JSON.stringify({
            actionId,
            studioId,
            input,
            idempotencyKey: key ?? crypto.randomUUID(),
            ...(knownDigest ? { knownDigest } : {}),
          }),
        });
        result = (await response.json()) as typeof result;
      } catch {
        throw new ServerUnreachableError();
      }
      if (!result.ok)
        // The whole error rides along, for callers that offer a next step.
        throw Object.assign(
          new (response.status === 429 ? ServerUnreachableError : Error)(
            typeof result.error === "string"
              ? result.error
              : (result.error?.message ??
                  result.error?.code ??
                  "That action could not be completed. Please try again."),
          ),
          {
            actionError: result.error,
            retryAfter: (() => {
              const value = response.headers.get("retry-after");
              if (!value) return 0;
              const n = Number(value);
              return Number.isFinite(n) ? Math.max(0, n * 1000) : Math.max(0, Date.parse(value) - Date.now());
            })(),
          },
        );
      const digest = typeof result.digest === "string" ? { digest: result.digest } : {};
      if (result.unchanged === true) return { unchanged: true, ...digest };
      return { ...(result.value ?? {}), ...digest };
    },
    [defaultStudioId, request],
  );
}
