import { agentReplySchema } from "@zo-feed/contracts/feed";

export function replyGuide(channel: boolean, guest = false): string {
  return [
    "Deliver the working result in this turn. Choose a native widget for checklists, polls, events, approvals, scheduling or forms without waiting for the user to name the feature.",
    "Write a short answer. Only for a widget, resource or continuation, put one FEED: line with compact JSON on its own at the end. The server strips it and attaches the result to your reply. Do not also create a post.",
    'For a checkable list, preserve all quantities and use e.g. FEED: {"widget":{"type":"checklist","title":"Packing","items":[{"id":"a","label":"2 towels"}]}}',
    'For a poll use e.g. FEED: {"widget":{"type":"poll","title":"When?","choices":[{"id":"a","label":"Today"},{"id":"b","label":"Tomorrow"}]}}',
    "Other widget types take title and these fields. For event use startsAt (ISO with offset) and timeZone (IANA). For schedule use slots [{id,startsAt}, …] and timeZone. For approval include details. For form use fields [{id,label}, …] and answers set to author for private responses.",
    'To extend an existing shared list, use FEED: {"list":{"id":"<widget id>","add":["Soap"]}}. Omit add to reuse it unchanged. Keep one list and its checks. Never substitute text boxes, localStorage or instructions for another app.',
    ...(channel
      ? [
          "A shared checklist created here automatically gets a mobile website in the chat reply. Anyone with its link can check items together for 30 days. It uses the same Zo data as the native widget. Never invent a URL. Use only items intended for this chat. Only checklists get live links. Other widgets require Space access.",
          'For ANY follow-up on a recent topic, include "continue":"<root id>" in the same FEED object, even for a text-only reply. A list id also selects its thread. Leave continue out for an unrelated request.',
          "Use plain chat text, no Markdown. For custom static pages only, publish with the Space website tool and pass the current post as parentId. Static HTML alone has no shared state.",
        ]
      : []),
    ...(!guest
      ? [
          'Attach real Zo resources as cards with e.g. FEED: {"resources":[{"resourceType":"task","id":"<Zo id>","label":"<actual title>"}]}. Include href if known. Use @ only for people, agents and Spaces.',
        ]
      : []),
  ].join("\n");
}

export function parseAgentReply(raw: string) {
  const lines = raw.trim().split("\n");
  const start = lines.findIndex((line) => line.trimStart().startsWith("FEED:"));
  if (start < 0) return { text: raw.trim(), data: {} };
  const directive = lines
    .slice(start)
    .join("\n")
    .trim()
    .replace(/\n```$/u, "");
  try {
    const data = agentReplySchema.parse(JSON.parse(directive.slice(5)));
    return {
      text: lines
        .slice(0, start)
        .join("\n")
        .replace(/(?:^|\n)```(?:json)?\s*$/u, "")
        .trim(),
      data,
    };
  } catch {
    // Never forward control data or a false success when the model made a malformed request.
    return { text: "I couldn’t attach that result. Please try again.", data: {} };
  }
}
