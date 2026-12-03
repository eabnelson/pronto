/**
 * An HTML file opened from a post renders as a page, as the iOS app does. It
 * never runs on Zo Feed's cookie-bearing origin (render.ts serves it as a
 * download): the viewer reads its text and shows it in an opaque-origin frame
 * under the same policy and sandbox as an App's inline preview. Its own scripts,
 * styles and `data:`/`blob:` media work; nothing loads from the network, forms
 * don't submit, and it opens no popups.
 */
export const HTML_FILE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** Larger pages, counted in bytes on both clients, open as a download instead. */
export const MAX_HTML_FILE_BYTES = 5 * 1024 * 1024;

/** UTF-8, else Windows-1252, as both clients read a file's bytes. */
export function decodeHtmlFile(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function isHtmlFile(file: { kind: string; mimeType?: string | null | undefined; name: string }): boolean {
  if (file.kind === "app" || file.kind === "native_widget") return false;
  const type = (file.mimeType ?? "").split(";")[0]?.trim().toLowerCase();
  return type === "text/html" || /\.html?$/iu.test(file.name);
}

/**
 * The file behind a head that sets its policy first. Everything after it is
 * parsed with the policy already in force: the file's own doctype, `html`,
 * `head` and `body` tags are ignored, and its `meta`, `style` and `script`
 * elements still apply.
 */
export function sandboxedHtmlDocument(source: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_FILE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"></head>${source}`;
}
