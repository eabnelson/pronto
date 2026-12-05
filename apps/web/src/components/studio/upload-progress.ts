/**
 * Where a new post is between Post and done: its files uploading, then the
 * post itself being made. The composer shows it until the post is up.
 */
export type PostProgress =
  | { readonly phase: "uploading"; readonly index: number; readonly count: number; readonly fraction: number }
  | { readonly phase: "posting" };

/**
 * How far along all the files are, 0 to 1, weighting each by its size so a
 * video counts for more than a photo. `index` is the file uploading now and
 * `sent` how much of it has gone.
 */
export function uploadFraction(sizes: readonly number[], index: number, sent: number): number {
  const total = sizes.reduce((sum, size) => sum + Math.max(size, 1), 0);
  if (total === 0) return 0;
  const done = sizes.slice(0, index).reduce((sum, size) => sum + Math.max(size, 1), 0);
  const current = Math.max(sizes[index] ?? 0, 1) * Math.min(Math.max(sent, 0), 1);
  return Math.min(1, (done + current) / total);
}

/** "Uploading 2 of 3 · 40%", or "Posting…" once the files are up. */
export function postProgressLabel(progress: PostProgress): string {
  if (progress.phase === "posting") return "Posting…";
  const percent = `${Math.floor(progress.fraction * 100)}%`;
  return progress.count > 1
    ? `Uploading ${progress.index + 1} of ${progress.count} · ${percent}`
    : `Uploading · ${percent}`;
}

/**
 * How long an upload may go without sending anything before it's given up
 * on. A slow upload that keeps moving is never cut off.
 */
export const UPLOAD_STALL_MS = 60_000;
/** How long one step of posting may wait for an answer before it's given up on. */
export const POST_ANSWER_MS = 60_000;
export const UPLOAD_STALLED = "Upload stalled. Check your connection and try again.";
export const NO_ANSWER = "Zo Feed didn't answer in time. Please try again.";

/**
 * `work`, or a rejection with `message` if it hasn't settled within `ms`, so
 * a request that never answers can't keep a post on its way forever.
 */
export function settleWithin<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * PUTs a file to storage, reporting how much has been sent. fetch can't
 * report upload progress, so this uses XMLHttpRequest. An upload that sends
 * nothing for `stallMs` is aborted and rejects, so the post can be retried.
 */
export function putWithProgress(
  url: string,
  method: string,
  headers: Readonly<Record<string, string>>,
  body: Blob,
  onProgress: (sent: number) => void,
  stallMs: number = UPLOAD_STALL_MS,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        settle(() => reject(new Error(UPLOAD_STALLED)));
        request.abort();
      }, stallMs);
    };
    request.open(method, url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      watch();
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onload = () => settle(() => resolve(request.status));
    request.onerror = () => settle(() => reject(new Error("Upload interrupted. Please try again.")));
    request.onabort = () => settle(() => reject(new Error("Upload interrupted. Please try again.")));
    watch();
    request.send(body);
  });
}

/**
 * The most this app's server takes in one request is under 4.5 MB, so a
 * bigger file goes through it in pieces of this size. The store wants each
 * piece but the last to be a whole number of 256 KiB blocks.
 */
export const UPLOAD_PIECE_BYTES = 16 * 256 * 1024;

/**
 * Like `putWithProgress`, but a file bigger than one piece is sent through
 * this app's upload route a piece at a time, each saying where it fits.
 */
export async function putInPieces(
  url: string,
  method: string,
  headers: Readonly<Record<string, string>>,
  body: Blob,
  onProgress: (sent: number) => void,
  stallMs: number = UPLOAD_STALL_MS,
): Promise<number> {
  if (body.size <= UPLOAD_PIECE_BYTES || !url.startsWith("/api/studio/uploads/"))
    return putWithProgress(url, method, headers, body, onProgress, stallMs);
  let status = 0;
  for (let start = 0; start < body.size; start += UPLOAD_PIECE_BYTES) {
    const end = Math.min(start + UPLOAD_PIECE_BYTES, body.size);
    const send = () =>
      putWithProgress(
        url,
        method,
        { ...headers, "x-upload-range": `${start}-${end - 1}/${body.size}` },
        body.slice(start, end),
        (fraction) => onProgress((start + fraction * (end - start)) / body.size),
        stallMs,
      );
    // One more go for a piece the server couldn't pass on; the store keeps what came before.
    status = await send();
    if (status >= 500) status = await send();
    if (status < 200 || status >= 300) return status;
  }
  return status;
}
