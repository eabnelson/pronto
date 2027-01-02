/**
 * Stateless zero-knowledge APNs push relay hosted by `adapter/web`.
 *
 * Keeps zero database tables: `/api/push/handles` seals `{ token, env, app }` using the
 * gateway's `ZO_FEED_SESSION_SECRET` (`seal.ts`) into an opaque self-contained handle.
 * Zo Clouds store only that handle and send AES-256-GCM sealed payloads (`s`), which this
 * relay forwards to APNs without ever seeing post content, names, Spaces, or Cloud IDs.
 */
import { createHash, createPrivateKey, createSign } from "node:crypto";
import { Agent, fetch as undiciFetch } from "undici";
import { hasSessionSecret, seal, unseal } from "./seal";

type ApnsEnv = "production" | "sandbox";
type HandlePayload = {
  kind: "push-handle";
  token: string;
  env: ApnsEnv;
  app: string;
};

export type PushRelayNote = {
  handle: string;
  sealed: string;
  collapse?: string | undefined;
};

export type PushRelayOutcome = {
  gone: string[];
  failed: Array<{ handle: string; reason: string }>;
};

const MAX_NOTES = 40;
const HANDLE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const JWT_TTL_MS = 40 * 60 * 1000;
const TOKEN_RE = /^[0-9a-f]{64,200}$/i;
const SEALED_RE = /^[A-Za-z0-9_-]{24,3072}$/;
const COLLAPSE_RE = /^[A-Za-z0-9\-_.~]{1,64}$/;

let cachedJwt: { at: number; token: string; keyId: string } | null = null;
let apnsDispatcher: Agent | null = null;

function apnsFetch(input: string, init: RequestInit): Promise<Response> {
  // Apple APNs strictly requires HTTP/2; Node's default undici dispatcher disables H2.
  apnsDispatcher ??= new Agent({ allowH2: true });
  return undiciFetch(input, {
    ...(init as Parameters<typeof undiciFetch>[1]),
    dispatcher: apnsDispatcher,
  }) as unknown as Promise<Response>;
}

function b64url(input: string | Uint8Array): string {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function allowedApps(): Set<string> {
  const configured = (process.env.APNS_BUNDLE_IDS ?? process.env.APNS_BUNDLE_ID ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (configured.length > 0) return new Set(configured);
  return new Set(["ooo.pronto.app", "ooo.pronto.app.dev", "dev.rune.zo-feed-ios"]);
}

function apnsConfig(): { keyPem: string; keyId: string; teamId: string } | null {
  const rawKey = process.env.APNS_KEY?.trim();
  const keyId = process.env.APNS_KEY_ID?.trim();
  const teamId = process.env.APNS_TEAM_ID?.trim();
  if (!rawKey || !keyId || !teamId) return null;
  const keyPem = rawKey.includes("BEGIN PRIVATE KEY")
    ? rawKey.replace(/\\n/g, "\n")
    : `-----BEGIN PRIVATE KEY-----\n${rawKey.replace(/\s+/g, "")}\n-----END PRIVATE KEY-----`;
  return { keyPem, keyId, teamId };
}

function apnsProviderJwt(cfg: { keyPem: string; keyId: string; teamId: string }): string {
  const now = Date.now();
  if (cachedJwt && cachedJwt.keyId === cfg.keyId && now - cachedJwt.at < JWT_TTL_MS) {
    return cachedJwt.token;
  }
  const header = b64url(JSON.stringify({ alg: "ES256", kid: cfg.keyId }));
  const claims = b64url(JSON.stringify({ iss: cfg.teamId, iat: Math.floor(now / 1000) }));
  const unsigned = `${header}.${claims}`;
  const key = createPrivateKey(cfg.keyPem);
  const signer = createSign("SHA256");
  signer.update(unsigned);
  signer.end();
  const sig = signer.sign({ key, dsaEncoding: "ieee-p1363" });
  const token = `${unsigned}.${b64url(sig)}`;
  cachedJwt = { at: now, token, keyId: cfg.keyId };
  return token;
}

/** Validates and seals an iOS APNs device token into an opaque stateless handle. */
export async function issuePushHandle(input: {
  token?: unknown;
  env?: unknown;
  app?: unknown;
}): Promise<{ ok: true; handle: string } | { ok: false; status: number; message: string }> {
  const token = typeof input.token === "string" ? input.token.trim().toLowerCase() : "";
  const env = input.env === "sandbox" ? "sandbox" : input.env === "production" ? "production" : null;
  const app = typeof input.app === "string" ? input.app.trim() : "";
  if (!TOKEN_RE.test(token)) return { ok: false, status: 400, message: "Invalid APNs device token." };
  if (!env) return { ok: false, status: 400, message: "Invalid APNs environment." };
  if (!app || !allowedApps().has(app)) return { ok: false, status: 400, message: "Unsupported app bundle ID." };
  const payload: HandlePayload = { kind: "push-handle", token, env, app };
  const handle = await seal(payload, Date.now() + HANDLE_TTL_MS);
  return { ok: true, handle };
}

/** Validates a batch of sealed notes from a Zo Cloud. */
export function parseRelayBatch(body: unknown): PushRelayNote[] | { error: string } {
  const rec = body && typeof body === "object" ? (body as { notes?: unknown }) : null;
  if (!Array.isArray(rec?.notes) || rec.notes.length > MAX_NOTES) {
    return { error: `Expected 0 to ${MAX_NOTES} notes.` };
  }
  const out: PushRelayNote[] = [];
  for (const item of rec.notes) {
    if (!item || typeof item !== "object") return { error: "Invalid note." };
    const note = item as { handle?: unknown; sealed?: unknown; collapse?: unknown };
    if (typeof note.handle !== "string" || note.handle.length < 16 || note.handle.length > 2048) {
      return { error: "Invalid handle." };
    }
    if (typeof note.sealed !== "string" || !SEALED_RE.test(note.sealed)) {
      return { error: "Invalid sealed payload." };
    }
    if (note.collapse !== undefined && (typeof note.collapse !== "string" || !COLLAPSE_RE.test(note.collapse))) {
      return { error: "Invalid collapse ID." };
    }
    out.push({
      handle: note.handle,
      sealed: note.sealed,
      ...(note.collapse ? { collapse: note.collapse } : {}),
    });
  }
  return out;
}

/** Sends a validated batch of sealed notes to Apple APNs (alert or background quiet push). */
export async function relayPushNotes(
  notes: readonly PushRelayNote[],
  mode: "alert" | "quiet",
  fetchImpl: typeof fetch = apnsFetch as unknown as typeof fetch,
): Promise<PushRelayOutcome> {
  const gone: string[] = [];
  const failed: Array<{ handle: string; reason: string }> = [];
  if (notes.length === 0) return { gone, failed };

  // Validate relay configuration BEFORE unsealing any handle so a misconfigured secret or
  // missing APNs key can never report valid handles in `gone` and wipe Cloud registrations.
  const cfg = apnsConfig();
  if (!hasSessionSecret() || !cfg) {
    return {
      gone: [],
      failed: notes.map((n) => ({ handle: n.handle, reason: "relay-unconfigured" })),
    };
  }
  let jwt = "";
  try {
    jwt = apnsProviderJwt(cfg);
  } catch {
    return {
      gone: [],
      failed: notes.map((n) => ({ handle: n.handle, reason: "key" })),
    };
  }

  const apps = allowedApps();
  await Promise.all(
    notes.map(async (note) => {
      const target = await unseal<HandlePayload>(note.handle);
      if (!target || target.kind !== "push-handle" || !TOKEN_RE.test(target.token)) {
        gone.push(note.handle);
        failed.push({ handle: note.handle, reason: "unknown-handle" });
        return;
      }
      if (!apps.has(target.app)) {
        failed.push({ handle: note.handle, reason: "unknown-app" });
        return;
      }

      const host = target.env === "sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
      const handleTag = createHash("sha256").update(note.handle).digest("hex").slice(0, 16);
      const apnsPayload =
        mode === "quiet"
          ? { aps: { "content-available": 1 }, h: handleTag, s: note.sealed }
          : {
              aps: {
                alert: { title: "Pronto", body: "Something new in your Cloud." },
                "mutable-content": 1,
              },
              h: handleTag,
              s: note.sealed,
            };

      const headers: Record<string, string> = {
        authorization: `bearer ${jwt}`,
        "apns-topic": target.app,
        "apns-push-type": mode === "quiet" ? "background" : "alert",
        "apns-priority": mode === "quiet" ? "5" : "10",
        "content-type": "application/json",
      };
      if (note.collapse) headers["apns-collapse-id"] = note.collapse;

      try {
        const res = await fetchImpl(`https://${host}/3/device/${target.token}`, {
          method: "POST",
          headers,
          body: JSON.stringify(apnsPayload),
          signal: AbortSignal.timeout(8_000),
        });
        if (res.ok) return;
        const body = (await res.json().catch(() => null)) as { reason?: unknown } | null;
        const reason = typeof body?.reason === "string" ? body.reason : `status-${res.status}`;
        if (res.status === 410 || reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic" || reason === "Unregistered") {
          gone.push(note.handle);
        }
        failed.push({ handle: note.handle, reason });
      } catch {
        failed.push({ handle: note.handle, reason: "unreachable" });
      }
    }),
  );

  return { gone, failed };
}
