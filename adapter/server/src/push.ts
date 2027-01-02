/**
 * Zero-knowledge sealed push notifications from a Zo Cloud to a stateless APNs relay.
 *
 * The Cloud never sees the device's APNs token (only an opaque relay handle), and the relay
 * and Apple never see post text, author names, Space names, or which Cloud sent the note:
 * every note is sealed with AES-256-GCM under a per-device 32-byte key kept in the Cloud DB
 * and the phone's shared Keychain.
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";

export type PushLevel = "all" | "mentions" | "off";

export type PushTargetRow = {
  device_id: string;
  actor_id: string;
  relay_url: string;
  handle: string;
  seal_key: string;
  timezone: string;
  level: PushLevel;
};

export type SealedPushNote = {
  v: 1;
  kind: "post" | "reply" | "mention" | "agent" | "space" | "decision" | "seen" | "test";
  workspaceId: string;
  spaceId?: string | null;
  spaceName?: string | null;
  postId?: string | null;
  threadId?: string | null;
  actorName?: string | null;
  actorAvatar?: string | null;
  text?: string | null;
  picture?: string | null;
  time: number;
};

export type PushRelayResult = {
  gone: string[];
  failed: Array<{ handle: string; reason: string }>;
};

const MAX_NOTE_BYTES = 2048;
const MAX_BATCH = 40;
const RELAY_TIMEOUT_MS = 10_000;

/** Base64url without padding. */
function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Validates a 32-byte hex AES-256-GCM key (`0x` optional, 64 hex chars). */
export function parseSealKey(raw: string): Buffer | null {
  const hex = raw.trim().replace(/^0x/i, "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  return Buffer.from(hex, "hex");
}

/**
 * Only relays explicitly allowed by this installation may receive outbound push calls,
 * preventing a caller from pointing the Cloud Function at an arbitrary URL or localhost port.
 */
export function allowedPushRelay(
  rawUrl: string,
  options?: { allowInsecureLocal?: boolean },
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim().replace(/\/+$/, ""));
  } catch {
    return null;
  }
  const local =
    options?.allowInsecureLocal === true &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (parsed.protocol !== "https:" && !local) return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.pathname && parsed.pathname !== "/") return null;

  const allowed = new Set<string>(["https://pronto.ooo"]);
  const extra = process.env.ZO_FEED_PUSH_RELAYS ?? "";
  for (const entry of extra.split(",")) {
    const clean = entry.trim().replace(/\/+$/, "");
    if (!clean) continue;
    try {
      const u = new URL(clean);
      if (u.protocol === "https:") allowed.add(u.origin);
    } catch {}
  }
  if (!allowed.has(parsed.origin) && !local) return null;
  return parsed.origin;
}

/**
 * Seals a push note JSON payload with AES-256-GCM (`nonce(12) || ciphertext || tag(16)`).
 * Truncates `text` if needed so the serialized payload stays under 2,048 bytes (well under APNs 4 KB).
 */
export function sealPushNote(note: SealedPushNote, keyHex: string, nonceOverride?: Uint8Array): string {
  const key = parseSealKey(keyHex);
  if (!key) throw new Error("Invalid push seal key.");
  const payload: SealedPushNote = { ...note };
  let plain = Buffer.from(JSON.stringify(payload), "utf8");
  if (plain.byteLength > MAX_NOTE_BYTES && typeof payload.text === "string") {
    let text = payload.text.slice(0, 280);
    while (text.length > 16) {
      payload.text = `${text}…`;
      plain = Buffer.from(JSON.stringify(payload), "utf8");
      if (plain.byteLength <= MAX_NOTE_BYTES) break;
      text = text.slice(0, Math.floor(text.length * 0.7));
    }
    if (plain.byteLength > MAX_NOTE_BYTES) {
      payload.text = "";
      plain = Buffer.from(JSON.stringify(payload), "utf8");
    }
  }
  const nonce = nonceOverride ? Buffer.from(nonceOverride) : randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return b64url(Buffer.concat([nonce, enc, tag]));
}

/**
 * Computes an opaque per-handle `apns-collapse-id` (43 URL-safe chars) so Apple and the relay
 * cannot correlate which Cloud or Space generated a collapsed notification.
 */
export function pushCollapseId(handle: string, bucket: string): string {
  return b64url(createHash("sha256").update(`pronto collapse\n${handle}\n${bucket}`, "utf8").digest());
}

/** Delivers a batch of sealed notes to one relay endpoint. Never throws; returns gone/failed handles. */
export async function deliverToRelay(
  relayUrl: string,
  path: "/api/push/send" | "/api/push/quiet",
  notes: Array<{ handle: string; sealed: string; collapse?: string }>,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = RELAY_TIMEOUT_MS,
): Promise<PushRelayResult> {
  if (!notes.length) return { gone: [], failed: [] };
  const gone = new Set<string>();
  const failed: Array<{ handle: string; reason: string }> = [];
  for (let i = 0; i < notes.length; i += MAX_BATCH) {
    const chunk = notes.slice(i, i + MAX_BATCH);
    try {
      const response = await fetchImpl(`${relayUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notes: chunk }),
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        for (const item of chunk) failed.push({ handle: item.handle, reason: `relay-${response.status}` });
        continue;
      }
      const data = (await response.json().catch(() => null)) as {
        gone?: unknown;
        failed?: unknown;
      } | null;
      if (Array.isArray(data?.gone)) {
        for (const h of data.gone) if (typeof h === "string") gone.add(h);
      }
      if (Array.isArray(data?.failed)) {
        for (const entry of data.failed) {
          if (entry && typeof entry === "object") {
            const rec = entry as { handle?: unknown; reason?: unknown };
            if (typeof rec.handle === "string" && typeof rec.reason === "string") {
              failed.push({ handle: rec.handle, reason: rec.reason });
            }
          }
        }
      }
    } catch {
      for (const item of chunk) failed.push({ handle: item.handle, reason: "relay-unreachable" });
    }
  }
  return { gone: [...gone], failed };
}
