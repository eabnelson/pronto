import { createHash } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";

/** Whether the server has a valid 32+ character sealing secret configured. */
export function hasSessionSecret(): boolean {
  const secret = process.env.ZO_FEED_SESSION_SECRET;
  return typeof secret === "string" && secret.length >= 32;
}

/** Values only this server can read back: the sign-in cookie, a pending sign-in, an app's sign-in. */
function key(): Uint8Array {
  const secret = process.env.ZO_FEED_SESSION_SECRET;
  if (!secret || secret.length < 32)
    throw new Error(
      "Set ZO_FEED_SESSION_SECRET (32+ random characters) in adapter/web/.env.local; `bun run env` writes one.",
    );
  return createHash("sha256").update(secret).digest();
}

/** Encrypts a value only this server can read back, until `expiresAt`. */
export async function seal(value: unknown, expiresAt: number): Promise<string> {
  return new EncryptJWT({ v: value as Record<string, unknown> })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .encrypt(key());
}

export async function unseal<T>(sealed: string): Promise<T | null> {
  try {
    const { payload } = await jwtDecrypt(sealed, key());
    return (payload.v ?? null) as T | null;
  } catch {
    return null;
  }
}
