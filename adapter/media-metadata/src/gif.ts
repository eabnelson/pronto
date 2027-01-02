import { malformed, startsWithText } from "./error";
import type { Part } from "./parts";
import type { ByteSource } from "./source";

/** Largest side allowed for an animated GIF (GIFs are not resized on playback). */
export const MAX_GIF_SIDE = 1280;
/** Total decoded pixels summed across all frames (~200 frames at 500x500). Guards against GIF OOM bombs. */
export const MAX_GIF_PIXELS = 50_000_000;
/** Hard cap on frames in an animated GIF, even for tiny 1x1 frames. */
export const MAX_GIF_FRAMES = 500;

const NETSCAPE = Array.from("NETSCAPE2.0", (c) => c.charCodeAt(0));
const TRAILER = Uint8Array.of(0x3b);
const GRAPHIC_CONTROL = 0xf9;
const PLAIN_TEXT = 0x01;
const APPLICATION = 0xff;

function colorTableSize(packed: number): number {
  return packed & 0x80 ? 3 * (1 << ((packed & 0x07) + 1)) : 0;
}

async function blocksEnd(source: ByteSource, from: number): Promise<number | null> {
  let at = from;
  while (at < source.size) {
    const head = await source.read(at, 1);
    if (head.length < 1) return null;
    const size = head[0]!;
    at += 1 + size;
    if (size === 0) return at;
  }
  return null;
}

function loopBlock(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 16 || bytes[0] !== 11 || NETSCAPE.some((byte, index) => bytes[1 + index] !== byte)) return null;
  if (bytes[12] !== 3 || bytes[13] !== 1) return null;
  return Uint8Array.of(0x21, 0xff, 11, ...NETSCAPE, 3, 1, bytes[14]!, bytes[15]!, 0);
}

/**
 * Strips GIF comment blocks (`0xFE`), unknown application blocks (`0xFF`, keeping only a rebuilt
 * `NETSCAPE2.0` loop block), unknown extensions, and any trailing bytes after the `0x3B` trailer.
 * Returns `undefined` when there is nothing to remove.
 */
export async function gifParts(source: ByteSource): Promise<Part[] | undefined> {
  const header = await source.read(0, 13);
  if (header.length < 13 || (!startsWithText(header, "GIF87a") && !startsWithText(header, "GIF89a"))) {
    throw malformed("not_gif");
  }
  const headerEnd = 13 + colorTableSize(header[10]!);
  if (headerEnd > source.size) throw malformed("truncated_gif_header");

  const parts: Part[] = [{ from: 0, to: headerEnd }];
  let removed = false;
  let at = headerEnd;
  let sawTrailer = false;

  while (at < source.size) {
    const intro = await source.read(at, 2);
    if (intro.length < 1) break;
    const marker = intro[0]!;
    if (marker === 0x3b) {
      parts.push({ from: at, to: at + 1 });
      at += 1;
      sawTrailer = true;
      break;
    }
    if (marker === 0x2c) {
      const desc = await source.read(at, 10);
      if (desc.length < 10) {
        removed = true;
        break;
      }
      const end = await blocksEnd(source, at + 10 + colorTableSize(desc[9]!) + 1);
      if (end === null) {
        removed = true;
        break;
      }
      parts.push({ from: at, to: end });
      at = end;
      continue;
    }
    if (marker === 0x21 && intro.length === 2) {
      const label = intro[1]!;
      const end = await blocksEnd(source, at + 2);
      if (end === null) {
        removed = true;
        break;
      }
      if (label === GRAPHIC_CONTROL || label === PLAIN_TEXT) {
        parts.push({ from: at, to: end });
      } else if (label === APPLICATION) {
        // Only inspect the first 16 bytes of the payload (NETSCAPE2.0 loop header) so a huge
        // application extension can never buffer megabytes into memory.
        const raw = await source.read(at + 2, Math.min(16, end - (at + 2)));
        const kept = loopBlock(raw);
        if (kept) {
          if (kept.length === end - at) {
            const orig = await source.read(at, kept.length);
            if (kept.every((b, i) => orig[i] === b)) parts.push({ from: at, to: end });
            else {
              parts.push(kept);
              removed = true;
            }
          } else {
            parts.push(kept);
            removed = true;
          }
        } else {
          removed = true;
        }
      } else {
        removed = true;
      }
      at = end;
      continue;
    }
    removed = true;
    break;
  }

  if (!sawTrailer) {
    parts.push(TRAILER);
    removed = true;
  }
  return removed || at < source.size ? parts : undefined;
}

/**
 * Inspects a GIF's logical screen size and sums decoded frame pixels without decoding LZW data.
 * Returns a problem code if the GIF exceeds safe playback dimensions or pixel memory budget.
 */
export function gifBudgetProblem(bytes: Uint8Array): "gif_too_wide" | "gif_too_long" | null {
  if (bytes.length < 13) return null;
  if (!(bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const screenW = view.getUint16(6, true);
  const screenH = view.getUint16(8, true);
  if (screenW > MAX_GIF_SIDE || screenH > MAX_GIF_SIDE) return "gif_too_wide";

  const canvasPixels = screenW * screenH;
  let at = 13 + colorTableSize(bytes[10]!);
  let totalPixels = 0;
  let frames = 0;
  while (at < bytes.length) {
    const marker = bytes[at]!;
    if (marker === 0x3b) break;
    if (marker === 0x00) {
      at += 1;
      continue;
    }
    if (marker === 0x2c) {
      if (at + 10 > bytes.length) break;
      const w = view.getUint16(at + 5, true);
      const h = view.getUint16(at + 7, true);
      if (w > MAX_GIF_SIDE || h > MAX_GIF_SIDE) return "gif_too_wide";
      frames += 1;
      if (frames > MAX_GIF_FRAMES) return "gif_too_long";
      // Decoders composite each frame into the full logical screen canvas, so 1x1 delta frames
      // still allocate a full screenW x screenH RGBA buffer.
      totalPixels += Math.max(canvasPixels, w * h);
      if (totalPixels > MAX_GIF_PIXELS) return "gif_too_long";
      let sub = at + 10 + colorTableSize(bytes[at + 9]!) + 1;
      while (sub < bytes.length) {
        const size = bytes[sub]!;
        sub += 1 + size;
        if (size === 0) break;
      }
      at = sub;
      continue;
    }
    if (marker === 0x21) {
      if (at + 2 > bytes.length) break;
      let sub = at + 2;
      while (sub < bytes.length) {
        const size = bytes[sub]!;
        sub += 1 + size;
        if (size === 0) break;
      }
      at = sub;
      continue;
    }
    // Lenient GIF decoders scan past stray bytes; keep scanning rather than hiding later frames.
    at += 1;
  }
  return null;
}
