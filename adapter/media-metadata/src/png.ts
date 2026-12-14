import { malformed, text } from "./error";
import { orientationOnlyTiff, tiffOrientation } from "./exif";
import type { Part } from "./parts";
import type { ByteSource } from "./source";

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

// EXIF (eXIf) and the text chunks, where XMP (iTXt "XML:com.adobe.xmp") and
// free-form notes live. Everything else, colour and pixels included, stays.
const METADATA_CHUNKS = new Set(["eXIf", "tEXt", "zTXt", "iTXt"]);

/**
 * A PNG without its EXIF, XMP or text chunks, and nothing after its end; the
 * pixel data isn't touched, or read. A rotated image keeps an eXIf holding
 * only its orientation. A file cut off partway keeps what it has, less any
 * metadata chunk. Undefined when there is nothing to remove.
 */
export async function pngParts(source: ByteSource): Promise<Part[] | undefined> {
  const signature = await source.read(0, 8);
  if (!PNG_SIGNATURE.every((byte, index) => signature[index] === byte)) throw malformed("not_png");
  const parts: Part[] = [{ from: 0, to: 8 }];
  let removed = false;
  let offset = 8;
  let orientationKept = false;
  while (offset < source.size) {
    const header = await source.read(offset, 8);
    const type = header.length === 8 ? text(header, 4, 4) : "";
    const end =
      header.length === 8 ? offset + 12 + new DataView(header.buffer, header.byteOffset, 8).getUint32(0) : Infinity;
    if (end > source.size) {
      // Cut off: keep the rest as it is, unless it's metadata.
      if (METADATA_CHUNKS.has(type)) removed = true;
      else parts.push({ from: offset, to: source.size });
      offset = source.size;
      break;
    }
    if (type === "eXIf") {
      removed = true;
      const orientation = tiffOrientation(await source.read(offset + 8, end - offset - 12));
      if (orientation !== undefined && orientation !== 1 && !orientationKept) {
        parts.push(pngChunk("eXIf", orientationOnlyTiff(orientation)));
        orientationKept = true;
      }
    } else if (METADATA_CHUNKS.has(type)) {
      removed = true;
    } else {
      parts.push({ from: offset, to: end });
    }
    offset = end;
    if (type === "IEND") break;
  }
  // Anything after the end is dropped too.
  return removed || offset < source.size ? parts : undefined;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) chunk[4 + index] = type.charCodeAt(index);
  chunk.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 8 + data.length)) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
  return chunk;
}
