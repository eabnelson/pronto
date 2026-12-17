import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

export type ChannelKind = "imessage" | "whatsapp" | "slack";

export type ChannelConfig = {
  id: string;
  kind: ChannelKind;
  name: string;
  endpoint: string;
  token: string;
  hostName: string;
  slackAppToken?: string | undefined;
  slackBotToken?: string | undefined;
};

export type ContactPayload = {
  handle: string;
  displayName?: string | null | undefined;
  firstName?: string | null | undefined;
  lastName?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  isOwner?: boolean | undefined;
};

export type AttachmentPayload = {
  name: string;
  mimeType: string;
  dataBase64?: string | undefined;
  url?: string | undefined;
};

export type OutboxItem = {
  id: string;
  channelId: string;
  chatId: string;
  externalChatId: string;
  replyToExternalId: string | null;
  text: string;
  attachments: AttachmentPayload[];
  createdAt: string;
};

export type PollResult = {
  hourly?: boolean;
  ok: boolean;
  workspaceId: string;
  workspaceName: string;
  channel: {
    id: string;
    kind: ChannelKind;
    name: string;
    triggerTag: string;
    dmWithoutTag: boolean;
    paused: boolean;
  };
  outbox: OutboxItem[];
};

export function configDir(): string {
  const dir = join(homedir(), ".config", "pronto-channels");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function configPath(id: string): string {
  return join(configDir(), `${id.replace(/[^A-Za-z0-9._-]/gu, "_")}.json`);
}

export function saveChannelConfig(cfg: ChannelConfig): string {
  const path = configPath(cfg.id);
  writeFileSync(path, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return path;
}

export function loadChannelConfig(idOrPath: string): ChannelConfig {
  const path = existsSync(idOrPath) ? idOrPath : configPath(idOrPath);
  return JSON.parse(readFileSync(path, "utf8")) as ChannelConfig;
}

export function listChannelConfigs(): ChannelConfig[] {
  const dir = configDir();
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), "utf8")) as ChannelConfig;
      } catch {
        return null;
      }
    })
    .filter((c): c is ChannelConfig => Boolean(c));
}

export async function pollChannel(
  endpoint: string,
  token: string,
  report: {
    hourly?: boolean;
    hostName?: string;
    whatsappQr?: string | null;
    teamName?: string | null;
    ownerHandles?: ContactPayload[] | undefined;
  } = {},
): Promise<PollResult> {
  const url = `${endpoint.replace(/\/+$/u, "")}/channels/poll`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ hostName: report.hostName ?? hostname(), ...report }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => null)) as PollResult | { ok: false; message?: string } | null;
  if (!res.ok || !body || !body.ok) {
    throw Object.assign(new Error((body as { message?: string } | null)?.message || `HTTP ${res.status}`), {
      status: res.status,
    });
  }
  return body;
}

export async function ingestMessage(
  cfg: ChannelConfig,
  payload: {
    externalChatId: string;
    chatTitle?: string | undefined;
    isGroup?: boolean | undefined;
    externalMessageId?: string | undefined;
    replyToExternalId?: string | undefined;
    text: string;
    sender: ContactPayload;
    participants?: ContactPayload[] | undefined;
    recentMessages?: Array<{ sender: string; text: string; at?: string | undefined }> | undefined;
    attachments?: AttachmentPayload[] | undefined;
    slackBotUserId?: string | null | undefined;
  },
): Promise<{ ok: boolean; triggered: boolean; chatId: string; spaceId: string; turnId: string | null; guestMode: boolean }> {
  const url = `${cfg.endpoint.replace(/\/+$/u, "")}/channels/ingest`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${cfg.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => null)) as {
    ok: boolean;
    triggered: boolean;
    chatId: string;
    spaceId: string;
    turnId: string | null;
    guestMode: boolean;
    message?: string;
  } | null;
  if (!res.ok || !body?.ok) {
    throw new Error(body?.message || `Ingest HTTP ${res.status}`);
  }
  return body;
}

export async function ackOutbox(
  cfg: ChannelConfig,
  results: Array<{ id: string; status: "sent" | "failed"; error?: string }>,
): Promise<void> {
  if (!results.length) return;
  const url = `${cfg.endpoint.replace(/\/+$/u, "")}/channels/ack`;
  await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${cfg.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ results }),
    signal: AbortSignal.timeout(15_000),
  });
}
