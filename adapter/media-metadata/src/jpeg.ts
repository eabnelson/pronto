import { concat, malformed, startsWithText } from "./error";
import { orientationOnlyTiff, tiffOrientation } from "./exif";
import type { Part } from "./parts";
import type { ByteSource } from "./source";

// Segments a JPEG needs to show as the camera took it: JFIF, the ICC colour
// profile and Adobe's colour transform. Every other APPn (EXIF and XMP in
// APP1, MPF in APP2, IPTC in APP13, …) and comments are dropped.
const ICC_PROFILE = "ICC_PROFILE\0";
const SCAN_CHUNK = 256 * 1024;

/**
 * A JPEG without its metadata, its pixels untouched (with `imageData`
 * "keep", only the segments before its first scan are looked at): no EXIF (so no GPS
 * location, camera or date), no XMP, IPTC or comments, and nothing after the
 * image ends, where iPhones append gain maps with their own EXIF. A rotated
 * photo keeps a minimal EXIF holding only its orientation, so it still shows
 * upright. Like libjpeg, it skips stray bytes between segments (leaving them
 * out) and treats a file that runs out after its image data as ending there.
 * Throws when the bytes aren't a JPEG it can show.
 */
export async function jpegParts(source: ByteSource, imageData: "scan" | "keep" = "scan"): Promise<Part[]> {
  const size = source.size;
  const head = await source.read(0, 2);
  if (head[0] !== 0xff || head[1] !== 0xd8) throw malformed("not_jpeg");
  const byteAt = async (index: number) => (index < size ? (await source.read(index, 1))[0] : undefined);
  const parts: Part[] = [{ from: 0, to: 2 }];
  let orientation = 1;
  let orientationAt = -1;
  let offset = 2;
  let scanned = false;
  let ended = false;
  // A file cut off after its image data still shows; one cut off before doesn't.
  const cutOff = () => {
    if (!scanned) throw malformed("jpeg_truncated");
  };
  for (;;) {
    // Anything that isn't a marker is skipped, as libjpeg does, and never kept.
    offset = await findMarker(source, offset, (next) => next !== 0x00);
    // Markers may be padded with any number of 0xFF fill bytes.
    while ((await byteAt(offset + 1)) === 0xff) offset++;
    const marker = await byteAt(offset + 1);
    if (marker === undefined) {
      cutOff();
      break;
    }
    if (marker === 0xd9) {
      parts.push({ from: offset, to: offset + 2 });
      ended = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push({ from: offset, to: offset + 2 });
      offset += 2;
      continue;
    }
    const lengthBytes = await source.read(offset + 2, 2);
    const end = lengthBytes.length < 2 ? Infinity : offset + 2 + ((lengthBytes[0]! << 8) | lengthBytes[1]!);
    if (end > size) {
      cutOff();
      break;
    }
    if (end < offset + 4) throw malformed("jpeg_segment");
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const needsBody = (marker === 0xe1 && orientationAt < 0) || marker === 0xe2;
    const body = needsBody ? await source.read(offset + 4, end - offset - 4) : new Uint8Array(0);
    if (marker === 0xe1 && orientationAt < 0 && startsWithText(body, "Exif\0\0")) {
      const found = tiffOrientation(body);
      if (found !== undefined) {
        orientation = found;
        orientationAt = parts.length;
      }
    }
    const keep =
      !isApp && marker !== 0xfe
        ? true
        : marker === 0xe0 || marker === 0xee || (marker === 0xe2 && startsWithText(body, ICC_PROFILE));
    if (keep) parts.push({ from: offset, to: end });
    offset = end;
    if (marker === 0xda && imageData === "keep") {
      // Everything from the first scan on is kept as one range, so a large
      // file's image data isn't read; anything appended after it stays too.
      parts.push({ from: offset, to: size });
      ended = true;
      break;
    }
    if (marker === 0xda) {
      // Entropy-coded data runs to the next marker that isn't a stuffed 0x00
      // or a restart; the loop above then reads it.
      const start = offset;
      offset = await findMarker(
        source,
        offset,
        (next) => next === undefined || (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)),
      );
      parts.push({ from: start, to: offset });
      scanned = true;
    }
  }
  if (!ended) parts.push(new Uint8Array([0xff, 0xd9]));
  if (orientation !== 1) parts.splice(orientationAt, 0, orientationOnlyExif(orientation));
  return parts;
}

/**
 * The first 0xFF at or after `from` whose next byte `accept`s (undefined at
 * the end of the file), or the file's size when there is none. Scans in
 * chunks, so a long run of image data is read once.
 */
async function findMarker(
  source: ByteSource,
  from: number,
  accept: (next: number | undefined) => boolean,
): Promise<number> {
  let at = from;
  while (at < source.size) {
    const chunk = await source.read(at, SCAN_CHUNK + 1);
    const last = at + chunk.length >= source.size;
    const limit = last ? chunk.length : chunk.length - 1;
    for (let index = 0; index < limit; index++) {
      if (chunk[index] === 0xff && accept(chunk[index + 1])) return at + index;
    }
    if (last) return source.size;
    at += limit;
  }
  return source.size;
}

/** An APP1 segment whose EXIF holds the orientation and nothing else. */
function orientationOnlyExif(orientation: number): Uint8Array {
  const tiff = orientationOnlyTiff(orientation);
  const header = new Uint8Array([0xff, 0xe1, 0, 0, 0x45, 0x78, 0x69, 0x66, 0, 0]); // APP1 "Exif\0\0"
  new DataView(header.buffer).setUint16(2, 2 + 6 + tiff.length);
  return concat([header, tiff]);
}
