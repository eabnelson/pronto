/**
 * Removing the location, and other camera metadata, from photos and movies
 * without re-encoding them. One implementation for every place Zo Feed
 * handles an upload: the web app before it sends a file, the Channel Host
 * before it imports an attachment, and the server when an upload completes.
 * No dependencies; works on bytes in browsers, Bun and Node.
 *
 * planCleaning reads only what it needs and describes the cleaned file as
 * parts (see Part), so a caller can write a large file without holding it.
 */
import { MediaMetadataError, startsWithText, text } from "./error";
import { gifBudgetProblem, gifParts, MAX_GIF_PIXELS, MAX_GIF_SIDE } from "./gif";
import { isoBmffPatches } from "./iso-bmff";
import { jpegParts } from "./jpeg";
import { isWholeFile, materialize, merged, partsFromPatches, partsLength, type Part, type Patch } from "./parts";
import { PNG_SIGNATURE, pngParts } from "./png";
import { BufferedSource, bytesSource, type ByteSource, type ReadLimits } from "./source";
import { tiffPatches } from "./tiff";
import { webpParts } from "./webp";

export { MediaMetadataError } from "./error";
export { gifBudgetProblem, MAX_GIF_PIXELS, MAX_GIF_SIDE } from "./gif";
export { isRange, materialize, partsFromPatches, partsLength, type Part, type Patch } from "./parts";
export { BufferedSource, bytesSource, type ByteSource, type ReadLimits } from "./source";

/**
 * The formats whose metadata this removes. JPEG, PNG, GIF and WebP are rebuilt
 * without their metadata; TIFF and `iso-bmff` (MP4, QuickTime, M4A, HEIF
 * and AVIF) are edited in place, so they keep their length.
 */
export type MediaFormat = "jpeg" | "png" | "gif" | "webp" | "tiff" | "iso-bmff";

/** How many leading bytes mediaFormat needs. */
export const MEDIA_FORMAT_HEAD_BYTES = 16;

// QuickTime movies may start without a file-type box.
const QUICKTIME_FIRST_BOXES = new Set(["moov", "mdat", "wide", "free", "skip", "pnot"]);

/** The format a file is, by its first bytes, whatever its name or declared type. */
export function mediaFormat(head: Uint8Array): MediaFormat | undefined {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (PNG_SIGNATURE.every((byte, index) => head[index] === byte)) return "png";
  if (startsWithText(head, "GIF87a") || startsWithText(head, "GIF89a")) return "gif";
  if (startsWithText(head, "RIFF") && startsWithText(head, "WEBP", 8)) return "webp";
  if (startsWithText(head, "II") && (head[2] === 42 || head[2] === 43) && head[3] === 0) return "tiff";
  if (startsWithText(head, "MM") && head[2] === 0 && (head[3] === 42 || head[3] === 43)) return "tiff";
  if (head.length >= 8 && (text(head, 4, 4) === "ftyp" || QUICKTIME_FIRST_BOXES.has(text(head, 4, 4)))) {
    return "iso-bmff";
  }
  return undefined;
}

/**
 * What to do with a file before it is uploaded or stored:
 * - `other`: not a format this cleans; use it as it is.
 * - `clean`: nothing to remove; use it as it is.
 * - `cleaned`: use `parts` instead, `size` bytes long.
 * - `unparseable`: it starts like `format` but couldn't be read as one (cut
 *   off, an unsupported variant, too many pages, boxes or reads). Callers
 *   use it as it is and count it, since nothing was found to remove.
 */
export type Cleaning =
  | { readonly kind: "other" }
  | { readonly kind: "clean"; readonly format: MediaFormat }
  | { readonly kind: "cleaned"; readonly format: MediaFormat; readonly parts: readonly Part[]; readonly size: number }
  | { readonly kind: "unparseable"; readonly format: MediaFormat; readonly reason: string };

/**
 * How to remove a file's location and camera metadata. Reads go through a
 * buffered window (see BufferedSource), so a large file costs a few reads
 * around its metadata. Errors from the source itself are thrown; a file that
 * can't be parsed is reported as `unparseable`, never thrown.
 */
export interface CleaningOptions extends ReadLimits {
  /**
   * "scan" (the default) reads a JPEG's image data to find where it ends and
   * drops anything appended, such as a gain map's EXIF; "keep" treats
   * everything from the first scan on as one range, for a large file read
   * remotely.
   */
  readonly jpegImageData?: "scan" | "keep";
}

export async function planCleaning(input: ByteSource, options: CleaningOptions = {}): Promise<Cleaning> {
  const source = new BufferedSource(input, options);
  const format = mediaFormat(await source.read(0, MEDIA_FORMAT_HEAD_BYTES));
  if (format === undefined) return { kind: "other" };
  let parts: Part[] | undefined;
  try {
    parts = await formatParts(format, source, options.jpegImageData ?? "scan");
  } catch (error) {
    if (error instanceof MediaMetadataError) return { kind: "unparseable", format, reason: error.message };
    // A read past the end of a structure: its sizes don't add up.
    if (error instanceof RangeError) return { kind: "unparseable", format, reason: "media_metadata_malformed: bounds" };
    throw error;
  }
  if (parts === undefined || isWholeFile(parts, source.size)) return { kind: "clean", format };
  const joined = merged(parts);
  return { kind: "cleaned", format, parts: joined, size: partsLength(joined) };
}

async function formatParts(
  format: MediaFormat,
  source: ByteSource,
  jpegImageData: "scan" | "keep",
): Promise<Part[] | undefined> {
  switch (format) {
    case "jpeg":
      return await jpegParts(source, jpegImageData);
    case "png":
      return await pngParts(source);
    case "gif":
      return await gifParts(source);
    case "webp":
      return await webpParts(source);
    case "tiff":
      return await inPlace(source, await tiffPatches(source));
    case "iso-bmff":
      return await inPlace(source, await isoBmffPatches(source));
  }
}

/** The patches that change something, as parts; undefined when none do. */
async function inPlace(source: ByteSource, patches: readonly Patch[]): Promise<Part[] | undefined> {
  const effective: Patch[] = [];
  for (const patch of patches) {
    if (!sameBytes(await source.read(patch.offset, patch.bytes.length), patch.bytes)) effective.push(patch);
  }
  return effective.length === 0 ? undefined : partsFromPatches(source.size, effective);
}

export interface CleanedMedia {
  readonly format: MediaFormat;
  readonly bytes: Uint8Array;
  /** False when there was nothing to remove, so `bytes` are the bytes given. */
  readonly changed: boolean;
}

/**
 * planCleaning for a file already in memory: the file without its location
 * and camera metadata, or undefined for a file that isn't one of these
 * formats. Throws a MediaMetadataError for one it couldn't parse.
 */
export async function withoutMetadata(bytes: Uint8Array): Promise<CleanedMedia | undefined> {
  const cleaning = await planCleaning(bytesSource(bytes));
  switch (cleaning.kind) {
    case "other":
      return undefined;
    case "clean":
      return { format: cleaning.format, bytes, changed: false };
    case "unparseable":
      throw new MediaMetadataError("malformed", cleaning.reason);
    case "cleaned":
      return { format: cleaning.format, bytes: await materialize(bytesSource(bytes), cleaning.parts), changed: true };
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false;
  return true;
}
