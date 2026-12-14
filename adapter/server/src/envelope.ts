import { digestOf } from "./digest";
import {
  historyLimit,
  ActionInputError,
  invalidInputError,
  type ActionError,
  type ThreadDelta,
  type FeedPostDelta,
} from "@zo-feed/contracts/feed";
import { ZodError } from "zod";
import type { Caller, FeedState, Server } from "./core";

/** What every action answers, the same shape the screens read from `/api/studio/actions`. */
export type ActionEnvelope =
  | { ok: true; value: { resourceId: string; status: "completed"; data: unknown }; digest?: string }
  | { ok: true; unchanged: true; digest: string }
  | { ok: false; error: ActionError | { code: string; message: string }; message: string; status: number };

const READ = /\.(read|list|search|get|bootstrap|people)$/;

/** Runs one action and wraps what happened. A refusal is an answer, never a throw. */
export async function answer(
  server: Server,
  caller: Caller,
  request: {
    actionId?: unknown;
    input?: unknown;
    knownDigest?: unknown;
    knownPosts?: unknown;
    knownDirectory?: unknown;
  },
  resourceId: string,
  /** Told about a failure nobody planned for, so the host can log it. The caller only ever sees a plain sentence. */
  report: (actionId: string, error: unknown) => void = (actionId, error) =>
    console.error("action failed", actionId, error instanceof Error ? error.message : error),
): Promise<ActionEnvelope> {
  const actionId = typeof request.actionId === "string" ? request.actionId : "";
  const input =
    request.input && typeof request.input === "object" && !Array.isArray(request.input)
      ? (request.input as Record<string, unknown>)
      : {};
  try {
    const action = actionId.replace(/^studio\./, "cloud.");
    const page =
      action === "cloud.state.read" || action === "cloud.post.thread.read"
        ? await server.readPage(caller, action, input, request.knownDigest)
        : null;
    const data = page ? page.data : await server.handle(caller, actionId, input);
    // A finished upload answers as the file it made, which is how the screens learn its id.
    const made = actionId === "artifact.upload.complete" ? (data as { artifactId?: string } | null)?.artifactId : null;
    if (!READ.test(actionId)) return { ok: true, value: { resourceId: made ?? resourceId, status: "completed", data } };
    const digest = page?.digest ?? digestOf(data);
    if (request.knownDigest === digest) return { ok: true, unchanged: true, digest };
    if (/^(studio|cloud)\.post\.thread\.read$/.test(actionId) && Array.isArray(request.knownPosts)) {
      const thread = data as { replies: FeedState["posts"] };
      const held = new Set(request.knownPosts.slice(0, 500));
      const postVersions = thread.replies.map(digestOf);
      const delta: ThreadDelta = {
        postVersions,
        replies: thread.replies.map((post, i) => (held.has(postVersions[i]) ? null : post)),
      };
      return { ok: true, value: { resourceId, status: "completed", data: { ...thread, ...delta } }, digest };
    }
    // Build the reader's authorized page first. Versions never grant access,
    // and include changes to likes, widget answers and the reader's permissions.
    if (/^(studio|cloud)\.state\.read$/.test(actionId) && Array.isArray(request.knownPosts)) {
      const page = data as FeedState;
      const held = new Set(request.knownPosts.slice(0, historyLimit));
      const { actors, agents, topics, ...rest } = page;
      const directory = { actors, agents, topics };
      const directoryVersion = digestOf(directory);
      const postVersions = page.posts.map(digestOf);
      const delta: FeedPostDelta = {
        directoryVersion,
        postVersions,
        posts: page.posts.map((post, i) => (held.has(postVersions[i]) ? null : post)),
      };
      return {
        ok: true,
        value: {
          resourceId,
          status: "completed",
          data: { ...(request.knownDirectory === directoryVersion ? rest : page), ...delta },
        },
        digest,
      };
    }
    return { ok: true, value: { resourceId, status: "completed", data }, digest };
  } catch (error) {
    if (error instanceof ActionInputError)
      return {
        ok: false,
        error: error.actionError,
        message: error.actionError.message,
        status:
          error.actionError.code === "not_found" ? 404 : error.actionError.code === "revision_conflict" ? 409 : 400,
      };
    if (error instanceof ZodError) {
      const refusal = invalidInputError(error, input);
      return { ok: false, error: refusal, message: refusal.message, status: 400 };
    }
    report(actionId, error);
    const message = "Something went wrong on the workspace's server. Try again.";
    return { ok: false, error: { code: "execution_failed", message }, message, status: 500 };
  }
}
