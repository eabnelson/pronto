"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStudioClient } from "../studio-client";
import { sandboxedHtmlDocument } from "../html-file";
import { Markdown } from "./markdown";
import s from "../studio-app.module.css";

/** What `/api/studio/knowledge/<id>` answers: see src/server/knowledge.ts. */
type Preview = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  versionId: string;
  appUrl: string | null;
  text?: string;
  more?: boolean;
};

type Kind = "image" | "video" | "audio" | "pdf" | "markdown" | "html" | "csv" | "text" | "other";

/** How a Knowledge file shows, from its type and name. */
export function knowledgeKind(mimeType: string | null | undefined, name: string): Kind {
  const type = (mimeType ?? "").split(";")[0]!.trim().toLowerCase();
  if (/^image\/(png|jpeg|gif|webp|avif)$/u.test(type)) return "image";
  if (/^video\/(mp4|webm|quicktime)$/u.test(type)) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf" || /\.pdf$/iu.test(name)) return "pdf";
  if (/^text\/(x-)?markdown$/u.test(type) || /\.(md|markdown)$/iu.test(name)) return "markdown";
  if (type === "text/html" || /\.html?$/iu.test(name)) return "html";
  if (type === "text/csv" || /\.csv$/iu.test(name)) return "csv";
  if (type.startsWith("text/") || /^application\/(json|xml|x-yaml|yaml|javascript|typescript|sql|toml)$/u.test(type))
    return "text";
  return "other";
}

/**
 * The inside of a Knowledge file a Post points at, as the reader may see it
 * in Zo: a photo or video, the page of a Markdown or HTML file, a CSV's first
 * rows, or the start of a text file. It's read only once the card nears the
 * screen; a taller view, the file in Zo and a download are a tap away.
 */
export function KnowledgePreview({
  fileId,
  name,
  mimeType,
}: {
  fileId: string;
  name: string;
  mimeType: string | null | undefined;
}) {
  const { request } = useStudioClient();
  const element = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const kind = knowledgeKind(preview?.mimeType ?? mimeType, preview?.name ?? name);

  useEffect(() => {
    if (kind === "other") return;
    const abort = new AbortController();
    const load = () =>
      void request(`/api/studio/knowledge/${encodeURIComponent(fileId)}`, { signal: abort.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("unavailable");
          setPreview((await response.json()) as Preview);
        })
        .catch(() => {
          if (!abort.signal.aborted) setFailed(true);
        });
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => abort.abort();
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: "300px" },
    );
    if (element.current) observer.observe(element.current);
    return () => {
      observer.disconnect();
      abort.abort();
    };
    // The kind is settled by the reference's own type; the preview only confirms it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, request]);

  if (kind === "other" || failed) return null;
  const bytes = `/knowledge/${encodeURIComponent(fileId)}${preview?.versionId ? `?v=${encodeURIComponent(preview.versionId)}` : ""}`;
  const download = `${bytes}${bytes.includes("?") ? "&" : "?"}download=1`;
  let body: ReactNode = <div className={s.knowledgeLoading} aria-label="Loading preview" />;
  let tall = false;
  if (preview) {
    tall = ["markdown", "html", "csv", "text"].includes(kind);
    if (kind === "image")
      // eslint-disable-next-line @next/next/no-img-element
      body = <img className={s.knowledgeImage} src={bytes} alt={preview.name} loading="lazy" decoding="async" />;
    else if (kind === "video")
      body = <video className={s.knowledgeImage} src={bytes} controls playsInline preload="metadata" />;
    else if (kind === "audio") body = <audio src={bytes} controls preload="none" />;
    else if (kind === "pdf")
      body = open ? (
        <iframe className={s.knowledgeFrame} src={bytes} title={`${preview.name} PDF preview`} sandbox="" />
      ) : null;
    else if (preview.text === undefined) body = null;
    else if (kind === "markdown") body = <Markdown remoteContent={false}>{preview.text}</Markdown>;
    else if (kind === "html")
      body = (
        <iframe
          className={s.knowledgeFrame}
          title={preview.name}
          // Scripts only, in an opaque origin: no cookies, storage, network, forms or popups (see html-file.ts).
          sandbox="allow-scripts"
          srcDoc={sandboxedHtmlDocument(preview.text)}
        />
      );
    else if (kind === "csv") body = <CsvTable text={preview.text} />;
    else body = <pre className={s.knowledgeText}>{preview.text.split("\n").slice(0, 400).join("\n")}</pre>;
  }

  return (
    <div ref={element} className={s.knowledgePreview} data-kind={kind}>
      {body && (
        <div className={s.knowledgeBody} data-open={open || !tall || undefined} data-tall={tall || undefined}>
          {body}
        </div>
      )}
      {preview && (
        <div className={s.knowledgeActions}>
          {(tall || kind === "pdf") && (
            <button type="button" onClick={() => setOpen((was) => !was)}>
              {open ? "Show less" : kind === "pdf" ? "Preview" : "Show more"}
            </button>
          )}
          {preview.appUrl && (
            <a href={preview.appUrl} target="_blank" rel="noopener noreferrer">
              Open in Zo
            </a>
          )}
          <a href={download}>Download</a>
        </div>
      )}
    </div>
  );
}

/** A CSV's first rows as a table. Quoted fields may hold commas, quotes and line breaks. */
function CsvTable({ text }: { text: string }) {
  const rows = parseCsv(text, 40);
  if (!rows.length) return null;
  const [head, ...rest] = rows;
  const width = Math.min(12, Math.max(...rows.map((row) => row.length)));
  return (
    <div className={s.knowledgeTable}>
      <table>
        <thead>
          <tr>
            {Array.from({ length: width }, (_, index) => (
              <th key={index}>{head![index] ?? ""}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rest.map((row, at) => (
            <tr key={at}>
              {Array.from({ length: width }, (_, index) => (
                <td key={index}>{row[index] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function parseCsv(text: string, limit: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let at = 0; at < text.length && rows.length < limit; at++) {
    const char = text[at]!;
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') {
        field += '"';
        at++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if ((field || row.length) && rows.length < limit) rows.push([...row, field]);
  return rows;
}
