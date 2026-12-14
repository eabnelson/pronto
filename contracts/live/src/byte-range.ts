/**
 * Single byte ranges (RFC 9110 §14) for stored Artifact bytes, shared by the
 * `/artifacts` route and Live URL files. WebKit won't play video without them,
 * and they stop seeks and replays re-downloading the whole file.
 *
 * Only one range is served. A multi-range, malformed, or reversed header is
 * ignored and the whole file is sent, which the RFC allows.
 */
export type ByteRange =
  | { readonly kind: "full" }
  /** Inclusive start and end offsets, both within the object. */
  | { readonly kind: "partial"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" };

const FULL: ByteRange = { kind: "full" };
const UNSATISFIABLE: ByteRange = { kind: "unsatisfiable" };

export function resolveByteRange(header: string | null | undefined, size: number): ByteRange {
  if (header === null || header === undefined) return FULL;
  if (!Number.isSafeInteger(size) || size < 0) return FULL;
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/iu.exec(header);
  if (match === null) return FULL;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return FULL;
  if (first === "") {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return UNSATISFIABLE;
    return { kind: "partial", start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  // A reversed range is invalid syntax, not an unsatisfiable one.
  if (last !== "" && Number(last) < start) return FULL;
  if (start >= size) return UNSATISFIABLE;
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return { kind: "partial", start, end };
}

/**
 * Whether a ranged request's `If-Range` still names these bytes. Only a strong
 * entity tag can match; a date or weak tag gets the whole file, since stored
 * versions carry no Last-Modified.
 */
export function ifRangeMatches(ifRange: string | null | undefined, etag: string | undefined): boolean {
  if (ifRange === null || ifRange === undefined) return true;
  const candidate = ifRange.trim();
  return etag !== undefined && !etag.startsWith("W/") && candidate === etag;
}

export function contentRangeHeader(range: ByteRange, size: number): string | undefined {
  if (range.kind === "partial") return `bytes ${range.start}-${range.end}/${size}`;
  if (range.kind === "unsatisfiable") return `bytes */${size}`;
  return undefined;
}

export function byteRangeLength(range: ByteRange, size: number): number {
  return range.kind === "partial" ? range.end - range.start + 1 : range.kind === "full" ? size : 0;
}
