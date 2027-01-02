/** Largest side allowed for an animated GIF (GIFs are not resized on playback). */
export const MAX_GIF_SIDE = 1280;
/** Total decoded pixels summed across all frames (~200 frames at 500x500). Guards against GIF OOM bombs. */
export const MAX_GIF_PIXELS = 50_000_000;
/** Hard cap on frames in an animated GIF, even for tiny 1x1 frames. */
export const MAX_GIF_FRAMES = 500;

function colorTableSize(packed: number): number {
  return packed & 0x80 ? 3 * (1 << ((packed & 0x07) + 1)) : 0;
}

/**
 * Inspects a GIF's logical screen size and sums composited frame pixels without decoding LZW data.
 * Returns a problem code if the GIF exceeds safe playback dimensions or pixel/frame memory budgets.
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
    at += 1;
  }
  return null;
}
