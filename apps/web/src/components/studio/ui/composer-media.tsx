"use client";
import { useEffect, useRef, useState } from "react";

import s from "../studio-app.module.css";
import { useStudioClient } from "../studio-client";

/** Local files stay local until the Post has its destination. */
export function PendingComposerMedia({ file }: { file: File }) {
  const media = useRef<HTMLImageElement | HTMLVideoElement | null>(null);
  useEffect(() => {
    const preview = URL.createObjectURL(file);
    if (media.current) media.current.src = preview;
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  if (!/^(image|video)\//u.test(file.type)) return null;
  const style = { width: 140, height: "auto", objectFit: "contain" as const, borderRadius: 10 };
  return (
    <div className={s.stack}>
      {file.type.startsWith("image/") ? (
        <img
          ref={(node) => {
            media.current = node;
          }}
          alt={file.name}
          style={style}
        />
      ) : (
        <video
          ref={(node) => {
            media.current = node;
          }}
          controls
          playsInline
          preload="metadata"
          style={{ ...style, objectFit: "contain" }}
        />
      )}
    </div>
  );
}

/** Uploaded attachments retain their natural proportions in the composer. */
export function ComposerMedia({ id }: { id: string }) {
  const client = useStudioClient();
  const [detail, setDetail] = useState<{ mimeType?: string; name?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    void client
      .request(`/api/studio/artifacts/${encodeURIComponent(id)}`, { signal: abort.signal })
      .then(async (r) => {
        if (r.ok) setDetail(await r.json());
      })
      .catch(() => {});
    return () => abort.abort();
  }, [id, client]);
  if (!detail || !/^(image|video)\//u.test(detail.mimeType ?? "")) return null;
  const style = { width: 140, height: "auto", objectFit: "contain" as const, borderRadius: 10 };
  return (
    <div className={s.stack}>
      {detail.mimeType?.startsWith("image/") ? (
        <img src={`/artifacts/${encodeURIComponent(id)}`} alt={detail.name ?? "Attached photo"} style={style} />
      ) : (
        <video
          src={`/artifacts/${encodeURIComponent(id)}`}
          controls
          playsInline
          preload="metadata"
          style={{ ...style, objectFit: "contain" }}
        />
      )}
    </div>
  );
}
