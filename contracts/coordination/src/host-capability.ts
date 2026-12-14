import { decodeProtectedHeader, jwtVerify, SignJWT } from "jose";
import { z } from "zod";

type HostCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export const HOST_CAPABILITY_LIFETIME_MS = 86_400_000;
export const HOST_CHALLENGE_LIFETIME_MS = 60_000;
export const HOST_EPOCH_MAX_AGE_MS = 65 * 60_000;
export const HOST_KEEPALIVE_REQUEST = "studio-four:presence:ping:v1";
export const HOST_KEEPALIVE_RESPONSE = "studio-four:presence:pong:v1";
export const HOST_WEBSOCKET_PROTOCOL = "studio-four-presence-v1";

const opaque = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/u);
const timestamp = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const publicKey = z.string().regex(/^[a-zA-Z0-9_-]{40,200}$/u);
export const hostCapabilitySchema = z
  .object({
    version: z.literal(1),
    environment: opaque,
    hostId: opaque,
    capabilityId: opaque,
    scope: z.tuple([z.literal("hints"), z.literal("presence")]),
    keyRevision: z.number().int().positive(),
    epoch: z.string().regex(/^[1-9][0-9]{0,18}$/u),
    hostPublicKey: publicKey,
    issuedAt: timestamp,
    expiresAt: timestamp,
  })
  .strict()
  .refine((capability) => capability.expiresAt - capability.issuedAt === HOST_CAPABILITY_LIFETIME_MS);
export type HostCapability = z.infer<typeof hostCapabilitySchema>;

export const hostEpochSchema = z
  .object({
    version: z.literal(1),
    environment: opaque,
    hostId: opaque,
    epoch: z.string().regex(/^[1-9][0-9]{0,18}$/u),
    keyRevision: z.number().int().positive().nullable(),
    hostPublicKey: publicKey.nullable(),
    status: z.enum(["active", "revoked"]),
    refreshedAt: timestamp,
  })
  .strict();
export type HostEpoch = z.infer<typeof hostEpochSchema>;

export const hostPresenceObservationSchema = z
  .object({
    hostId: opaque,
    connected: z.boolean().nullable(),
    lastSeenAt: timestamp.nullable(),
    observedAt: timestamp,
    adapter: z
      .object({
        status: z.enum(["healthy", "degraded", "action_required", "unknown"]),
        reasonCodes: z.array(z.string().regex(/^[a-z0-9_-]{1,80}$/u)).max(8),
        observedAt: timestamp.nullable(),
      })
      .strict(),
  })
  .strict();
export type HostPresenceObservation = z.infer<typeof hostPresenceObservationSchema>;

export const hostChallengeSchema = z
  .object({
    version: z.literal(1),
    environment: opaque,
    hostId: opaque,
    capabilityId: opaque,
    nonce: z.string().regex(/^[a-zA-Z0-9_-]{32,100}$/u),
    issuedAt: timestamp,
    expiresAt: timestamp,
  })
  .strict()
  .refine((challenge) => challenge.expiresAt - challenge.issuedAt === HOST_CHALLENGE_LIFETIME_MS);
export type HostChallenge = z.infer<typeof hostChallengeSchema>;

export async function loadHostVerificationKeys(value: string): Promise<Record<string, HostCryptoKey>> {
  const keys = z
    .record(opaque, publicKey)
    .refine((keys) => Object.keys(keys).length >= 1 && Object.keys(keys).length <= 2)
    .parse(JSON.parse(value));
  return Object.fromEntries(
    await Promise.all(
      Object.entries(keys).map(
        async ([id, der]) =>
          [id, await crypto.subtle.importKey("spki", decode(der), "Ed25519", false, ["verify"])] as const,
      ),
    ),
  );
}

export async function signHostCapability(
  capability: HostCapability,
  keyId: string,
  privateKeyDer: string,
): Promise<string> {
  hostCapabilitySchema.parse(capability);
  opaque.parse(keyId);
  const key = await crypto.subtle.importKey("pkcs8", decode(privateKeyDer), "Ed25519", false, ["sign"]);
  return await new SignJWT({ capability })
    .setProtectedHeader({ alg: "EdDSA", typ: "s4-host-coordination+jwt", kid: keyId })
    .setIssuer(`studio-four-control-plane:${capability.environment}`)
    .setAudience(`studio-four-host-coordination:${capability.environment}`)
    .setSubject(capability.hostId)
    .setJti(capability.capabilityId)
    .setIssuedAt(Math.floor(capability.issuedAt / 1_000))
    .setExpirationTime(Math.ceil(capability.expiresAt / 1_000))
    .sign(key);
}

/** All verification is local. There is no introspection or key-discovery URL. */
export async function verifyHostCapability(
  token: string,
  environment: string,
  hostId: string,
  keys: Readonly<Record<string, string | HostCryptoKey>>,
  now = Date.now(),
): Promise<HostCapability> {
  if (token.length > 4_096) throw new Error("host_capability_invalid");
  const header = decodeProtectedHeader(token);
  if (typeof header.kid !== "string" || !Object.hasOwn(keys, header.kid))
    throw new Error("host_capability_key_unknown");
  const supplied = keys[header.kid]!;
  const key =
    typeof supplied === "string"
      ? await crypto.subtle.importKey("spki", decode(supplied), "Ed25519", false, ["verify"])
      : supplied;
  const { payload } = await jwtVerify(token, key, {
    algorithms: ["EdDSA"],
    typ: "s4-host-coordination+jwt",
    issuer: `studio-four-control-plane:${environment}`,
    audience: `studio-four-host-coordination:${environment}`,
    subject: hostId,
    currentDate: new Date(now),
  });
  const capability = hostCapabilitySchema.parse(payload.capability);
  if (
    capability.environment !== environment ||
    capability.hostId !== hostId ||
    capability.capabilityId !== payload.jti ||
    capability.issuedAt > now ||
    capability.expiresAt <= now
  ) {
    throw new Error("host_capability_invalid");
  }
  return capability;
}

export function assertHostEpoch(capability: HostCapability, epoch: HostEpoch | undefined, now = Date.now()): void {
  if (
    epoch === undefined ||
    epoch.environment !== capability.environment ||
    epoch.hostId !== capability.hostId ||
    epoch.status !== "active" ||
    epoch.epoch !== capability.epoch ||
    epoch.keyRevision !== capability.keyRevision ||
    epoch.hostPublicKey !== capability.hostPublicKey ||
    epoch.refreshedAt > now ||
    now - epoch.refreshedAt >= HOST_EPOCH_MAX_AGE_MS ||
    capability.expiresAt <= now
  ) {
    throw new Error("host_epoch_unavailable");
  }
}

export function hostProofBytes(challenge: HostChallenge): Uint8Array<ArrayBuffer> {
  hostChallengeSchema.parse(challenge);
  // This domain cannot be reused as an event, key rotation or delivery proof.
  return new TextEncoder().encode(
    JSON.stringify([
      "studio-four:host-coordination-proof:v1",
      challenge.environment,
      challenge.hostId,
      challenge.capabilityId,
      challenge.nonce,
      challenge.issuedAt,
      challenge.expiresAt,
    ]),
  );
}
export async function signHostProof(challenge: HostChallenge, privateKeyDer: string): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", decode(privateKeyDer), "Ed25519", false, ["sign"]);
  return encode(new Uint8Array(await crypto.subtle.sign("Ed25519", key, hostProofBytes(challenge))));
}
export async function verifyHostProof(
  challenge: HostChallenge,
  capability: HostCapability,
  signature: string,
  now = Date.now(),
): Promise<void> {
  if (
    challenge.environment !== capability.environment ||
    challenge.hostId !== capability.hostId ||
    challenge.capabilityId !== capability.capabilityId ||
    challenge.issuedAt > now ||
    challenge.expiresAt <= now ||
    signature.length > 200
  )
    throw new Error("host_proof_invalid");
  const key = await crypto.subtle.importKey("spki", decode(capability.hostPublicKey), "Ed25519", false, ["verify"]);
  if (!(await crypto.subtle.verify("Ed25519", key, decode(signature), hostProofBytes(challenge))))
    throw new Error("host_proof_invalid");
}

export function encodeHostSocketAuthorization(value: {
  capability: string;
  challenge: HostChallenge;
  signature: string;
}): string {
  return `s4-auth.${encode(new TextEncoder().encode(JSON.stringify(value)))}`;
}
export function decodeHostSocketAuthorization(protocols: string): {
  capability: string;
  challenge: HostChallenge;
  signature: string;
} {
  const entries = protocols.split(",").map((entry) => entry.trim());
  if (
    entries.length !== 2 ||
    entries[0] !== HOST_WEBSOCKET_PROTOCOL ||
    !entries[1]?.startsWith("s4-auth.") ||
    entries[1].length > 8_000
  )
    throw new Error("host_socket_authorization_invalid");
  return z
    .object({ capability: z.string().max(4_096), challenge: hostChallengeSchema, signature: z.string().max(200) })
    .strict()
    .parse(JSON.parse(new TextDecoder().decode(decode(entries[1].slice(8), 8_000))));
}
function decode(value: string, limit = 8_000): Uint8Array<ArrayBuffer> {
  if (value.length > limit || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("host_key_encoding_invalid");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
}
function encode(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}
