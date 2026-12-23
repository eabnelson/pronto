/**
 * macOS iMessage relay for Zo Feed Channels:
 * - Watches ~/Library/Messages/chat.db (read-only) for new messages, edits & attachments
 * - Decodes macOS attributedBody typedstream payloads when message.text is null
 * - Enriches senders & group participants from macOS Contacts
 * - Polls Zo Feed server outbox and sends text + image/file attachments via Messages.app AppleScript
 */
import { IdleChecks } from "../../idle";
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
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const COMPANION_LOOKBACK_MS = 30_000;
const COMPANION_WAIT_MS = 1_200;
const APPLE_EPOCH_MS = 978_307_200_000;

/** Strips macOS Messages attachment placeholder characters (`\uFFFC`) and trims. */
export function cleanMessageText(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/[\uFFFC\uFFFD]/gu, "").trim();
}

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
  return cleanMessageText(buf.subarray(start, start + len).toString("utf8"));
}

/** Infers a MIME type when `chat.db` leaves `attachment.mime_type` null (common for iMessage photos). */
export function inferAttachmentMime(
  mime: string | null | undefined,
  uti: string | null | undefined,
  filename: string | null | undefined,
): string {
  const direct = mime?.split(";")[0]?.trim().toLowerCase();
  if (direct && direct !== "application/octet-stream") return direct;
  const u = (uti ?? "").trim().toLowerCase();
  if (u === "public.jpeg") return "image/jpeg";
  if (u === "public.png") return "image/png";
  if (u === "public.heic" || u === "public.heif") return "image/heic";
  if (u === "com.compuserve.gif") return "image/gif";
  if (u === "org.webmproject.webp") return "image/webp";
  if (u === "public.mpeg-4") return "video/mp4";
  if (u === "com.apple.quicktime-movie") return "video/quicktime";
  if (u === "com.adobe.pdf") return "application/pdf";
  const ext = (filename ?? "").split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "mov":
      return "video/quicktime";
    case "webm":
      return "video/webm";
    case "pdf":
      return "application/pdf";
    case "txt":
      return "text/plain";
    case "md":
      return "text/markdown";
    default:
      return direct || "application/octet-stream";
  }
}

/** Converts macOS Apple CoreData message.date (ns or s since 2001-01-01) to Unix epoch milliseconds. */
export function appleDateToUnixMs(raw: number | null | undefined): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  // Modern macOS stores nanoseconds (~7e17); older macOS stored seconds (~7e8).
  const ms = raw > 1e14 ? Math.round(raw / 1_000_000) : raw > 1e11 ? Math.round(raw / 1_000) : Math.round(raw * 1_000);
  return APPLE_EPOCH_MS + ms;
}

async function readAttachmentPayload(row: {
  filename: string | null;
  mime: string | null;
  uti: string | null;
  name: string | null;
}): Promise<AttachmentPayload | null> {
  if (!row.filename) return null;
  const abs = expandTilde(row.filename);
  if (!existsSync(abs)) return null;
  const st = statSync(abs);
  if (!st.isFile() || st.size === 0 || st.size > MAX_ATTACHMENT_BYTES) return null;
  let name = row.name || basename(abs);
  let mimeType = inferAttachmentMime(row.mime, row.uti, name || abs);
  let bytes: Buffer = readFileSync(abs);

  // Convert HEIC/HEIF photos to JPEG via macOS `sips` so they render on WebGPU, Mac, iOS, and cloud agents.
  if (mimeType === "image/heic" || mimeType === "image/heif") {
    const tmpDir = await mkdtemp(join(tmpdir(), "pronto-heic-"));
    try {
      const outPath = join(tmpDir, "converted.jpg");
      await execFileAsync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "85", abs, "--out", outPath], {
        timeout: 15_000,
      });
      if (existsSync(outPath)) {
        const converted = readFileSync(outPath);
        if (converted.length > 0 && converted.length <= MAX_ATTACHMENT_BYTES) {
          bytes = converted;
          mimeType = "image/jpeg";
          name = name.replace(/\.(heic|heif)$/iu, ".jpg");
        }
      }
    } catch {
      // Keep original HEIC bytes if sips conversion fails.
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }

  return {
    name,
    mimeType,
    dataBase64: bytes.toString("base64"),
  };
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

export function matchesTagLocally(text: string, triggerTag: string, isGroup: boolean, dmWithoutTag: boolean): boolean {
  const clean = cleanMessageText(text);
  const word = triggerTag.replace(/^[#@!]+/u, "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  if (!word || !clean) return false;
  if (new RegExp(`(^|[\\s(])[@#!]${word}(?=$|[\\s:,.!?)-])`, "iu").test(clean)) return true;
  if (new RegExp(`^${word}[,:!]\\s+`, "iu").test(clean)) return true;
  if (new RegExp(`^${word}$`, "iu").test(clean)) return true;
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

type MessageRow = {
  rowid: number;
  guid: string;
  threadGuid: string | null;
  text: string | null;
  attributedBody: Uint8Array | null;
  msgDate: number | null;
  edited: string | null;
  isFromMe: number;
  senderHandle: string | null;
  chatId: number;
  chatGuid: string;
  chatName: string | null;
  chatIdentifier: string;
  lastAddressedHandle: string | null;
  accountLogin: string | null;
};

// Messages updates edits in place. Watch recent rows for twice the 15-minute
// editing window, using the indexed send date rather than scanning chat history.
const EDIT_LOOKBACK_MS = 30 * 60_000;

export function watchMessages(db: Database) {
  const info = db.query<{ name: string }, []>("select name from pragma_table_info('message')").all();
  const columns = new Set(info.map((column) => column.name));
  const hasEdits = columns.has("date_edited");
  const select = `select m.ROWID as rowid, m.guid,
      ${columns.has("thread_originator_guid") ? "m.thread_originator_guid" : "null"} as threadGuid,
      m.text, m.attributedBody, m.date as msgDate,
      ${hasEdits ? "cast(m.date_edited as text)" : "null"} as edited,
      m.is_from_me as isFromMe, h.id as senderHandle,
      c.ROWID as chatId, c.guid as chatGuid, c.display_name as chatName,
      c.chat_identifier as chatIdentifier, c.last_addressed_handle as lastAddressedHandle,
      c.account_login as accountLogin
    from message m
    join chat_message_join cmj on cmj.message_id = m.ROWID
    join chat c on c.ROWID = cmj.chat_id
    left join handle h on h.ROWID = m.handle_id
    where m.associated_message_type = 0
    ${columns.has("date_retracted") ? "and coalesce(m.date_retracted, 0) = 0" : ""}`;
  const incoming = db.query<MessageRow, [number]>(`${select} and m.ROWID > ?1 order by m.ROWID limit 30`);
  const byId = db.query<MessageRow, [number]>(`${select} and m.ROWID = ?1`);
  // Keep nanosecond revisions exact. Different messages can share an edit time,
  // and synced edits can arrive out of order.
  const recent = hasEdits
    ? db.query<{ rowid: number; edited: string | null }, [number]>(
        "select ROWID as rowid, cast(date_edited as text) as edited from message where date >= ?1 and associated_message_type = 0",
      )
    : null;
  const snapshot = () => recent?.all((Date.now() - EDIT_LOOKBACK_MS - APPLE_EPOCH_MS) * 1_000_000) ?? [];
  // Baseline existing edits at startup without replaying any old messages.
  let lastRowId = db.query<{ id: number | null }, []>("select max(ROWID) as id from message").get()?.id ?? 0;
  const seen = new Map(snapshot().map((row) => [row.rowid, row.edited]));
  const triggered = new Set<number>();

  return {
    get lastRowId() {
      return lastRowId;
    },
    read(): MessageRow[] {
      const rows: MessageRow[] = [];
      if (recent) {
        const current = snapshot();
        const active = new Set(current.map((row) => row.rowid));
        for (const id of seen.keys()) {
          if (!active.has(id)) {
            seen.delete(id);
            triggered.delete(id);
          }
        }
        for (const { rowid, edited } of current) {
          if (rowid > lastRowId || !edited || edited === "0") continue;
          if (seen.get(rowid) === edited || triggered.has(rowid)) continue;
          const row = byId.get(rowid);
          if (row) rows.push(row);
        }
      }
      return rows.concat(incoming.all(lastRowId));
    },
    advance(row: MessageRow) {
      lastRowId = Math.max(lastRowId, row.rowid);
      if (recent) seen.set(row.rowid, row.edited);
    },
    markTriggered(row: MessageRow) {
      if (recent) triggered.add(row.rowid);
    },
  };
}

export async function runIMessageRelay(cfg: ChannelConfig): Promise<void> {
  if (!existsSync(CHAT_DB_PATH)) {
    throw new Error(`iMessage database not found at ${CHAT_DB_PATH}. Grant Full Disk Access to your terminal or app.`);
  }
  const contacts = new MacContactsIndex();
  const db = new Database(CHAT_DB_PATH, { readonly: true });
  const messages = watchMessages(db);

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

  // Track attachment-only message ROWIDs already bundled into a triggered text message.
  const consumedAttachmentRowIds = new Set<number>();

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  let ownerHandles = detectOwnerHandles(db, contacts);
  const checks = new IdleChecks(cfg.endpoint);
  let channel: Awaited<ReturnType<typeof pollChannel>>["channel"] | undefined;
  let lastOwnerSyncAt = 0;

  console.log(
    `[imessage] Connected relay "${cfg.name}" (${cfg.id}) -> ${cfg.endpoint} (cursor ROWID ${messages.lastRowId}, ${ownerHandles.length} owner handle(s) detected)`,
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

  async function syncOutbox() {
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
      hourly: true,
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

    channel = polled.channel;
    checks.checked(polled.hourly, polled.outbox.length > 0);
  }

  while (!stopping) {
    try {
      let fresh = false;
      if (!channel || checks.due()) {
        await syncOutbox();
        fresh = true;
      }
      if (!channel) throw new Error("Missing channel settings");

      const rows = messages.read();

      const loadAttachmentsForRow = async (messageRowId: number): Promise<AttachmentPayload[]> => {
        const attRows = db
          .query<{ filename: string | null; mime: string | null; uti: string | null; name: string | null }, [number]>(
            `select a.filename as filename, a.mime_type as mime, a.uti as uti, a.transfer_name as name
             from message_attachment_join maj
             join attachment a on a.ROWID = maj.attachment_id
             where maj.message_id = ?1`,
          )
          .all(messageRowId);
        const out: AttachmentPayload[] = [];
        for (const a of attRows.slice(0, 6)) {
          const loaded = await readAttachmentPayload(a);
          if (loaded) out.push(loaded);
        }
        return out;
      };

      const findCompanionAttachments = async (
        baseRow: (typeof rows)[number],
        direction: "after" | "before",
      ): Promise<AttachmentPayload[]> => {
        const baseMs = appleDateToUnixMs(baseRow.msgDate);
        const query =
          direction === "after"
            ? `select m.ROWID as rowid, m.text as text, m.attributedBody as attributedBody, m.date as msgDate,
                      m.is_from_me as isFromMe, h.id as senderHandle
               from message m
               join chat_message_join cmj on cmj.message_id = m.ROWID
               left join handle h on h.ROWID = m.handle_id
               where cmj.chat_id = ?1 and m.ROWID > ?2 and m.associated_message_type = 0
               order by m.ROWID asc
               limit 6`
            : `select m.ROWID as rowid, m.text as text, m.attributedBody as attributedBody, m.date as msgDate,
                      m.is_from_me as isFromMe, h.id as senderHandle
               from message m
               join chat_message_join cmj on cmj.message_id = m.ROWID
               left join handle h on h.ROWID = m.handle_id
               where cmj.chat_id = ?1 and m.ROWID < ?2 and m.associated_message_type = 0
               order by m.ROWID desc
               limit 6`;
        const neighbors = db
          .query<
            {
              rowid: number;
              text: string | null;
              attributedBody: Uint8Array | null;
              msgDate: number | null;
              isFromMe: number;
              senderHandle: string | null;
            },
            [number, number]
          >(query)
          .all(baseRow.chatId, baseRow.rowid);
        const baseText = cleanMessageText(baseRow.text) || decodeAttributedBody(baseRow.attributedBody);
        const collected: AttachmentPayload[] = [];
        for (const nb of neighbors) {
          if (consumedAttachmentRowIds.has(nb.rowid)) continue;
          const nbText = cleanMessageText(nb.text) || decodeAttributedBody(nb.attributedBody);
          const sameSender =
            nb.isFromMe === baseRow.isFromMe &&
            (nb.isFromMe === 1 || (nb.senderHandle ?? "") === (baseRow.senderHandle ?? ""));
          if (!sameSender) {
            // In self-DMs ("Note to Self"), Messages.app interleaves an is_from_me=0 echo of the
            // exact same text/attachment between sent rows; skip echoes instead of stopping early.
            if (!nbText || (baseText && nbText === baseText)) continue;
            break;
          }
          if (nbText) break; // Stop at the next/previous text bubble from the same sender.
          const nbMs = appleDateToUnixMs(nb.msgDate);
          if (baseMs && nbMs && Math.abs(nbMs - baseMs) > COMPANION_LOOKBACK_MS) break;
          const nbAtts = await loadAttachmentsForRow(nb.rowid);
          if (nbAtts.length > 0) {
            consumedAttachmentRowIds.add(nb.rowid);
            collected.push(...nbAtts);
            if (collected.length >= 6) break;
          }
        }
        return collected.slice(0, 6);
      };

      for (const row of rows) {
        const text = cleanMessageText(row.text) || decodeAttributedBody(row.attributedBody);
        if (!text || seenRecently(`${row.chatGuid}\0${text}`)) {
          messages.advance(row);
          continue;
        }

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
        if (channel.paused || !matchesTagLocally(text, channel.triggerTag, isGroup, channel.dmWithoutTag)) {
          messages.advance(row);
          continue;
        }
        // Confirm cached triggers and pause state before sending any private content.
        if (!fresh) {
          try {
            await syncOutbox();
            fresh = true;
          } catch (err) {
            // The queue may be waking up. Retry this row without swallowing it as an echo.
            recentKeys.delete(`${row.chatGuid}\0${text}`);
            throw err;
          }
        }
        messages.advance(row);
        if (channel.paused || !matchesTagLocally(text, channel.triggerTag, isGroup, channel.dmWithoutTag)) {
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
            const body = cleanMessageText(r.text) || decodeAttributedBody(r.attributedBody);
            const who = r.isFromMe ? "Me" : contacts.enrich(r.handle || "Guest").displayName || "Guest";
            return body ? { sender: who, text: body } : null;
          })
          .filter((x): x is { sender: string; text: string } => Boolean(x));

        // Read inbound attachments on this message, plus any companion image/file bubble sent in
        // the same gesture (Messages.app frequently writes text + photo as two adjacent rows).
        let attachments = await loadAttachmentsForRow(row.rowid);
        if (attachments.length === 0) {
          attachments = await findCompanionAttachments(row, "after");
        }
        if (attachments.length === 0) {
          // Wait briefly in case Messages.app is still flushing the companion image row/file.
          await new Promise((r) => setTimeout(r, COMPANION_WAIT_MS));
          attachments = await loadAttachmentsForRow(row.rowid);
          if (attachments.length === 0) {
            attachments = await findCompanionAttachments(row, "after");
          }
        }
        if (attachments.length === 0) {
          // Also check an immediately preceding image-only bubble (e.g. photo sent, then "@tag add this").
          attachments = await findCompanionAttachments(row, "before");
        }
        if (consumedAttachmentRowIds.size > 200) consumedAttachmentRowIds.clear();

        const res = await ingestMessage(cfg, {
          externalChatId: row.chatGuid,
          chatTitle,
          isGroup,
          externalMessageId: row.guid,
          ...(row.threadGuid ? { replyToExternalId: row.threadGuid } : {}),
          text,
          sender,
          participants,
          recentMessages,
          attachments,
        });
        if (res.triggered) {
          messages.markTriggered(row);
          checks.wake();
          console.log(
            `[imessage] Triggered turn ${res.turnId} in "${chatTitle}" (${res.guestMode ? "guest-contained" : "workspace"}, ${attachments.length} attachment(s))`,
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
