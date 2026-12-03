/// <reference lib="webworker" />
// Converts one HEIC photo to JPEG off the main thread. Loaded only when a
// HEIC is picked, since libheif's WebAssembly build is about 2 MB.
import createLibheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";

import { decodeHeifPixels } from "../../../shared/heic-pixels";
import { fitWithin, UPLOAD_MAX_EDGE } from "./heic-size";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const { width, height, data } = await decodeHeifPixels(createLibheif(), new Uint8Array(event.data));
    const source = new OffscreenCanvas(width, height);
    source.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    const size = fitWithin(width, height, UPLOAD_MAX_EDGE);
    const target = size.width === width ? source : new OffscreenCanvas(size.width, size.height);
    if (target !== source) {
      const context = target.getContext("2d")!;
      context.imageSmoothingQuality = "high";
      context.drawImage(source, 0, 0, size.width, size.height);
    }
    // A canvas writes pixels only: no EXIF, so no GPS location, and libheif
    // has already turned the photo upright.
    const jpeg = await target.convertToBlob({ type: "image/jpeg", quality: 0.88 });
    self.postMessage({ ok: true, jpeg });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : "heic_conversion_failed" });
  }
};
