import { malformed, unsupported } from "./error";
import { iptcPatches, photoshopPatches, xmpPatches } from "./location";
import type { Patch } from "./parts";
import type { ByteSource } from "./source";

const GPS_IFD = 0x8825;
const XMP = 700;
const IPTC = 33723;
const PHOTOSHOP = 34377;
const TYPE_SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
// Pages in a multi-page TIFF; a loop is caught by the offsets already seen.
const MAX_IFDS = 100_000;
const MAX_VALUE_BYTES = 16 * 1024 * 1024;

/**
 * The edits that remove the location from a TIFF, a TIFF-based raw photo, or
 * an EXIF block, in place so every offset stays right: each page's GPS
 * directory is emptied and its values zeroed, XMP that names a place is
 * blanked, and IPTC location fields are blanked. Orientation, camera
 * details, maker notes and pixels aren't touched. `base` is where the TIFF
 * header is in `source`. Throws when its directories can't be read.
 */
export async function tiffPatches(source: ByteSource, base = 0): Promise<Patch[]> {
  const header = await source.read(base, 8);
  if (header.length < 8) throw malformed("tiff_header");
  const headerView = view(header);
  const little = headerView.getUint16(0) === 0x4949;
  if (!little && headerView.getUint16(0) !== 0x4d4d) throw malformed("not_tiff");
  const magic = headerView.getUint16(2, little);
  if (magic === 43) throw unsupported("bigtiff");
  if (magic !== 42) throw malformed("not_tiff");
  const patches: Patch[] = [];
  const seen = new Set<number>();
  let ifd = headerView.getUint32(4, little);
  while (ifd !== 0) {
    if (seen.has(ifd) || seen.size >= MAX_IFDS) throw malformed("tiff_ifd_loop");
    seen.add(ifd);
    const { list, next } = await directory(source, base, ifd, little);
    for (const entry of list) {
      if (entry.tag === GPS_IFD) {
        patches.push(...(await emptiedDirectory(source, base, entry.value, little)));
      } else if (entry.tag === XMP || entry.tag === IPTC || entry.tag === PHOTOSHOP) {
        const [start, end] = valueRange(entry);
        if (base + end > source.size) throw malformed("tiff_value");
        if (end - start > MAX_VALUE_BYTES) {
          // Too large to read and check: blanked whatever it holds.
          patches.push({ offset: base + start, bytes: new Uint8Array(end - start).fill(entry.tag === XMP ? 0x20 : 0) });
          continue;
        }
        const bytes = await readExactly(source, base + start, end - start);
        const at = base + start;
        patches.push(
          ...(entry.tag === XMP
            ? xmpPatches(bytes, at)
            : entry.tag === IPTC
              ? iptcPatches(bytes, at)
              : photoshopPatches(bytes, at)),
        );
      }
    }
    ifd = next;
  }
  return patches;
}

interface Entry {
  readonly at: number;
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  /** The value's 4 bytes as a number: the value itself, or its offset. */
  readonly value: number;
}

async function directory(source: ByteSource, base: number, ifd: number, little: boolean) {
  const countBytes = await readExactly(source, base + ifd, 2);
  const count = view(countBytes).getUint16(0, little);
  const bytes = await readExactly(source, base + ifd + 2, count * 12 + 4);
  const data = view(bytes);
  const list: Entry[] = Array.from({ length: count }, (_, index) => ({
    at: ifd + 2 + index * 12,
    tag: data.getUint16(index * 12, little),
    type: data.getUint16(index * 12 + 2, little),
    count: data.getUint32(index * 12 + 4, little),
    value: data.getUint32(index * 12 + 8, little),
  }));
  return { list, next: data.getUint32(count * 12, little) };
}

/** Where an entry's value is, relative to the TIFF header: in the entry itself when it fits in 4 bytes. */
function valueRange(entry: Entry): [number, number] {
  const length = (TYPE_SIZES[entry.type] ?? 1) * entry.count;
  const start = length <= 4 ? entry.at + 8 : entry.value;
  return [start, start + length];
}

async function emptiedDirectory(source: ByteSource, base: number, ifd: number, little: boolean): Promise<Patch[]> {
  const { list } = await directory(source, base, ifd, little);
  const patches: Patch[] = [];
  for (const entry of list) {
    const [start, end] = valueRange(entry);
    if (base + end > source.size) throw malformed("tiff_value");
    if (end - start > 4) patches.push({ offset: base + start, bytes: new Uint8Array(end - start) });
  }
  // No entries and no next IFD: an empty directory, still where the pointer says.
  patches.push({ offset: base + ifd, bytes: new Uint8Array(2 + list.length * 12 + 4) });
  return patches;
}

async function readExactly(source: ByteSource, offset: number, length: number): Promise<Uint8Array> {
  const bytes = await source.read(offset, length);
  if (bytes.length !== length) throw malformed("tiff_outside_file");
  return bytes;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
