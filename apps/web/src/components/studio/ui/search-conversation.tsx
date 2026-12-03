"use client";
import { useEffect, useRef, useState } from "react";
import { cloudChatId, type CloudActor, type CloudAttachment, type CloudResolvedReference } from "@zo-feed/contracts";
import { useChats } from "../use-chats";
import type { StudioActions } from "../use-studio-actions";
import { TextLinkPreviews } from "./link-preview";
import { AttachmentGallery } from "./attachments";
import { Avatar, Button } from "./primitives";
import { TypingIndicator, typingNames } from "./typing-indicator";
import s from "../studio-app.module.css";

/** Search's answers are ordinary durable messages with an always-on Agent the person picks (ADR 0052). */
export function SearchConversation({
  actions,
  agents,
  query,
  submission,
  onArtifact,
  onMessages,
}: {
  actions: StudioActions;
  agents: CloudActor[];
  query: string;
  submission: number;
  onArtifact: (artifact: CloudAttachment) => void;
  onMessages: (chatId: string) => void;
}) {
  const [active, setActive] = useState(false);
  const [assignedAgent, setAssignedAgent] = useState<CloudActor | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // Searching and asking fail on their own (state machines ticket 23): one never replaces or clears the other's message.
  const [searchError, setSearchError] = useState("");
  const [askError, setAskError] = useState("");
  const [firstMessage, setFirstMessage] = useState<string | null>(null);
  const pending = useRef<{ text: string; id: string } | null>(null);
  const handled = useRef(0);
  const [chosenId, setChosenId] = useState("");
  // No default Agent: the person picks one they can message.
  const askable = agents.filter((agent) => agent.messageable && !agent.archived);
  const selectedAgent = assignedAgent ?? askable.find((agent) => agent.id === chosenId);
  const chatId = cloudChatId({ kind: "agent", agentId: selectedAgent?.id ?? "" });
  const chat = useChats(actions, { active, chatId });
  const send = async (text: string, search = false) => {
    if (!selectedAgent || !text.trim() || sending) return;
    // Retain the assignment even when the response is lost and the user retries.
    setAssignedAgent(selectedAgent);
    setSending(true);
    setAskError("");
    const request = pending.current?.text === text ? pending.current : { text, id: crypto.randomUUID() };
    pending.current = request;
    try {
      if (search && !active && firstMessage === null) {
        const before = (await actions("chat.read", { chatId, history: { limit: 1 } })).data as {
          messages: { id: string }[];
        };
        setFirstMessage(before.messages.at(-1)?.id ?? "");
      }
      await actions("chat.send", { chatId, clientId: request.id, text, references: [], artifactIds: [] }, request.id);
      pending.current = null;
      setActive(true);
      setDraft("");
      await chat.reload();
    } catch (cause) {
      setAskError(cause instanceof Error ? cause.message : "Couldn't ask. Try again.");
    } finally {
      setSending(false);
    }
  };
  const ask = () =>
    send(
      `Search my Studio to answer this question: ${query.trim()}\n\nUse the sources I can access. Link the relevant Posts, Spaces or Artifacts and include readable image artifacts when helpful. If you can't find evidence, say so.`,
      true,
    );
  useEffect(() => {
    if (!selectedAgent || submission === handled.current) return;
    handled.current = submission;
    let current = true;
    // Enter waits for this query's own results before falling back to the agent.
    void actions("studio.reference.search", { query: query.slice(0, 200) })
      .then((result) => {
        if (current) setSearchError("");
        const found = result.data as CloudResolvedReference[];
        if (current && query.trim() && (query.includes("?") || query.trim().split(/\s+/u).length >= 6 || !found.length))
          void ask();
      })
      .catch(() => {
        if (current) setSearchError("Couldn't search. Try asking again.");
      });
    return () => {
      current = false;
    };
    // A submission is the explicit trigger, not each keystroke or refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submission]);
  // Only the picked Agent's chat, never another one Messages would open instead.
  const shown = chat.transcript?.chat.id === chatId ? chat.transcript : null;
  const all = shown?.messages ?? [];
  const start = firstMessage ? all.findIndex((message) => message.id === firstMessage) + 1 : 0;
  const messages = firstMessage === null ? [] : all.slice(start);
  return (
    <section className={s.searchConversation} aria-label="Search conversation">
      {!active && (
        <div className={s.field}>
          <p>Ask an agent</p>
          <div className={s.searchAgents} role="group" aria-label="Agents you can ask">
            {askable.map((agent) => (
              <button
                key={agent.id}
                className={s.searchAgent}
                type="button"
                aria-label={agent.name}
                aria-pressed={selectedAgent?.id === agent.id}
                disabled={sending || assignedAgent !== null}
                onClick={() => setChosenId(agent.id)}
              >
                <Avatar actor={agent} />
                <span>{agent.name}</span>
              </button>
            ))}
          </div>
          {!askable.length && <p className={s.muted}>No always-on agents to ask yet.</p>}
        </div>
      )}
      {!active && !!query.trim() && selectedAgent && (
        <Button disabled={sending} onClick={() => void ask()}>
          {sending ? "Asking…" : `Ask ${selectedAgent.name}`}
        </Button>
      )}
      {searchError && <p role="alert">{searchError}</p>}
      {askError && <p role="alert">{askError}</p>}
      {active && selectedAgent && (
        <>
          <div className={s.searchAnswerHeader}>
            <strong>{selectedAgent.name}</strong>
            <Button onClick={() => onMessages(chatId)}>Open in Messages</Button>
          </div>
          {messages.map((message) => (
            <div key={message.id} className={s.searchMessage}>
              <p>{message.text}</p>
              <TextLinkPreviews text={message.text} />
              <AttachmentGallery artifacts={message.artifacts} onOpen={onArtifact} />
            </div>
          ))}
          {/* The Agent holds the lease on the question: its answer is the next line (ADR 0085). */}
          <TypingIndicator names={typingNames(shown, shown?.chat ?? null)} />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
          >
            <label className={s.field}>
              Follow up
              <textarea
                className={s.input}
                value={draft}
                maxLength={20000}
                rows={2}
                onChange={(event) => setDraft(event.target.value)}
              />
            </label>
            <Button type="submit" disabled={sending || !draft.trim()}>
              Send
            </Button>
          </form>
        </>
      )}
    </section>
  );
}
