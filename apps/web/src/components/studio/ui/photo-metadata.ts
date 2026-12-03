import { isRange, planCleaning, type ByteSource, type Part } from "@zo-feed/media-metadata";

import { heicAsJpeg, isHeicFile } from "./heic-file";

/** What the composer shows when a photo can't go up without its location. */
export function photoMetadataError(name: string): string {
  return `Couldn't remove the location and camera details from ${name}, so it wasn't uploaded. Remove it, or save it as a JPEG and add it again.`;
}

/**
 * A file the browser calls a JPEG. Browsers may report one as `image/jpg`,
 * or with no type and a .jpg name; such a file must be a JPEG, so one that
 * isn't is refused rather than passed on.
 */
function declaredJpeg(file: Pick<File, "name" | "type">): boolean {
  return /^image\/(?:p?jpeg|jpg)$/iu.test(file.type) || (file.type === "" && /\.(?:jpe?g|jfif)$/iu.test(file.name));
}

/**
 * The file as it should be uploaded, or kept in a private draft, with no GPS
 * location (see @zo-feed/media-metadata). HEIC photos become JPEG copies
 * (see heicAsJpeg) and JPEGs lose all their metadata, or are refused with
 * photoMetadataError. Other photos and movies lose their location without
 * being re-encoded, built from slices of the original so a large one is
 * never read whole. A file that isn't one of these formats, has nothing to
 * remove, or can't be parsed goes up as it is, as it always has; nothing
 * was found to remove from it.
 */
export async function uploadableFile(
  file: File,
  convertHeic: (file: File) => Promise<File> = heicAsJpeg,
): Promise<File> {
  try {
    if (isHeicFile(file)) return await convertHeic(file);
    const cleaning = await planCleaning(fileSource(file));
    const jpeg = cleaning.kind !== "other" && cleaning.format === "jpeg";
    // As ticket 05 set out: a file called a JPEG must be one, and a JPEG must clean.
    if (declaredJpeg(file) && !jpeg) throw new Error("not_a_jpeg");
    if (cleaning.kind === "unparseable") {
      if (jpeg) throw new Error(cleaning.reason);
      console.warn(
        JSON.stringify({ event: "upload_metadata_unparseable", format: cleaning.format, reason: cleaning.reason }),
      );
      return file;
    }
    if (cleaning.kind === "other" || (cleaning.kind === "clean" && (!jpeg || file.type === "image/jpeg"))) return file;
    const parts = cleaning.kind === "clean" ? [file] : blobParts(file, cleaning.parts);
    return new File(parts, file.name, { type: jpeg ? "image/jpeg" : file.type, lastModified: file.lastModified });
  } catch {
    throw new Error(photoMetadataError(file.name));
  }
}

function fileSource(file: Blob): ByteSource {
  return {
    size: file.size,
    read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
  };
}

/** The cleaned file's parts as Blob parts: slices of the original, which the browser doesn't copy. */
function blobParts(file: File, parts: readonly Part[]): BlobPart[] {
  return parts.map((part) => (isRange(part) ? file.slice(part.from, part.to) : (part as Uint8Array<ArrayBuffer>)));
}
