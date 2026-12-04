"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CloudActor, CloudResolvedReference, CloudWorkspaceTag } from "@zo-feed/contracts";
import { POST_HASHTAG } from "../../../shared/post-text";
import { Icon } from "../icons";
import { zoResourceKind } from "./zo-resources";
import { Dialog } from "./dialog";
import { Avatar } from "./primitives";
import { isSendShortcut, pastedImages } from "./composer-input";
import {
  rankMentions,
  prunedTags,
  tagRanges,
  useMentions,
  type MentionAnchor,
  type MentionOption,
  type MentionTag,
  type TagCandidate,
} from "./mentions";
import s from "../studio-app.module.css";

export { mentionQuery } from "./mentions";

/**
 * Post composition layout. Tags show as highlighted names; the caller turns
 * them into `@handle` when posting (`serializeTags`). Uploads, references and
 * publishing stay with the caller.
 */
export function Composer({
  actor,
  title = "New post",
  text,
  tags = [],
  onText,
  onClose,
  children,
  headerAction,
  tools,
  footer,
  notice,
  mentionPeople,
  mentionSpaces,
  mentionResources,
  onResource,
  workspaceTags,
  onSubmit,
  onPasteImages,
  pendingFiles = 0,
  placeholder,
  inline = false,
  disabled = false,
  posting = false,
}: {
  actor: CloudActor;
  title?: string;
  text: string;
  tags?: readonly MentionTag[];
  /** The new text, with the tags still in it. */
  onText: (text: string, tags: MentionTag[]) => void;
  onClose: () => void;
  children?: ReactNode;
  /** Shown opposite Cancel in the dialog, or beside it in an inline reply. */
  headerAction?: ReactNode;
  /** Shown at the bottom left, such as the + menu. */
  tools: ReactNode;
  /** Shown at the bottom right, such as the Post button. */
  footer: ReactNode;
  /** A line just above the footer, such as who won't see the post. */
  notice?: ReactNode;
  /**
   * People and agents who can be tagged; tagging notifies people if they can
   * see the post, and asks an agent that can be asked there.
   */
  mentionPeople?: ((query: string) => Promise<TagCandidate[]>) | undefined;
  /** Spaces that can be tagged; the assistant decides if the post goes there. */
  mentionSpaces?: ((query: string) => CloudActor[]) | undefined;
  /** What the Zo workspace holds that matches: Websites, databases, files. Offered after people and Spaces. */
  mentionResources?: ((query: string) => Promise<CloudResolvedReference[]>) | undefined;
  /** A Zo resource was picked from the @ list: its name is written in the text and it goes with the post. */
  onResource?: ((resource: CloudResolvedReference) => void) | undefined;
  /**
   * The workspace's tags, the most used first. Typing `#` looks one up and
   * writes its word, and a tag's word in the text is highlighted.
   */
  workspaceTags?: (() => Promise<CloudWorkspaceTag[]>) | undefined;
  /** Sends the post on ⌘↵ (Ctrl+Enter elsewhere); omitted while it can't be sent. */
  onSubmit?: (() => void) | undefined;
  /** Takes pictures pasted into the text; omitted where files can't be added. */
  onPasteImages?: ((files: File[]) => void) | undefined;
  /** Files already waiting, so pasted pictures are numbered after them. */
  pendingFiles?: number;
  placeholder?: string | undefined;
  inline?: boolean;
  /** Holds typing back, such as while the draft's files are read in. */
  disabled?: boolean;
  /**
   * True while the post is on its way: what's being posted can't change, and
   * it can't be cancelled until it's posted. Like the iOS sheet.
   */
  posting?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (inline) field.current?.focus();
  }, [inline]);
  // Typing starts at once: if the field opened disabled, it takes focus as soon as it can,
  // unless the person has moved on to another field.
  const openedDisabled = useRef(disabled);
  useEffect(() => {
    if (disabled || !openedDisabled.current) return;
    openedDisabled.current = false;
    const active = document.activeElement;
    if (!(
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      (active as HTMLElement | null)?.isContentEditable
    ))
      field.current?.focus();
  }, [disabled]);
  // The field is as tall as its text whenever the text changes, typed or chosen from a list.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [text]);
  /** Where the character at `start` is drawn, read from the copy of the text that shows the tags. */
  const anchor = useCallback((start: number): MentionAnchor | null => {
    const copy = backdrop.current;
    if (!copy) return null;
    const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    let left = start;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (left < length) {
        const range = document.createRange();
        range.setStart(node, left);
        range.setEnd(node, left + 1);
        const box = range.getClientRects()[0] ?? range.getBoundingClientRect();
        return box.height ? { left: box.left, top: box.top, bottom: box.bottom } : null;
      }
      left -= length;
    }
    return null;
  }, []);
  const canTag = !!mentionPeople || !!mentionSpaces;
  type Option = MentionOption & { actor?: CloudActor; resource?: CloudResolvedReference };
  const search = useCallback(
    async (query: string): Promise<Option[]> => {
      const spaces = mentionSpaces?.(query) ?? [];
      let people: TagCandidate[] = [];
      try {
        people = mentionPeople ? await mentionPeople(query) : [];
      } catch (error) {
        if (!spaces.length) throw error;
      }
      return rankMentions<TagCandidate>([...people, ...spaces], query)
        .slice(0, 8)
        .map((actor): Option => ({
          id: actor.id,
          label: actor.name,
          handle: actor.handle,
          detail: actor.detail,
          badge: <Avatar actor={actor} small />,
          actor,
          kind: actor.kind,
        }));
    },
    [mentionPeople, mentionSpaces],
  );
  // Zo is asked once there is something to look for. It answers after the people do and is listed under them.
  const searchZo = useCallback(
    async (query: string): Promise<Option[]> => {
      if (!mentionResources || query.trim().length < 2) return [];
      const found = await Promise.race([
        mentionResources(query),
        new Promise<CloudResolvedReference[]>((resolve) => setTimeout(() => resolve([]), 4000)),
      ]);
      return found.slice(0, 6).map((resource): Option => {
        const kind = zoResourceKind(resource.resourceType);
        return {
          id: resource.id,
          label: resource.label,
          // The list is keyed by handle; a resource has none, so its id stands in and is never shown.
          handle: resource.id,
          unhandled: true,
          detail: kind.label,
          badge: (
            <span className={s.mentionResource}>
              <Icon name={kind.icon} size={16} />
            </span>
          ),
          resource,
        };
      });
    },
    [mentionResources],
  );
  const mentions = useMentions({
    field,
    text,
    anchor,
    more: canTag && mentionResources && onResource ? searchZo : undefined,
    moreLabel: "Zo",
    insertName: true,
    onText: (next, chosen) => {
      const tag = chosen?.actor && {
        id: chosen.id,
        name: chosen.label,
        handle: chosen.handle,
        kind: chosen.actor.kind,
      };
      onText(next, prunedTags(next, tag ? [...tags.filter((t) => t.id !== tag.id), tag] : tags));
      // A Zo resource is not a tag: its name stays as words, and it rides with the post.
      if (chosen?.resource) onResource?.(chosen.resource);
    },
    search: canTag ? search : undefined,
    label: mentionResources ? "People, Spaces and Zo resources" : "People and Spaces to tag",
  });
  // The tags already read, for highlighting. A lookup reads them again, so a tag made in Zo since then turns up.
  const [knownTags, setKnownTags] = useState<readonly CloudWorkspaceTag[]>([]);
  useEffect(() => {
    if (!workspaceTags) return;
    let current = true;
    workspaceTags().then(
      (found) => current && setKnownTags(found),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [workspaceTags]);
  const searchTags = useCallback(
    async (query: string): Promise<MentionOption[]> => {
      const all = await workspaceTags!();
      setKnownTags(all);
      const typed = query.trim().toLowerCase();
      const word = typed.replace(/[^a-z0-9]+/gu, "_");
      const starts = (tag: CloudWorkspaceTag) =>
        tag.name.toLowerCase().startsWith(typed) || tag.token.startsWith(word) ? 0 : 1;
      return all
        .filter((tag) => !typed || tag.name.toLowerCase().includes(typed) || tag.token.includes(word))
        .sort((a, b) => starts(a) - starts(b))
        .slice(0, 8)
        .map((tag) => ({
          id: tag.id,
          label: tag.name,
          handle: tag.token,
          detail: tag.posts ? `${tag.posts === 1 ? "1 Post" : `${tag.posts} Posts`}` : "Workspace tag",
          badge: (
            <span className={s.mentionResource} aria-hidden>
              #
            </span>
          ),
        }));
    },
    [workspaceTags],
  );
  const hashtags = useMentions({
    field,
    text,
    anchor,
    sigil: "#",
    ranked: false,
    onText: (next) => onText(next, prunedTags(next, tags)),
    search: workspaceTags ? searchTags : undefined,
    label: "Workspace tags",
  });
  // The textarea's own text is transparent; this shows it, with tags highlighted.
  const segments: ReactNode[] = [];
  let at = 0;
  const marked = tagRanges(text, tags).map(({ start, end }) => ({ start, end }));
  const tagWords = new Set(knownTags.map((tag) => tag.token));
  if (tagWords.size)
    for (const match of text.matchAll(POST_HASHTAG)) {
      const start = match.index + match[1]!.length,
        end = start + match[2]!.length;
      if (tagWords.has(match[2]!.slice(1).toLowerCase()) && !marked.some((r) => start < r.end && end > r.start))
        marked.push({ start, end });
    }
  marked.sort((a, b) => a.start - b.start);
  for (const { start, end } of marked) {
    segments.push(
      text.slice(at, start),
      <mark key={start} className={s.taggedName}>
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  segments.push(text.slice(at));
  const contents = (
    <>
      <div className={s.composer}>
        <Avatar actor={actor} />
        <div className={s.composerContent}>
          <div className={s.composerMeta}>
            <strong>{actor.name}</strong>
          </div>
          <div className={s.taggedField}>
            <div ref={backdrop} className={`${s.textarea} ${s.taggedBackdrop}`} aria-hidden>
              {segments}
              {/* A trailing newline would otherwise collapse. */}
              {"​"}
            </div>
            <textarea
              disabled={disabled || posting}
              ref={field}
              data-autofocus
              rows={1}
              className={`${s.textarea} ${s.taggedInput}`}
              placeholder={
                placeholder ??
                (canTag
                  ? workspaceTags
                    ? "What’s new? Type @ to tag someone or a Space, # to add a tag"
                    : "What’s new? Type @ to tag someone or a Space"
                  : "What’s new?")
              }
              aria-label={inline ? "Reply text" : "Post text"}
              {...(hashtags.open ? hashtags.fieldProps : mentions.fieldProps)}
              value={text}
              onChange={(e) => {
                onText(e.target.value, prunedTags(e.target.value, tags));
                mentions.track(e.target);
                hashtags.track(e.target);
              }}
              onScroll={(e) => {
                if (backdrop.current) backdrop.current.scrollTop = e.currentTarget.scrollTop;
              }}
              onSelect={(e) => {
                mentions.track(e.currentTarget);
                hashtags.track(e.currentTarget);
              }}
              onFocus={(e) => {
                mentions.track(e.currentTarget, true);
                hashtags.track(e.currentTarget, true);
              }}
              onKeyDown={(e) => {
                if (
                  isSendShortcut({
                    key: e.key,
                    metaKey: e.metaKey,
                    ctrlKey: e.ctrlKey,
                    altKey: e.altKey,
                    shiftKey: e.shiftKey,
                    isComposing: e.nativeEvent.isComposing,
                  })
                ) {
                  // Never a newline, even when there's nothing to send yet.
                  e.preventDefault();
                  onSubmit?.();
                  return;
                }
                if (!hashtags.onKeyDown(e) && !mentions.onKeyDown(e) && inline && e.key === "Escape") {
                  e.preventDefault();
                  if (!posting) onClose();
                }
              }}
              onPaste={(e) => {
                if (!onPasteImages) return;
                const images = pastedImages(e.clipboardData, pendingFiles);
                if (!images.length) return;
                // A copied picture often carries its name or address as text too; attach only the picture.
                e.preventDefault();
                onPasteImages(images);
              }}
            />
          </div>
          {mentions.list}
          {hashtags.list}
          {/* Everything that changes the post: its files, parts, references and draft sync choices. */}
          <fieldset className={s.composerFields} disabled={posting}>
            {children}
          </fieldset>
        </div>
      </div>
      {notice && (
        <p className={s.composerNotice} role="status">
          {notice}
        </p>
      )}
      <div className={s.dialogFooter}>
        <div className={s.composerTools}>{tools}</div>
        <div className={s.composerActions}>
          {inline && (
            <button type="button" className={s.cancelButton} disabled={posting} onClick={onClose}>
              Cancel
            </button>
          )}
          {inline && headerAction}
          {footer}
        </div>
      </div>
    </>
  );
  return inline ? (
    <section
      className={s.inlineComposer}
      aria-label="New reply"
      data-has-content={!!text.trim() || pendingFiles > 0 || !!onSubmit}
    >
      {contents}
    </section>
  ) : (
    <Dialog composer title={title} onClose={onClose} closeDisabled={posting} headerAction={headerAction}>
      {contents}
    </Dialog>
  );
}
