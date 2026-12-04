"use client";
import { RecentItemSpaceContext } from "../use-recent-items";
import { PostAttribution } from "./post-attribution";
import { usePostExposure } from "../use-feed-signals";
import { OrderedPostBody } from "./ordered-post-body";
import { Children, cloneElement, isValidElement, useContext, useId, useMemo, useState, type ReactNode } from "react";
import { MentionActors, PostHashtags, PostTagScope, postHashtags, postTags } from "./mention-actors";
export { MentionActors } from "./mention-actors";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  cloudPostViaLogo,
  cloudPostViaText,
  cloudActorDisplayName,
  type CloudActivity,
  type CloudPost,
  type CloudQuotedPost,
  type CloudAttachment,
  type CloudResolvedReference,
} from "@zo-feed/contracts";
import { Avatar } from "./primitives";
import { Menu } from "./menu";
import { VerificationBadge } from "./verification-badge";
import { TextLinkPreviews, withoutPreviewedLinks, type LinkPreviewFixture } from "./link-preview";
import { CloudImage } from "./cloud-image";
import { AttachmentGallery } from "./attachments";
import { age } from "./format";
import { postPreview } from "./post-preview";
import { ReferenceChips } from "../reference-chips";
import { POST_HASHTAG, POST_TAG } from "../../../shared/post-text";
import { Icon } from "../icons";
import s from "../studio-app.module.css";

// What happened, where, and how often, for entries recorded from Studio activity.
function ActivityMeta({ activity }: { activity: NonNullable<CloudPost["activity"]> }) {
  const parts = [activity.actorName, activity.count > 1 ? `${activity.count} times` : null].filter(
    (part): part is string => Boolean(part),
  );
  if (!parts.length) return null;
  return (
    <div className={s.postStatus} data-activity={activity.verb}>
      <span className={s.statusDot} />
      {parts.join(" · ")}
    </div>
  );
}

/**
 * An activity entry's sentence with the person, space or item it is about
 * shown as a tag that opens it, like an @tag in a post ("Gave @Jordan Lee access").
 */
export function ActivityText({
  text,
  activity,
  onSubject,
}: {
  text: string;
  activity: CloudActivity;
  onSubject?: (() => void) | undefined;
}) {
  const name = activity.subjectName;
  const at = name ? text.indexOf(name) : -1;
  if (!onSubject || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <button
        type="button"
        className={`${s.mention} ${s.activityTag}`}
        onClick={(event) => {
          event.stopPropagation();
          onSubject();
        }}
      >
        {name}
      </button>
      {text.slice(at + name.length)}
    </>
  );
}

export type PostAction = "open" | "reply" | "like" | "likes" | "share" | "edit" | "hide" | "mute";
const actionCount = new Intl.NumberFormat(undefined, { notation: "compact" });
export function PostCard({
  post,
  linkPreviewFixtures,
  onAction,
  onActor,
  onArtifact,
  hiddenArtifactId,
  onReference,
  onActivitySubject,
  busy = false,
  variant = "feed",
  fullText = variant === "focused",
  showsThreadLine = variant === "context",
  connectsFromPrevious = false,
  replyingTo,
  onDelete,
  canEdit = !!onDelete,
  onMove,
  onSeen,
}: {
  post: CloudPost;
  /** In a whole conversation, whom a reply to a reply answers: "Replying to Sam". */
  replyingTo?: string | undefined;
  onSeen?: ((post: Pick<CloudPost, "id" | "revision">) => void) | undefined;
  linkPreviewFixtures?: Record<string, LinkPreviewFixture>;
  /** Opens what an activity entry is about, when the viewer can open it. */
  onActivitySubject?: ((activity: CloudActivity) => (() => void) | undefined) | undefined;
  onAction?: ((action: PostAction, post: CloudPost) => void) | undefined;
  onActor?: ((id: string) => void) | undefined;
  /** Opens an attachment; the post comes along so viewers can show where it came from. */
  onArtifact?: ((artifact: CloudAttachment, post: CloudPost) => void) | undefined;
  /** An attachment already on screen, such as the one the artifact viewer shows. */
  hiddenArtifactId?: string | undefined;
  onReference?: ((reference: CloudResolvedReference) => void) | undefined;
  busy?: boolean;
  variant?: "feed" | "context" | "focused";
  /** Shows all of a long post, as its own page does; feeds show a preview with Show more. */
  fullText?: boolean;
  showsThreadLine?: boolean;
  connectsFromPrevious?: boolean;
  canEdit?: boolean;
  onDelete?: (() => void) | undefined;
  /** Opens the choice of Space to move the post to, for someone who may move it. */
  onMove?: (() => void) | undefined;
}) {
  const action = (type: PostAction) => onAction?.(type, post);
  const exposure = usePostExposure(post, onSeen);
  // Links shown as preview cards don't need repeating in the text.
  const fullPostText = withoutPreviewedLinks(post.text);
  const preview = fullText || post.activity ? null : postPreview(fullPostText);
  const [showingAll, setShowingAll] = useState(false);
  const text = preview && !showingAll ? preview : fullPostText;
  const onSubject = post.activity ? onActivitySubject?.(post.activity) : undefined;
  const via = cloudPostViaText(post);
  const navigable = variant !== "focused" && !!onAction;
  const widgetPost = (id: string) => (
    <PostCard
      post={post}
      hiddenArtifactId={id}
      canEdit={canEdit}
      onDelete={onDelete}
      onMove={onMove}
      onAction={onAction}
      onActor={onActor}
      onArtifact={onArtifact}
      onReference={onReference}
      onActivitySubject={onActivitySubject}
      busy={busy}
    />
  );
  // Its tags read in its own Studio, with a hint when that isn't the reader's (ADR 0055).
  const tagScope = postTags(post);
  const hashtags = useMemo(() => postHashtags(post), [post]);
  return (
    <RecentItemSpaceContext.Provider value={post.destination.kind === "space" ? post.destination.id : undefined}>
      <PostHashtags.Provider value={hashtags}>
        <PostTagScope.Provider value={tagScope}>
          <article
            ref={exposure}
            className={`${s.post} ${variant === "context" ? s.contextPost : variant === "focused" ? s.focusedPost : ""}`}
            data-thread-focus={variant === "focused" ? "true" : undefined}
            data-thread-line={showsThreadLine || undefined}
            data-thread-incoming={connectsFromPrevious || undefined}
            aria-label={`Post by ${post.author.name}`}
            tabIndex={navigable ? 0 : undefined}
            onClick={
              navigable
                ? (event) => {
                    const target = event.target instanceof Element ? event.target : null;
                    if (
                      target?.closest(
                        "a,button,input,select,textarea,summary,video,audio,[role=button],[role=checkbox],[contenteditable=true],[data-post-interactive]",
                      )
                    )
                      return;
                    if (window.getSelection()?.toString()) return;
                    action("open");
                  }
                : undefined
            }
            onKeyDown={
              navigable
                ? (event) => {
                    if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      action("open");
                    }
                  }
                : undefined
            }
          >
            {onActor ? (
              <button
                className={`${s.iconButton} ${s.postAvatar}`}
                aria-label={`View ${post.author.name}`}
                onClick={() => onActor(post.author.id)}
              >
                <Avatar actor={post.author} />
              </button>
            ) : (
              <a className={s.postAvatar} href={`/?actor=${encodeURIComponent(post.author.id)}`}>
                <Avatar actor={post.author} />
              </a>
            )}
            <div className={s.postBody}>
              {replyingTo ? (
                <p className={s.postReason}>Replying to {replyingTo}</p>
              ) : (
                post.reason &&
                post.reason.kind !== "replied" &&
                post.reason.kind !== "from_person" && <p className={s.postReason}>{post.reason.label}</p>
              )}
              <div className={s.postHeading}>
                <span className={s.postAuthor}>
                  {onActor ? (
                    <button className={s.author} onClick={() => onActor(post.author.id)}>
                      {post.author.name}
                    </button>
                  ) : (
                    <a className={s.author} href={`/?actor=${encodeURIComponent(post.author.id)}`}>
                      {post.author.name}
                    </a>
                  )}
                  <VerificationBadge verified={post.author.verified === true} />
                </span>
                {post.destination.id !== post.author.id &&
                  (onActor ? (
                    <button className={s.spaceLink} onClick={() => onActor(post.destination.id)}>
                      <Icon name="arrow" size={14} />
                      <span>{post.destination.name}</span>
                    </button>
                  ) : (
                    <a className={s.spaceLink} href={`/?actor=${encodeURIComponent(post.destination.id)}`}>
                      <Icon name="arrow" size={14} />
                      <span>{post.destination.name}</span>
                    </a>
                  ))}
                <time className={s.muted} dateTime={post.createdAt} title={new Date(post.createdAt).toLocaleString()}>
                  {age(post.createdAt)}
                </time>
                {post.editedAt && (
                  <time className={s.muted} dateTime={post.editedAt} title={new Date(post.editedAt).toLocaleString()}>
                    Edited
                  </time>
                )}
                {onAction && (
                  <Menu
                    label="Post options"
                    className={`${s.iconButton} ${s.postMenu}`}
                    items={[
                      ...(canEdit ? [{ label: "Edit post", onSelect: () => action("edit") }] : []),
                      {
                        label: "Copy link",
                        icon: "link",
                        onSelect: () => action("share"),
                      },
                      ...(onActor && post.destination.kind === "space"
                        ? [
                            {
                              label: "View space",
                              icon: "square" as const,
                              onSelect: () => onActor(post.destination.id),
                            },
                          ]
                        : []),
                      ...(onMove ? [{ label: "Move to…", disabled: busy, onSelect: onMove }] : []),
                      ...(onDelete
                        ? [
                            {
                              label: "Delete post",
                              icon: "delete" as const,
                              disabled: busy,
                              separator: true,
                              onSelect: onDelete,
                            },
                          ]
                        : []),
                    ]}
                  />
                )}
              </div>
              {post.body ? (
                <OrderedPostBody
                  body={post.body}
                  artifacts={post.artifacts}
                  hiddenArtifactId={hiddenArtifactId}
                  onOpen={onArtifact && ((a) => onArtifact(a, post))}
                  widgetPost={widgetPost}
                  linkPreviews={{
                    fixtures: linkPreviewFixtures,
                    attachedIds: [
                      ...post.artifacts.map((artifact) => artifact.id),
                      ...(hiddenArtifactId ? [hiddenArtifactId] : []),
                    ],
                    onArtifact:
                      onReference &&
                      ((artifact) =>
                        onReference({ kind: "artifact", id: artifact.id, label: artifact.name, available: true })),
                  }}
                />
              ) : (
                <>
                  {text && post.activity && onSubject ? (
                    // The tag is its own link, so the sentence isn't a button here.
                    <p className={s.text}>
                      <ActivityText text={text} activity={post.activity} onSubject={onSubject} />
                    </p>
                  ) : (
                    text && (
                      <PostMarkdown
                        text={text}
                        onActor={onActor}
                        onText={variant !== "focused" && onAction ? () => action("open") : undefined}
                        textHref={variant !== "focused" ? `/p/${post.id}` : undefined}
                      />
                    )
                  )}
                  {preview && (
                    <button
                      type="button"
                      className={s.showMore}
                      aria-expanded={showingAll}
                      onClick={() => setShowingAll(!showingAll)}
                    >
                      {showingAll ? "Show less" : "Show more"}
                    </button>
                  )}
                  {post.activity && <ActivityMeta activity={post.activity} />}
                  <TextLinkPreviews
                    widgetPost={widgetPost}
                    text={post.text}
                    attachedIds={[
                      ...post.artifacts.map((artifact) => artifact.id),
                      ...(hiddenArtifactId ? [hiddenArtifactId] : []),
                    ]}
                    fixtures={linkPreviewFixtures}
                    onArtifact={
                      onReference &&
                      ((artifact) =>
                        onReference({ kind: "artifact", id: artifact.id, label: artifact.name, available: true }))
                    }
                  />
                  {post.quotedPost && (
                    <PostTagScope.Provider value={null}>
                      <QuotedPost
                        quote={post.quotedPost}
                        onOpen={
                          onReference &&
                          (() =>
                            onReference({
                              kind: "post",
                              id: post.quotedPost!.id,
                              label: "Quoted post",
                              available: true,
                            }))
                        }
                      />
                    </PostTagScope.Provider>
                  )}
                  <AttachmentGallery
                    widgetPost={widgetPost}
                    artifacts={
                      hiddenArtifactId ? post.artifacts.filter((a) => a.id !== hiddenArtifactId) : post.artifacts
                    }
                    onOpen={onArtifact && ((artifact) => onArtifact(artifact, post))}
                  />
                </>
              )}
              {/* What the Post points at in Zo: a Website, a database, a file. People and Spaces are in its text. */}
              {onReference && post.references.some((reference) => reference.kind === "resource") && (
                <ReferenceChips
                  refs={post.references.filter((reference) => reference.kind === "resource")}
                  onOpen={onReference}
                />
              )}
              {tagScope?.hint && post.tags?.length ? <p className={s.tagStudioHint}>Tags {tagScope.hint}</p> : null}
              {(onAction || via || post.attribution) && (
                <div className={s.postActions}>
                  {onAction && (
                    <>
                      <button
                        aria-label={countedAction(post.liked ? "Unlike" : "Like", post.likes)}
                        aria-pressed={post.liked}
                        className={post.liked ? s.liked : ""}
                        disabled={busy}
                        onClick={() => action("like")}
                      >
                        <Icon name="heart" size={20} filled={post.liked} />
                      </button>
                      {post.likes > 0 && (
                        <button aria-label={`See who liked this Post (${post.likes})`} onClick={() => action("likes")}>
                          {actionCount.format(post.likes)}
                        </button>
                      )}
                      <button
                        aria-label={countedAction(
                          post.destination.canPost === false ? "View replies" : "Reply",
                          post.replies,
                        )}
                        onClick={() => action(post.destination.canPost === false ? "open" : "reply")}
                      >
                        <Icon name="reply" size={20} />
                        {post.replies > 0 && <span>{actionCount.format(post.replies)}</span>}
                      </button>
                    </>
                  )}
                  {post.attribution?.requester || post.attribution?.agent || post.attribution?.connection ? (
                    <PostAttribution post={post} onActor={onActor} />
                  ) : (
                    via && <PostVia post={post} text={via} />
                  )}
                </div>
              )}
              <AgentReplies replies={post.agentReplies ?? []} />
            </div>
          </article>
        </PostTagScope.Provider>
      </PostHashtags.Provider>
    </RecentItemSpaceContext.Provider>
  );
}

/**
 * Agents tagged in this Post that could not answer. While an agent writes,
 * a Post shows nothing: its answer, when it comes, is an ordinary reply.
 */
/**
 * Under a Post whose tagged agent could not reply: a small warning mark, and
 * what went wrong once it is pressed. Nothing shows while an agent writes.
 */
function AgentReplies({ replies }: { replies: NonNullable<CloudPost["agentReplies"]> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  // Each workspace runs its own server, and an older one also lists agents still writing: those are not shown.
  const failed = replies.filter((reply) => (reply.state as string) === "failed");
  if (!failed.length) return null;
  const names = new Intl.ListFormat(undefined, { type: "conjunction" }).format(failed.map((reply) => reply.name));
  return (
    <div className={s.agentReplies}>
      <button
        type="button"
        className={s.agentReplyIssue}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${names} couldn’t reply. ${open ? "Hide" : "Show"} why`}
        title={`${names} couldn’t reply`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((shown) => !shown);
        }}
      >
        <Icon name="alert" size={16} />
      </button>
      {open && (
        <div id={id} role="status" className={s.agentReplyWhy}>
          {failed.map((reply) => (
            <p key={reply.agentId}>{reply.reason ?? `${reply.name} couldn’t reply.`}</p>
          ))}
          <p className={s.muted}>Tag {failed.length === 1 ? "it" : "them"} in a reply to try again.</p>
        </div>
      )}
    </div>
  );
}

/**
 * How the post came, in its lower-right corner: a logo for Claude
 * and Codex/OpenAI, or the source's name otherwise.
 */
function PostVia({ post, text }: { post: CloudPost; text: string }) {
  const logo = cloudPostViaLogo(post);
  return (
    <span className={s.postVia} data-via={post.via?.kind}>
      {logo ? (
        <>
          <span
            role="img"
            aria-label={text}
            title={post.via?.label ?? undefined}
            className={s.postViaLogo}
            data-logo={logo}
          >
            <Icon name={logo} size={16} />
          </span>
        </>
      ) : (
        text.replace(/^via /u, "")
      )}
    </span>
  );
}

function PostMarkdownLink({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** Markdown retains Post typography and tags; raw HTML and nested links stay inert. */
export function PostMarkdown(props: Parameters<typeof MentionText>[0]) {
  const tagged = (children: ReactNode): ReactNode =>
    Children.map(children, (child) => {
      if (typeof child === "string") return <MentionText {...props} text={child} />;
      if (
        !isValidElement<{ children?: ReactNode }>(child) ||
        child.type === PostMarkdownLink ||
        ["a", "code", "pre", "img"].includes(String(child.type))
      )
        return child;
      return cloneElement(child, {}, tagged(child.props.children));
    });
  return (
    <div className={`${s.postText} ${s.postMarkdown}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p>{tagged(children)}</p>,
          h1: ({ children }) => <h1>{tagged(children)}</h1>,
          h2: ({ children }) => <h2>{tagged(children)}</h2>,
          h3: ({ children }) => <h3>{tagged(children)}</h3>,
          li: ({ children }) => <li>{tagged(children)}</li>,
          a: PostMarkdownLink,
          img: ({ alt }) => <span>{alt}</span>,
          table: ({ children }) => (
            <div className={s.postTable}>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {props.text}
      </ReactMarkdown>
    </div>
  );
}

/** Inline tags and surrounding text are separate controls, never nested links or buttons. */
export function MentionText({
  text,
  onActor,
  onText,
  textHref,
}: {
  text: string;
  onActor?: ((id: string) => void) | undefined;
  onText?: (() => void) | undefined;
  textHref?: string | undefined;
}) {
  const actors = useContext(MentionActors);
  // A Post's own tags, from its Studio, come first (ADR 0055).
  const scope = useContext(PostTagScope);
  // The workspace tags this Post's text writes, shown by their names.
  const hashtags = useContext(PostHashtags);
  const parts: ReactNode[] = [];
  const plainText = (value: string, key: number) =>
    !value ? null : textHref ? (
      <a
        key={key}
        href={textHref}
        onClick={
          onText &&
          ((event) => {
            event.preventDefault();
            if (!window.getSelection()?.toString()) onText();
          })
        }
      >
        {value}
      </a>
    ) : (
      value
    );
  let last = 0;
  // Each @ tag and each workspace tag, in the order the text has them.
  const marks = [...text.matchAll(POST_TAG)].map((match) => ({
    start: match.index + match[1]!.length,
    word: match[2]!,
  }));
  if (hashtags.size)
    for (const match of text.matchAll(POST_HASHTAG))
      if (hashtags.has(match[2]!.slice(1).toLowerCase()))
        marks.push({ start: match.index + match[1]!.length, word: match[2]! });
  marks.sort((a, b) => a.start - b.start);
  for (const { start, word } of marks) {
    if (start < last) continue;
    parts.push(plainText(text.slice(last, start), last));
    if (word.startsWith("#")) {
      parts.push(
        <span key={`hashtag-${start}`} className={s.postTag}>
          #{hashtags.get(word.slice(1).toLowerCase())}
        </span>,
      );
      last = start + word.length;
      continue;
    }
    const handle = word;
    const key = handle.slice(1).toLowerCase();
    const known = actors.get(key);
    const actor = scope ? scope.tags.get(key) : known && { id: known.id, name: cloudActorDisplayName(known) };
    const shown = actor ? actor.name : handle;
    const title = scope?.hint && actor ? `${shown} ${scope.hint}` : undefined;
    const label = scope?.hint && actor ? `${shown}, ${scope.hint}` : undefined;
    parts.push(
      actor && onActor ? (
        <button
          key={`tag-${start}`}
          type="button"
          className={`${s.mention} ${s.activityTag}`}
          title={title}
          aria-label={label}
          onClick={(event) => {
            event.stopPropagation();
            onActor(actor.id);
          }}
        >
          {shown}
        </button>
      ) : actor || !scope ? (
        <span key={`tag-${start}`} className={s.mention} title={title} aria-label={label}>
          {shown}
        </span>
      ) : (
        // A tag its Studio doesn't know stays as written.
        <span key={`tag-${start}`} title={title}>
          {shown}
        </span>
      ),
    );
    last = start + handle.length;
  }
  parts.push(plainText(text.slice(last), last));
  return <>{parts}</>;
}

/** A quoted original has its own boundary and opens its thread, as on Threads. */
export function QuotedPost({
  quote,
  onOpen,
  sharedInChat = false,
}: {
  quote: CloudQuotedPost;
  onOpen?: (() => void) | undefined;
  sharedInChat?: boolean;
}) {
  const original = quote.post;
  const cardClass = sharedInChat ? `${s.quotedPost} ${s.sharedPost}` : s.quotedPost;
  if (!original) return <div className={cardClass}>This post is unavailable.</div>;
  const image = original.artifacts.find((a) => a.mimeType?.startsWith("image/"));
  const media = image && (
    <CloudImage
      className={s.quotedPostMedia}
      src={image.url}
      image={image.image}
      sizes={sharedInChat ? "320px" : "(max-width: 640px) 100vw, 560px"}
      maxWidth={1080}
      alt={image.name}
      loading="lazy"
    />
  );
  const label = `${sharedInChat ? "Shared" : "Quoted"} post by ${cloudActorDisplayName(original.author)}`;
  const summary = (
    <>
      <div className={s.quotedPostHeading}>
        <Avatar actor={original.author} small />
        <strong>{cloudActorDisplayName(original.author)}</strong>
        <VerificationBadge verified={original.author.verified === true} />
        <time className={s.muted} dateTime={original.createdAt}>
          {age(original.createdAt)}
        </time>
      </div>
      {sharedInChat && (
        <>
          {original.text && (
            <div className={s.quotedPostText}>
              <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["a", "img"]} unwrapDisallowed>
                {original.text}
              </ReactMarkdown>
            </div>
          )}
          {media}
        </>
      )}
    </>
  );
  return (
    <div className={cardClass}>
      {sharedInChat && onOpen ? (
        <button type="button" className={s.sharedPostOpen} aria-label={label} onClick={onOpen}>
          {summary}
        </button>
      ) : (
        <a
          className={s.quotedPostLink}
          href={`/p/${encodeURIComponent(quote.id)}`}
          aria-label={label}
          onClick={
            onOpen &&
            ((event) => {
              event.preventDefault();
              onOpen();
            })
          }
        >
          {summary}
        </a>
      )}
      {!sharedInChat &&
        (original.body ? (
          <OrderedPostBody body={original.body} artifacts={original.artifacts} />
        ) : (
          <>
            {original.text && <PostMarkdown text={original.text} />}
            {media ||
              (original.artifacts.length > 0 && (
                <p className={s.muted}>
                  {original.artifacts.length} attachment{original.artifacts.length === 1 ? "" : "s"}
                </p>
              ))}
          </>
        ))}
    </div>
  );
}

function countedAction(label: string, count: number) {
  return count > 0 ? `${label}, ${count}` : label;
}
