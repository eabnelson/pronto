import { malformed, startsWithText, text } from "./error";
import { orientationOnlyTiff, tiffOrientation } from "./exif";
import type { Part } from "./parts";
import type { ByteSource } from "./source";

const EXIF_FLAG = 0x08;
const XMP_FLAG = 0x04;
const IMAGE_CHUNKS = new Set(["VP8 ", "VP8L", "ANMF"]);

/**
 * A WebP without its EXIF and XMP chunks, and nothing after the RIFF data
 * ends; the image chunks aren't touched, or read. A rotated image keeps an
 * EXIF chunk holding only its orientation. The extended header's flags and
 * the RIFF size are updated to match. Undefined when there is nothing to
 * remove; throws when no image would be left.
 */
export async function webpParts(source: ByteSource): Promise<Part[] | undefined> {
  const riff = await source.read(0, 12);
  if (!startsWithText(riff, "RIFF") || !startsWithText(riff, "WEBP", 8)) throw malformed("not_webp");
  const riffEnd = Math.min(source.size, 8 + new DataView(riff.buffer, riff.byteOffset, 12).getUint32(4, true));
  const body: Part[] = [];
  let header: Uint8Array | undefined;
  let headerAt = -1;
  let exifKept = false;
  let removed = riffEnd < source.size;
  let images = 0;
  let offset = 12;
  while (offset + 8 <= riffEnd) {
    const chunkHeader = await source.read(offset, 8);
    const type = text(chunkHeader, 0, 4);
    const size = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, 8).getUint32(4, true);
    const end = offset + 8 + size + (size % 2);
    if (offset + 8 + size > riffEnd) {
      if (type === "EXIF" || type === "XMP ") removed = true;
      else body.push({ from: offset, to: riffEnd });
      if (IMAGE_CHUNKS.has(type)) images++;
      break;
    }
    if (type === "VP8X") {
      header = (await source.read(offset, Math.min(end, riffEnd) - offset)).slice();
      headerAt = body.length;
      body.push(header);
    } else if (type === "EXIF") {
      removed = true;
      const orientation = tiffOrientation(await source.read(offset + 8, size));
      if (orientation !== undefined && orientation !== 1 && !exifKept && header !== undefined) {
        body.push(riffChunk("EXIF", orientationOnlyTiff(orientation)));
        exifKept = true;
      }
    } else if (type === "XMP ") {
      removed = true;
    } else {
      if (IMAGE_CHUNKS.has(type)) images++;
      body.push({ from: offset, to: Math.min(end, riffEnd) });
    }
    offset = end;
  }
  if (images === 0) throw malformed("webp_without_image");
  if (!removed) return undefined;
  if (header !== undefined && header.length > 8) {
    header[8] = header[8]! & ~XMP_FLAG & (exifKept ? 0xff : ~EXIF_FLAG);
    body[headerAt] = header;
  }
  const bodyLength = body.reduce(
    (sum, part) => sum + (part instanceof Uint8Array ? part.length : part.to - part.from),
    0,
  );
  const riffHeader = riff.slice();
  new DataView(riffHeader.buffer).setUint32(4, 4 + bodyLength, true);
  return [riffHeader, ...body];
}

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(8 + data.length + (data.length % 2));
  for (let index = 0; index < 4; index++) chunk[index] = type.charCodeAt(index);
  new DataView(chunk.buffer).setUint32(4, data.length, true);
  chunk.set(data, 8);
  return chunk;
}
