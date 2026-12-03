"use client";
import type { CloudActor, CloudAttachment, CloudChat, CloudResolvedReference } from "@zo-feed/contracts";
import { Messaging, type ChatContact } from "./ui/messaging";
import type { PickerTabId } from "./ui/add-picker";
import { ReferenceChips } from "./reference-chips";
import type { useStudioChat } from "./use-studio-chat";
import s from "./studio-app.module.css";

/** Messages: one chat per Contact, and the message being written (ADR 0029). */
export function ChatView({
  chat,
  actors,
  busy,
  run,
  change,
  contacts,
  onSelect,
  onAttach,
  onContext,
  onProfile,
  onArtifact,
  onOpenReference,
  showMessageId,
  onMessageShown,
  onShowMessage,
}: {
  chat: ReturnType<typeof useStudioChat>;
  actors: readonly CloudActor[];
  busy: boolean;
  run: (work: () => Promise<void>) => void;
  /** Runs an edit, an unsend or a reaction in turn, showing why if it is refused; resolves whether it went through. */
  change: (work: () => Promise<void>) => Promise<boolean>;
  contacts: () => Promise<ChatContact[]>;
  onSelect: (chatId: string) => void;
  onAttach: (files: FileList | readonly File[] | null) => void;
  onContext: (tab: PickerTabId) => void;
  onProfile: (chat: CloudChat) => void;
  onArtifact: (artifact: CloudAttachment) => void;
  onOpenReference: (reference: CloudResolvedReference) => void;
  /** A Message to bring into view, such as a search result or a quote's original. */
  showMessageId?: string | null;
  onMessageShown?: (found: boolean) => void;
  /** Asks for a Message of the open Chat to be shown; the caller sets `showMessageId`. */
  onShowMessage?: (messageId: string) => void;
}) {
  const { chats, message, chatRefs, chatFiles } = chat;
  return (
    <Messaging
      chats={chats.chats}
      chatId={chats.openChatId}
      transcript={chats.transcript}
      loading={chats.loading}
      onEarlier={() => run(chats.loadEarlier)}
      showMessageId={showMessageId ?? null}
      onFindMessage={chats.loadEarlier}
      onMessageShown={onMessageShown}
      onShowMessage={onShowMessage}
      actorFor={(item) => (item.agentId ? actors.find((a) => a.id === item.agentId) : undefined)}
      message={message}
      busy={busy || !chat.draftReady}
      canSend={
        !busy &&
        chat.draftReady &&
        !chat.missingFiles &&
        !chat.draftSync.conflict &&
        !!chats.transcript?.chat.canSend &&
        (!!message.trim() || !!chatRefs.length || !!chatFiles.length || !!chat.pendingFiles.length)
      }
      onSelect={(id) => {
        if (id !== chats.openChatId) chat.selectChat();
        onSelect(id);
      }}
      contacts={contacts}
      onMessage={chat.typeMessage}
      onSend={() => run(chat.send)}
      mentions={chat.chatMentions}
      onAttach={onAttach}
      onContext={onContext}
      onProfile={onProfile}
      onArtifact={onArtifact}
      onOpenReference={onOpenReference}
      replyTo={chat.replyTo}
      onReply={chat.setReplyTo}
      onEdit={async (target, text) => {
        // A refused edit keeps the words in the editor for another try.
        if (!(await change(() => chat.editMessage(target, text)))) throw new Error("Edit refused");
      }}
      onUnsend={(target) => void change(() => chat.unsendMessage(target))}
      onReact={(target, emoji, active) => void change(() => chat.reactToMessage(target, emoji, active))}
      onClearMessage={
        !chat.draftSync.conflict && (message || chatRefs.length || chatFiles.length || chat.pendingFiles.length)
          ? chat.clearMessage
          : undefined
      }
      attachments={
        <>
          {chat.draftSync.problem && (
            <div role="status">
              <p>{chat.draftSync.problem}</p>
              {chat.draftSync.conflict ? (
                <>
                  <button type="button" onClick={() => void chat.draftSync.resolve(true)}>
                    Keep my draft
                  </button>
                  <button type="button" onClick={() => void chat.draftSync.resolve(false)}>
                    Use other device
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => void chat.draftSync.retry()}>
                  Retry draft sync
                </button>
              )}
            </div>
          )}
          {!!chat.missingFiles && (
            <div role="alert">
              Some draft attachments are unavailable on this device. Use the synced draft or reselect them.
              <button type="button" onClick={() => chat.setMissingFiles(0)}>
                Discard missing attachments
              </button>
            </div>
          )}
          {chat.pendingFiles.map((file, i) => (
            <button
              type="button"
              className={s.chip}
              key={i}
              onClick={() => chat.setPendingFiles((files) => files.filter((_, n) => n !== i))}
            >
              {file.name} ×
            </button>
          ))}
          <ReferenceChips
            refs={chatRefs}
            onRemove={(id) => chat.setChatRefs((r) => r.filter((v) => v.id !== id))}
            onOpen={onOpenReference}
          />
          {!!chatFiles.length && (
            <div className={s.references}>
              {chatFiles.map((id, i) => (
                <button
                  type="button"
                  className={s.chip}
                  key={id}
                  onClick={() => chat.setChatFiles((current) => current.filter((v) => v !== id))}
                >
                  File {i + 1} ×
                </button>
              ))}
            </div>
          )}
        </>
      }
    />
  );
}
