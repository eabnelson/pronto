/**
 * macOS iMessage relay for Zo Feed Channels:
 * - Watches ~/Library/Messages/chat.db (read-only) for new messages & attachments
 * - Decodes macOS attributedBody typedstream payloads when message.text is null
 * - Enriches senders & group participants from macOS Contacts
 * - Polls Zo Feed server outbox and sends text + image/file attachments via Messages.app AppleScript
 */
import { Database } from "bun:sqlite";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import {
  ackOutbox,
  ingestMessage,
  pollChannel,
  type AttachmentPayload,
  type ChannelConfig,
  type ContactPayload,
  type OutboxItem,
} from "./client";
import { MacContactsIndex } from "./contacts-mac";

const execFileAsync = promisify(execFile);
const CHAT_DB_PATH = join(homedir(), "Library", "Messages", "chat.db");
const MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024;

/** Extracts plain UTF-8 text from macOS NSAttributedString typedstream blobs. */
export function decodeAttributedBody(blob: Uint8Array | null | undefined): string {
  if (!blob || blob.length === 0) return "";
  const buf = Buffer.from(blob);
  const marker = Buffer.from("NSString");
  const idx = buf.indexOf(marker);
  if (idx < 0) return "";
  // After NSString + preamble (+ 5 bytes: \x01\x94\x84\x01\x2b), length is 1 byte (or 0x81 + uint16 LE).
  const plus = buf.indexOf(0x2b, idx + marker.length);
  if (plus < 0 || plus + 2 >= buf.length) return "";
  let len = buf[plus + 1]!;
  let start = plus + 2;
  if (len === 0x81 && plus + 4 < buf.length) {
    len = buf.readUInt16LE(plus + 2);
    start = plus + 4;
  } else if (len === 0x82 && plus + 6 < buf.length) {
    len = buf.readUInt32LE(plus + 2);
    start = plus + 6;
  }
  if (len <= 0 || start + len > buf.length) return "";
  return buf.subarray(start, start + len).toString("utf8").replace(/\uFFFC/gu, "").trim();
}

function expandTilde(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

function chatMatchKey(externalChatId: string): string {
  // macOS Sequoia stores chat.guid as "any;-;+1..." or "any;+;chat...", while Messages.app AppleScript
  // exposes ids like "iMessage;-;+1..." or "iMessage;+;chat...". Matching the suffix works on all macOS versions.
  const idx = externalChatId.indexOf(";");
  return idx >= 0 ? externalChatId.slice(idx + 1) : externalChatId;
}

function matchesTagLocally(text: string, triggerTag: string, isGroup: boolean, dmWithoutTag: boolean): boolean {
  const word = triggerTag.replace(/^[#@!]+/u, "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  if (!word) return false;
  if (new RegExp(`(^|[\\s(])[@#!]${word}(?=$|[\\s:,.!?)-])`, "iu").test(text)) return true;
  if (new RegExp(`^${word}[,:!]\\s+`, "iu").test(text)) return true;
  if (new RegExp(`^${word}$`, "iu").test(text)) return true;
  return !isGroup && dmWithoutTag;
}

function formatExecError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as {
      stderr?: string | Buffer;
      message?: string;
      killed?: boolean;
      signal?: string;
      code?: string | number;
    };
    const stderr = typeof e.stderr === "string" ? e.stderr.trim() : e.stderr ? e.stderr.toString("utf8").trim() : "";
    if (stderr) return stderr;
    if (e.killed || e.signal === "SIGTERM") {
      return "Timed out waiting for Messages.app — approve macOS Automation permission (bun -> Messages) in System Settings -> Privacy & Security -> Automation.";
    }
    if (e.message) return e.message;
  }
  return String(err);
}

async function sendViaMessagesApp(item: OutboxItem): Promise<void> {
  const suffix = chatMatchKey(item.externalChatId);
  const recipient = suffix.replace(/^[+-];/u, "");
  const sendTextScript = `
    on run argv
      set targetChat to item 1 of argv
      set targetSuffix to item 2 of argv
      set targetRecipient to item 3 of argv
      set bodyText to item 4 of argv
      tell application "Messages"
        try
          set c to first chat whose id is targetChat
          send bodyText to c
        on error err1
          try
            set c to first chat whose id contains targetSuffix
            send bodyText to c
          on error err2
            try
              set svc to 1st account whose service type = iMessage
              set buddyRef to participant targetRecipient of svc
              send bodyText to buddyRef
            on error err3
              error "send failed: " & err1 & " | " & err2 & " | " & err3
            end try
          end try
        end try
      end tell
    end run
  `;

  if (item.text.trim()) {
    try {
      await execFileAsync(
        "osascript",
        ["-e", sendTextScript, "--", item.externalChatId, suffix, recipient, item.text],
        { timeout: 20_000 },
      );
    } catch (err) {
      throw new Error(formatExecError(err));
    }
  }

  for (const att of item.attachments ?? []) {
    if (!att.dataBase64) continue;
    const dir = await mkdtemp(join(tmpdir(), "pronto-imsg-out-"));
    try {
      const safeName = basename(att.name || "file.png").replace(/[^A-Za-z0-9._-]/gu, "_");
      const filePath = join(dir, safeName);
      await writeFile(filePath, Buffer.from(att.dataBase64, "base64"));
      const sendFileScript = `
        on run argv
          set targetChat to item 1 of argv
          set targetSuffix to item 2 of argv
          set filePosix to item 3 of argv
          set fileAlias to POSIX file filePosix as alias
          tell application "Messages"
            try
              set c to first chat whose id is targetChat
              send fileAlias to c
            on error
              set c to first chat whose id contains targetSuffix
              send fileAlias to c
            end try
          end tell
        end run
      `;
      try {
        await execFileAsync("osascript", ["-e", sendFileScript, "--", item.externalChatId, suffix, filePath], {
          timeout: 25_000,
        });
      } catch (err) {
        throw new Error(formatExecError(err));
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

function stripAccountPrefix(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.trim().replace(/^[EPep]:/u, "").replace(/^(mailto|tel):/iu, "").trim();
}

function detectOwnerHandles(db: Database, contacts: MacContactsIndex): ContactPayload[] {
  const rawSet = new Set<string>();
  try {
    const rows = db
      .query<{ lah: string | null; al: string | null }, []>(
        `select distinct last_addressed_handle as lah, account_login as al from chat`,
      )
      .all();
    for (const r of rows) {
      for (const candidate of [stripAccountPrefix(r.lah), stripAccountPrefix(r.al)]) {
        if (!candidate) continue;
        if (candidate.includes("@") || /\d{7,}/u.test(candidate)) {
          rawSet.add(candidate);
        }
      }
    }
  } catch {
    // Best-effort owner handle discovery.
  }
  const seenNormalized = new Set<string>();
  const out: ContactPayload[] = [];
  for (const raw of rawSet) {
    const key = raw.includes("@") ? raw.toLowerCase() : raw.replace(/[^0-9+]/gu, "");
    if (!key || seenNormalized.has(key)) continue;
    seenNormalized.add(key);
    out.push({ ...contacts.enrich(raw), isOwner: true });
  }
  return out;
}

export async function runIMessageRelay(cfg: ChannelConfig): Promise<void> {
  if (!existsSync(CHAT_DB_PATH)) {
    throw new Error(`iMessage database not found at ${CHAT_DB_PATH}. Grant Full Disk Access to your terminal or app.`);
  }
  const contacts = new MacContactsIndex();
  const db = new Database(CHAT_DB_PATH, { readonly: true });

  // Start from the latest message ROWID so we never replay old history on startup.
  let lastRowId =
    db.query<{ maxId: number | null }, []>(`select max(ROWID) as maxId from message`).get()?.maxId ?? 0;

  // Deduplicate self-chat echoes (iMessage writes both is_from_me=1 and is_from_me=0) and our own sent replies.
  const recentKeys = new Map<string, number>();
  const seenRecently = (key: string, windowMs = 20_000): boolean => {
    const now = Date.now();
    for (const [k, ts] of recentKeys) {
      if (now - ts > 60_000) recentKeys.delete(k);
    }
    const prev = recentKeys.get(key);
    if (prev && now - prev < windowMs) return true;
    recentKeys.set(key, now);
    return false;
  };

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  let ownerHandles = detectOwnerHandles(db, contacts);
  let lastOwnerSyncAt = 0;

  console.log(
    `[imessage] Connected relay "${cfg.name}" (${cfg.id}) -> ${cfg.endpoint} (cursor ROWID ${lastRowId}, ${ownerHandles.length} owner handle(s) detected)`,
  );
  console.log(
    `PRONTO_CHANNEL_STATUS ${JSON.stringify({ channelId: cfg.id, kind: "imessage", state: "connected", ownerHandles: ownerHandles.length })}`,
  );

  // Verify Messages.app Automation permission up front so missing TCC grants surface immediately in logs.
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", 'tell application "Messages" to get count of chats'], {
      timeout: 6_000,
    });
    console.log(`[imessage] Messages.app Automation OK (${stdout.trim()} chats)`);
    console.log(
      `PRONTO_CHANNEL_STATUS ${JSON.stringify({ channelId: cfg.id, kind: "imessage", state: "automation_ok" })}`,
    );
  } catch (err) {
    const detail = formatExecError(err);
    console.error(`[imessage] Messages.app Automation check FAILED: ${detail}`);
    console.log(
      `PRONTO_CHANNEL_STATUS ${JSON.stringify({ channelId: cfg.id, kind: "imessage", state: "needs_automation", detail })}`,
    );
  }

  while (!stopping) {
    try {
      // 1. Poll server heartbeat & outbound delivery queue (sync detected owner handles on start + every 5m).
      const now = Date.now();
      let ownerHandlesToSend: ContactPayload[] | undefined;
      if (now - lastOwnerSyncAt > 5 * 60_000) {
        ownerHandles = detectOwnerHandles(db, contacts);
        if (ownerHandles.length > 0) ownerHandlesToSend = ownerHandles;
        lastOwnerSyncAt = now;
      }
      const polled = await pollChannel(cfg.endpoint, cfg.token, {
        hostName: cfg.hostName,
        ownerHandles: ownerHandlesToSend,
      });
      if (polled.outbox.length > 0) {
        const results: Array<{ id: string; status: "sent" | "failed"; error?: string }> = [];
        for (const item of polled.outbox) {
          try {
            if (item.text.trim()) {
              recentKeys.set(`${item.externalChatId}\0${item.text.trim()}`, Date.now());
            }
            await sendViaMessagesApp(item);
            results.push({ id: item.id, status: "sent" });
            console.log(`[imessage] Delivered outbox ${item.id} -> ${item.externalChatId}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            results.push({ id: item.id, status: "failed", error: msg });
            console.error(`[imessage] Delivery failed for ${item.id}: ${msg}`);
          }
        }
        await ackOutbox(cfg, results);
      }

      // 2. Scan new incoming messages since lastRowId.
      const rows = db
        .query<
          {
            rowid: number;
            guid: string;
            text: string | null;
            attributedBody: Uint8Array | null;
            isFromMe: number;
            senderHandle: string | null;
            chatId: number;
            chatGuid: string;
            chatName: string | null;
            chatIdentifier: string;
            lastAddressedHandle: string | null;
            accountLogin: string | null;
          },
          [number]
        >(
          `select
             m.ROWID as rowid,
             m.guid as guid,
             m.text as text,
             m.attributedBody as attributedBody,
             m.is_from_me as isFromMe,
             h.id as senderHandle,
             c.ROWID as chatId,
             c.guid as chatGuid,
             c.display_name as chatName,
             c.chat_identifier as chatIdentifier,
             c.last_addressed_handle as lastAddressedHandle,
             c.account_login as accountLogin
           from message m
           join chat_message_join cmj on cmj.message_id = m.ROWID
           join chat c on c.ROWID = cmj.chat_id
           left join handle h on h.ROWID = m.handle_id
           where m.ROWID > ?1 and m.associated_message_type = 0
           order by m.ROWID asc
           limit 30`,
        )
        .all(lastRowId);

      for (const row of rows) {
        lastRowId = Math.max(lastRowId, row.rowid);
        const text = (row.text?.trim() || decodeAttributedBody(row.attributedBody)).trim();
        if (!text) continue;
        if (seenRecently(`${row.chatGuid}\0${text}`)) continue;

        const participantHandles = db
          .query<{ id: string }, [number]>(
            `select h.id as id
             from chat_handle_join chj
             join handle h on h.ROWID = chj.handle_id
             where chj.chat_id = ?1`,
          )
          .all(row.chatId)
          .map((r) => r.id);

        const isGroup = participantHandles.length > 1 || row.chatGuid.includes(";+;");
        if (polled.channel.paused) continue;
        if (!matchesTagLocally(text, polled.channel.triggerTag, isGroup, polled.channel.dmWithoutTag)) {
          continue;
        }

        const participants: ContactPayload[] = participantHandles.map((h) => contacts.enrich(h));
        const resolvedOwnerHandle =
          stripAccountPrefix(row.lastAddressedHandle) ||
          stripAccountPrefix(row.accountLogin) ||
          ownerHandles[0]?.handle ||
          "";
        const sender: ContactPayload = row.isFromMe
          ? resolvedOwnerHandle
            ? { ...contacts.enrich(resolvedOwnerHandle), isOwner: true }
            : { handle: "__owner__", isOwner: true }
          : contacts.enrich(row.senderHandle || row.chatIdentifier);
        const chatTitle =
          row.chatName?.trim() ||
          (isGroup ? participants.map((p) => p.firstName || p.displayName).join(", ") : sender.displayName || row.chatIdentifier);

        // Read recent context messages in this chat.
        const recentRows = db
          .query<{ text: string | null; attributedBody: Uint8Array | null; isFromMe: number; handle: string | null }, [number, number]>(
            `select m.text as text, m.attributedBody as attributedBody, m.is_from_me as isFromMe, h.id as handle
             from message m
             join chat_message_join cmj on cmj.message_id = m.ROWID
             left join handle h on h.ROWID = m.handle_id
             where cmj.chat_id = ?1 and m.ROWID < ?2 and m.associated_message_type = 0
             order by m.ROWID desc
             limit 8`,
          )
          .all(row.chatId, row.rowid)
          .reverse();
        const recentMessages = recentRows
          .map((r) => {
            const body = (r.text?.trim() || decodeAttributedBody(r.attributedBody)).trim();
            const who = r.isFromMe ? "Me" : contacts.enrich(r.handle || "Guest").displayName || "Guest";
            return body ? { sender: who, text: body } : null;
          })
          .filter((x): x is { sender: string; text: string } => Boolean(x));

        // Read inbound attachments on this message.
        const attRows = db
          .query<{ filename: string | null; mime: string | null; name: string | null }, [number]>(
            `select a.filename as filename, a.mime_type as mime, a.transfer_name as name
             from message_attachment_join maj
             join attachment a on a.ROWID = maj.attachment_id
             where maj.message_id = ?1`,
          )
          .all(row.rowid);
        const attachments: AttachmentPayload[] = [];
        for (const a of attRows.slice(0, 4)) {
          if (!a.filename) continue;
          const abs = expandTilde(a.filename);
          if (!existsSync(abs)) continue;
          const st = statSync(abs);
          if (!st.isFile() || st.size === 0 || st.size > MAX_ATTACHMENT_BYTES) continue;
          attachments.push({
            name: a.name || basename(abs),
            mimeType: a.mime || "application/octet-stream",
            dataBase64: readFileSync(abs).toString("base64"),
          });
        }

        const res = await ingestMessage(cfg, {
          externalChatId: row.chatGuid,
          chatTitle,
          isGroup,
          externalMessageId: row.guid,
          text,
          sender,
          participants,
          recentMessages,
          attachments,
        });
        if (res.triggered) {
          console.log(
            `[imessage] Triggered turn ${res.turnId} in "${chatTitle}" (${res.guestMode ? "guest-contained" : "workspace"})`,
          );
        }
      }
    } catch (err) {
      console.error(`[imessage] Loop error:`, err instanceof Error ? err.message : err);
      await new Promise((r) => setTimeout(r, 4_000));
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }

  db.close();
}
