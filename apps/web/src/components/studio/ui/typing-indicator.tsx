import type { CloudChat, CloudChatHistory } from "@zo-feed/contracts";

import s from "./typing-indicator.module.css";

/**
 * Who is typing in the open chat, by name. The reader is never in the list,
 * and a direct chat has one other member, who goes by the chat's name.
 */
export function typingNames(transcript: Pick<CloudChatHistory, "typing"> | null, chat: CloudChat | null): string[] {
  return chat && transcript?.typing?.length ? [chat.name] : [];
}

/** What a screen reader hears: "Dot is typing", "Alex and Sam are typing". */
export function typingLabel(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are typing`;
}

/**
 * Someone in the chat is typing: three dots where their next line will
 * appear, and no text. In a chat with an Agent this is all that shows of its
 * work (ADR 0085): it holds the lease on the reader's message.
 */
export function TypingIndicator({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <div className={s.typing} role="status" aria-label={typingLabel(names)} data-typing>
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
    </div>
  );
}
