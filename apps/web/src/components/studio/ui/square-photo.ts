import { heicAsJpeg, isHeicFile } from "./heic-file";

/** Why a chosen file can't be a photo, as the pickers show it. */
export const PHOTO_TYPE_ERROR = "Choose a photo or a PNG, JPEG, WebP, or HEIC image under 10 MB.";
export const PHOTO_OPEN_ERROR = "This image could not be opened. Try another image.";

export function acceptsPhoto(file: File): boolean {
  return (
    (["image/png", "image/jpeg", "image/webp"].includes(file.type) || isHeicFile(file)) && file.size <= 10 * 1024 * 1024
  );
}

/**
 * A photo cropped to its center square at 256 px, as a PNG data URL: what
 * badges and the account photo store. Throws when the image can't be opened.
 */
export async function squarePhoto(file: File): Promise<string> {
  let bitmap: ImageBitmap | undefined;
  try {
    // Only Safari opens HEIC, the iPhone photo format; other browsers get a JPEG copy.
    bitmap = await createImageBitmap(file).catch(async (error: unknown) => {
      if (!isHeicFile(file)) throw error;
      return await createImageBitmap(await heicAsJpeg(file));
    });
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing unavailable");
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap?.close();
  }
}
