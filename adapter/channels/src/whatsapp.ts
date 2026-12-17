/**
 * WhatsApp relay (Baileys QR-linked) for Zo Feed Channels:
 * - Connects via @whiskeysockets/baileys (install with `bun add @whiskeysockets/baileys`)
 * - Streams QR pairing code to Zo Feed server (`whatsappQr`) and terminal
 * - Enriches contact names from WhatsApp pushName & group participant metadata
 * - Delivers outbox replies and edited image/file attachments back to WhatsApp
 */
import { IdleChecks } from "../../idle";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  ackOutbox,
  configDir,
  ingestMessage,
  pollChannel,
  type AttachmentPayload,
  type ChannelConfig,
  type ContactPayload,
} from "./client";

function emitStatus(payload: Record<string, unknown>): void {
  console.log(`PRONTO_CHANNEL_STATUS ${JSON.stringify(payload)}`);
}

export async function runWhatsAppRelay(cfg: ChannelConfig): Promise<void> {
  let baileys: Record<string, unknown>;
  try {
    baileys = (await import("@whiskeysockets/baileys")) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `WhatsApp relay needs @whiskeysockets/baileys (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  const makeWASocket = (baileys.makeWASocket ?? baileys.default) as (opts: Record<string, unknown>) => {
    user?: { id?: string; name?: string };
    ev: { on: (event: string, cb: (...args: unknown[]) => void) => void };
    sendMessage: (jid: string, content: Record<string, unknown>) => Promise<void>;
    groupMetadata: (jid: string) => Promise<{ subject?: string; participants?: Array<{ id: string }> }>;
    end?: (err?: Error) => void;
  };
  const useMultiFileAuthState = baileys.useMultiFileAuthState as (dir: string) => Promise<{
    state: unknown;
    saveCreds: () => Promise<void>;
  }>;
  const fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion as
    | (() => Promise<{ version: [number, number, number] }>)
    | undefined;
  const downloadMediaMessage = baileys.downloadMediaMessage as (
    msg: unknown,
    type: string,
    opts: Record<string, unknown>,
  ) => Promise<Buffer>;

  const authDir = join(configDir(), `wa-auth-${cfg.id}`);
  mkdirSync(authDir, { recursive: true, mode: 0o700 });

  const checks = new IdleChecks(cfg.endpoint);
  let latestQr: string | null = null;
  let ownerSynced = false;
  let stopping = false;
  const knownNames = new Map<string, string>();

  // Quiet pino-compatible logger so Baileys doesn't flood stdout/stderr.
  const silentLogger: Record<string, unknown> = {
    level: "silent",
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
    child: () => silentLogger,
  };

  let sock!: ReturnType<typeof makeWASocket>;

  const getOwnerContact = (): ContactPayload | null => {
    const rawId = sock?.user?.id?.trim();
    if (!rawId) return null;
    const bare = rawId.replace(/:\d+(?=@)/u, "");
    const digits = bare.split("@")[0]?.replace(/[^0-9]/gu, "") ?? "";
    return {
      handle: bare,
      displayName: sock.user?.name?.trim() || (digits ? `+${digits}` : bare),
      phone: digits ? `+${digits}` : null,
      isOwner: true,
    };
  };

  const connectSocket = async () => {
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const versionInfo = fetchLatestBaileysVersion ? await fetchLatestBaileysVersion().catch(() => null) : null;
    emitStatus({ channelId: cfg.id, kind: "whatsapp", state: "connecting" });

    sock = makeWASocket({
      auth: state,
      logger: silentLogger,
      syncFullHistory: false,
      browser: ["Pronto", "macOS", "1.0.0"],
      ...(versionInfo?.version ? { version: versionInfo.version } : {}),
    });

    sock.ev.on("creds.update", () => {
      void saveCreds();
    });

    sock.ev.on("connection.update", (rawUpdate: unknown) => {
      const update = rawUpdate as {
        qr?: string;
        connection?: string;
        lastDisconnect?: { error?: { output?: { statusCode?: number }; message?: string } };
      };
      if (update.qr) {
        latestQr = update.qr;
        emitStatus({ channelId: cfg.id, kind: "whatsapp", state: "qr", qr: update.qr });
        console.log("[whatsapp] Scan the QR code in WhatsApp -> Linked Devices.");
        void pollChannel(cfg.endpoint, cfg.token, { hostName: cfg.hostName, whatsappQr: latestQr }).catch(() => {});
      }
      if (update.connection === "open") {
        latestQr = null;
        ownerSynced = false;
        const owner = getOwnerContact();
        emitStatus({
          channelId: cfg.id,
          kind: "whatsapp",
          state: "connected",
          account: owner?.phone || owner?.displayName || null,
        });
        console.log(`[whatsapp] Connected relay "${cfg.name}" (${cfg.id}) -> ${cfg.endpoint}`);
        void pollChannel(cfg.endpoint, cfg.token, {
          hostName: cfg.hostName,
          whatsappQr: null,
          ownerHandles: owner ? [owner] : undefined,
        })
          .then(() => {
            if (owner) ownerSynced = true;
          })
          .catch(() => {});
      }
      if (update.connection === "close" && !stopping) {
        const statusCode = update.lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === 401;
        emitStatus({
          channelId: cfg.id,
          kind: "whatsapp",
          state: loggedOut ? "logged_out" : "reconnecting",
          detail: update.lastDisconnect?.error?.message ?? null,
        });
        if (!loggedOut) {
          setTimeout(() => {
            if (!stopping) void connectSocket().catch((err) => console.error("[whatsapp] Reconnect failed:", err));
          }, 2_500);
        }
      }
    });

    sock.ev.on("messages.upsert", (rawEv: unknown) => {
      const ev = rawEv as {
        type?: string;
        messages?: Array<{
          key?: { remoteJid?: string; id?: string; fromMe?: boolean; participant?: string };
          pushName?: string;
          message?: {
            conversation?: string;
            extendedTextMessage?: { text?: string };
            imageMessage?: { caption?: string; mimetype?: string };
          };
        }>;
      };
      if (ev.type !== "notify") return;
      for (const msg of ev.messages ?? []) {
        const jid = msg.key?.remoteJid;
        if (!jid || jid === "status@broadcast") continue;
        const text = (
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          msg.message?.imageMessage?.caption ||
          ""
        ).trim();
        if (!text) continue;

        const isGroup = jid.endsWith("@g.us");
        const ownerContact = getOwnerContact();
        const senderJid = msg.key?.fromMe ? ownerContact?.handle || "__owner__" : isGroup ? msg.key?.participant || jid : jid;
        if (msg.pushName && !msg.key?.fromMe) knownNames.set(senderJid, msg.pushName);

        void (async () => {
          let chatTitle = msg.pushName || jid.split("@")[0] || "WhatsApp";
          const participants: ContactPayload[] = [];
          if (isGroup) {
            try {
              const meta = await sock.groupMetadata(jid);
              if (meta.subject) chatTitle = meta.subject;
              for (const p of meta.participants ?? []) {
                const name = knownNames.get(p.id);
                participants.push({
                  handle: p.id,
                  displayName: name || p.id.split("@")[0] || p.id,
                  phone: `+${p.id.split("@")[0]?.replace(/[^0-9]/gu, "") ?? ""}`,
                });
              }
            } catch {
              // Keep default title if group metadata lookup fails.
            }
          }
          const attachments: AttachmentPayload[] = [];
          if (msg.message?.imageMessage) {
            try {
              const buf = await downloadMediaMessage(msg, "buffer", {});
              if (buf.length > 0 && buf.length <= 6 * 1024 * 1024) {
                attachments.push({
                  name: "photo.jpg",
                  mimeType: msg.message.imageMessage.mimetype || "image/jpeg",
                  dataBase64: buf.toString("base64"),
                });
              }
            } catch {
              // Best-effort media download.
            }
          }
          const sender: ContactPayload = msg.key?.fromMe
            ? ownerContact ?? { handle: "__owner__", isOwner: true }
            : {
                handle: senderJid,
                displayName: msg.pushName || knownNames.get(senderJid) || senderJid.split("@")[0],
                phone: `+${senderJid.split("@")[0]?.replace(/[^0-9]/gu, "") ?? ""}`,
              };
          const res = await ingestMessage(cfg, {
            externalChatId: jid,
            chatTitle,
            isGroup,
            externalMessageId: msg.key?.id,
            text,
            sender,
            participants,
            attachments,
          });
          if (res.triggered) {
            checks.wake();
            console.log(`[whatsapp] Triggered turn ${res.turnId} in "${chatTitle}"`);
          }
        })().catch((err) => console.error("[whatsapp] Ingest failed:", err));
      }
    });
  };

  await connectSocket();

  const stop = () => {
    stopping = true;
    try {
      sock?.end?.();
    } catch {}
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopping) {
    try {
      if (!latestQr && !checks.due()) {
        await new Promise((r) => setTimeout(r, 2_500));
        continue;
      }
      const ownerContact = !ownerSynced ? getOwnerContact() : null;
      const polled = await pollChannel(cfg.endpoint, cfg.token, {
        hostName: cfg.hostName,
        hourly: true,
        whatsappQr: latestQr,
        ownerHandles: ownerContact ? [ownerContact] : undefined,
      });
      if (ownerContact) ownerSynced = true;
      if (polled.outbox.length > 0) {
        const results: Array<{ id: string; status: "sent" | "failed"; error?: string }> = [];
        for (const item of polled.outbox) {
          try {
            if (item.text.trim()) {
              await sock.sendMessage(item.externalChatId, { text: item.text });
            }
            for (const att of item.attachments ?? []) {
              if (!att.dataBase64) continue;
              const buf = Buffer.from(att.dataBase64, "base64");
              if (att.mimeType.startsWith("image/")) {
                await sock.sendMessage(item.externalChatId, { image: buf, caption: att.name });
              } else {
                await sock.sendMessage(item.externalChatId, {
                  document: buf,
                  mimetype: att.mimeType,
                  fileName: att.name,
                });
              }
            }
            results.push({ id: item.id, status: "sent" });
          } catch (err) {
            results.push({ id: item.id, status: "failed", error: err instanceof Error ? err.message : String(err) });
          }
        }
        await ackOutbox(cfg, results);
      }
      checks.checked(polled.hourly, polled.outbox.length > 0);
    } catch (err) {
      console.error("[whatsapp] Poll error:", err instanceof Error ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, 2_500));
  }
}
