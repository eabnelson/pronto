"use client";
import { WidgetConversionReview } from "./ui/widget-conversion-review";
import { NativeWidget } from "./ui/native-widget";
import type { NativeWidgetSnapshot } from "@zo-feed/contracts";
import { type MediaPresentation } from "@zo-feed/live";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CloudAttachment, CloudImageSources } from "@zo-feed/contracts";
import { CloudImage } from "./ui/cloud-image";
import { Markdown } from "./ui/markdown";
import { IdentityBadge } from "./ui/identity-badge";
import { artifactType } from "./ui/artifact-type";
import { LinkPreview } from "./ui/link-preview";
import { videoSource } from "./ui/attachments";
import { DocumentPreview } from "./ui/document-preview";
import s from "./studio-app.module.css";
import { BlockPlaceholder } from "./ui/loading-placeholder";
import { useStudioClient } from "./studio-client";
import { WidgetHost } from "./ui/widget-host";
import { MAX_HTML_FILE_BYTES, decodeHtmlFile, isHtmlFile, sandboxedHtmlDocument } from "./html-file";
/** Who can open an App: anyone with its link, or only people in its Space. */
export type AppAccess = { access: "public" | "private"; canChangeAccess: boolean };
type Content = {
  nativeWidget?: NativeWidgetSnapshot;
  name: string;
  versionId?: string | null;
  studioId?: string;
  canEdit?: boolean;
  presentation?: MediaPresentation | null;
  presentationRevision?: number;
  liveUrl?: string;
  access?: AppAccess["access"];
  canChangeAccess?: boolean;
  kind: string;
  mimeType?: string;
  content?: unknown;
  extractedText?: string;
  image?: CloudImageSources;
};
export function ArtifactViewer({
  artifact,
  actions,
  onLiveUrl,
  onAccess,
  appsAsLinks = false,
  showFullSizeLink = true,
}: {
  artifact: CloudAttachment;
  actions?: ReactNode;
  /** An App's published address, which is where links to it should go. */
  onLiveUrl?: ((url: string | undefined) => void) | undefined;
  /** An App's Public setting, once loaded. */
  onAccess?: ((access: AppAccess) => void) | undefined;
  /**
   * Inside another site, such as an agent host, Apps open as links: ADR 0018
   * lets only Zo Feed's own pages run an App.
   */
  appsAsLinks?: boolean;
  showFullSizeLink?: boolean;
}) {
  return (
    <ArtifactBody
      key={artifact.id}
      artifact={artifact}
      actions={actions}
      onLiveUrl={onLiveUrl}
      onAccess={onAccess}
      appsAsLinks={appsAsLinks}
      showFullSizeLink={showFullSizeLink}
    />
  );
}
function ArtifactBody({
  artifact: item,
  actions,
  onLiveUrl,
  onAccess,
  appsAsLinks,
  showFullSizeLink,
}: {
  artifact: CloudAttachment;
  actions?: ReactNode;
  onLiveUrl?: ((url: string | undefined) => void) | undefined;
  onAccess?: ((access: AppAccess) => void) | undefined;
  appsAsLinks: boolean;
  showFullSizeLink: boolean;
}) {
  const client = useStudioClient();
  const [live, setLive] = useState(true);
  const reportLiveUrl = useRef(onLiveUrl);
  const reportAccess = useRef(onAccess);
  useEffect(() => {
    reportLiveUrl.current = onLiveUrl;
    reportAccess.current = onAccess;
  });
  const [content, setContent] = useState<Content | null>(null),
    [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    void client
      .request(`/api/studio/artifacts/${encodeURIComponent(item.id)}`, {
        signal: abort.signal,
      })
      .then(async (r) => {
        if (!r.ok) throw new Error("This artifact is no longer available.");
        const loaded = (await r.json()) as Content;
        setContent(loaded);
        reportLiveUrl.current?.(loaded.kind === "app" ? loaded.liveUrl : undefined);
        if (loaded.kind === "app" && loaded.access !== undefined) {
          reportAccess.current?.({ access: loaded.access, canChangeAccess: loaded.canChangeAccess === true });
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [item.id, client]);
  const artifact = content
    ? {
        ...item,
        name: content.name,
        kind: content.kind,
        mimeType: content.mimeType ?? item.mimeType ?? null,
        versionId: content.versionId ?? item.versionId,
        presentation: content.presentation ?? item.presentation ?? null,
      }
    : item;
  const type = artifactType(artifact);
  if (content?.nativeWidget || artifact.nativeWidget)
    return (
      <>
        <NativeWidget key={artifact.id} snapshot={(content?.nativeWidget ?? artifact.nativeWidget)!} expanded />
        {content?.canEdit && content.studioId && (
          <WidgetConversionReview artifactId={artifact.id} studioId={content.studioId} />
        )}
      </>
    );
  if (appsAsLinks && (artifact.kind === "app" || content?.kind === "app")) {
    return (
      <>
        <div className={s.artifactSummary}>
          <IdentityBadge
            value={artifact.avatarUrl}
            name={artifact.name}
            seed={artifact.id}
            size={48}
            fallbackIcon={type.icon}
          />
          <div>
            <strong>{artifact.name}</strong>
            <small>{type.label}</small>
          </div>
        </div>
        <p className={s.bio}>Apps run in Zo Feed. Open this one in a new window to use it.</p>
        <div className={s.dialogFooter}>
          {actions}
          <a className={`${s.button} ${s.primary}`} href={artifact.url} target="_blank" rel="noreferrer">
            Open App ↗
          </a>
        </div>
      </>
    );
  }
  // Apps fill the dialog; their controls sit in the bar along the bottom.
  if (artifact.kind === "app" || content?.kind === "app") {
    const liveUrl = content?.kind === "app" ? content.liveUrl : undefined;
    return (
      <div className={s.appViewer}>
        <div className={s.appStage}>
          {error ? (
            <p role="alert" className={s.bio}>
              {error}
            </p>
          ) : content && !client.demo && live && content.liveUrl ? (
            <WidgetHost artifact={artifact} mode="standalone" />
          ) : content ? (
            <ArtifactContent artifact={artifact} content={content} live={live} runsHtml={!appsAsLinks} />
          ) : (
            <BlockPlaceholder label="Loading app…" />
          )}
        </div>
        <div className={s.dialogFooter}>
          <div className={s.footerGroup}>
            {actions}
            {content?.canEdit && content.studioId && (
              <WidgetConversionReview artifactId={artifact.id} studioId={content.studioId} />
            )}
          </div>
          <div className={s.footerGroup}>
            {liveUrl && (
              <>
                <button className={s.button} onClick={() => setLive(!live)}>
                  {live ? "Preview" : "Open live app"}
                </button>
                <a className={s.button} href={liveUrl} target="_blank" rel="noreferrer">
                  Open in new window ↗
                </a>
              </>
            )}
            {showFullSizeLink && content && !liveUrl && (
              <a className={s.button} href={artifact.url} target="_blank" rel="noreferrer">
                Open full size
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className={s.artifactSummary}>
        <IdentityBadge
          value={artifact.avatarUrl}
          name={artifact.name}
          seed={artifact.id}
          size={48}
          fallbackIcon={type.icon}
        />
        <div>
          <strong>{artifact.name}</strong>
          <small>{type.label}</small>
        </div>
      </div>
      {error ? (
        <p role="alert" className={s.bio}>
          {error}
        </p>
      ) : content ? (
        <ArtifactContent artifact={artifact} content={content} live={live} runsHtml={!appsAsLinks} />
      ) : (
        <BlockPlaceholder label="Loading artifact…" />
      )}
      <div className={s.dialogFooter}>
        {actions}
        {artifact.kind !== "bookmark" && (
          <a
            className={s.button}
            download={artifact.name}
            href={`${artifact.url}${artifact.url.includes("?") ? "&" : "?"}download=1`}
          >
            Save file
          </a>
        )}
        {showFullSizeLink && (
          <a className={s.button} href={artifact.url} target="_blank" rel="noreferrer">
            Open full size
          </a>
        )}
      </div>
    </>
  );
}
function ArtifactContent({
  artifact,
  content,
  live,
  runsHtml,
}: {
  artifact: CloudAttachment;
  content: Content;
  live: boolean;
  /** Inside another site, an HTML file stays a download, as Apps stay links (ADR 0018). */
  runsHtml: boolean;
}) {
  if (content.kind === "app" && content.content && typeof content.content === "object") {
    const a = content.content as {
      html?: string;
      css?: string;
      javascript?: string;
    };
    // The preview receives an opaque origin and no network access, cookies, parent DOM, or navigation rights.
    const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none';"><style>${(a.css ?? "").replaceAll("</style", "<\\/style")}</style></head><body>${a.html ?? ""}<script>${(a.javascript ?? "").replaceAll("</script", "<\\/script")}</script></body></html>`;
    return <iframe className={s.appFrame} title={content.name} sandbox="allow-scripts" srcDoc={doc} />;
  }
  if (
    runsHtml &&
    isHtmlFile({ kind: content.kind, mimeType: content.mimeType ?? artifact.mimeType, name: content.name })
  )
    return <HtmlFile key={artifact.url} artifact={artifact} name={content.name} />;
  if (content.mimeType?.startsWith("image/"))
    return (
      <CloudImage
        className={s.previewImage}
        src={artifact.url}
        image={content.image ?? artifact.image}
        sizes="(max-width: 900px) 100vw, 900px"
        alt={content.name}
      />
    );
  if (content.mimeType?.startsWith("video/"))
    return <video controls playsInline preload="metadata" className={s.previewImage} src={videoSource(artifact.url)} />;
  if (content.mimeType?.startsWith("audio/")) return <audio controls src={artifact.url} />;
  if (content.mimeType === "application/pdf" || /\.pdf$/i.test(content.name))
    return (
      <>
        <iframe className={s.viewer} src={artifact.url} title={`${content.name} PDF preview`} sandbox="" />
        <p className={s.bio}>
          <a href={`${artifact.url}?download=1`}>Download PDF</a>
        </p>
      </>
    );
  if (content.kind === "bookmark") {
    const url = (content.content as { url?: string })?.url ?? artifact.linkUrl;
    return <div className={s.bio}>{url ? <LinkPreview url={url} title={content.name} /> : "Link unavailable"}</div>;
  }
  const text =
    content.extractedText ??
    (typeof content.content === "string"
      ? content.content
      : content.content
        ? JSON.stringify(content.content, null, 2)
        : null);
  const mimeType = ((content.mimeType ?? artifact.mimeType ?? "").split(";")[0] ?? "").trim().toLowerCase();
  const isMarkdown =
    content.kind === "structured_text" ||
    ["text/markdown", "text/x-markdown"].includes(mimeType) ||
    /\.(md|markdown)$/i.test(content.name);
  if (text && isMarkdown) return <Markdown>{text}</Markdown>;
  return text ? (
    <DocumentPreview text={text} name={content.name} mimeType={content.mimeType} />
  ) : (
    <div className={s.artifactEmpty}>
      <IdentityBadge
        value={artifact.avatarUrl}
        name={content.name}
        seed={artifact.id}
        size={80}
        fallbackIcon={artifactType(artifact).icon}
      />
      <strong>{content.name}</strong>
      <span>{artifactType(artifact).label} · Ready to download</span>
      <a className={`${s.button} ${s.primary}`} href={`${artifact.url}?download=1`}>
        Download file
      </a>
    </div>
  );
}

/** An HTML file as a page, in an opaque-origin frame (see html-file.ts). */
function HtmlFile({ artifact, name }: { artifact: CloudAttachment; name: string }) {
  const client = useStudioClient();
  const download = `${artifact.url}${artifact.url.includes("?") ? "&" : "?"}download=1`;
  const [source, setSource] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void client
      .request(download, { credentials: "same-origin", signal: abort.signal })
      .then(async (response) => {
        if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_HTML_FILE_BYTES)
          throw new Error("unavailable");
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > MAX_HTML_FILE_BYTES) throw new Error("too_large");
        setSource(decodeHtmlFile(bytes));
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [client, download]);
  if (failed)
    return (
      <p className={s.bio}>
        {"This page can't be shown here. "}
        <a href={download}>Download file</a>
      </p>
    );
  if (source === null) return <BlockPlaceholder label="Loading page…" />;
  return (
    <iframe
      className={s.appFrame}
      title={name}
      // Scripts only, as an App's inline preview: no same origin (Zo Feed's cookies,
      // storage and this window stay out of reach), no forms, popups or top navigation.
      sandbox="allow-scripts"
      srcDoc={sandboxedHtmlDocument(source)}
    />
  );
}
