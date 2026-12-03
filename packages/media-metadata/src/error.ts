/**
 * Why a file's metadata couldn't be removed: its bytes aren't the format they
 * start like (`malformed`), or they use a part of the format this code
 * doesn't edit (`unsupported`). Either way the file must not be passed on as
 * if it were clean.
 */
export class MediaMetadataError extends Error {
  constructor(
    readonly code: "malformed" | "unsupported",
    detail: string,
  ) {
    super(`media_metadata_${code}: ${detail}`);
    this.name = "MediaMetadataError";
  }
}

export const malformed = (detail: string) => new MediaMetadataError("malformed", detail);
export const unsupported = (detail: string) => new MediaMetadataError("unsupported", detail);

export function startsWithText(bytes: Uint8Array, text: string, at = 0): boolean {
  if (bytes.length < at + text.length) return false;
  for (let index = 0; index < text.length; index++) if (bytes[at + index] !== text.charCodeAt(index)) return false;
  return true;
}

export function text(bytes: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    output.set(part, at);
    at += part.length;
  }
  return output;
}
