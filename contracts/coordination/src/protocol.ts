import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";

export const repairWindowSchema = z
  .object({
    window: z.number().int().nonnegative(),
    daily: z.boolean(),
    hourly: z.boolean().default(true),
  })
  .strict();
export type RepairWindow = z.infer<typeof repairWindowSchema>;
export const maintenanceFailureSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("transient") }).strict(),
  z.object({ kind: z.literal("permanent") }).strict(),
  z.object({ kind: z.literal("quota"), retryAt: z.number().int().nonnegative().optional() }).strict(),
]);

export const PERMIT_LIFETIME_MS = 120_000;
/**
 * The coordinator and the database keep separate clocks. A permit prepared
 * this far "in the future" by the database's clock is still admitted, as with
 * a token's not-before leeway. Expiry is never extended.
 */
export const PERMIT_CLOCK_LEEWAY_MS = 5_000;
export const RECOVERY_DELAY_MS = 30_000;
export const TRANSACTION_LIMIT_MS = 30_000;
export const LOCK_WAIT_LIMIT_MS = 5_000;
export const OUTCOME_RETENTION_MS = 86_400_000;

const opaqueId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9_-]+$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const timestamp = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const operationSchema = z
  .object({
    version: z.literal(1),
    environment: opaqueId,
    operationId: opaqueId,
    businessKeyHash: digest,
    digest,
  })
  .strict();
export type CoordinationOperation = z.infer<typeof operationSchema>;

export const preparationSchema = operationSchema
  .extend({
    preparedAt: timestamp,
    expiresAt: timestamp,
  })
  .strict()
  .refine((value) => value.expiresAt - value.preparedAt === PERMIT_LIFETIME_MS, {
    message: "invalid_prepare_lifetime",
  });
export type Preparation = z.infer<typeof preparationSchema>;

export const hostHintSchema = z
  .object({
    hostId: opaqueId,
    revision: digest,
    availableAt: timestamp,
  })
  .strict();
export type HostHint = z.infer<typeof hostHintSchema>;

export const hostWorkProjectionSchema = z
  .object({
    version: z.literal(1),
    environment: opaqueId,
    hostId: opaqueId,
    generation: z.string().regex(/^(0|[1-9][0-9]{0,18})$/u),
    revision: digest.nullable(),
    availableAt: timestamp.nullable(),
  })
  .strict()
  .refine((value) => (value.revision === null) === (value.availableAt === null));
export type HostWorkProjection = z.infer<typeof hostWorkProjectionSchema>;

export const hostWorkFrameSchema = z
  .object({
    type: z.literal("work"),
    generation: z.string().regex(/^(0|[1-9][0-9]{0,18})$/u),
    revision: digest,
  })
  .strict();
export type HostWorkFrame = z.infer<typeof hostWorkFrameSchema>;
export const hostWorkAcknowledgementSchema = hostWorkFrameSchema.extend({ type: z.literal("work_ack") });

// Decimal strings preserve Postgres bigint generations above JS's safe integer.
export const snapshotSchema = z
  .object({
    version: z.literal(1),
    environment: opaqueId,
    generation: z.string().regex(/^(0|[1-9][0-9]{0,18})$/u),
    nextDueAt: timestamp.nullable(),
    hostHints: z.array(hostHintSchema).max(200).optional(),
  })
  .strict();
export type DeadlineSnapshot = z.infer<typeof snapshotSchema>;

export function acceptsSnapshot(current: DeadlineSnapshot | undefined, incoming: DeadlineSnapshot): boolean {
  snapshotSchema.parse(incoming);
  if (current === undefined) return true;
  if (current.environment !== incoming.environment) throw new Error("coordination_environment_mismatch");
  if (BigInt(incoming.generation) < BigInt(current.generation)) return false;
  if (
    incoming.generation === current.generation &&
    (incoming.nextDueAt !== current.nextDueAt ||
      JSON.stringify(incoming.hostHints ?? []) !== JSON.stringify(current.hostHints ?? []))
  ) {
    throw new Error("coordination_generation_conflict");
  }
  return true;
}

export async function signPreparation(preparation: Preparation, secret: string): Promise<string> {
  preparationSchema.parse(preparation);
  return await new SignJWT({ preparation })
    .setProtectedHeader({ alg: "HS256", typ: "s4-coordination-prepare+jwt" })
    .setIssuer("studio-four-coordinator")
    .setAudience(`studio-four-prepare:${preparation.environment}`)
    .setIssuedAt(Math.floor(preparation.preparedAt / 1_000))
    .setExpirationTime(Math.ceil(preparation.expiresAt / 1_000))
    .sign(signingKey(secret));
}

/** Recovery may verify an expired ticket; admission separately uses the DB clock. */
export async function verifyPreparation(
  token: string,
  operation: CoordinationOperation,
  secret: string,
  now: Date,
  purpose: "admit" | "recover" = "admit",
): Promise<Preparation> {
  operationSchema.parse({
    version: operation.version,
    environment: operation.environment,
    operationId: operation.operationId,
    businessKeyHash: operation.businessKeyHash,
    digest: operation.digest,
  });
  const { payload } = await jwtVerify(token, signingKey(secret), {
    algorithms: ["HS256"],
    typ: "s4-coordination-prepare+jwt",
    issuer: "studio-four-coordinator",
    audience: `studio-four-prepare:${operation.environment}`,
    // Recovery authenticates historical tickets, never admits a business write.
    currentDate: purpose === "recover" ? new Date(0) : now,
  });
  const preparation = preparationSchema.parse(payload.preparation);
  if (
    preparation.environment !== operation.environment ||
    preparation.operationId !== operation.operationId ||
    preparation.digest !== operation.digest ||
    preparation.businessKeyHash !== operation.businessKeyHash ||
    preparation.version !== operation.version
  )
    throw new Error("coordination_permit_mismatch");
  if (
    purpose === "admit" &&
    (preparation.preparedAt - PERMIT_CLOCK_LEEWAY_MS > now.getTime() || preparation.expiresAt <= now.getTime())
  ) {
    throw new Error("coordination_permit_expired");
  }
  return preparation;
}

function signingKey(secret: string): Uint8Array {
  const key = new TextEncoder().encode(secret);
  if (key.length < 32) throw new Error("coordination_signing_key_invalid");
  return key;
}

/** A signed service request is accepted for this long after it was issued, and only once. */
export const COORDINATION_REQUEST_LIFETIME_SECONDS = 30;

/**
 * Where a verifier records the request ids (`jti`) it has accepted. Each
 * verifier passes the store that its runtime shares across instances: a
 * Durable Object's own storage, or a database table for the web app.
 */
export interface CoordinationReplayGuard {
  /** Records `jti` until `expiresAt` (epoch ms). False when it was already recorded. */
  claim(jti: string, expiresAt: number): Promise<boolean>;
}

const requestId = /^[A-Za-z0-9_-]{16,64}$/u;

export async function signCoordinationRequest(
  environment: string,
  path: string,
  body: string,
  secret: string,
): Promise<string> {
  return await new SignJWT({ path, digest: await bodyDigest(body) })
    .setProtectedHeader({ alg: "HS256", typ: "s4-coordination-request+jwt" })
    .setIssuer("studio-four-coordination")
    .setAudience(`studio-four-coordination:${environment}`)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${COORDINATION_REQUEST_LIFETIME_SECONDS}s`)
    .sign(signingKey(secret));
}

export async function verifyCoordinationRequest(
  token: string,
  environment: string,
  path: string,
  body: string,
  secret: string,
  replay: CoordinationReplayGuard,
): Promise<void> {
  const { payload } = await jwtVerify(token, signingKey(secret), {
    algorithms: ["HS256"],
    typ: "s4-coordination-request+jwt",
    issuer: "studio-four-coordination",
    audience: `studio-four-coordination:${environment}`,
    maxTokenAge: `${COORDINATION_REQUEST_LIFETIME_SECONDS}s`,
  });
  if (payload.path !== path || payload.digest !== (await bodyDigest(body)))
    throw new Error("coordination_request_mismatch");
  if (typeof payload.jti !== "string" || !requestId.test(payload.jti) || payload.iat === undefined) {
    throw new Error("coordination_request_id_invalid");
  }
  // Kept until the latest moment jwtVerify would still accept the token.
  const expiresAt = (Math.max(payload.exp ?? 0, payload.iat + COORDINATION_REQUEST_LIFETIME_SECONDS) + 1) * 1_000;
  let first: boolean;
  try {
    first = await replay.claim(payload.jti, expiresAt);
  } catch (cause) {
    throw new CoordinationReplayGuardUnavailable(cause);
  }
  if (!first) throw new Error("coordination_request_replayed");
}

/** The replay store couldn't be read or written; the request may be retried. Verifiers answer 503, not 401. */
export class CoordinationReplayGuardUnavailable extends Error {
  constructor(cause: unknown) {
    super("coordination_replay_guard_unavailable", { cause });
    this.name = "CoordinationReplayGuardUnavailable";
  }
}

/** The most request ids one key-value guard holds; past it, requests are refused until older ids expire. */
export const KEY_VALUE_REPLAY_GUARD_CAPACITY = 2_000;

/**
 * A replay guard over one key of a key-value store, such as a Durable
 * Object's storage. The read and the write must not interleave with another
 * claim: a Durable Object's input gate guarantees that for storage calls.
 */
export function keyValueReplayGuard(
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
  },
  now: () => number = Date.now,
  key = "coordination-request-ids",
): CoordinationReplayGuard {
  return {
    async claim(jti, expiresAt) {
      const at = now();
      const live = Object.fromEntries(
        Object.entries((await storage.get<Record<string, number>>(key)) ?? {}).filter(([, expiry]) => expiry > at),
      );
      if (live[jti] !== undefined) return false;
      if (Object.keys(live).length >= KEY_VALUE_REPLAY_GUARD_CAPACITY) {
        console.error("coordination_replay_guard_full", { capacity: KEY_VALUE_REPLAY_GUARD_CAPACITY });
        return false;
      }
      live[jti] = expiresAt;
      await storage.put(key, live);
      return true;
    },
  };
}

async function bodyDigest(body: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function readCoordinationBody(message: {
  readonly body: ReadableStream<Uint8Array> | null;
}): Promise<string | undefined> {
  const reader = message.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 65_536) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
