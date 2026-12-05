"use client";
import { useEffect, useRef, useState } from "react";
import type { CloudAttachment } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { CloudImage } from "./cloud-image";
import { Icon } from "../icons";
import s from "../studio-app.module.css";

export const isVisualMedia = (a: CloudAttachment) => /^(image|video)\//u.test(a.mimeType ?? "");

/** A Post's photos and videos, without Artifact editing or Post chrome. */
export function MediaViewer({
  artifact,
  media,
  onClose,
}: {
  artifact: CloudAttachment;
  media: CloudAttachment[];
  onClose: () => void;
}) {
  const items = media.some((a) => a.id === artifact.id) ? media.filter(isVisualMedia) : [artifact];
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      items.findIndex((a) => a.id === artifact.id),
    ),
  );
  const start = useRef<{ x: number; y: number } | null>(null);
  const item = items[Math.min(index, items.length - 1)] ?? artifact;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setIndex((n) => Math.min(items.length - 1, n + 1));
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIndex((n) => Math.max(0, n - 1));
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [items.length]);
  return (
    <Dialog title={item.name} className={s.mediaViewer} onClose={onClose}>
      <button className={s.mediaClose} aria-label="Close media" onClick={onClose}>
        <Icon name="close" />
      </button>
      <div
        className={s.mediaCanvas}
        onTouchStart={(e) => {
          const p = e.touches.length === 1 ? e.touches[0] : undefined;
          start.current = p ? { x: p.clientX, y: p.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const p = e.changedTouches[0],
            from = start.current;
          start.current = null;
          if (
            !p ||
            !from ||
            e.touches.length ||
            Math.abs(p.clientX - from.x) < 60 ||
            Math.abs(p.clientY - from.y) > Math.abs(p.clientX - from.x)
          )
            return;
          setIndex((n) => Math.min(items.length - 1, Math.max(0, n + (p.clientX < from.x ? 1 : -1))));
        }}
      >
        {item.mimeType?.startsWith("video/") ? (
          <MediaVideo key={item.id} url={item.url} name={item.name} poster={item.poster} />
        ) : (
          <CloudImage
            key={item.id}
            src={item.url}
            image={item.image}
            sizes="100vw"
            alt={item.name}
            placeholder={item.placeholder}
          />
        )}
      </div>
      {index > 0 && (
        <button
          className={`${s.mediaPrevious} ${s.mediaNav}`}
          aria-label="Previous media"
          onClick={() => setIndex((n) => n - 1)}
        >
          <Icon name="back" />
        </button>
      )}
      {index < items.length - 1 && (
        <button
          className={`${s.mediaNext} ${s.mediaNav}`}
          aria-label="Next media"
          onClick={() => setIndex((n) => n + 1)}
        >
          <Icon name="arrow" />
        </button>
      )}
      <span className={s.srOnly} aria-live="polite">
        {index + 1} of {items.length}: {item.name}
      </span>
    </Dialog>
  );
}

function MediaVideo({ url, name, poster }: { url: string; name: string; poster?: string | null | undefined }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    void video?.play().catch(() => {});
    const background = () => {
      if (document.hidden) video?.pause();
    };
    document.addEventListener("visibilitychange", background);
    return () => {
      document.removeEventListener("visibilitychange", background);
      video?.pause();
    };
  }, []);
  return (
    <video
      ref={ref}
      src={url}
      poster={poster ?? undefined}
      aria-label={name}
      playsInline
      onClick={() => {
        const video = ref.current;
        if (video?.paused) void video.play().catch(() => {});
        else video?.pause();
      }}
    />
  );
}
