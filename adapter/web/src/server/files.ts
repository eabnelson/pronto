import { createHash } from "node:crypto";
import type { Session } from "./session";
import { act, local, LOCAL, LOCAL_SESSION } from "./workspace";

/** The largest file a Post can carry; the workspace's server holds the same line. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * Where a workspace's server may send this app for a file's bytes: Zo's own
 * store. This app serves many workspaces and each brings its own server, so
 * an address is fetched only when it is one of these hosts.
 */
const STORE_HOSTS = new Set(["storage.googleapis.com"]);
export function storeAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && STORE_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

const dataOf = <T>(reply: { status: number; body: unknown }): T | null => {
  const body = reply.body as { ok?: boolean; value?: { data?: T } } | null;
  return reply.status === 200 && body?.ok === true ? (body.value?.data ?? null) : null;
};

/**
 * Passes one reserved upload's bytes on to the store. The workspace's server
 * says where they go, and only to the person who reserved it.
 */
export async function storeUpload(
  session: Session | null,
  workspaceId: string,
  uploadIntentId: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const reply = await act(session, workspaceId, { actionId: "cloud.upload.target", input: { uploadIntentId } });
  const target = dataOf<{ uploadUrl?: string; size?: number }>(reply);
  if (!target)
    return {
      ok: false,
      status: reply.status === 200 ? 502 : reply.status,
      message: "That upload is unavailable. Attach the file again.",
    };
  if (target.size !== bytes.length)
    return { ok: false, status: 400, message: "The file changed while it was uploading. Attach it again." };
  if (LOCAL) {
    const { files } = await local();
    return files.put(String(target.uploadUrl).replace(/^local-upload:/, ""), bytes)
      ? { ok: true }
      : { ok: false, status: 400, message: "That upload is unavailable. Attach the file again." };
  }
  const address = storeAddress(target.uploadUrl);
  if (!address) return { ok: false, status: 502, message: "The Cloud's server gave no place for the file." };
  try {
    const sent = await fetch(address, {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        // The store refuses bytes that arrive corrupted.
        "x-goog-hash": `md5=${createHash("md5").update(bytes).digest("base64")}`,
      },
      body: bytes,
      cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    });
    return sent.ok ? { ok: true } : { ok: false, status: 502, message: "The file store did not take the file." };
  } catch {
    return { ok: false, status: 502, message: "The file store did not answer. Try again." };
  }
}

/**
 * Passes one piece of a big upload on to the store. The store's upload
 * address takes a file in order, a piece at a time, and answers 308 until
 * the last one is in. A whole-file checksum needs every piece, so pieces go
 * without one.
 */
export async function storeUploadPiece(
  session: Session | null,
  workspaceId: string,
  uploadIntentId: string,
  bytes: Uint8Array<ArrayBuffer>,
  range: { first: number; last: number; total: number },
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const reply = await act(session, workspaceId, { actionId: "cloud.upload.target", input: { uploadIntentId } });
  const target = dataOf<{ uploadUrl?: string; size?: number }>(reply);
  if (!target)
    return {
      ok: false,
      status: reply.status === 200 ? 502 : reply.status,
      message: "That upload is unavailable. Attach the file again.",
    };
  if (target.size !== range.total)
    return { ok: false, status: 400, message: "The file changed while it was uploading. Attach it again." };
  if (LOCAL) {
    const { files } = await local();
    return files.putPiece(String(target.uploadUrl).replace(/^local-upload:/, ""), bytes, range)
      ? { ok: true }
      : { ok: false, status: 400, message: "That upload is unavailable. Attach the file again." };
  }
  const address = storeAddress(target.uploadUrl);
  if (!address) return { ok: false, status: 502, message: "The Cloud's server gave no place for the file." };
  try {
    const sent = await fetch(address, {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        "content-range": `bytes ${range.first}-${range.last}/${range.total}`,
      },
      body: bytes,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(120_000),
    });
    const last = range.last + 1 === range.total;
    return (last ? sent.ok : sent.status === 308 || sent.ok)
      ? { ok: true }
      : { ok: false, status: 502, message: "The file store did not take the file." };
  } catch {
    return { ok: false, status: 502, message: "The file store did not answer. Try again." };
  }
}

export type FileDetails = {
  id: string;
  name: string;
  kind: string;
  mimeType: string | null;
  size: number;
  versionId: string | null;
  appUrl?: string | null;
};

/**
 * Short-lived per-person signed-URL cache so consecutive HTTP `Range` requests
 * during video playback skip redundant Zo `cloud.artifact.read` round-trips.
 */
const RESOLVED_FILE_TTL_MS = 45_000;
const RESOLVED_FILE_MAX = 256;
const resolvedFileCache = new Map<
  string,
  { workspaceId: string; details: FileDetails; from: string; expiresAt: number }
>();

function cacheResolvedFile(key: string, workspaceId: string, details: FileDetails, from: string): void {
  if (!resolvedFileCache.has(key) && resolvedFileCache.size >= RESOLVED_FILE_MAX) {
    const oldest = resolvedFileCache.keys().next().value;
    if (oldest !== undefined) resolvedFileCache.delete(oldest);
  }
  resolvedFileCache.set(key, { workspaceId, details, from, expiresAt: Date.now() + RESOLVED_FILE_TTL_MS });
}

async function fetchStoreBytes(from: string, range: string | null): Promise<Response | null> {
  const content = await fetch(from, {
    headers: range ? { range } : {},
    cache: "no-store",
    signal: AbortSignal.timeout(120_000),
  }).catch(() => null);
  return content && (content.ok || content.status === 206) ? content : null;
}

/** Resolves as soon as the first workspace returns a non-null result, without waiting for slower Clouds. */
async function firstFound<T>(
  items: readonly string[],
  probe: (workspaceId: string) => Promise<T | null>,
): Promise<T | null> {
  if (items.length === 0) return null;
  if (items.length === 1) return probe(items[0]!).catch(() => null);
  return new Promise<T | null>((resolve) => {
    let remaining = items.length;
    let settled = false;
    for (const item of items) {
      probe(item)
        .then((value) => {
          if (settled) return;
          if (value !== null) {
            settled = true;
            resolve(value);
          } else if (--remaining === 0) {
            resolve(null);
          }
        })
        .catch(() => {
          if (settled) return;
          if (--remaining === 0) resolve(null);
        });
    }
  });
}

/**
 * One file, if the signed-in person may see its Post. When `options.workspaceId` names one of the
 * person's ready Clouds, only that Cloud is queried first; otherwise all Clouds race with early
 * resolution so a slow or cold Cloud never stalls media from a warm Cloud.
 * `bytes` fetches the file itself, passing `range` on for video seeking.
 */
export async function findFile(
  session: Session | null,
  artifactId: string,
  bytes?: { range: string | null },
  variant?: "preview",
  options?: { appUrl?: boolean; workspaceId?: string | undefined },
): Promise<{ details: FileDetails; content: Response | null } | null> {
  const workspaces = LOCAL
    ? LOCAL_SESSION.workspaces.map((workspace) => workspace.id)
    : (session?.workspaces ?? []).filter((workspace) => workspace.host).map((workspace) => workspace.id);
  const preferred =
    options?.workspaceId && workspaces.includes(options.workspaceId) ? options.workspaceId : undefined;
  const cacheKey =
    !LOCAL && bytes && !options?.appUrl && session?.person.id
      ? `${session.person.id}:${preferred ?? ""}:${artifactId}:${variant ?? ""}`
      : null;
  if (cacheKey && bytes) {
    const cached = resolvedFileCache.get(cacheKey);
    if (
      cached &&
      cached.expiresAt > Date.now() &&
      workspaces.includes(cached.workspaceId) &&
      (!preferred || cached.workspaceId === preferred)
    ) {
      const content = await fetchStoreBytes(cached.from, bytes.range);
      if (content) return { details: cached.details, content };
      resolvedFileCache.delete(cacheKey);
    } else if (cached) {
      resolvedFileCache.delete(cacheKey);
    }
  }
  const probe = async (workspaceId: string) => {
    const file = dataOf<FileDetails & { address?: string }>(
      await act(session, workspaceId, {
        actionId: "cloud.artifact.read",
        input: {
          artifactId,
          ...(bytes ? { address: true } : {}),
          ...(options?.appUrl ? { appUrl: true } : {}),
          ...(variant ? { variant } : {}),
        },
      }),
    );
    return file ? { workspaceId, file } : null;
  };

  let hit: { workspaceId: string; file: FileDetails & { address?: string } } | null = null;
  if (preferred) {
    hit = await probe(preferred).catch(() => null);
  }
  if (!hit) {
    const rest = preferred ? workspaces.filter((id) => id !== preferred) : workspaces;
    hit = await firstFound(rest, probe);
  }
  if (!hit) return null;
  const { address, ...details } = hit.file;
  if (!bytes) return { details, content: null };
  if (LOCAL) {
    const { files } = await local();
    const held = files.bytes(String(address).replace(/^local-file:/, ""));
    return held ? { details, content: new Response(held as Uint8Array<ArrayBuffer>) } : null;
  }
  const from = storeAddress(address);
  if (!from) return null;
  if (cacheKey) cacheResolvedFile(cacheKey, hit.workspaceId, details, from);
  const content = await fetchStoreBytes(from, bytes.range);
  return content ? { details, content } : null;
}

/**
 * A Space's uploaded picture, if the signed-in person can see the Space. The feed names it by an address
 * that carries its hash (`version`), so a copy of that version can be kept. A picture is asked for once per
 * launch, so a Cloud that fails to answer is asked again.
 */
export async function spacePicture(
  session: Session | null,
  workspaceId: string,
  spaceId: string,
  version: string | null,
): Promise<Response> {
  const read = () => act(session, workspaceId, { actionId: "cloud.space.avatar.read", input: { spaceId } });
  let reply = await read();
  if (reply.status >= 500) reply = await read();
  const none = (status: number, message: string) =>
    new Response(message, { status, headers: { "cache-control": "no-store" } });
  if (reply.status >= 500) return none(502, "The Cloud's server did not answer. Try again.");
  const found = dataOf<{ image?: unknown; version?: unknown }>(reply);
  const parts = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(found?.image ?? ""));
  if (!parts) return none(404, "This picture is unavailable.");
  const headers = fileHeaders({ name: "picture", mimeType: parts[1]! } as FileDetails, false);
  if (version !== found?.version) headers.set("cache-control", "private, no-store");
  return new Response(Buffer.from(parts[2]!, "base64"), { headers });
}

/** Types a browser shows as they are and that cannot run script. Anything else is handed over as a download. */
const SHOWN =
  /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/[a-z0-9.+-]+|application\/pdf|text\/plain)$/;

/** The headers a file is served with: its own type only when that is safe to show, and never sniffed. */
export function fileHeaders(details: FileDetails, download: boolean): Headers {
  const mime = (details.mimeType ?? "").split(";")[0]!.trim().toLowerCase();
  const shown = !download && SHOWN.test(mime);
  const headers = new Headers({
    "content-type": shown ? (mime === "text/plain" ? "text/plain; charset=utf-8" : mime) : "application/octet-stream",
    "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(details.name || "file")}`,
    "x-content-type-options": "nosniff",
    // A file is one person's copy of something they were allowed to see: kept by their browser, never by a
    // shared cache. Its bytes never change under the same address, so the browser keeps it as long as it likes.
    "cache-control": "private, max-age=31536000, immutable",
  });
  if (shown && (mime.startsWith("video/") || mime.startsWith("audio/"))) {
    // Browser-synthesized media viewers need media-src 'self' to play direct links; keep scripts blocked.
    headers.set("content-security-policy", "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'");
  } else if (shown && mime.startsWith("image/")) {
    headers.set("content-security-policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  } else if (mime !== "application/pdf") {
    headers.set("content-security-policy", "default-src 'none'; sandbox");
  }
  return headers;
}
