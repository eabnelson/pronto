/**
 * Decoding HEIC, the iPhone photo format, with libheif compiled to
 * WebAssembly. Shared by the server's rendition job and the browser's
 * pre-upload conversion so both produce the same upright pixels.
 *
 * libheif applies the file's rotation and mirroring (`irot`/`imir`), so the
 * pixels are already upright. Only pixels are returned: EXIF, GPS location and
 * other metadata never reach an encoder.
 */
export interface HeifImageHandle {
  get_width(): number;
  get_height(): number;
  display(
    target: { data: Uint8ClampedArray; width: number; height: number },
    done: (result: { data: Uint8ClampedArray } | null) => void,
  ): void;
  free(): void;
}

export interface Libheif {
  readonly HeifDecoder: new () => {
    decode(bytes: Uint8Array): HeifImageHandle[];
    readonly decoder: { delete(): void };
  };
}

export interface HeifPixels {
  readonly width: number;
  readonly height: number;
  /** RGBA, row-major. */
  readonly data: Uint8ClampedArray;
}

const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);
/** A 48 MP iPhone photo is 48.8 MP; anything much larger is not a photo. */
export const MAX_HEIF_PIXELS = 50_000_000;

export function isHeifBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp" &&
    HEIF_BRANDS.has(String.fromCharCode(...bytes.subarray(8, 12)))
  );
}

/** The primary image's dimensions after rotation, without decoding pixels. */
export function heifDimensions(libheif: Libheif, bytes: Uint8Array): { width: number; height: number } {
  return withPrimaryImage(libheif, bytes, (image) => ({
    width: image.get_width(),
    height: image.get_height(),
  }));
}

export async function decodeHeifPixels(
  libheif: Libheif,
  bytes: Uint8Array,
  maxPixels = MAX_HEIF_PIXELS,
): Promise<HeifPixels> {
  if (!isHeifBytes(bytes)) throw new Error("not_heif");
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  try {
    const image = images[0];
    if (image === undefined) throw new Error("heif_image_missing");
    const width = image.get_width();
    const height = image.get_height();
    if (width < 1 || height < 1 || width * height > maxPixels) throw new Error("heif_image_too_large");
    const data = await new Promise<Uint8ClampedArray>((resolve, reject) => {
      image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (result) => {
        if (result === null) reject(new Error("heif_decode_failed"));
        else resolve(result.data);
      });
    });
    return { width, height, data };
  } finally {
    for (const image of images) image.free();
    decoder.decoder.delete();
  }
}

function withPrimaryImage<T>(libheif: Libheif, bytes: Uint8Array, read: (image: HeifImageHandle) => T): T {
  if (!isHeifBytes(bytes)) throw new Error("not_heif");
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  try {
    const image = images[0];
    if (image === undefined) throw new Error("heif_image_missing");
    return read(image);
  } finally {
    for (const image of images) image.free();
    decoder.decoder.delete();
  }
}
