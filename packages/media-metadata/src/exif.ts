// EXIF is a little TIFF file. A photo keeps only its orientation from it,
// so it still shows upright; everything else (GPS location, camera, dates)
// goes.

const ORIENTATION_TAG = 0x0112;

/** The orientation, 1–8, in EXIF TIFF bytes, with or without the "Exif\0\0" prefix. */
export function tiffOrientation(bytes: Uint8Array): number | undefined {
  const start = bytes[0] === 0x45 && bytes[1] === 0x78 && bytes[4] === 0 && bytes[5] === 0 ? 6 : 0;
  if (bytes.length < start + 8) return undefined;
  const tiff = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start);
  const little = tiff.getUint16(0) === 0x4949;
  if (!little && tiff.getUint16(0) !== 0x4d4d) return undefined;
  const ifd = tiff.getUint32(4, little);
  if (ifd + 2 > tiff.byteLength) return undefined;
  const count = tiff.getUint16(ifd, little);
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.byteLength) return undefined;
    if (tiff.getUint16(entry, little) !== ORIENTATION_TAG) continue;
    const value = tiff.getUint16(entry + 8, little);
    return value >= 1 && value <= 8 ? value : undefined;
  }
  return undefined;
}

/** Big-endian TIFF bytes holding the orientation and nothing else. */
export function orientationOnlyTiff(orientation: number): Uint8Array {
  const tiff = new Uint8Array(26);
  const view = new DataView(tiff.buffer);
  view.setUint16(0, 0x4d4d);
  view.setUint16(2, 42);
  view.setUint32(4, 8);
  view.setUint16(8, 1);
  view.setUint16(10, ORIENTATION_TAG);
  view.setUint16(12, 3); // SHORT
  view.setUint32(14, 1);
  view.setUint16(18, orientation);
  view.setUint32(22, 0); // no next IFD
  return tiff;
}

/** Big-endian TIFF bytes with an empty first IFD: valid EXIF that says nothing. */
export function emptyTiff(): Uint8Array {
  return new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0]);
}
