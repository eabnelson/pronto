"use client";
import { useEffect, useState } from "react";
import type { CloudActor, CloudResolvedReference, StudioMessageSearchResult } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { MessageSearchResults, SearchResults } from "./search-results";
import s from "../studio-app.module.css";

export function CommandSearch({
  search,
  searchMessages,
  messageActor,
  onOpen,
  onOpenMessage,
  onCompose,
  onClose,
  onQuestion,
}: {
  search: (query: string) => Promise<CloudResolvedReference[]>;
  /** Messages in the reader's own Chats, searched alongside. */
  searchMessages: (query: string) => Promise<StudioMessageSearchResult[]>;
  messageActor?: (chatId: string) => CloudActor | undefined;
  onOpen: (reference: CloudResolvedReference) => void;
  onOpenMessage: (result: StudioMessageSearchResult) => void;
  onCompose: () => void;
  onClose: () => void;
  onQuestion: (query: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CloudResolvedReference[]>([]);
  const [messages, setMessages] = useState<StudioMessageSearchResult[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      setPending(true);
      setError("");
      Promise.all([search(query), searchMessages(query)])
        .then(([value, found]) => {
          if (!current) return;
          setResults(value);
          setMessages(found);
        })
        .catch(() => {
          if (current) setError("Couldn't search. Try again.");
        })
        .finally(() => {
          if (current) setPending(false);
        });
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, search, searchMessages]);
  return (
    <Dialog title="Search your Studio" onClose={onClose}>
      <div className={s.commandSearch}>
        <input
          type="search"
          aria-label="Search your Studio"
          placeholder="Search names, categories, and content"
          data-autofocus
          maxLength={200}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && query.trim()) onQuestion(query);
          }}
        />
        <button className={s.button} onClick={onCompose}>
          New post
        </button>
        {!!query.trim() && (
          <button className={s.button} onClick={() => onQuestion(query)}>
            Ask about this
          </button>
        )}
      </div>
      <div className={s.commandResults} aria-busy={pending}>
        {error ? (
          <p role="alert" className={s.bio}>
            {error}
          </p>
        ) : (
          <>
            <SearchResults results={results} onOpen={onOpen} />
            <MessageSearchResults results={messages} actorFor={messageActor} onOpen={onOpenMessage} />
            {!!query && !pending && !results.length && !messages.length && (
              <p role="status" className={s.bio}>
                No results
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
