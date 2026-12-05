"use client";
import { CloudImage, placeholderStyle } from "./cloud-image";
import { NativeWidget } from "./native-widget";
import { WidgetHost } from "./widget-host";
import { InlineVideo } from "./inline-video";
import type { CloudAttachment } from "@zo-feed/contracts";
import { useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MediaViewer, isVisualMedia } from "./media-viewer";
import { Icon } from "../icons";
import { AttachmentLabel } from "./attachment-label";
import { LinkPreview } from "./link-preview";
import s from "../studio-app.module.css";

export function AttachmentGallery({
  artifacts,
  onOpen,
  widgetPost,
  compact = false,
}: {
  artifacts: CloudAttachment[];
  onOpen?: ((artifact: CloudAttachment) => void) | undefined;
  widgetPost?: ((id: string) => ReactNode) | undefined;
  compact?: boolean;
}) {
  const [media, setMedia] = useState<CloudAttachment | null>(null);
  const openMedia = (artifact: CloudAttachment) => (onOpen ? onOpen(artifact) : setMedia(artifact));
  if (!artifacts.length) return null;
  const groups: CloudAttachment[][] = [];
  for (const artifact of artifacts) {
    const visual = artifact.mimeType?.startsWith("image/") || artifact.mimeType?.startsWith("video/");
    const previous = groups.at(-1);
    if (visual && previous?.every((item) => item.mimeType?.startsWith("image/") || item.mimeType?.startsWith("video/")))
      previous.push(artifact);
    else groups.push([artifact]);
  }
  const render = (a: CloudAttachment) => {
    if (a.kind === "native_widget")
      return a.nativeWidget ? (
        <NativeWidget key={a.id} snapshot={a.nativeWidget} />
      ) : (
        <p key={a.id}>Sign in with Space access to use {a.name}.</p>
      );
    if (a.kind === "app") return <WidgetHost key={a.id} artifact={a} post={widgetPost?.(a.id)} />;
    // Photos and videos keep their own shape, fitted within the Post like other feeds; opening one shows it full size.
    const frame = mediaFrame(a);
    if (a.mimeType?.startsWith("image/")) {
      const image = (
        <CloudImage
          src={a.url}
          image={a.image}
          sizes="(max-width: 640px) 100vw, 600px"
          maxWidth={1080}
          alt={a.name}
          loading="lazy"
          className={s.galleryMedia}
          style={frame}
          placeholder={a.placeholder}
        />
      );
      return (
        <button key={a.id} className={s.mediaButton} onClick={() => openMedia(a)} aria-label={`Open ${a.name}`}>
          {image}
        </button>
      );
    }
    if (a.mimeType?.startsWith("video/"))
      return (
        <div key={a.id} className={s.inlineVideo}>
          {/* With a still frame to show, nothing of the video loads until someone plays it. */}
          <InlineVideo
            className={s.galleryMedia}
            src={a.url}
            aria-label={a.name}
            poster={a.poster ?? undefined}
            preload={a.poster ? "none" : "metadata"}
            style={{ ...frame, ...placeholderStyle(a.placeholder) }}
          />
          <button className={s.mediaExpand} onClick={() => openMedia(a)} aria-label={`Open ${a.name} fullscreen`}>
            <Icon name="expand" size={18} />
          </button>
        </div>
      );
    return (
      <div key={a.id} className={s.attachment}>
        {a.linkUrl && <LinkPreview url={a.linkUrl} title={a.name} onOpen={onOpen ? () => onOpen(a) : undefined} />}
        {a.mimeType?.startsWith("audio/") && <audio src={a.url} controls preload="metadata" />}
        {onOpen ? (
          <button className={s.attachmentButton} onClick={() => onOpen(a)}>
            <AttachmentLabel artifact={a} />
          </button>
        ) : (
          <a className={s.attachmentButton} href={a.url}>
            <AttachmentLabel artifact={a} />
          </a>
        )}
      </div>
    );
  };
  return (
    <>
      <div className={s.attachments}>
        {groups.map((group) => (
          <div
            key={group[0]!.id}
            className={
              group[0]!.kind === "native_widget" ||
              group[0]!.kind === "app" ||
              group[0]!.mimeType?.match(/^(image|video)\//u)
                ? s.postWidePart
                : undefined
            }
          >
            {group[0]?.mimeType?.match(/^(image|video)\//u) ? (
              <div
                className={`${s.mediaGallery} ${group.length > 1 ? s.mediaGalleryMultiple : ""}`}
                data-compact={compact || undefined}
                role="region"
                aria-label={group.length > 1 ? "Photos and videos — swipe to browse" : "Media"}
                tabIndex={group.length > 1 ? 0 : undefined}
              >
                {group.map(render)}
              </div>
            ) : (
              group.map(render)
            )}
          </div>
        ))}
      </div>
      {media &&
        createPortal(
          <MediaViewer artifact={media} media={artifacts.filter(isVisualMedia)} onClose={() => setMedia(null)} />,
          document.body,
        )}
    </>
  );
}

/**
 * A photo or video's frame before it loads: its own aspect ratio when the
 * upload recorded its size, so the feed doesn't jump; otherwise its natural size.
 */
export function mediaFrame(artifact: Pick<CloudAttachment, "presentation">): CSSProperties {
  const { width, height } = artifact.presentation ?? {};
  if (!width || !height) return {};
  const ratio = width / height;
  return { aspectRatio: `${width} / ${height}`, ["--media-ratio" as string]: String(ratio) } as CSSProperties;
}

export function videoSource(url: string): string {
  return url.includes("#") ? url : `${url}#t=0.001`;
}
