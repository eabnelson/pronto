/**
 * Optional Slack Socket Mode relay for environments that prefer an outbound WebSocket
 * over configuring the cloud Slack Events API webhook on Zo Feed server.
 */
import { IdleChecks } from "../../idle";
import { ackOutbox, ingestMessage, pollChannel, type ChannelConfig, type ContactPayload } from "./client";

async function slackApi<T>(token: string, method: string, body?: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  });
  return (await res.json()) as T;
}

export async function runSlackSocketRelay(cfg: ChannelConfig): Promise<void> {
  const appToken = cfg.slackAppToken || process.env.SLACK_APP_TOKEN || "";
  const botToken = cfg.slackBotToken || process.env.SLACK_BOT_TOKEN || "";
  if (!appToken || !botToken) {
    throw new Error(
      "Slack Socket Mode needs --slack-app-token (xapp-...) and --slack-bot-token (xoxb-...). Or configure Slack Events URL directly in Pronto without a local daemon.",
    );
  }
  const authInfo = await slackApi<{ ok: boolean; user_id?: string; team?: string }>(botToken, "auth.test");
  const open = await slackApi<{ ok: boolean; url?: string; error?: string }>(appToken, "apps.connections.open");
  if (!open.ok || !open.url) throw new Error(`Slack Socket Mode failed: ${open.error || "no url"}`);

  console.log(`[slack] Connected Socket Mode for team "${authInfo.team ?? "Slack"}" -> ${cfg.endpoint}`);
  const checks = new IdleChecks(cfg.endpoint);
  const ws = new WebSocket(open.url);

  ws.addEventListener("message", (event) => {
    void (async () => {
      const frame = JSON.parse(String(event.data)) as {
        envelope_id?: string;
        type?: string;
        payload?: {
          event?: {
            type?: string;
            subtype?: string;
            bot_id?: string;
            user?: string;
            channel?: string;
            channel_type?: string;
            text?: string;
            ts?: string;
            thread_ts?: string;
          };
        };
      };
      if (frame.envelope_id) ws.send(JSON.stringify({ envelope_id: frame.envelope_id }));
      const ev = frame.payload?.event;
      if (!ev || ev.bot_id || ev.subtype || !ev.user || !ev.channel || !ev.text) return;
      if (ev.type !== "message" && ev.type !== "app_mention") return;

      const userRes = await slackApi<{
        ok?: boolean;
        user?: {
          real_name?: string;
          name?: string;
          profile?: {
            display_name?: string;
            first_name?: string;
            last_name?: string;
            email?: string;
            phone?: string;
            image_192?: string;
          };
        };
      }>(botToken, "users.info", { user: ev.user }).catch(() => null);
      const p = userRes?.user?.profile ?? {};
      const sender: ContactPayload = {
        handle: ev.user,
        displayName: userRes?.user?.real_name || p.display_name || userRes?.user?.name || ev.user,
        firstName: p.first_name ?? null,
        lastName: p.last_name ?? null,
        email: p.email ?? null,
        phone: p.phone ?? null,
        avatarUrl: p.image_192 ?? null,
      };
      const result = await ingestMessage(cfg, {
        externalChatId: ev.channel,
        chatTitle: ev.channel_type === "im" ? sender.displayName || ev.user : `Slack #${ev.channel}`,
        isGroup: ev.channel_type !== "im",
        externalMessageId: ev.ts,
        replyToExternalId: ev.thread_ts ?? ev.ts,
        text: ev.text,
        sender,
        slackBotUserId: authInfo.user_id ?? null,
      });
      if (result.triggered) checks.wake();
    })().catch((err) => console.error("[slack] Event error:", err));
  });

  let stopping = false;
  const stop = () => {
    stopping = true;
    ws.close();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopping) {
    try {
      if (!checks.due()) {
        await new Promise((r) => setTimeout(r, 2_500));
        continue;
      }
      const polled = await pollChannel(cfg.endpoint, cfg.token, {
        hourly: true,
        hostName: cfg.hostName,
        teamName: authInfo.team ?? null,
      });
      if (polled.outbox.length > 0) {
        const results: Array<{ id: string; status: "sent" | "failed"; error?: string }> = [];
        for (const item of polled.outbox) {
          const sent = await slackApi<{ ok?: boolean; error?: string }>(botToken, "chat.postMessage", {
            channel: item.externalChatId,
            text: item.text,
            ...(item.replyToExternalId ? { thread_ts: item.replyToExternalId } : {}),
          });
          results.push({ id: item.id, status: sent.ok ? "sent" : "failed", ...(sent.error ? { error: sent.error } : {}) });
        }
        await ackOutbox(cfg, results);
      }
      checks.checked(polled.hourly, polled.outbox.length > 0);
    } catch (err) {
      console.error("[slack] Poll error:", err instanceof Error ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, 2_500));
  }
}
