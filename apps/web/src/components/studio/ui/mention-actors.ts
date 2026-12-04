"use client";
import { createContext } from "react";
import { cloudTagStudioHint, type CloudActor, type CloudPost } from "@zo-feed/contracts";

/** Contacts and Spaces this viewer knows, keyed by lowercased handle. */
export const MentionActors = createContext<ReadonlyMap<string, CloudActor>>(new Map());

/**
 * The tags of the Post being shown, resolved in its own Studio (ADR 0055),
 * and the hint they carry when that isn't the reader's Studio. Null for a
 * Post from an older server, whose tags read as the reader's own.
 */
export interface PostTags {
  readonly tags: ReadonlyMap<string, { readonly id: string; readonly name: string }>;
  /** "in Olive’s Studio", or null in the reader's own Studio. */
  readonly hint: string | null;
}
export const PostTagScope = createContext<PostTags | null>(null);

/** The workspace tags the Post being shown writes in its text: each tag's name, by the word after its `#`. */
export const PostHashtags = createContext<ReadonlyMap<string, string>>(new Map());
const NO_HASHTAGS: ReadonlyMap<string, string> = new Map();
export function postHashtags(post: Pick<CloudPost, "workspaceTags">): ReadonlyMap<string, string> {
  const written = (post.workspaceTags ?? []).filter((tag) => tag.token);
  return written.length ? new Map(written.map((tag) => [tag.token!.toLowerCase(), tag.name])) : NO_HASHTAGS;
}

/** A Post's tags as MentionText reads them, or null when the server sent none. */
export function postTags(post: Pick<CloudPost, "tags" | "tagStudio">): PostTags | null {
  if (post.tags === undefined) return null;
  return {
    tags: new Map(post.tags.map((tag) => [tag.handle.toLowerCase(), { id: tag.id, name: tag.name }])),
    hint: post.tagStudio ? cloudTagStudioHint(post.tagStudio) : null,
  };
}
