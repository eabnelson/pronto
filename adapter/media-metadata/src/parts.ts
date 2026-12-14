import { concat, malformed } from "./error";
import type { ByteSource } from "./source";

/**
 * A cleaned file, described rather than built: ranges of the original, in
 * order, with new bytes between them. A caller writes it however suits its
 * size: Blob slices in a browser, a streamed copy on disk, a multipart copy
 * in object storage, or bytes in memory for a small file.
 */
export type Part = { readonly from: number; readonly to: number } | Uint8Array;

/** Bytes to write over a file at `offset`, for formats edited in place. */
export interface Patch {
  readonly offset: number;
  readonly bytes: Uint8Array;
}

export function isRange(part: Part): part is { readonly from: number; readonly to: number } {
  return !(part instanceof Uint8Array);
}

export function partsLength(parts: readonly Part[]): number {
  return parts.reduce((size, part) => size + (isRange(part) ? part.to - part.from : part.length), 0);
}

/**
 * The file with the patches written over it, as parts. A patch that starts
 * before the end of an earlier one (two items sharing bytes) is trimmed to
 * what's left of it, so the file never grows.
 */
export function partsFromPatches(size: number, patches: readonly Patch[]): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (const patch of [...patches].sort((left, right) => left.offset - right.offset)) {
    const end = patch.offset + patch.bytes.length;
    if (end > size) throw malformed("patch_outside_file");
    if (end <= at) continue;
    const start = Math.max(patch.offset, at);
    if (start > at) parts.push({ from: at, to: start });
    parts.push(patch.bytes.subarray(start - patch.offset));
    at = end;
  }
  if (at < size) parts.push({ from: at, to: size });
  return merged(parts);
}

/** Adjacent ranges joined, empty parts dropped. */
export function merged(parts: readonly Part[]): Part[] {
  const output: Part[] = [];
  for (const part of parts) {
    if ((isRange(part) ? part.to - part.from : part.length) === 0) continue;
    const last = output.at(-1);
    if (last !== undefined && isRange(last) && isRange(part) && last.to === part.from) {
      output[output.length - 1] = { from: last.from, to: part.to };
    } else output.push(part);
  }
  return output;
}

/** Whether the parts are just the whole file, unchanged. */
export function isWholeFile(parts: readonly Part[], size: number): boolean {
  const joined = merged(parts);
  if (size === 0) return joined.length === 0;
  const only = joined[0];
  return joined.length === 1 && only !== undefined && isRange(only) && only.from === 0 && only.to === size;
}

/** The parts as bytes, for a file small enough to hold in memory. */
export async function materialize(source: ByteSource, parts: readonly Part[]): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for (const part of parts) chunks.push(isRange(part) ? await source.read(part.from, part.to - part.from) : part);
  return concat(chunks);
}
