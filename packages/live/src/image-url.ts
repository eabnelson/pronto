/**
 * Signed image URLs (ADR 0025).
 *
 * The web app mints these only after its usual access checks pass; the Live
 * Worker checks the signature and serves a resized copy from R2 through
 * Cloudflare Images. A URL names one stored image, one size variant and an
 * expiry, and nothing about who asked for it, so everyone viewing a photo in
 * the same window shares one URL and one cached copy.
 *
 * Expiry is bucketed: URLs minted in the same 30-minute window share an
 * expiry at the end of the following window, so a URL is valid for between
 * 30 and 60 minutes and never longer than an hour after it was issued.
 */

/** Widths a photo is offered at. Nothing else is ever transformed. */
export const IMAGE_WIDTHS = [480, 1080, 2048] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];
/** Width variants scale down to fit; `s256` is a 256px square badge crop. */
export const IMAGE_VARIANTS = ["w480", "w1080", "w2048", "s256"] as const;
export type ImageVariant = (typeof IMAGE_VARIANTS)[number];

/** Where the bytes come from: the original blob, or a HEIC photo's JPEG rendition. */
export type ImageSourceKind = "blob" | "rendition";

export const IMAGE_URL_WINDOW_SECONDS = 30 * 60;
export const IMAGE_URL_MAX_LIFETIME_SECONDS = 60 * 60;
/** Tolerated clock difference between Vercel and Cloudflare. */
const CLOCK_SKEW_SECONDS = 60;
export const IMAGE_PATH_PREFIX = "/_img/v1/";

export interface ImageSource {
  readonly studioId: string;
  readonly sha256: string;
  readonly kind: ImageSourceKind;
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;

export function imageVariantForWidth(width: ImageWidth): ImageVariant {
  return `w${width}` as ImageVariant;
}

/** The R2 key an image source is stored at; matches apps/web's object-key.ts. */
export function imageObjectKey(source: ImageSource): string {
  if (!IDENTIFIER.test(source.studioId)) throw new Error("invalid_identifier");
  if (!SHA256.test(source.sha256)) throw new Error("invalid_sha256");
  return source.kind === "blob"
    ? `studios/${source.studioId}/blobs/${source.sha256}`
    : `studios/${source.studioId}/renditions/${source.sha256}.jpg`;
}

/** The shared expiry, in Unix seconds, for URLs minted at `nowMs`. */
export function imageUrlExpiry(nowMs: number): number {
  const now = Math.floor(nowMs / 1000);
  return Math.floor(now / IMAGE_URL_WINDOW_SECONDS) * IMAGE_URL_WINDOW_SECONDS + IMAGE_URL_MAX_LIFETIME_SECONDS;
}

export async function signImagePath(input: {
  readonly secret: string;
  readonly source: ImageSource;
  readonly variant: ImageVariant;
  readonly expires: number;
}): Promise<string> {
  const objectKey = imageObjectKey(input.source);
  const signature = await hmac(input.secret, signedMessage(objectKey, input.variant, input.expires));
  const kind = input.source.kind === "blob" ? "b" : "r";
  return (
    `${IMAGE_PATH_PREFIX}${input.source.studioId}/${kind}/${input.source.sha256}/${input.variant}` +
    `?e=${input.expires}&s=${signature}`
  );
}

export type ImageRequestCheck =
  | { readonly ok: true; readonly objectKey: string; readonly variant: ImageVariant; readonly expires: number }
  | { readonly ok: false; readonly reason: "malformed" | "expired" | "signature" };

/**
 * Checks a request URL minted by `signImagePath`. Any of `secrets` may have
 * signed it, so the secret can be rotated without breaking issued URLs.
 */
export async function verifyImageUrl(url: URL, secrets: readonly string[], nowMs: number): Promise<ImageRequestCheck> {
  const match = /^\/_img\/v1\/([A-Za-z0-9][A-Za-z0-9._:-]{0,159})\/([br])\/([a-f0-9]{64})\/([a-z0-9]{2,8})$/u.exec(
    url.pathname,
  );
  const expiresText = url.searchParams.get("e");
  const signature = url.searchParams.get("s");
  if (
    match === null ||
    expiresText === null ||
    signature === null ||
    !/^\d{1,12}$/u.test(expiresText) ||
    !/^[A-Za-z0-9_-]{43}$/u.test(signature)
  ) {
    return { ok: false, reason: "malformed" };
  }
  const variant = match[4] as ImageVariant;
  if (!IMAGE_VARIANTS.includes(variant)) return { ok: false, reason: "malformed" };
  const expires = Number(expiresText);
  const now = Math.floor(nowMs / 1000);
  // Never valid past its expiry, and never for longer than an hour from now,
  // whatever the URL claims.
  if (expires <= now || expires > now + IMAGE_URL_MAX_LIFETIME_SECONDS + CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "expired" };
  }
  const objectKey = imageObjectKey({
    studioId: match[1]!,
    kind: match[2] === "b" ? "blob" : "rendition",
    sha256: match[3]!,
  });
  const message = signedMessage(objectKey, variant, expires);
  for (const secret of secrets) {
    if (await hmacMatches(secret, message, signature)) return { ok: true, objectKey, variant, expires };
  }
  return { ok: false, reason: "signature" };
}

function signedMessage(objectKey: string, variant: ImageVariant, expires: number): string {
  return `studio-four-image:v1\n${objectKey}\n${variant}\n${expires}`;
}

// The key type differs between the DOM, Node and Workers typings; it is inferred.
async function key(secret: string, usage: "sign" | "verify") {
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

async function hmac(secret: string, message: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await key(secret, "sign"), new TextEncoder().encode(message));
  return base64Url(new Uint8Array(signature));
}

/** Constant-time: WebCrypto's verify compares the MAC itself. */
async function hmacMatches(secret: string, message: string, signature: string): Promise<boolean> {
  const bytes = fromBase64Url(signature);
  if (bytes === undefined) return false;
  return await crypto.subtle.verify("HMAC", await key(secret, "verify"), bytes, new TextEncoder().encode(message));
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return undefined;
  }
}
