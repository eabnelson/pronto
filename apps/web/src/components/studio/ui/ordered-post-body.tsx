"use client";
import { Fragment, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { CloudAttachment, PostBody, PostPart } from "@zo-feed/contracts";
import { AttachmentGallery } from "./attachments";
import { PostMarkdown } from "./post-card";
import { TextLinkPreviews, linksInText, withoutPreviewedLinks } from "./link-preview";
import s from "../studio-app.module.css";

export function OrderedPostBody({
  body,
  artifacts,
  hiddenArtifactId,
  onOpen,
  widgetPost,
  linkPreviews,
}: {
  /**
   * Shows the links written in the text as preview cards, as a Post without parts does.
   * Left out, as in a quoted Post, the text stays as written.
   */
  linkPreviews?: Pick<ComponentProps<typeof TextLinkPreviews>, "fixtures" | "onArtifact" | "attachedIds"> | undefined;
  body: PostBody;
  artifacts: CloudAttachment[];
  hiddenArtifactId?: string | undefined;
  onOpen?: ((a: CloudAttachment) => void) | undefined;
  widgetPost?: (id: string) => ReactNode;
}) {
  const card = (id: string) => {
    const a = artifacts.find((a) => a.id === id);
    return id === hiddenArtifactId ? null : a ? (
      <AttachmentGallery artifacts={[a]} onOpen={onOpen} widgetPost={widgetPost} />
    ) : (
      <p className={s.muted}>Unavailable item</p>
    );
  };
  // A link that is its own part already shows as one card.
  const linkParts = new Set(body.parts.flatMap((part) => (part.kind === "link" ? [part.url] : [])));
  const previews = { ...linkPreviews, widgetPost };
  const groups: { id: string; parts: PostPart[] }[] = [];
  for (const part of body.parts) {
    const last = groups.at(-1);
    if (
      (part.kind === "image" || part.kind === "video") &&
      last?.parts.every((p) => p.kind === "image" || p.kind === "video")
    )
      last.parts.push(part);
    else groups.push({ id: part.id, parts: [part] });
  }
  return (
    <div className={s.orderedPostBody}>
      {groups.map((group) => {
        const part = group.parts[0]!;
        if (part.kind === "image" || part.kind === "video")
          return (
            <div key={group.id} className={s.postWidePart}>
              <AttachmentGallery
                artifacts={group.parts.flatMap((p) =>
                  "artifactId" in p && p.artifactId !== hiddenArtifactId
                    ? artifacts.filter((a) => a.id === p.artifactId)
                    : [],
                )}
                onOpen={onOpen}
                widgetPost={widgetPost}
              />
            </div>
          );
        if (part.kind === "text" && linkPreviews) {
          const text = withoutPreviewedLinks(part.text);
          const links = linksInText(part.text).filter((url) => !linkParts.has(url));
          return (
            <Fragment key={part.id}>
              {text && (
                <div>
                  <PartText text={text} />
                </div>
              )}
              {links.length > 0 && (
                <div>
                  <TextLinkPreviews text={links.join("\n")} {...previews} />
                </div>
              )}
            </Fragment>
          );
        }
        return (
          <div
            key={part.id}
            className={
              part.kind === "native_widget" || part.kind === "widget_group" || part.kind === "custom_widget"
                ? s.postWidePart
                : undefined
            }
          >
            {part.kind === "text" ? (
              <PartText text={part.text} />
            ) : part.kind === "link" ? (
              <TextLinkPreviews text={part.url} {...previews} />
            ) : part.kind === "native_widget" ? (
              card(part.widget.artifactId ?? "")
            ) : part.kind === "widget_group" ? (
              <WidgetGroup
                ids={part.widgets.flatMap((w) =>
                  w.artifactId && w.artifactId !== hiddenArtifactId ? [w.artifactId] : [],
                )}
                render={card}
              />
            ) : "artifactId" in part ? (
              card(part.artifactId)
            ) : (
              <p>Update Zo Feed to view this content.</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
function PartText({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <PostMarkdown text={all ? text : text.length > 600 ? text.slice(0, 600) + "…" : text} />
      {text.length > 600 && (
        <button className={s.showMore} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}
function WidgetGroup({ ids, render }: { ids: string[]; render: (id: string) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null),
    [index, setIndex] = useState(0);
  const offset = (n: number) => {
    const el = ref.current;
    return el
      ? ((el.children[n] as HTMLElement)?.offsetLeft ?? 0) - ((el.children[0] as HTMLElement)?.offsetLeft ?? 0)
      : 0;
  };
  const go = (n: number) => {
    const next = Math.min(ids.length - 1, Math.max(0, n));
    setIndex(next);
    ref.current?.scrollTo({
      left: offset(next),
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  };
  return (
    <div
      ref={ref}
      className={s.widgetGroup}
      role="region"
      aria-label="Widgets"
      tabIndex={0}
      onScroll={() => {
        const el = ref.current;
        if (el) {
          let closest = 0;
          for (let n = 1; n < ids.length; n++)
            if (Math.abs(offset(n) - el.scrollLeft) < Math.abs(offset(closest) - el.scrollLeft)) closest = n;
          setIndex(closest);
        }
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          go(index + (e.key === "ArrowRight" ? 1 : -1));
        }
      }}
    >
      {ids.map((id) => (
        <div key={id}>{render(id)}</div>
      ))}
    </div>
  );
}
