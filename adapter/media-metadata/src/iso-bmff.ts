import { MediaMetadataError, malformed, text, unsupported } from "./error";
import { emptyTiff } from "./exif";
import { xmpHasLocation, xmpPatches } from "./location";
import type { Patch } from "./parts";
import { BufferedSource, type ByteSource } from "./source";
import { tiffPatches } from "./tiff";

/**
 * ISO base media files: MP4, QuickTime and M4A, and HEIF and AVIF photos.
 * Their media is found by absolute offsets into the file, so the location
 * is removed in place, never by cutting bytes out: a box that holds it
 * becomes a `free` box of the same size with its contents zeroed, a photo's
 * EXIF keeps everything but its GPS directory, and XMP that names a place is
 * blanked where it is. Nothing else moves, so the result plays and shows
 * exactly as before.
 */

interface Box {
  readonly type: string;
  readonly start: number;
  readonly headerSize: number;
  readonly end: number;
}

/** The movie header or a photo's metadata box is read whole, up to this size. */
const MAX_HEADER_BOX_BYTES = 64 * 1024 * 1024;
// Each top-level box header is a small read of its own (see readDirect).
const MAX_TOP_LEVEL_BOXES = 10_000;
const XMP_UUID = "be7acfcb97a942e89c71999491e3afac";
// QuickTime and 3GPP user data that hold a place.
const LOCATION_USER_DATA = new Set(["\u00a9xyz", "loci"]);

/** The edits that remove the location from an ISO base media file, or none when it has none. */
export async function isoBmffPatches(source: ByteSource): Promise<Patch[]> {
  try {
    return await findPatches(source);
  } catch (error) {
    // A read past the end of a box: its sizes don't add up.
    if (error instanceof RangeError) throw malformed("box_contents");
    throw error;
  }
}

async function findPatches(source: ByteSource): Promise<Patch[]> {
  const patches: Patch[] = [];
  let offset = 0;
  for (let count = 0; offset < source.size; count++) {
    if (count >= MAX_TOP_LEVEL_BOXES) throw unsupported("too_many_boxes");
    const length = Math.min(16, source.size - offset);
    const head =
      source instanceof BufferedSource ? await source.readDirect(offset, length) : await source.read(offset, length);
    // A few stray bytes at the end hold nothing.
    if (head.length < 8) break;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const type = text(head, 4, 4);
    let size = view.getUint32(0);
    let headerSize = 8;
    if (size === 1) {
      if (head.length < 16) throw malformed("box_header");
      size = safeNumber(view.getBigUint64(8));
      headerSize = 16;
    } else if (size === 0) {
      size = source.size - offset;
    }
    if (size < headerSize) throw malformed("box_size");
    const end = offset + size;
    const holdsMetadata = type === "moov" || type === "meta" || type === "uuid";
    if (end > source.size) {
      // Media cut off at the end still plays as far as it goes; a cut-off header can't be checked.
      if (holdsMetadata) throw malformed("box_truncated");
      break;
    }
    if (holdsMetadata) {
      if (size > MAX_HEADER_BOX_BYTES) throw unsupported("header_too_large");
      const bytes = await source.read(offset, size);
      if (bytes.length !== size) throw malformed("short_read");
      const box: Box = { type, start: 0, headerSize, end: size };
      const local: Patch[] = [];
      if (type === "moov") moviePatches(bytes, box, local);
      else if (type === "uuid") uuidPatches(bytes, box, local);
      // A photo's items are found by absolute offsets, so its patches already are.
      else if (handlerOf(bytes, box) === "pict") await photoItemPatches(bytes, box, offset, source, patches);
      else metadataPatches(bytes, box, local);
      for (const patch of local) patches.push({ offset: patch.offset + offset, bytes: patch.bytes });
    }
    offset = end;
  }
  return patches;
}

function moviePatches(bytes: Uint8Array, moov: Box, patches: Patch[]): void {
  for (const child of children(bytes, moov.start + moov.headerSize, moov.end)) {
    if (child.type === "udta") userDataPatches(bytes, child, patches);
    else if (child.type === "meta") metadataPatches(bytes, child, patches);
    else if (child.type === "uuid") uuidPatches(bytes, child, patches);
    else if (child.type === "trak") {
      for (const part of children(bytes, child.start + child.headerSize, child.end)) {
        if (part.type === "udta") userDataPatches(bytes, part, patches);
        else if (part.type === "meta") metadataPatches(bytes, part, patches);
      }
    }
  }
}

function userDataPatches(bytes: Uint8Array, udta: Box, patches: Patch[]): void {
  for (const child of children(bytes, udta.start + udta.headerSize, udta.end)) {
    if (LOCATION_USER_DATA.has(child.type)) blank(bytes, child, patches);
    else if (child.type === "XMP_" && xmpHasLocation(payload(bytes, child))) blank(bytes, child, patches);
    else if (child.type === "meta") metadataPatches(bytes, child, patches);
  }
}

/**
 * Apple's metadata keys (`mdta`: an item per key index, such as
 * com.apple.quicktime.location.ISO6709) and iTunes-style items (`mdir`,
 * where the location is the ©xyz item). Only location items go; the make,
 * model and the rest stay.
 */
function metadataPatches(bytes: Uint8Array, meta: Box, patches: Patch[]): void {
  const parts = children(bytes, metaChildrenStart(bytes, meta), meta.end);
  const keys = new Map<number, string>();
  const keysBox = parts.find((part) => part.type === "keys");
  if (keysBox !== undefined) {
    const view = viewOf(bytes);
    let at = keysBox.start + keysBox.headerSize + 4;
    const count = view.getUint32(at);
    at += 4;
    for (let index = 1; index <= count; index++) {
      const size = view.getUint32(at);
      if (size < 8 || at + size > keysBox.end) break;
      keys.set(index, text(bytes, at + 8, size - 8));
      at += size;
    }
  }
  const items = parts.find((part) => part.type === "ilst");
  if (items === undefined) return;
  for (const item of children(bytes, items.start + items.headerSize, items.end)) {
    const index = viewOf(bytes).getUint32(item.start + 4);
    if (item.type === "©xyz" || /location/iu.test(keys.get(index) ?? "")) blank(bytes, item, patches);
  }
}

function uuidPatches(bytes: Uint8Array, box: Box, patches: Patch[]): void {
  const id = Array.from(bytes.subarray(box.start + box.headerSize, box.start + box.headerSize + 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (id === XMP_UUID && xmpHasLocation(bytes.subarray(box.start + box.headerSize + 16, box.end))) {
    blank(bytes, box, patches);
  }
}

type PhotoItem = "exif" | "xmp";

/**
 * A HEIF or AVIF photo keeps its EXIF and XMP as items, located by `iloc` in
 * the media data or the metadata box's own `idat`. Their bytes are replaced
 * where they are: EXIF with an empty EXIF, XMP with spaces.
 */
async function photoItemPatches(
  bytes: Uint8Array,
  meta: Box,
  metaOffset: number,
  source: ByteSource,
  patches: Patch[],
): Promise<void> {
  const parts = children(bytes, metaChildrenStart(bytes, meta), meta.end);
  const view = viewOf(bytes);
  const targets = new Map<number, PhotoItem>();
  const iinf = parts.find((part) => part.type === "iinf");
  if (iinf !== undefined) {
    let at = iinf.start + iinf.headerSize;
    const version = bytes[at]!;
    at += 4 + (version === 0 ? 2 : 4);
    for (const infe of children(bytes, at, iinf.end)) {
      if (infe.type !== "infe") continue;
      let q = infe.start + infe.headerSize;
      const entryVersion = bytes[q]!;
      if (entryVersion < 2) continue;
      q += 4;
      const id = entryVersion === 2 ? view.getUint16(q) : view.getUint32(q);
      q += (entryVersion === 2 ? 2 : 4) + 2;
      const itemType = text(bytes, q, 4);
      q += 4;
      const nameEnd = bytes.indexOf(0, q);
      if (itemType === "Exif") targets.set(id, "exif");
      else if (itemType === "mime" && nameEnd >= 0 && nameEnd < infe.end) {
        const typeEnd = bytes.indexOf(0, nameEnd + 1);
        const contentType = text(
          bytes,
          nameEnd + 1,
          (typeEnd < 0 || typeEnd > infe.end ? infe.end : typeEnd) - nameEnd - 1,
        );
        if (/^application\/rdf\+xml\b/iu.test(contentType)) targets.set(id, "xmp");
      }
    }
  }
  if (targets.size === 0) return;
  const idat = parts.find((part) => part.type === "idat");
  const iloc = parts.find((part) => part.type === "iloc");
  if (iloc === undefined) throw malformed("photo_items_unlocated");
  let at = iloc.start + iloc.headerSize;
  const version = bytes[at]!;
  at += 4;
  const offsetSize = bytes[at]! >> 4;
  const lengthSize = bytes[at]! & 0xf;
  const baseSize = bytes[at + 1]! >> 4;
  const indexSize = version > 0 ? bytes[at + 1]! & 0xf : 0;
  at += 2;
  const sized = (size: number): number => {
    const value =
      size === 0 ? 0 : size === 4 ? view.getUint32(at) : size === 8 ? safeNumber(view.getBigUint64(at)) : NaN;
    if (Number.isNaN(value)) throw malformed("photo_item_location");
    at += size;
    return value;
  };
  const itemCount = version < 2 ? view.getUint16(at) : view.getUint32(at);
  at += version < 2 ? 2 : 4;
  for (let index = 0; index < itemCount; index++) {
    const id = version < 2 ? view.getUint16(at) : view.getUint32(at);
    at += version < 2 ? 2 : 4;
    let construction = 0;
    if (version > 0) {
      construction = view.getUint16(at) & 0xf;
      at += 2;
    }
    const reference = view.getUint16(at);
    at += 2;
    const base = sized(baseSize);
    const extentCount = view.getUint16(at);
    at += 2;
    const extents: [number, number][] = [];
    for (let extent = 0; extent < extentCount; extent++) {
      if (version > 0 && indexSize > 0) sized(indexSize);
      const offset = sized(offsetSize);
      extents.push([offset, sized(lengthSize)]);
    }
    const kind = targets.get(id);
    // An item stored in another file isn't in this one.
    if (kind === undefined || reference !== 0) continue;
    if (construction === 1 && idat === undefined) throw malformed("photo_item_idat");
    if (construction > 1) throw unsupported("photo_item_construction");
    const ranges = extents.map(([offset, length]): [number, number] => {
      if (length === 0) throw unsupported("photo_item_whole_file");
      const start = construction === 0 ? base + offset : metaOffset + idat!.start + idat!.headerSize + base + offset;
      if (start + length > source.size) throw malformed("photo_item_outside_file");
      return [start, length];
    });
    // The item's bytes, wherever its extents are, edited as one.
    const item = extentSource(source, ranges);
    const local = kind === "exif" ? await exifItemPatches(item) : xmpPatches(await item.read(0, item.size), 0);
    patches.push(...physicalPatches(local, ranges));
  }
}

/**
 * An EXIF item starts with the offset of its TIFF header. Only the GPS
 * directory goes: orientation, camera details and maker notes, such as
 * Apple's HDR headroom, stay.
 */
async function exifItemPatches(item: ByteSource): Promise<Patch[]> {
  const start = await item.read(0, 4);
  try {
    if (start.length < 4) throw malformed("exif_item");
    const tiffAt = 4 + new DataView(start.buffer, start.byteOffset, 4).getUint32(0);
    return await tiffPatches(item, tiffAt);
  } catch (error) {
    if (!(error instanceof MediaMetadataError) && !(error instanceof RangeError)) throw error;
    // EXIF that can't be read as TIFF may still hold a place: it is emptied
    // whole, keeping its length: an offset of 0 and an empty TIFF.
    const blank = new Uint8Array(item.size);
    if (blank.length >= 4 + emptyTiff().length) blank.set(emptyTiff(), 4);
    return [{ offset: 0, bytes: blank }];
  }
}

/** An item's extents read as one run of bytes. */
function extentSource(source: ByteSource, ranges: readonly [number, number][]): ByteSource {
  const size = ranges.reduce((sum, [, length]) => sum + length, 0);
  return {
    size,
    read: async (offset, length) => {
      const chunks: Uint8Array[] = [];
      let logical = 0;
      const end = Math.min(size, offset + length);
      for (const [start, extent] of ranges) {
        const from = Math.max(offset, logical);
        const to = Math.min(end, logical + extent);
        if (from < to) chunks.push(await source.read(start + from - logical, to - from));
        logical += extent;
      }
      if (chunks.length === 1) return chunks[0]!;
      const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
      let at = 0;
      for (const chunk of chunks) {
        output.set(chunk, at);
        at += chunk.length;
      }
      return output;
    },
  };
}

/** Patches on an item's bytes, moved to where its extents are in the file. */
function physicalPatches(patches: readonly Patch[], ranges: readonly [number, number][]): Patch[] {
  const output: Patch[] = [];
  for (const patch of patches) {
    let logical = 0;
    for (const [start, extent] of ranges) {
      const from = Math.max(patch.offset, logical);
      const to = Math.min(patch.offset + patch.bytes.length, logical + extent);
      if (from < to) {
        output.push({
          offset: start + from - logical,
          bytes: patch.bytes.subarray(from - patch.offset, to - patch.offset),
        });
      }
      logical += extent;
    }
  }
  return output;
}

function payload(bytes: Uint8Array, box: Box): Uint8Array {
  return bytes.subarray(box.start + box.headerSize, box.end);
}

/** Turns a box into a `free` box of the same size, its contents zeroed. */
function blank(bytes: Uint8Array, box: Box, patches: Patch[]): void {
  if (box.type === "free") return;
  patches.push({ offset: box.start + 4, bytes: new Uint8Array([0x66, 0x72, 0x65, 0x65]) });
  const payloadStart = box.start + box.headerSize;
  if (bytes.subarray(payloadStart, box.end).some((byte) => byte !== 0)) {
    patches.push({ offset: payloadStart, bytes: new Uint8Array(box.end - payloadStart) });
  }
}

/** The boxes between `start` and `end`. A zero size or a short tail ends the list, as QuickTime's terminators do. */
function children(bytes: Uint8Array, start: number, end: number): Box[] {
  const view = viewOf(bytes);
  const boxes: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let headerSize = 8;
    if (size === 0) break;
    if (size === 1) {
      if (at + 16 > end) break;
      size = safeNumber(view.getBigUint64(at + 8));
      headerSize = 16;
    }
    // A box that runs past its parent ends the list; what came before is still read.
    if (size < headerSize || at + size > end) break;
    boxes.push({ type: text(bytes, at + 4, 4), start: at, headerSize, end: at + size });
    at += size;
  }
  return boxes;
}

/** ISO's `meta` is a full box with a version; QuickTime's starts straight with its children. */
function metaChildrenStart(bytes: Uint8Array, meta: Box): number {
  const start = meta.start + meta.headerSize;
  if (start + 8 > meta.end) return start;
  return viewOf(bytes).getUint32(start) === 0 ? start + 4 : start;
}

function handlerOf(bytes: Uint8Array, meta: Box): string | undefined {
  const handler = children(bytes, metaChildrenStart(bytes, meta), meta.end).find((part) => part.type === "hdlr");
  const at = handler === undefined ? -1 : handler.start + handler.headerSize + 8;
  return handler === undefined || at + 4 > handler.end ? undefined : text(bytes, at, 4);
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function safeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw unsupported("box_too_large");
  return Number(value);
}
