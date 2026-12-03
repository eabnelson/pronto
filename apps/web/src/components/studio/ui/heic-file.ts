/** A HEIC or HEIF photo, which browsers may report with no type at all. */
export function isHeicFile(file: Pick<File, "name" | "type">): boolean {
  return (
    /^image\/hei[cf](?:-sequence)?$/iu.test(file.type) || (file.type === "" && /\.(?:heic|heif|hif)$/iu.test(file.name))
  );
}

const CONVERSION_TIMEOUT_MS = 60_000;
const MAX_HEIC_BYTES = 50 * 1024 * 1024;

type WorkerFactory = () => Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">;

/**
 * A JPEG copy of a HEIC photo, made in the browser before upload so the server
 * rarely has to decode one. It is upright, carries no EXIF or GPS location,
 * and is named like the original with a .jpg extension. Rejects when the
 * browser cannot convert it; the upload then refuses the photo rather than
 * send the original with its location (see uploadableFile).
 */
export async function heicAsJpeg(
  file: File,
  createWorker: WorkerFactory = () => new Worker(new URL("./heic-worker.ts", import.meta.url), { type: "module" }),
): Promise<File> {
  if (file.size > MAX_HEIC_BYTES) throw new Error("heic_too_large");
  const bytes = await file.arrayBuffer();
  const worker = createWorker();
  try {
    const jpeg = await new Promise<Blob>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("heic_conversion_timeout")), CONVERSION_TIMEOUT_MS);
      worker.onmessage = (event: MessageEvent<{ ok: boolean; jpeg?: Blob; error?: string }>) => {
        clearTimeout(timer);
        if (event.data.ok && event.data.jpeg !== undefined) resolve(event.data.jpeg);
        else reject(new Error(event.data.error ?? "heic_conversion_failed"));
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(new Error("heic_conversion_failed"));
      };
      worker.postMessage(bytes, [bytes]);
    });
    return new File([jpeg], jpegFileName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
  } finally {
    // Ending the worker releases libheif's memory, which WebAssembly never shrinks.
    worker.terminate();
  }
}

export function jpegFileName(name: string): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/u, "");
  return `${base === "" ? "Photo" : base}.jpg`;
}
