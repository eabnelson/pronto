import { replyGuide } from "./agent-reply";
/**
 * Channel primitives for iMessage, WhatsApp, and Slack bridging on Pronto server:
 * - Tag matching (`@pronto`, `#pronto`, `pronto:`, or DM without tag)
 * - Contact normalization & enrichment across platforms
 * - Guest containment prompt framing (single-Space boundary vs full Zo workspace context)
 * - Slack Events API signature verification & Web API replies/user lookup
 */

export type ChannelKind = "imessage" | "whatsapp" | "slack";

export type ChannelRow = {
  id: string;
  kind: ChannelKind;
  name: string;
  trigger_tag: string;
  agent_id: string;
  fallback_agent_id: string | null;
  dm_without_tag: boolean;
  paused: boolean;
  host_name: string | null;
  config: Record<string, unknown>;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
  hourly?: boolean;
};

export type ChannelContactRow = {
  id: string;
  channel_kind: ChannelKind;
  handle: string;
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  linked_person_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type ChannelChatRow = {
  id: string;
  channel_id: string;
  external_chat_id: string;
  title: string;
  is_group: boolean;
  space_id: string;
  has_guests: boolean;
  participants: string[];
  notify_enabled: boolean;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ChannelAttachment = {
  artifactId?: string | undefined;
  name: string;
  mimeType: string;
  dataBase64?: string | undefined;
  url?: string | undefined;
};

export type ChannelOutboxItem = {
  id: string;
  channelId: string;
  chatId: string;
  externalChatId: string;
  replyToExternalId: string | null;
  text: string;
  attachments: ChannelAttachment[];
  createdAt: string;
};

export type ChannelContactInput = {
  handle: string;
  displayName?: string | null | undefined;
  firstName?: string | null | undefined;
  lastName?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  linkedPersonId?: string | null | undefined;
  isOwner?: boolean | undefined;
};

export function isSyntheticOwnerHandle(raw: string | null | undefined): boolean {
  const lower = (raw ?? "").trim().toLowerCase();
  return lower === "me" || lower === "__owner__";
}

export type ChannelSummary = {
  id: string;
  kind: ChannelKind;
  name: string;
  triggerTag: string;
  agentId: string;
  agentName: string;
  fallbackAgentId: string | null;
  fallbackAgentName: string | null;
  dmWithoutTag: boolean;
  paused: boolean;
  hostName: string | null;
  connectedNow: boolean;
  status: "connected" | "offline" | "paused" | "setup";
  lastSeenAt: string | null;
  chatCount: number;
  teamName: string | null;
  whatsappQr: string | null;
  createdAt: string;
};

export type ChannelChatSummary = {
  id: string;
  channelId: string;
  channelKind: ChannelKind;
  externalChatId: string;
  title: string;
  isGroup: boolean;
  spaceId: string;
  spaceName: string;
  spaceHandle: string;
  hasGuests: boolean;
  notifyEnabled: boolean;
  participants: ChannelContactSummary[];
  lastMessageAt: string | null;
};

export type ChannelContactSummary = {
  id: string;
  channelKind: ChannelKind;
  handle: string;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
  linkedPersonId: string | null;
  linkedPersonName: string | null;
};

export type ChannelNotificationRow = {
  id: string;
  channel_id: string;
  chat_id: string | null;
  space_id: string | null;
  tag: string;
  title: string;
  schedule_label: string;
  description: string;
  enabled: boolean;
  source_kind: string | null;
  source_id: string | null;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ChannelNotificationSummary = {
  id: string;
  channelId: string;
  channelKind: ChannelKind;
  channelName: string;
  triggerTag: string;
  chatId: string | null;
  chatTitle: string | null;
  spaceId: string | null;
  spaceName: string | null;
  spaceHandle: string | null;
  tag: string;
  title: string;
  scheduleLabel: string;
  description: string;
  enabled: boolean;
  sourceKind: string | null;
  sourceId: string | null;
  lastSentAt: string | null;
};

export const VALID_CHANNEL_KINDS = new Set<ChannelKind>(["imessage", "whatsapp", "slack"]);

export const CHANNEL_ONLINE_MS = 45_000;

// An opted-in runner checks at the top of the hour. Allow a small cold-start grace period.
export const HOURLY_HEARTBEAT_MS = 62 * 60_000;
export function recentHeartbeat(at: string | null, hourly = false): boolean {
  return !!at && Date.now() - Date.parse(at) < (hourly ? HOURLY_HEARTBEAT_MS : CHANNEL_ONLINE_MS);
}

export function isChannelOnline(row: ChannelRow): boolean {
  if (row.paused) return false;
  if (row.kind === "slack") {
    const token = typeof row.config?.botToken === "string" ? row.config.botToken.trim() : "";
    return token.length > 0;
  }
  return recentHeartbeat(row.last_seen_at, row.hourly);
}

export function channelStatus(row: ChannelRow): ChannelSummary["status"] {
  if (row.paused) return "paused";
  if (isChannelOnline(row)) return "connected";
  if (row.kind === "slack") return "setup";
  return row.last_seen_at ? "offline" : "setup";
}

export function normalizeTriggerTag(raw: string | undefined): string {
  const cleaned = (raw ?? "@pronto")
    .trim()
    .replace(/^[#@!]+/u, "")
    .replace(/[^A-Za-z0-9_-]/gu, "")
    .toLowerCase()
    .slice(0, 32);
  return `@${cleaned || "pronto"}`;
}

export function normalizeContactHandle(kind: ChannelKind, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (kind === "imessage") {
    if (trimmed.includes("@")) return trimmed.toLowerCase();
    const digits = trimmed.replace(/[^0-9+]/gu, "");
    if (digits.startsWith("+")) return digits;
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
    return digits || trimmed.toLowerCase();
  }
  if (kind === "whatsapp") {
    const bare = trimmed.split("@")[0]?.replace(/:\d+$/u, "") ?? trimmed;
    const digits = bare.replace(/[^0-9]/gu, "");
    return digits ? `+${digits}` : trimmed.toLowerCase();
  }
  return trimmed;
}

export function pickDisplayName(input: ChannelContactInput, normalizedHandle: string): string {
  const direct = input.displayName?.trim();
  if (direct && direct !== normalizedHandle) return direct.slice(0, 120);
  const full = [input.firstName?.trim(), input.lastName?.trim()].filter(Boolean).join(" ").trim();
  if (full) return full.slice(0, 120);
  return (direct || normalizedHandle || "Guest").slice(0, 120);
}

/**
 * Checks whether a channel message invokes `triggerTag` (e.g. `@pronto`, `#pronto`, `pronto:`,
 * or a Slack `<@BOTID>` mention) or is a 1:1 DM with `dmWithoutTag`.
 */
export function matchChannelTrigger(
  text: string,
  triggerTag: string,
  isGroup: boolean,
  dmWithoutTag: boolean,
  slackBotUserId?: string | null,
): { matched: boolean; cleanedText: string } {
  const trimmed = text.replace(/[\uFFFC\uFFFD]/gu, "").trim();
  if (!trimmed) return { matched: false, cleanedText: "" };
  const word = triggerTag.replace(/^[#@!]+/u, "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const patterns: RegExp[] = [
    new RegExp(`(^|[\\s(])[@#!]${word}(?=$|[\\s:,.!?)-])`, "iu"),
    new RegExp(`^${word}[,:!]\\s+`, "iu"),
    new RegExp(`^${word}$`, "iu"),
  ];
  if (slackBotUserId) {
    const escapedBot = slackBotUserId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    patterns.push(new RegExp(`<@${escapedBot}>`, "u"));
  }
  for (const re of patterns) {
    if (re.test(trimmed)) {
      const cleaned = trimmed
        .replace(new RegExp(`(^|[\\s(])[@#!]${word}(?=$|[\\s:,.!?)-])`, "giu"), "$1")
        .replace(new RegExp(`^${word}[,:!]\\s+`, "iu"), "")
        .replace(slackBotUserId ? new RegExp(`<@${slackBotUserId}>`, "gu") : /(?!)/u, "")
        .replace(/\s+/gu, " ")
        .trim();
      return { matched: true, cleanedText: cleaned || trimmed };
    }
  }
  if (!isGroup && dmWithoutTag) {
    return { matched: true, cleanedText: trimmed };
  }
  return { matched: false, cleanedText: trimmed };
}

export function buildChannelPrompt(input: {
  channelKind: ChannelKind;
  channelName: string;
  chatTitle: string;
  isGroup: boolean;
  spaceId: string;
  spaceName: string;
  guestMode: boolean;
  senderName: string;
  senderIsGuest: boolean;
  participantNames: string[];
  messageText: string;
  recentMessages: Array<{ sender: string; text: string; at?: string | undefined }>;
  currentPostId: string;
  recentSpacePosts: Array<{
    author: string;
    text: string;
    createdAt: string;
    root: string;
    list?: { id: string; title: string; items: string[] } | null;
  }>;
  spaceResources: Array<{ label: string; href: string | null; type: string; description: string | null }>;
  attachmentNames: string[];
  attachments?: Array<{ artifactId?: string | undefined; name: string; mimeType: string }> | undefined;
  delivery?: "zo" | "pull" | undefined;
  selfFunctionId?: string | null | undefined;
  availableSpaces?: Array<{ id: string; name: string; handle: string }> | undefined;
}): string {
  const channelLabel =
    input.channelKind === "imessage" ? "iMessage" : input.channelKind === "whatsapp" ? "WhatsApp" : "Slack";
  const lines: string[] = [];

  if (input.guestMode) {
    lines.push(
      `[CHANNEL GUEST CONTAINED MODE — ${channelLabel}]`,
      `You are answering a ${input.isGroup ? "group chat" : "chat"} ("${input.chatTitle}") on ${channelLabel} that includes external guests who are NOT members of the owner's Zo Cloud.`,
      `HARD BOUNDARY: You are strictly contained to the Space "${input.spaceName}" (${input.spaceId}).`,
      `- NEVER mention, query, or disclose private notes, files, databases, people, or Spaces from the rest of the owner's Zo Cloud.`,
      `- You MAY freely use everything inside this Space (its pinned websites/resources, saved recaps, chat history, and any attachments from this chat).`,
      `- You CAN edit/transform images attached in this chat (save output files to your out/ directory so they get sent right back into ${channelLabel}), answer general questions, or build & publish mini websites for this Space using ${input.delivery === "zo" ? "cloud.space.site.publish" : "pronto_space_site_publish"}.`,
      `- Keep your chat reply natural, concise, and ready to send directly in ${channelLabel}.`,
    );
  } else {
    lines.push(
      `[CHANNEL WORKSPACE MODE — ${channelLabel}]`,
      `You are answering a verified Cloud member (${input.senderName}) from ${channelLabel} chat "${input.chatTitle}" mapped to Space "${input.spaceName}" (${input.spaceId}).`,
      `You have full Zo Cloud context and tools. Keep your reply concise and ready to send directly in ${channelLabel}.`,
    );
    if (input.delivery === "zo") {
      const fn = input.selfFunctionId ? `function_id ${input.selfFunctionId}, ` : "";
      lines.push(
        `- To read or post to Pronto Spaces, invoke the Zo Function "Pronto server" (${fn}contract version 1) with {"action": "<name>", "input": {...}}:`,
        `  - {"action": "cloud.post.create", "input": {"text": "...", "destinationId": "<space id>", "artifactIds": ["<artifactId>"]}} posts text and/or attachments to any Space.`,
        `  - {"action": "cloud.artifact.read", "input": {"artifactId": "<artifactId>", "address": true}} returns a temporary URL to view/download an attached file.`,
        `  - {"action": "cloud.state.read", "input": {"scopeId": "<space id>", "limit": 20}} reads recent Posts in a Space.`,
      );
    } else if (input.delivery === "pull") {
      lines.push(
        `- To post text or attached images/files into any Space, call \`pronto_post_create\` with \`destinationId\`, \`text\`, and \`artifactIds\` (from the attachments listed below) or \`attachments\`.`,
      );
    }
    if (input.availableSpaces?.length) {
      lines.push(``, `Spaces you can post to:`);
      for (const sp of input.availableSpaces.slice(0, 30)) {
        lines.push(`- ${sp.name} (@${sp.handle}, id: ${sp.id})`);
      }
    }
  }

  lines.push(
    ``,
    `Participants: ${input.participantNames.length ? input.participantNames.join(", ") : input.senderName}`,
    `Triggered by: ${input.senderName}${input.senderIsGuest ? " (guest)" : " (Cloud member)"}`,
  );

  if (input.spaceResources.length) {
    lines.push(``, `Resources & websites in Space "${input.spaceName}":`);
    for (const res of input.spaceResources.slice(0, 12)) {
      lines.push(
        `- ${res.label} (${res.type})${res.href ? `: ${res.href}` : ""}${res.description ? ` — ${res.description}` : ""}`,
      );
    }
  }

  if (input.recentSpacePosts.length) {
    lines.push(``, `Recent history & recaps saved in Space "${input.spaceName}":`);
    const listed = new Set<string>();
    for (const post of input.recentSpacePosts) {
      lines.push(`- [${post.author}] root ${post.root}: ${post.text.slice(0, 400)}`);
      if (post.list && !listed.has(post.list.id)) {
        listed.add(post.list.id);
        lines.push(
          `Active shared list (widget id ${post.list.id}): ${JSON.stringify(post.list.title)} ${JSON.stringify(post.list.items).slice(0, 2000)}`,
        );
      }
    }
  }

  if (input.recentMessages.length) {
    lines.push(``, `Recent ${channelLabel} messages before this tag:`);
    for (const msg of input.recentMessages.slice(-10)) {
      lines.push(`- ${msg.sender}: ${msg.text.slice(0, 400)}`);
    }
  }

  const detailedAttachments: Array<{ name: string; mimeType: string; artifactId?: string | undefined }> = input
    .attachments?.length
    ? input.attachments
    : input.attachmentNames.map((name) => ({ name, mimeType: "application/octet-stream" }));
  if (detailedAttachments.length) {
    lines.push(``, `Attachments in this message:`);
    for (const att of detailedAttachments) {
      lines.push(`- ${att.name} (${att.mimeType}${att.artifactId ? `, artifactId: ${att.artifactId}` : ""})`);
    }
    if (detailedAttachments.some((a) => a.artifactId)) {
      lines.push(
        `To add any of these attachments to a Space (including another Space like Design), pass their \`artifactId\` in \`artifactIds\` when calling \`pronto_post_create\` or \`cloud.post.create\`.`,
      );
    }
  }

  lines.push(
    ``,
    replyGuide(true, input.guestMode),
    `Current post id: ${input.currentPostId}. For a public static page use ${input.delivery === "zo" ? "Zo Function cloud.space.site.publish" : "pronto_space_site_publish"} with this parentId, spaceId ${input.spaceId}, title and html. Return the actual URL and keep private data out of public pages.`,
    `Current message from ${input.senderName}:`,
    input.messageText,
    ``,
    `Optional: If something important was decided, saved, or built in this turn, add a final line starting with "RECAP: " followed by a brief 1-sentence recap; it will be stripped from the ${channelLabel} reply and saved cleanly in Space "${input.spaceName}" for future context.`,
  );

  // The relay may send earlier outgoing messages back as chat history. The
  // model only needs the widget id and should never copy the access link.
  return lines.join("\n").replace(/\/live-list#[0-9a-f-]{36}/giu, "/live-list");
}

/** Splits an agent's final output into the clean chat reply and an optional brief `RECAP:` line. */
export function extractChannelRecap(raw: string): { replyText: string; recap: string | null } {
  const lines = raw.trim().split("\n");
  let recap: string | null = null;
  const kept: string[] = [];
  for (const line of lines) {
    const match = line.match(/^\s*RECAP:\s*(.+)$/u);
    if (match && match[1]?.trim()) {
      recap = match[1].trim().slice(0, 600);
    } else {
      kept.push(line);
    }
  }
  return { replyText: kept.join("\n").trim(), recap };
}

/** Verifies Slack `x-slack-signature` (v0=HMAC-SHA256) using Web Crypto. */
export async function verifySlackSignature(
  signingSecret: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  rawBody: string,
): Promise<boolean> {
  if (!signingSecret || !timestampHeader || !signatureHeader) return false;
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`v0:${timestampHeader}:${rawBody}`));
  const expected = `v0=${[...new Uint8Array(sigBuf)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  if (expected.length !== signatureHeader.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signatureHeader.charCodeAt(i);
  return diff === 0;
}

/** Fetches rich Slack user details (display name, real name, email, avatar) when available. */
export async function fetchSlackUserContact(
  botToken: string,
  userId: string,
): Promise<ChannelContactInput> {
  try {
    const res = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(userId)}`, {
      headers: { authorization: `Bearer ${botToken}` },
      signal: AbortSignal.timeout(5_000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      user?: {
        real_name?: string;
        name?: string;
        profile?: {
          display_name?: string;
          real_name?: string;
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string;
          image_192?: string;
          image_72?: string;
        };
      };
    } | null;
    if (data?.ok && data.user) {
      const p = data.user.profile ?? {};
      return {
        handle: userId,
        displayName: p.real_name || p.display_name || data.user.real_name || data.user.name || userId,
        firstName: p.first_name ?? null,
        lastName: p.last_name ?? null,
        email: p.email ?? null,
        phone: p.phone ?? null,
        avatarUrl: p.image_192 || p.image_72 || null,
      };
    }
  } catch {
    // Fall back to user ID if Slack API is temporarily unreachable.
  }
  return { handle: userId, displayName: userId };
}

/** Posts a reply (and optional attachments) back to a Slack channel/thread via Web API. */
export async function sendSlackReply(
  botToken: string,
  channelId: string,
  text: string,
  threadTs: string | null,
  attachments: ChannelAttachment[] = [],
): Promise<{ ok: boolean; error?: string }> {
  if (text.trim()) {
    const res = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        authorization: `Bearer ${botToken}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        channel: channelId,
        text,
        ...(threadTs ? { thread_ts: threadTs } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `HTTP ${res.status}` };
    }
  }
  for (const att of attachments) {
    if (!att.dataBase64) continue;
    try {
      const bytes = Buffer.from(att.dataBase64, "base64");
      const getUrlRes = await fetch(
        `https://slack.com/api/files.getUploadURLExternal?filename=${encodeURIComponent(att.name)}&length=${bytes.length}`,
        { headers: { authorization: `Bearer ${botToken}` }, signal: AbortSignal.timeout(10_000) },
      );
      const upInfo = (await getUrlRes.json().catch(() => null)) as {
        ok?: boolean;
        upload_url?: string;
        file_id?: string;
      } | null;
      if (!upInfo?.ok || !upInfo.upload_url || !upInfo.file_id) continue;
      await fetch(upInfo.upload_url, {
        method: "POST",
        headers: { "content-type": att.mimeType || "application/octet-stream" },
        body: bytes,
        signal: AbortSignal.timeout(20_000),
      });
      await fetch("https://slack.com/api/files.completeUploadExternal", {
        method: "POST",
        headers: {
          authorization: `Bearer ${botToken}`,
          "content-type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({
          files: [{ id: upInfo.file_id, title: att.name }],
          channel_id: channelId,
          ...(threadTs ? { thread_ts: threadTs } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Best-effort file upload; text reply already succeeded.
    }
  }
  return { ok: true };
}
