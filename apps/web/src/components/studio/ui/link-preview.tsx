"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStudioClient } from "../studio-client";
import { IdentityBadge } from "./identity-badge";
import { artifactType } from "./artifact-type";
import { Icon } from "../icons";
import { linkPreviewFallback, type LinkPreviewMetadata } from "../../../shared/link-preview";
import { linksInText, shortLink, withoutPreviewedLinks } from "../../../shared/post-text";
import s from "../studio-app.module.css";
import type { CloudAttachment, CloudQuotedPost } from "@zo-feed/contracts";
import { WidgetHost } from "./widget-host";
export type LinkPreviewFixture = Omit<LinkPreviewMetadata, "url"> & {
  sharedPost?: CloudQuotedPost;
  widget?: CloudAttachment;
  /** Set when the link opens something in Zo Feed the viewer can see. */
  artifact?: { id: string; kind: string; avatarUrl: string | null; icon: string | null };
};
export { linksInText, withoutPreviewedLinks };
/** Read-only enrichment adapter. Offscreen cards never request metadata. */
type LinkPreviewProps = {
  renderSharedPost?: ((post: CloudQuotedPost) => ReactNode) | undefined;
  widgetPost?: ((id: string) => ReactNode) | undefined;
  inlineWidget?: boolean;
  attachedIds?: string[] | undefined;
  url: string;
  title?: string;
  fixture?: LinkPreviewFixture | undefined;
  onOpen?: (() => void) | undefined;
  /** Opens a Zo Feed item in place instead of in a new tab. */
  onArtifact?: ((artifact: { id: string; name: string }) => void) | undefined;
};
export function LinkPreview(props: LinkPreviewProps) {
  return <PreviewCard key={props.url} {...props} />;
}
function PreviewCard({
  url,
  title,
  fixture,
  onOpen,
  onArtifact,
  inlineWidget,
  widgetPost,
  attachedIds,
  renderSharedPost,
}: LinkPreviewProps) {
  const { request } = useStudioClient();
  const element = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<LinkPreviewFixture | null>(fixture ?? null);
  const [broken, setBroken] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  let parsed: URL | null = null;
  try {
    const value = new URL(url);
    if (["https:", "http:"].includes(value.protocol) && !value.username && !value.password) parsed = value;
  } catch {}
  const href = parsed?.href;
  useEffect(() => {
    if (!href || fixture) return;
    const abort = new AbortController();
    const load = () => {
      void request("/api/studio/link-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: href }),
        signal: abort.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw new Error("preview_unavailable");
          const result = await r.json();
          setPreview(result);
          setFailed(result.unavailable === true);
        })
        .catch(() => {
          if (!abort.signal.aborted) setFailed(true);
        });
    };
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => abort.abort();
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: "200px" },
    );
    if (element.current) observer.observe(element.current);
    return () => {
      observer.disconnect();
      abort.abort();
    };
  }, [href, fixture, attempt, request]);
  if (!parsed) return null;
  if (preview?.sharedPost && renderSharedPost) return renderSharedPost(preview.sharedPost);
  if (inlineWidget && preview?.widget) {
    if (attachedIds?.includes(preview.widget.id)) return null;
    return <WidgetHost artifact={preview.widget} post={widgetPost?.(preview.widget.id)} />;
  }
  const metadata = { ...linkPreviewFallback(parsed.href), ...preview };
  const artifact = preview?.artifact;
  // A site that gives no preview shows as its link on one line, not as an empty card.
  if (preview?.unavailable && !metadata.kind && !artifact)
    return (
      <div ref={element} className={s.linkPreviewPlain}>
        <a href={href} target="_blank" rel="noopener noreferrer" title={href}>
          {shortLink(parsed.href)}
        </a>
      </div>
    );
  const name = title ?? metadata.title;
  const type = artifact && artifactType({ kind: artifact.kind, name, mimeType: null });
  const open = onOpen ?? (artifact && onArtifact ? () => onArtifact({ id: artifact.id, name }) : undefined);
  const body = (
    <>
      {artifact && type ? (
        <div className={s.linkPreviewCover}>
          <IdentityBadge
            value={artifact.avatarUrl}
            name={name}
            seed={artifact.id}
            size={32}
            fallbackText={artifact.icon}
            fallbackIcon={artifact.icon ? undefined : type.icon}
          />
          <span>{type.label}</span>
        </div>
      ) : metadata.image && !broken ? (
        <div className={s.linkPreviewMedia}>
          <img
            className={s.linkPreviewImage}
            src={metadata.image}
            alt=""
            loading="lazy"
            onError={() => setBroken(true)}
          />
          {metadata.kind === "video" && (
            <span className={s.linkPreviewPlay}>
              <Icon name="play" size={28} />
            </span>
          )}
        </div>
      ) : null}
      <div className={s.linkPreviewBody}>
        <small className={s.linkPreviewSource}>
          <Icon
            name={
              metadata.kind === "video"
                ? "play"
                : metadata.kind === "place"
                  ? "map"
                  : metadata.kind === "post"
                    ? "reply"
                    : "link"
            }
            size={12}
          />
          <span>{metadata.siteName ?? parsed.hostname.replace(/^www\./, "")}</span>
          {metadata.author && metadata.kind !== "post" && (
            <>
              <span aria-hidden="true">·</span>
              <span className={s.linkPreviewAuthor}>{metadata.author}</span>
            </>
          )}
        </small>
        <strong>{name}</strong>
        {metadata.description && <p>{metadata.description}</p>}
        <span className={s.linkPreviewAction}>{metadata.actionLabel ?? shortLink(parsed.href)}</span>
      </div>
    </>
  );
  return (
    <div ref={element} className={s.linkPreview} data-kind={metadata.kind}>
      {open ? (
        <button onClick={open}>{body}</button>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {body}
        </a>
      )}
      {failed && (
        <button
          className={s.linkPreviewRetry}
          onClick={() => {
            setFailed(false);
            setBroken(false);
            setAttempt((value) => value + 1);
          }}
        >
          Retry preview
        </button>
      )}
    </div>
  );
}
export function TextLinkPreviews({
  text,
  onArtifact,
  fixtures,
  attachedIds,
  widgetPost,
  renderSharedPost,
}: {
  text: string;
  onArtifact?: LinkPreviewProps["onArtifact"];
  fixtures?: Record<string, LinkPreviewFixture> | undefined;
  attachedIds?: string[];
  widgetPost?: LinkPreviewProps["widgetPost"];
  renderSharedPost?: LinkPreviewProps["renderSharedPost"];
}) {
  const links = linksInText(text);
  if (!links.length) return null;
  return (
    <div className={s.attachments}>
      {links.map((url) => (
        <LinkPreview
          key={url}
          url={url}
          onArtifact={onArtifact}
          fixture={fixtures?.[url]}
          inlineWidget
          attachedIds={attachedIds}
          widgetPost={widgetPost}
          renderSharedPost={renderSharedPost}
        />
      ))}
    </div>
  );
}
