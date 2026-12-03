"use client";
import { TextLinkPreviews } from "./link-preview";
import { Markdown } from "./markdown";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  cloudAgentStatusLabel,
  MESSAGE_REACTIONS,
  MORE_MESSAGE_REACTIONS,
  type CloudActor,
  type CloudAttachment,
  type CloudChat,
  type CloudChatHistory,
  type CloudChatMessage,
  type CloudMessagePart,
  type CloudMessageQuote,
  type CloudMessageReaction,
  type CloudResolvedReference,
} from "@zo-feed/contracts";
import { Icon } from "../icons";
import { Avatar, Button, IconButton, SearchField } from "./primitives";
import { Dialog } from "./dialog";
import { IdentityBadge } from "./identity-badge";
import { AttachmentGallery } from "./attachments";
import { Menu } from "./menu";
import { age } from "./format";
import { useMentions, type MentionOption } from "./mentions";
import s from "./messaging.module.css";
import { pickerEntries, ReferenceBadge } from "./add-picker";
import { pastedImages } from "./composer-input";
import { QuotedPost } from "./post-card";
import { TypingIndicator, typingNames } from "./typing-indicator";

type Props = {
  /** One chat per Contact (ADR 0029); null while loading. */
  chats: CloudChat[] | null;
  /** The chat open, or about to open. */
  chatId: string | null;
  /** The open chat's messages, once read. `threadId` is the conversation with an Agent being written to. */
  transcript: (CloudChatHistory & { threadId?: string | null }) | null;
  onEarlier?: () => void;
  /**
   * The Message to bring into view: the one entry point for "open this Chat
   * at that Message", whoever asks (a search result, a quote's original). It
   * scrolls there once the Message is on the page, loading earlier pages
   * through `onFindMessage` when it isn't, then reports through
   * `onMessageShown` so the caller can clear the request.
   */
  showMessageId?: string | null;
  /** Loads earlier pages through the one that holds this Message. */
  onFindMessage?: ((messageId: string) => Promise<void>) | undefined;
  /** Whether the Message was found and scrolled to. */
  onMessageShown?: ((found: boolean) => void) | undefined;
  /** Asks the caller to set `showMessageId`: choosing a quote shows its original this way. */
  onShowMessage?: ((messageId: string) => void) | undefined;
  loading: boolean;
  /** How a chat's Contact looks: the Studio's own agents show where they run. */
  actorFor?: (chat: CloudChat) => CloudActor | undefined;
  message: string;
  busy: boolean;
  canSend: boolean;
  attachments: ReactNode;
  onSelect: (chatId: string) => void;
  /** Contacts a new chat can start with: agents, and people with an account (ADR 0029). */
  contacts?: () => Promise<ChatContact[]>;
  onMessage: (text: string) => void;
  onSend: () => void;
  /** People and Spaces offered while typing @; choosing one adds it as context. */
  mentions?: (query: string) => Promise<(MentionOption & { choose: () => void })[]>;
  onAttach: (files: FileList | readonly File[] | null) => void;
  /** Opens the Add to message picker on People or on Artifacts. */
  onContext: (tab: "people" | "artifacts") => void;
  onProfile: (chat: CloudChat) => void;
  onArtifact: (artifact: CloudAttachment) => void;
  onOpenReference?: (reference: CloudResolvedReference) => void;
  onClearMessage?: (() => void) | undefined;
  /** The message the next send quotes, and how Reply chooses or clears it. */
  replyTo?: CloudChatMessage | null;
  onReply?: ((message: CloudChatMessage | null) => void) | undefined;
  /** Saves new words for a message the reader sent. It rejects when the edit is refused. */
  onEdit?: ((message: CloudChatMessage, text: string) => Promise<void>) | undefined;
  /** Takes back a message the reader sent. */
  onUnsend?: ((message: CloudChatMessage) => void) | undefined;
  /** Sets the reader's reaction to a message, or takes it back. */
  onReact?: ((message: CloudChatMessage, emoji: string, active: boolean) => void) | undefined;
};

/** Bringing a Message into view: loading the earlier pages that hold it, then having looked through them. */
type MessageSeek = { messageId: string; phase: "seeking" | "sought" } | null;

/** A Contact a new chat can start with. */
export type ChatContact = { chatId: string; name: string; avatarUrl: string | null; detail: string };

/** A chat's Contact as an avatar can show it. */
export function chatActor(chat: CloudChat): CloudActor {
  return {
    id: chat.agentId ?? chat.id,
    kind: chat.kind,
    name: chat.name,
    handle: "",
    bio: "",
    visibility: "private",
    spaceId: null,
    ownerId: "",
    avatarUrl: chat.avatarUrl,
    contactId: chat.contactId,
  };
}

/** Messages: chats by Contact; transport and permission-checked actions stay with the caller. */
export function Messaging(props: Props) {
  const [search, setSearch] = useState("");
  const [chatOpen, setChatOpen] = useState(!!props.chatId);
  const [starting, setStarting] = useState(false);
  const [messageMenu, setMessageMenu] = useState<MessageMenuState | null>(null);
  /** The message being edited in place, with the words as typed so far. */
  const [editing, setEditing] = useState<{ id: string; text: string; saving: boolean } | null>(null);
  /** The reaction whose list of people is open. */
  const [reacted, setReacted] = useState<ReactedState | null>(null);
  const media = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mentions = useMentions({
    field: input,
    text: props.message,
    onText: props.onMessage,
    search: props.mentions,
    onChoose: (option) => option.choose(),
    label: "People and Spaces to tag",
  });
  const timeline = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const messages = props.transcript?.messages ?? [];
  const lastShown = useRef(props.chatId);
  const lastMessage = messages.at(-1);
  const current = props.transcript?.chat ?? props.chats?.find((chat) => chat.id === props.chatId) ?? null;
  const chats = (props.chats ?? []).filter((chat) => chat.name.toLowerCase().includes(search.toLowerCase().trim()));
  const actorFor = (chat: CloudChat) => props.actorFor?.(chat) ?? chatActor(chat);
  const actor = current ? actorFor(current) : null;
  const openMessageMenu = (
    message: CloudChatMessage,
    row: HTMLElement,
    text: Element | null,
    x: number,
    y: number,
    more = false,
  ) => {
    // An unsent message has nothing to act on.
    if (message.unsent) return;
    const bubble = text instanceof HTMLElement ? text : row.querySelector<HTMLElement>("[data-bubble]");
    setReacted(null);
    setMessageMenu({
      chatId: props.chatId,
      message,
      target: bubble ?? row,
      text: bubble,
      x,
      y,
      more,
      onClose: () => setMessageMenu(null),
    });
  };
  /**
   * A reply quotes a message of the conversation being written to. A chat
   * with an Agent can show earlier conversations, whose messages can't be
   * quoted, so Reply isn't offered on them.
   */
  const threadId = props.transcript?.threadId ?? null;
  const canReply = (message: CloudChatMessage) =>
    !message.unsent && (!message.threadId || !threadId || message.threadId === threadId);
  const saveEdit = async () => {
    const draft = editing;
    const message = draft && messages.find((item) => item.id === draft.id);
    if (!draft || !message || draft.saving || !props.onEdit) return;
    const text = draft.text.trim();
    // Nothing to save: the same words, or none where the message has nothing else.
    if (text === message.text.trim() || (!text && !message.artifacts.length && !message.references?.length))
      return setEditing(null);
    setEditing({ ...draft, saving: true });
    try {
      await props.onEdit(message, text);
      setEditing(null);
    } catch {
      // The caller said why. The words stay for another try.
      setEditing((current) => (current?.id === draft.id ? { ...current, saving: false } : current));
    }
  };
  /** A direct chat's other member goes by the chat's name. */
  const author = (mine: boolean) => (mine ? "You" : (current?.name ?? "Them"));
  const agentStatus = actor?.kind === "agent" && actor.connected !== false ? cloudAgentStatusLabel(actor).label : null;
  const typing = typingNames(props.transcript, current);

  useLayoutEffect(() => {
    if (input.current) {
      input.current.style.height = "auto";
      input.current.style.height = `${Math.min(input.current.scrollHeight, 144)}px`;
    }
  }, [props.message]);
  useLayoutEffect(() => {
    const changed = lastShown.current !== props.chatId;
    if (changed) follow.current = true;
    lastShown.current = props.chatId;
    if (timeline.current && (follow.current || lastMessage?.mine)) {
      timeline.current.scrollTop = timeline.current.scrollHeight;
    }
  }, [props.chatId, lastMessage?.id, lastMessage?.mine, chatOpen, props.loading, typing.length]);
  const seek = useRef<MessageSeek>(null);
  /** Counts finished page loads, so the search below looks again when one ends without changing the Chat. */
  const [sought, setSought] = useState(0);
  const shown = useRef<string | null>(null);
  const mark = useRef<{ row: HTMLElement; timer: ReturnType<typeof setTimeout> } | null>(null);
  const { showMessageId, onFindMessage, onMessageShown, loading, transcript } = props;
  useLayoutEffect(() => {
    if (!showMessageId) shown.current = null;
    // One request is answered once, however often the Chat is read again meanwhile.
    if (!showMessageId || shown.current === showMessageId || loading || !transcript) return;
    const finish = (found: boolean) => {
      shown.current = showMessageId;
      seek.current = null;
      onMessageShown?.(found);
    };
    const row = [...(timeline.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])].find(
      (item) => item.dataset.messageId === showMessageId,
    );
    if (row) {
      // Stay here instead of following new Messages to the bottom.
      follow.current = false;
      row.scrollIntoView({ block: "center" });
      // Marked on the row itself for a moment; nothing else about the Chat renders again for it.
      if (mark.current) {
        clearTimeout(mark.current.timer);
        delete mark.current.row.dataset.highlighted;
      }
      row.dataset.highlighted = "true";
      mark.current = { row, timer: setTimeout(() => delete row.dataset.highlighted, 2400) };
      finish(true);
    } else if (seek.current?.messageId !== showMessageId) {
      if (!transcript.previousCursor || !onFindMessage) return finish(false);
      seek.current = { messageId: showMessageId, phase: "seeking" };
      void onFindMessage(showMessageId)
        .catch(() => {})
        .then(() => {
          if (seek.current?.messageId === showMessageId) seek.current = { messageId: showMessageId, phase: "sought" };
          setSought((count) => count + 1);
        });
    } else if (seek.current.phase === "sought") {
      // Every earlier page is loaded and it isn't there: unsent, or not in this Chat.
      finish(false);
    }
  }, [showMessageId, loading, transcript, sought, onFindMessage, onMessageShown]);
  useEffect(() => () => clearTimeout(mark.current?.timer), []);

  const select = (id: string) => {
    setMessageMenu(null);
    setReacted(null);
    setEditing(null);
    props.onSelect(id);
    setChatOpen(true);
    follow.current = true;
  };
  return (
    <div className={s.messaging} data-chat-open={chatOpen}>
      <aside className={s.conversations} aria-label="Chats">
        <header className={s.listHeader}>
          <h1>Messages</h1>
          {props.contacts && (
            <IconButton
              icon="compose"
              label="New message"
              size={21}
              disabled={props.busy}
              onClick={() => setStarting(true)}
            />
          )}
        </header>
        {starting && props.contacts && (
          <NewChatDialog
            load={props.contacts}
            onClose={() => setStarting(false)}
            onChoose={(chatId) => {
              setStarting(false);
              select(chatId);
            }}
          />
        )}
        <div className={s.search}>
          <SearchField
            label="Search chats"
            placeholder="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className={s.list}>
          {chats.map((chat) => (
            <button
              key={chat.id}
              className={s.conversation}
              aria-current={chat.id === props.chatId ? "true" : undefined}
              disabled={props.busy}
              onClick={() => select(chat.id)}
            >
              <Avatar actor={actorFor(chat)} size={52} />
              <span>
                <strong>{chat.name}</strong>
                <small>{chatSummary(chat)}</small>
              </span>
              {chat.unread > 0 && (
                <span className={s.unread} aria-label={`${chat.unread} unread`}>
                  {chat.unread}
                </span>
              )}
            </button>
          ))}
          {props.chats !== null && !chats.length && (
            <p className={s.listEmpty}>{search ? "No chats found." : "Your chats will appear here."}</p>
          )}
        </div>
      </aside>
      <section className={s.chat} aria-label={current ? `Chat with ${current.name}` : "Chat"}>
        <header className={s.chatHeader}>
          <button
            type="button"
            aria-label="Back to chats"
            className={s.back}
            onClick={() => {
              setMessageMenu(null);
              setChatOpen(false);
            }}
          >
            <Icon name="back" size={24} />
          </button>
          {current && actor && (
            <>
              <button
                className={s.identity}
                onClick={() => props.onProfile(current)}
                aria-label={`View ${current.name}`}
              >
                <Avatar actor={actor} size={40} />
                <span>
                  <strong>{current.name}</strong>
                  {current.kind === "agent" && <small>{agentStatus ?? chatSubtitle(current)}</small>}
                </span>
              </button>
              <Menu
                label="Chat options"
                className={s.chatOptions}
                items={[
                  {
                    label: "View profile",
                    icon: "profile",
                    onSelect: () => props.onProfile(current),
                  },
                  ...(current.canSend && props.onClearMessage
                    ? [
                        {
                          label: "Clear unsent message",
                          icon: "delete" as const,
                          separator: true,
                          destructive: true,
                          disabled: props.busy,
                          onSelect: props.onClearMessage,
                        },
                      ]
                    : []),
                ]}
              />
            </>
          )}
        </header>
        <div className={s.panel}>
          <div
            ref={timeline}
            className={s.timeline}
            role="region"
            aria-label="Messages"
            tabIndex={0}
            aria-busy={props.loading}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
          >
            {props.transcript?.previousCursor && props.onEarlier && (
              <Button onClick={props.onEarlier}>Load earlier messages</Button>
            )}
            {current && !props.loading && messages.length === 0 && (
              <div className={s.introduction}>
                {current.ownerName && <span>{current.ownerName}’s agent</span>}
                <p>Only you and {current.name} can see this chat.</p>
              </div>
            )}
            {props.loading ? (
              <div className={s.loadingTurns} role="status" aria-label="Loading chat…">
                {(["62%", "38%", "54%", "30%"] as const).map((width, index) => (
                  <div key={index} aria-hidden="true" className={`${s.messageRow} ${index % 2 ? "" : s.outgoing}`}>
                    <span className={s.skeletonBubble} style={{ width }} />
                  </div>
                ))}
              </div>
            ) : (
              messages.map((message, index) => {
                const previous = messages[index - 1];
                const next = messages[index + 1];
                const date = new Date(message.createdAt);
                const timestamp = !previous || startsTimeGroup(new Date(previous.createdAt), date);
                return (
                  <div
                    key={message.id}
                    className={s.turn}
                    data-message-id={message.id}
                    data-continuation={!timestamp && sameAuthor(previous, message)}
                    data-continues={
                      !!next && sameAuthor(message, next) && !startsTimeGroup(date, new Date(next.createdAt))
                    }
                  >
                    {timestamp && (
                      <time className={s.timestamp} dateTime={message.createdAt}>
                        {separator(message.createdAt)}
                      </time>
                    )}
                    <div className={`${s.messageRow} ${message.mine ? s.outgoing : ""}`}>
                      <div
                        className={s.messageBody}
                        data-unsent={message.unsent || undefined}
                        onContextMenu={(event) => {
                          if (event.target instanceof Element && event.target.closest("a")) return;
                          event.preventDefault();
                          openMessageMenu(
                            message,
                            event.currentTarget,
                            event.target instanceof Element ? event.target.closest("[data-bubble]") : null,
                            event.clientX,
                            event.clientY,
                          );
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
                          if (!(event.target instanceof HTMLElement) || event.target.closest("a")) return;
                          event.preventDefault();
                          const rect = event.target.getBoundingClientRect();
                          openMessageMenu(
                            message,
                            event.currentTarget,
                            event.target.closest("[data-bubble]"),
                            rect.left,
                            rect.bottom,
                          );
                        }}
                      >
                        {message.unsent ? (
                          <p className={s.unsent}>{unsentNotice(message.mine, current?.name)}</p>
                        ) : (
                          <>
                            {props.onReact && editing?.id !== message.id && (
                              <ReactionBar
                                message={message}
                                onReact={(emoji, active) => props.onReact?.(message, emoji, active)}
                                onMore={(button) => {
                                  const rect = button.getBoundingClientRect();
                                  const row = button.closest<HTMLElement>(`.${s.messageBody}`);
                                  if (row) openMessageMenu(message, row, null, rect.left, rect.bottom, true);
                                }}
                              />
                            )}
                            {message.replyTo && (
                              <MessageQuote
                                quote={message.replyTo}
                                author={author(isMine(message, message.replyTo.author))}
                                onOpen={() => props.onShowMessage?.(message.replyTo!.id)}
                              />
                            )}
                            {editing?.id === message.id ? (
                              <MessageEditor
                                text={editing.text}
                                saving={editing.saving}
                                onText={(text) => setEditing((now) => (now ? { ...now, text } : now))}
                                onSave={() => void saveEdit()}
                                onCancel={() => setEditing(null)}
                              />
                            ) : (
                              <MessageParts
                                message={message}
                                title={date.toLocaleString()}
                                onArtifact={props.onArtifact}
                                onOpenReference={props.onOpenReference}
                              />
                            )}
                            {editing?.id === message.id && message.artifacts.length > 0 && (
                              <MessageParts
                                message={{ ...message, body: withoutText(message), text: "" }}
                                title={date.toLocaleString()}
                                onArtifact={props.onArtifact}
                                onOpenReference={props.onOpenReference}
                              />
                            )}
                            <MessageReactions
                              message={message}
                              onOpen={(reaction, target) => {
                                const rect = target.getBoundingClientRect();
                                setMessageMenu(null);
                                setReacted({
                                  chatId: props.chatId,
                                  message,
                                  emoji: reaction.emoji,
                                  target,
                                  x: rect.left,
                                  y: rect.bottom,
                                  onClose: () => setReacted(null),
                                });
                              }}
                            />
                            <MessageFooter message={message} />
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {/* Where the next line will appear, never under a message. */}
            {!props.loading && <TypingIndicator names={typing} />}
          </div>
          {messageMenu && messageMenu.chatId === props.chatId && (
            <MessageMenu
              menu={messageMenu}
              onReply={
                current?.canSend && props.onReply && canReply(messageMenu.message)
                  ? () => {
                      props.onReply?.(messageMenu.message);
                      input.current?.focus();
                    }
                  : undefined
              }
              onEdit={
                messageMenu.message.mine && props.onEdit
                  ? () => setEditing({ id: messageMenu.message.id, text: messageMenu.message.text, saving: false })
                  : undefined
              }
              onUnsend={
                messageMenu.message.mine && props.onUnsend
                  ? () => {
                      if (props.replyTo?.id === messageMenu.message.id) props.onReply?.(null);
                      props.onUnsend?.(messageMenu.message);
                    }
                  : undefined
              }
              onReact={props.onReact && ((emoji, active) => props.onReact?.(messageMenu.message, emoji, active))}
            />
          )}
          {reacted && reacted.chatId === props.chatId && (
            <ReactedMenu
              reacted={reacted}
              // The list follows the chat as it is read again.
              message={messages.find((item) => item.id === reacted.message.id) ?? reacted.message}
              name={(member) => author(isMine(reacted.message, member))}
              onReact={props.onReact}
            />
          )}
          {current && !current.canSend ? (
            <div className={s.notice} role="note">
              <span>{current.unavailable ?? "You can’t send messages here."}</span>
            </div>
          ) : (
            <form
              className={s.composer}
              onSubmit={(e) => {
                e.preventDefault();
                if (props.canSend) props.onSend();
              }}
            >
              {mentions.list}
              {props.replyTo && (
                <div className={s.replying} role="status">
                  <span>
                    <small>Replying to {props.replyTo.mine ? "yourself" : (current?.name ?? "them")}</small>
                    <span>{quotePreview(props.replyTo)}</span>
                  </span>
                  <IconButton icon="close" label="Cancel reply" size={18} onClick={() => props.onReply?.(null)} />
                </div>
              )}
              {props.attachments}
              <div className={s.messageField}>
                <Menu
                  label="Add to message"
                  align="start"
                  className={s.attachButton}
                  disabled={props.busy}
                  items={[
                    {
                      label: "Media",
                      icon: "image",
                      onSelect: () => media.current?.click(),
                    },
                    {
                      label: "Files",
                      icon: "file",
                      onSelect: () => files.current?.click(),
                    },
                    // People and Spaces are context for an Agent; a person gets what you send.
                    ...(current?.kind === "person"
                      ? []
                      : [
                          {
                            ...pickerEntries.people,
                            onSelect: () => props.onContext("people"),
                          },
                        ]),
                    {
                      ...pickerEntries.items,
                      onSelect: () => props.onContext("artifacts"),
                    },
                  ]}
                >
                  <Icon name="plus" size={20} />
                </Menu>
                <input
                  aria-label="Attach media to chat"
                  ref={media}
                  type="file"
                  accept="image/*,video/*"
                  hidden
                  multiple
                  disabled={props.busy}
                  onChange={(e) => {
                    props.onAttach(e.target.files);
                    e.target.value = "";
                  }}
                />
                <input
                  aria-label="Attach files to chat"
                  ref={files}
                  type="file"
                  hidden
                  multiple
                  disabled={props.busy}
                  onChange={(e) => {
                    props.onAttach(e.target.files);
                    e.target.value = "";
                  }}
                />
                <textarea
                  ref={input}
                  rows={1}
                  aria-label={current ? `Message ${current.name}` : "Message"}
                  placeholder="Message…"
                  {...mentions.fieldProps}
                  value={props.message}
                  onPaste={(event) => {
                    if (props.busy || !current) return;
                    const images = pastedImages(event.clipboardData);
                    if (!images.length) return;
                    event.preventDefault();
                    props.onAttach(images);
                  }}
                  onChange={(e) => {
                    props.onMessage(e.target.value);
                    mentions.track(e.target);
                  }}
                  onSelect={(e) => mentions.track(e.currentTarget)}
                  onFocus={(e) => mentions.track(e.currentTarget, true)}
                  onKeyDown={(e) => {
                    if (mentions.onKeyDown(e)) return;
                    if (e.key === "Escape" && props.replyTo) {
                      e.preventDefault();
                      props.onReply?.(null);
                      return;
                    }
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && props.canSend) {
                      e.preventDefault();
                      props.onSend();
                    }
                  }}
                />
                <button
                  className={`${s.send} ${!props.canSend && !props.message.trim() ? s.sendEmpty : ""}`}
                  type="submit"
                  aria-label="Send message"
                  disabled={!props.canSend}
                >
                  <Icon name="sendMessage" size={21} />
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

/** Whether a member of the open chat is the reader, from what their own messages say. */
function isMine(message: CloudChatMessage, member: string): boolean {
  return message.author === member ? message.mine : !message.mine;
}

/** A message's parts in order. One without a body is its text, then what came with it. */
function messageParts(message: CloudChatMessage): CloudMessagePart[] {
  if (message.body) return message.body.parts;
  return [
    ...(message.text ? [{ kind: "text" as const, id: "text", text: message.text }] : []),
    ...(message.references ?? []).map((ref, index) =>
      ref.kind === "post"
        ? { kind: "post" as const, id: `ref-${index}`, postId: ref.id }
        : { kind: "reference" as const, id: `ref-${index}`, reference: { kind: ref.kind, id: ref.id } },
    ),
    ...message.artifacts.map((file, index) => ({ kind: "file" as const, id: `file-${index}`, artifactId: file.id })),
  ];
}

/** One line of a message, for the composer's reply banner. */
function quotePreview(message: CloudChatMessage): string {
  const text = message.text.replace(/\s+/gu, " ").trim();
  if (text) return text;
  const file = message.artifacts[0];
  if (file)
    return file.mimeType?.startsWith("image/") ? "Photo" : file.mimeType?.startsWith("video/") ? "Video" : "File";
  return message.references?.some((ref) => ref.kind === "post") ? "Shared a Post" : "Message";
}

/** The message another one quotes. Choosing it shows the original. */
function MessageQuote({ quote, author, onOpen }: { quote: CloudMessageQuote; author: string; onOpen: () => void }) {
  return (
    <button type="button" className={s.quote} onClick={onOpen} aria-label={`Show the message from ${author}`}>
      <small>{author}</small>
      <span>{quote.preview}</span>
    </button>
  );
}

/**
 * What a message holds, in the order it was written: text in a bubble, photos
 * and videos together, files, links, shared Posts and context, each drawn the
 * way a Post draws it.
 */
function MessageParts({
  message,
  title,
  onArtifact,
  onOpenReference,
}: {
  message: CloudChatMessage;
  title: string;
  onArtifact: (artifact: CloudAttachment) => void;
  onOpenReference?: ((reference: CloudResolvedReference) => void) | undefined;
}) {
  const attachedIds = message.artifacts.map(({ id }) => id);
  const sharedPost = (id: string) => message.references?.find((ref) => ref.kind === "post" && ref.id === id);
  const groups: CloudMessagePart[][] = [];
  for (const part of messageParts(message)) {
    const last = groups.at(-1);
    const media = part.kind === "image" || part.kind === "video" || part.kind === "file";
    if (media && last?.every((item) => item.kind === "image" || item.kind === "video" || item.kind === "file"))
      last.push(part);
    else groups.push([part]);
  }
  const shown = new Set<string>();
  const reference = (ref: CloudResolvedReference) => {
    shown.add(`${ref.kind}:${ref.id}`);
    return ref.kind === "post" && (ref.postPreview || !ref.available) ? (
      <QuotedPost
        key={`post:${ref.id}`}
        quote={{ id: ref.id, post: ref.postPreview ?? null }}
        onOpen={onOpenReference && (() => onOpenReference(ref))}
        sharedInChat
      />
    ) : (
      <button
        type="button"
        className={s.messageReference}
        key={`${ref.kind}:${ref.id}`}
        disabled={!ref.available || !onOpenReference}
        onClick={() => onOpenReference?.(ref)}
      >
        <ReferenceBadge reference={ref} size={32} />
        <span>
          <small>
            {ref.kind === "post"
              ? "Post"
              : ref.kind === "artifact"
                ? "Item"
                : ref.kind === "space"
                  ? "Space"
                  : "Contact"}
          </small>
          <strong>{ref.label || "Open post"}</strong>
        </span>
      </button>
    );
  };
  const previews = (text: string) => (
    <TextLinkPreviews
      text={text}
      attachedIds={attachedIds}
      renderSharedPost={(quote) =>
        sharedPost(quote.id) ? null : (
          <QuotedPost
            quote={quote}
            onOpen={
              onOpenReference && (() => onOpenReference({ kind: "post", id: quote.id, label: "", available: true }))
            }
            sharedInChat
          />
        )
      }
    />
  );
  const rendered = groups.map((group) => {
    const part = group[0]!;
    const key = part.kind === "unavailable" ? "unavailable" : part.id;
    switch (part.kind) {
      case "text":
        return (
          <Fragment key={key}>
            <div className={s.bubble} data-bubble title={title} tabIndex={0} aria-haspopup="menu">
              <Markdown variant="message" remoteContent={false}>
                {part.text}
              </Markdown>
            </div>
            <div className={s.messageExtras}>{previews(part.text)}</div>
          </Fragment>
        );
      case "link":
        return (
          <div key={key} className={s.messageExtras}>
            {previews(part.url)}
          </div>
        );
      case "image":
      case "video":
      case "file": {
        const files = group.flatMap((item) =>
          "artifactId" in item ? message.artifacts.filter((file) => file.id === item.artifactId) : [],
        );
        return (
          <div key={key} className={s.messageExtras}>
            <AttachmentGallery artifacts={files} onOpen={onArtifact} compact />
          </div>
        );
      }
      case "post":
      case "reference": {
        const id = part.kind === "post" ? part.postId : part.reference.id;
        const kind = part.kind === "post" ? "post" : part.reference.kind;
        const found = message.references?.find((ref) => ref.kind === kind && ref.id === id);
        // A file sent as context already shows as the file.
        if (!found || (kind === "artifact" && attachedIds.includes(id))) return null;
        return (
          <div key={key} className={s.messageExtras}>
            {reference(found)}
          </div>
        );
      }
      default:
        return null;
    }
  });
  // What the reader can no longer open has no part, and still says it was there.
  const rest = (message.references ?? []).filter(
    (ref) => !shown.has(`${ref.kind}:${ref.id}`) && !(ref.kind === "artifact" && attachedIds.includes(ref.id)),
  );
  return (
    <>
      {rendered}
      {rest.length > 0 && <div className={s.messageExtras}>{rest.map(reference)}</div>}
    </>
  );
}

/** What a chat says in place of a message its author took back. */
export function unsentNotice(mine: boolean, name: string | null | undefined): string {
  return mine ? "You unsent a message" : `${name ?? "They"} unsent a message`;
}

/** A message's parts without its words, for the files that stay in view while its words are edited. */
function withoutText(message: CloudChatMessage): CloudChatMessage["body"] {
  return { version: 1, parts: messageParts(message).filter((part) => part.kind !== "text" && part.kind !== "link") };
}

/** What each of the six quick reactions is called, for people who don't see them. */
const REACTION_NAMES: Readonly<Record<string, string>> = {
  "❤️": "Heart",
  "👍": "Thumbs up",
  "👎": "Thumbs down",
  "😂": "Laugh",
  "‼️": "Emphasis",
  "❓": "Question",
};
const reactionName = (emoji: string) => REACTION_NAMES[emoji] ?? emoji;
const myReaction = (message: CloudChatMessage) => message.reactions?.find((reaction) => reaction.mine)?.emoji;

/** One emoji to react with. Choosing the one already yours takes it back. */
function ReactionChoice({
  emoji,
  mine,
  onReact,
}: {
  emoji: string;
  mine: boolean;
  onReact: (emoji: string, active: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-label={mine ? `Remove ${reactionName(emoji)} reaction` : `React with ${reactionName(emoji)}`}
      aria-pressed={mine}
      onClick={() => onReact(emoji, !mine)}
    >
      <span aria-hidden="true">{emoji}</span>
    </button>
  );
}

/** The six quick reactions and "more", shown while the pointer is over a message. */
function ReactionBar({
  message,
  onReact,
  onMore,
}: {
  message: CloudChatMessage;
  onReact: (emoji: string, active: boolean) => void;
  onMore: (button: HTMLElement) => void;
}) {
  const mine = myReaction(message);
  return (
    <div className={s.reactionBar} role="group" aria-label="React to message">
      {MESSAGE_REACTIONS.map((emoji) => (
        <ReactionChoice key={emoji} emoji={emoji} mine={mine === emoji} onReact={onReact} />
      ))}
      <button type="button" aria-label="More reactions and actions" onClick={(event) => onMore(event.currentTarget)}>
        <Icon name="more" size={18} />
      </button>
    </div>
  );
}

/** The reactions under a message, one chip per emoji. Choosing one shows who reacted. */
function MessageReactions({
  message,
  onOpen,
}: {
  message: CloudChatMessage;
  onOpen: (reaction: CloudMessageReaction, target: HTMLElement) => void;
}) {
  if (!message.reactions?.length) return null;
  return (
    <div className={s.reactions} role="group" aria-label="Reactions">
      {message.reactions.map((reaction) => (
        <button
          key={reaction.emoji}
          type="button"
          data-mine={reaction.mine || undefined}
          aria-haspopup="menu"
          aria-label={`${reactionName(reaction.emoji)}, ${reaction.members.length} ${
            reaction.members.length === 1 ? "reaction" : "reactions"
          }. Show who reacted`}
          onClick={(event) => onOpen(reaction, event.currentTarget)}
        >
          <span aria-hidden="true">{reaction.emoji}</span>
          {reaction.members.length > 1 && <span aria-hidden="true">{reaction.members.length}</span>}
        </button>
      ))}
    </div>
  );
}

type ReactedState = {
  chatId: string | null;
  message: CloudChatMessage;
  emoji: string;
  target: HTMLElement;
  x: number;
  y: number;
  onClose: () => void;
};

/** Who reacted with one emoji, and the reader's own choice to add or take back theirs. */
function ReactedMenu({
  reacted,
  message,
  name,
  onReact,
}: {
  reacted: ReactedState;
  message: CloudChatMessage;
  name: (member: string) => string;
  onReact?: ((message: CloudChatMessage, emoji: string, active: boolean) => void) | undefined;
}) {
  const reaction = message.reactions?.find((item) => item.emoji === reacted.emoji);
  const leading = <span aria-hidden="true">{reacted.emoji}</span>;
  return (
    <Menu
      label={`Reacted with ${reactionName(reacted.emoji)}`}
      align="start"
      context={reacted}
      items={[
        ...(reaction?.members ?? []).map((member) => ({ label: name(member), leading, disabled: true })),
        ...(onReact && !message.unsent
          ? [
              reaction?.mine
                ? {
                    label: "Remove your reaction",
                    separator: true,
                    onSelect: () => onReact(message, reacted.emoji, false),
                  }
                : {
                    label: `React with ${reactionName(reacted.emoji)}`,
                    separator: true,
                    onSelect: () => onReact(message, reacted.emoji, true),
                  },
            ]
          : []),
      ]}
    />
  );
}

/** A message's words, editable in place. Enter saves and Escape leaves them as they were. */
function MessageEditor({
  text,
  saving,
  onText,
  onSave,
  onCancel,
}: {
  text: string;
  saving: boolean;
  onText: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const input = field.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);
  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = "auto";
    field.current.style.height = `${Math.min(field.current.scrollHeight, 240)}px`;
  }, [text]);
  return (
    <form
      className={s.editor}
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <textarea
        ref={field}
        rows={1}
        aria-label="Edit message"
        value={text}
        maxLength={30_000}
        disabled={saving}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onSave();
          }
        }}
      />
      <div>
        <Button type="button" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Under a bubble: that its author edited it. */
function MessageFooter({ message }: { message: CloudChatMessage }) {
  if (!message.editedAt) return null;
  return (
    <div className={s.edited}>
      <span title={`Edited ${new Date(message.editedAt).toLocaleString()}`}>Edited</span>
    </div>
  );
}

type MessageMenuState = {
  chatId: string | null;
  message: CloudChatMessage;
  /** What the menu opened on, and where focus returns: the text bubble, or the message. */
  target: HTMLElement;
  /** The text bubble opened, when the message has one. */
  text: HTMLElement | null;
  x: number;
  y: number;
  /** Opened on the wider choice of reactions. */
  more: boolean;
  onClose: () => void;
};

/**
 * What can be done with one message. Every action on a message is an item
 * here, under the reactions: the six quick ones, and the rest behind "More".
 */
function MessageMenu({
  menu,
  onReply,
  onEdit,
  onUnsend,
  onReact,
}: {
  menu: MessageMenuState;
  onReply?: (() => void) | undefined;
  onEdit?: (() => void) | undefined;
  onUnsend?: (() => void) | undefined;
  onReact?: ((emoji: string, active: boolean) => void) | undefined;
}) {
  const text = menu.text;
  const [more, setMore] = useState(menu.more);
  const mine = myReaction(menu.message);
  return (
    <Menu
      label="Message actions"
      align="start"
      context={menu}
      header={
        onReact && (
          <div className={s.menuReactions} role="group" aria-label="React to message">
            {[...MESSAGE_REACTIONS, ...(more ? MORE_MESSAGE_REACTIONS : [])].map((emoji) => (
              <ReactionChoice
                key={emoji}
                emoji={emoji}
                mine={mine === emoji}
                onReact={(chosen, active) => {
                  // Closing a message's menu removes it; focus goes back to the message.
                  menu.target.focus({ preventScroll: true });
                  menu.onClose();
                  onReact(chosen, active);
                }}
              />
            ))}
            {!more && (
              <button type="button" aria-label="More reactions" aria-expanded={false} onClick={() => setMore(true)}>
                <Icon name="plus" size={18} />
              </button>
            )}
          </div>
        )
      }
      items={[
        ...(onReply ? [{ label: "Reply", leading: <Icon name="reply" size={20} />, onSelect: onReply }] : []),
        ...(onEdit ? [{ label: "Edit", leading: <Icon name="compose" size={20} />, onSelect: onEdit }] : []),
        ...(text
          ? [
              {
                label: "Copy",
                leading: <Icon name="copy" size={20} />,
                onSelect: async () => {
                  try {
                    await navigator.clipboard.writeText(text.innerText);
                  } catch {
                    selectMessageText(text);
                    if (document.execCommand?.("copy")) window.getSelection()?.removeAllRanges();
                  }
                },
              },
              {
                label: "Select text",
                leading: <Icon name="text" size={20} />,
                onSelect: () => selectMessageText(text),
              },
            ]
          : []),
        ...(onUnsend
          ? [
              {
                label: "Unsend",
                leading: <Icon name="delete" size={20} />,
                separator: true,
                destructive: true,
                onSelect: onUnsend,
              },
            ]
          : []),
      ]}
    />
  );
}

function selectMessageText(bubble: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(bubble);
  selection.removeAllRanges();
  selection.addRange(range);
}

function sameAuthor(a: CloudChatMessage, b: CloudChatMessage): boolean {
  return a.author === b.author;
}

function startsTimeGroup(previous: Date, next: Date): boolean {
  return next.getTime() - previous.getTime() >= 1_800_000 || next.toDateString() !== previous.toDateString();
}

function separator(value: string): string {
  const date = new Date(value);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A chat row's second line: the latest message, or who the Contact is. */
function chatSummary(chat: CloudChat): string {
  if (chat.lastMessage?.unsent)
    return `${unsentNotice(chat.lastMessage.mine, chat.name)} · ${age(chat.lastMessage.createdAt)}`;
  if (chat.lastMessage)
    return `${chat.lastMessage.mine ? "You: " : ""}${chat.lastMessage.text.replace(/\s+/gu, " ") || "Shared an item"} · ${age(chat.lastMessage.createdAt)}`;
  return chatSubtitle(chat);
}

function chatSubtitle(chat: CloudChat): string {
  if (chat.kind === "agent") return chat.ownerName ? `${chat.ownerName}’s agent` : "Your agent";
  return "Message";
}

/** Choose who a new chat is with; a Contact without an account isn't offered. */
function NewChatDialog({
  load,
  onClose,
  onChoose,
}: {
  load: () => Promise<ChatContact[]>;
  onClose: () => void;
  onChoose: (chatId: string) => void;
}) {
  const [contacts, setContacts] = useState<ChatContact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let current = true;
    load()
      .then((found) => {
        if (current) setContacts(found);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [load]);
  const shown = (contacts ?? []).filter((contact) => contact.name.toLowerCase().includes(query.toLowerCase().trim()));
  return (
    <Dialog title="New message" onClose={onClose}>
      <div className={s.search}>
        <SearchField
          label="Search contacts"
          placeholder="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className={s.list}>
        {shown.map((contact) => (
          <button
            key={contact.chatId}
            type="button"
            className={s.conversation}
            onClick={() => onChoose(contact.chatId)}
          >
            <IdentityBadge value={contact.avatarUrl} name={contact.name} seed={contact.chatId} size={44} round />
            <span>
              <strong>{contact.name}</strong>
              <small>{contact.detail}</small>
            </span>
          </button>
        ))}
        {contacts !== null && !shown.length && (
          <p className={s.listEmpty}>{query ? "No contacts found." : "Contacts you can message appear here."}</p>
        )}
        {failed && (
          <p className={s.listEmpty} role="alert">
            Couldn’t load contacts. Try again.
          </p>
        )}
      </div>
    </Dialog>
  );
}
