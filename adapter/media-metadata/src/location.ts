import type { Patch } from "./parts";

/** XMP that names a place: GPS properties, or IPTC and Photoshop location fields. */
export function xmpHasLocation(bytes: Uint8Array): boolean {
  const xmp = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Case-insensitive, and any namespace's GPS property, so vendors' own
  // (DJI writes drone-dji:GpsLatitude) count too.
  return /:gps|latitude|longitude|iptc4xmp(?:core|ext):location|locationcreated|locationshown|photoshop:(?:city|state|country)/iu.test(
    xmp,
  );
}

/** XMP blanked to spaces where it is, when it names a place. */
export function xmpPatches(bytes: Uint8Array, at: number): Patch[] {
  return xmpHasLocation(bytes) ? [{ offset: at, bytes: new Uint8Array(bytes.length).fill(0x20) }] : [];
}

// IPTC IIM application record (2) datasets that name a place: content
// location code and name, sublocation, city, province, country code and name.
const IPTC_LOCATION_DATASETS = new Set([26, 27, 90, 92, 95, 100, 101]);

/** IPTC IIM location fields blanked to spaces where they are; captions and credits stay. */
export function iptcPatches(bytes: Uint8Array, at: number): Patch[] {
  const patches: Patch[] = [];
  let index = 0;
  while (index + 5 <= bytes.length && bytes[index] === 0x1c) {
    const record = bytes[index + 1]!;
    const dataset = bytes[index + 2]!;
    const length = (bytes[index + 3]! << 8) | bytes[index + 4]!;
    // An extended length (top bit set) is for large binary data, never a place.
    if (length & 0x8000) break;
    const start = index + 5;
    if (start + length > bytes.length) break;
    if (record === 2 && IPTC_LOCATION_DATASETS.has(dataset) && length > 0) {
      patches.push({ offset: at + start, bytes: new Uint8Array(length).fill(0x20) });
    }
    index = start + length;
  }
  return patches;
}

/** Photoshop image resources: the IPTC block (0x0404) inside has its location fields blanked. */
export function photoshopPatches(bytes: Uint8Array, at: number): Patch[] {
  const patches: Patch[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let index = 0;
  while (
    index + 12 <= bytes.length &&
    bytes[index] === 0x38 &&
    bytes[index + 1] === 0x42 &&
    bytes[index + 2] === 0x49 &&
    bytes[index + 3] === 0x4d
  ) {
    // "8BIM"
    const id = view.getUint16(index + 4);
    const nameLength = bytes[index + 6]!;
    let cursor = index + 6 + 1 + nameLength;
    if (cursor % 2 === 1) cursor++;
    if (cursor + 4 > bytes.length) break;
    const size = view.getUint32(cursor);
    const start = cursor + 4;
    if (start + size > bytes.length) break;
    if (id === 0x0404) patches.push(...iptcPatches(bytes.subarray(start, start + size), at + start));
    index = start + size + (size % 2);
  }
  return patches;
}
