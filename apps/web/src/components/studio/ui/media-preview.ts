/**
 * What the feed needs to show a photo or video quickly, made in the browser
 * before upload: its size, a tiny blurred placeholder, and a display copy (a
 * photo scaled down, or a video's frame) so the feed never loads an original
 * just to show it. Everything here is best effort: a file this browser can't
 * read still uploads, and simply shows without these.
 */
export type MediaPreview = {
  media: { width: number; height: number; durationMs?: number; placeholder?: string };
  /** A smaller copy to upload beside the original, when one is worth having. */
  copy: Blob | null;
};

/** The feed is never laid out wider than this, even on a high-density screen. */
const COPY_WIDTH = 1080;
const COPY_HEIGHT = 1620;
/** A photo already this small in bytes and pixels is shown as it is. */
const SMALL_BYTES = 350 * 1024;
const PLACEHOLDER_WIDTH = 24;
const GIVE_UP_MS = 8_000;

/** Kinds this makes copies of. GIFs keep their motion, so they only get measured. */
const STILL = /^image\/(jpeg|png|webp|avif)$/u;

export async function mediaPreview(file: File): Promise<MediaPreview | null> {
  try {
    if (STILL.test(file.type)) return await within(photoPreview(file));
    if (file.type === "image/gif") return await within(gifSize(file));
    if (file.type.startsWith("video/")) return await within(videoPreview(file));
  } catch {
    // Nothing to add; the original goes up as it is.
  }
  return null;
}

function within<T>(work: Promise<T>): Promise<T | null> {
  return Promise.race([work, new Promise<null>((resolve) => setTimeout(() => resolve(null), GIVE_UP_MS))]);
}

async function photoPreview(file: File): Promise<MediaPreview> {
  // Decoded upright: browsers apply a photo's EXIF rotation by default.
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    const placeholder = await encode(bitmap, fit(width, height, PLACEHOLDER_WIDTH, PLACEHOLDER_WIDTH * 4), 0.5, true);
    const needsCopy = file.size > SMALL_BYTES || width > COPY_WIDTH || height > COPY_HEIGHT;
    const copy = needsCopy ? await encode(bitmap, fit(width, height, COPY_WIDTH, COPY_HEIGHT), 0.82) : null;
    // A copy no smaller than the original isn't worth a second file.
    return {
      media: { width, height, ...(placeholder ? { placeholder } : {}) },
      copy: copy && copy.size < file.size * 0.8 ? copy : null,
    };
  } finally {
    bitmap.close();
  }
}

async function gifSize(file: File): Promise<MediaPreview> {
  const bitmap = await createImageBitmap(file);
  const media = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return { media, copy: null };
}

async function videoPreview(file: File): Promise<MediaPreview | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await once(video, "loadeddata");
    const { videoWidth: width, videoHeight: height } = video;
    if (!width || !height) return null;
    const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined;
    // A frame a little in, past a fade from black, but early enough to be the opening shot.
    video.currentTime = Math.min(0.5, (video.duration || 1) / 3);
    await once(video, "seeked");
    const placeholder = await encode(video, fit(width, height, PLACEHOLDER_WIDTH, PLACEHOLDER_WIDTH * 4), 0.5, true);
    const copy = await encode(video, fit(width, height, COPY_WIDTH, COPY_HEIGHT), 0.8);
    return {
      media: {
        width,
        height,
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(placeholder ? { placeholder } : {}),
      },
      copy: copy ?? null,
    };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function once(target: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, () => resolve(), { once: true });
    target.addEventListener("error", () => reject(new Error("This browser can't read that video.")), { once: true });
  });
}

function fit(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Draws a frame at a size and encodes it as WebP, or JPEG where the browser can't write WebP. */
async function encode(
  source: CanvasImageSource,
  size: { width: number; height: number },
  quality: number,
): Promise<Blob | null>;
async function encode(
  source: CanvasImageSource,
  size: { width: number; height: number },
  quality: number,
  asDataUrl: true,
): Promise<string | null>;
async function encode(
  source: CanvasImageSource,
  size: { width: number; height: number },
  quality: number,
  asDataUrl = false,
): Promise<Blob | string | null> {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, size.width, size.height);
  if (asDataUrl) {
    const webp = canvas.toDataURL("image/webp", quality);
    return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
  }
  const blob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await blob("image/webp");
  // Safari before 17 writes a PNG when asked for WebP; JPEG is far smaller for photos.
  return webp?.type === "image/webp" ? webp : blob("image/jpeg");
}
