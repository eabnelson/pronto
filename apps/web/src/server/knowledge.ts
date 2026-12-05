import "server-only";
import type { Session } from "./session";
import { fileHeaders, storeAddress } from "./files";
import { LOCAL } from "./workspace";
import { zoInvoke, ZoError } from "./zo";

/**
 * Knowledge files a Post points at, read from Zo as the person looking, so
 * Zo's own permissions decide who sees one. Nothing is stored here: a preview
 * is read when it scrolls into view, and the bytes pass through on their way.
 */
export type KnowledgePreview = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** Changes whenever the file does, so its bytes can be cached under it. */
  versionId: string;
  /** Where the file opens in Zo. */
  appUrl: string | null;
  /** The start of a text file: Markdown, HTML, CSV, plain text or code. */
  text?: string;
  /** More text follows what `text` holds. */
  more?: boolean;
};

/** How much of a text file a preview carries: enough for a page of it. */
const PREVIEW_TEXT = 64 * 1024;
const TEXT_TYPES =
  /^(text\/|application\/(json|xml|x-yaml|yaml|javascript|typescript|x-sh|sql|toml|x-toml)$)|\+(json|xml)$/u;
export const isTextType = (mime: string) => TEXT_TYPES.test(mime);

type Read = {
  version_id: string;
  media_type: string;
  byte_length: number;
  file: { id: string; name: string };
  content: { format: "text"; text: string } | { format: "url"; url: string } | { format: "bytes" };
  app_url: string | null;
};

const SAMPLE: Record<string, KnowledgePreview> = {
  kb_fil_notes: {
    id: "kb_fil_notes",
    name: "Launch notes.md",
    mimeType: "text/markdown",
    size: 812,
    versionId: "kb_ver_notes_1",
    appUrl: null,
    text: "# Launch notes\n\n- **Date:** the second Tuesday of March\n- **Owner:** Sam Okafor\n\n## Still to do\n\n1. Final copy for the sign-up page\n2. Press kit photos\n3. A dry run of the countdown\n\n| Channel | Who | When |\n| --- | --- | --- |\n| Email | Jo | 9:00 |\n| Blog | Alex | 10:00 |\n",
  },
};

/** The workspaces to look in: the file's own when the app knows it, else each one with Zo Feed. */
function workspacesOf(session: Session, wanted: string | null): string[] {
  const all = session.workspaces.map((workspace) => workspace.id);
  return wanted && all.includes(wanted) ? [wanted] : all;
}

/** A Knowledge file's name, type, version and, for text, its first page. Null when Zo won't show it. */
export async function previewKnowledge(
  session: Session | null,
  fileId: string,
  workspace: string | null,
): Promise<KnowledgePreview | null> {
  if (LOCAL || !session) return SAMPLE[fileId] ?? null;
  for (const workspaceId of workspacesOf(session, workspace)) {
    try {
      const meta = await zoInvoke<{
        name: string;
        media_type: string | null;
        byte_length: number | null;
        current_version_id: string | null;
      }>(session.accessToken, workspaceId, "zo.file.get_metadata", { file_id: fileId });
      const mimeType = (meta.media_type ?? "application/octet-stream").split(";")[0]!.trim().toLowerCase();
      const base: KnowledgePreview = {
        id: fileId,
        name: meta.name,
        mimeType,
        size: meta.byte_length ?? 0,
        versionId: meta.current_version_id ?? "",
        appUrl: null,
      };
      if (!isTextType(mimeType) || (meta.byte_length ?? 0) > 512 * 1024) return base;
      const read = await zoInvoke<Read>(session.accessToken, workspaceId, "zo.file.read", {
        file_id: fileId,
        format: "text",
      }).catch(() => null);
      if (!read || read.content.format !== "text") return base;
      const text = read.content.text;
      return {
        ...base,
        versionId: read.version_id,
        appUrl: read.app_url,
        text: text.slice(0, PREVIEW_TEXT),
        ...(text.length > PREVIEW_TEXT ? { more: true } : {}),
      };
    } catch (error) {
      if (error instanceof ZoError && [400, 403, 404, 410, 422].includes(error.status)) continue;
      throw error;
    }
  }
  return null;
}

/**
 * A Knowledge file's bytes for the person looking, as Zo serves them to
 * them. Shown in the page only when its type is safe to show, otherwise
 * handed over as a download, and never sniffed.
 */
export async function knowledgeBytes(
  session: Session | null,
  fileId: string,
  options: { workspace: string | null; range: string | null; download: boolean; versioned: boolean },
): Promise<Response | null> {
  if (LOCAL || !session) {
    const sample = SAMPLE[fileId];
    if (!sample?.text) return null;
    const headers = fileHeaders(
      { id: sample.id, name: sample.name, kind: "file", mimeType: "text/plain", size: sample.size, versionId: null },
      options.download,
    );
    return new Response(sample.text, { headers });
  }
  for (const workspaceId of workspacesOf(session, options.workspace)) {
    let read: Read;
    try {
      read = await zoInvoke<Read>(session.accessToken, workspaceId, "zo.file.read", { file_id: fileId, format: "url" });
    } catch (error) {
      if (error instanceof ZoError && [400, 403, 404, 410, 422].includes(error.status)) continue;
      throw error;
    }
    const from = read.content.format === "url" ? storeAddress(read.content.url) : null;
    if (!from) return null;
    const content = await fetch(from, {
      headers: options.range ? { range: options.range } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    }).catch(() => null);
    if (!content || !(content.ok || content.status === 206)) return null;
    const headers = fileHeaders(
      {
        id: fileId,
        name: read.file.name,
        kind: "file",
        mimeType: (read.media_type ?? "").split(";")[0]!.trim().toLowerCase(),
        size: read.byte_length,
        versionId: read.version_id,
      },
      options.download,
    );
    // A Knowledge file changes in place, so only a request naming its version is kept for long.
    if (!options.versioned) headers.set("cache-control", "private, max-age=60");
    const packed = content.headers.has("content-encoding");
    for (const name of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
      const value = content.headers.get(name);
      if (value && !(packed && name === "content-length")) headers.set(name, value);
    }
    return new Response(content.body, { status: content.status === 206 ? 206 : 200, headers });
  }
  return null;
}
