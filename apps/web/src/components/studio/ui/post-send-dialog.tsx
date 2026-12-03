"use client";

import { useEffect, useRef, useState } from "react";
import { widgetSharePath, type CloudPost } from "@zo-feed/contracts";
import { Icon } from "../icons";
import { Dialog } from "./dialog";
import { IdentityBadge } from "./identity-badge";
import type { ChatContact } from "./messaging";
import { SearchField } from "./primitives";
import s from "./post-send-dialog.module.css";

type CopyLink = { id: string; label: string; detail?: string; icon: "link" | "file" | "app"; path: string };

export function PostSendDialog({
  post,
  demo,
  load,
  onSend,
  onCopied,
  onClose,
}: {
  post: CloudPost;
  demo: boolean;
  load: () => Promise<ChatContact[]>;
  onSend: (chatId: string, text: string, clientId: string) => Promise<void>;
  onCopied: () => void;
  onClose: () => void;
}) {
  const [contacts, setContacts] = useState<ChatContact[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ChatContact | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ payload: string; id: string } | null>(null);

  useEffect(() => {
    let current = true;
    void load().then(
      (result) => {
        if (current) setContacts(result);
      },
      () => {
        if (current) setLoadFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [load, retry]);

  const links: CopyLink[] = [
    {
      id: "post",
      label: "Copy post link",
      icon: "link",
      path: demo ? `/demo?post=${encodeURIComponent(post.id)}` : `/p/${encodeURIComponent(post.id)}`,
    },
    ...post.artifacts.map((attachment): CopyLink => {
      const id = encodeURIComponent(attachment.id);
      const widget = attachment.kind === "app" || attachment.kind === "native_widget";
      return {
        id: attachment.id,
        label: widget ? "Copy widget link" : "Copy artifact link",
        detail: attachment.name,
        icon: widget ? "app" : "file",
        path: demo ? `/demo?artifact=${id}` : widget ? widgetSharePath(attachment.id) : `/a/${id}`,
      };
    }),
  ];
  const shown = contacts?.filter((contact) => contact.name.toLowerCase().includes(query.trim().toLowerCase()));

  async function copy(link: CopyLink) {
    setError("");
    try {
      await navigator.clipboard.writeText(new URL(link.path, location.origin).href);
      onCopied();
      onClose();
    } catch {
      setError("Couldn't copy the link. Try again.");
    }
  }

  async function send() {
    if (!selected || busy) return;
    const note = message.trim();
    const payload = JSON.stringify([selected.chatId, note]);
    if (attempt.current?.payload !== payload) attempt.current = { payload, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      await onSend(selected.chatId, note, attempt.current.id);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't send the post. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Send post" className={s.dialog} onClose={onClose} closeDisabled={busy}>
      <div className={s.content}>
        <SearchField
          label="Search contacts"
          placeholder="Search contacts"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          disabled={busy}
        />
        <div className={s.contacts} aria-label="Contacts">
          {loadFailed ? (
            <p role="status">
              Couldn’t load contacts.{" "}
              <button
                type="button"
                onClick={() => {
                  setLoadFailed(false);
                  setRetry((value) => value + 1);
                }}
              >
                Try again
              </button>
            </p>
          ) : !shown ? (
            <p role="status">Loading contacts…</p>
          ) : shown.length === 0 ? (
            <p role="status">{query.trim() ? "No matching contacts." : "No contacts can receive a message yet."}</p>
          ) : (
            <div className={s.tiles}>
              {shown.map((contact) => (
                <button
                  key={contact.chatId}
                  type="button"
                  className={s.tile}
                  disabled={busy}
                  aria-pressed={selected?.chatId === contact.chatId}
                  onClick={() => {
                    setError("");
                    setSelected(selected?.chatId === contact.chatId ? null : contact);
                  }}
                >
                  <span className={s.avatar}>
                    <IdentityBadge
                      value={contact.avatarUrl}
                      name={contact.name}
                      seed={contact.chatId}
                      size={52}
                      round
                    />
                  </span>
                  <span>{contact.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={`${s.tiles} ${s.links}`} aria-label="Copy links">
          {links.map((link) => (
            <button
              key={link.id}
              type="button"
              className={s.tile}
              disabled={busy}
              aria-label={link.detail ? `${link.label}: ${link.detail}` : link.label}
              onClick={() => void copy(link)}
            >
              <span className={s.actionIcon}>
                <Icon name={link.icon} size={22} />
              </span>
              <span>{link.label}</span>
              {link.detail && <small title={link.detail}>{link.detail}</small>}
            </button>
          ))}
        </div>
        {selected && (
          <form
            className={s.footer}
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              aria-label="Add a message"
              placeholder="Add a message…"
              rows={2}
              maxLength={30000}
              value={message}
              disabled={busy}
              onChange={(event) => setMessage(event.target.value)}
            />
            {post.destination.visibility === "private" && <small>Post access follows the Space.</small>}
            <button type="submit" className={s.send} disabled={busy}>
              {busy ? "Sending…" : `Send to ${selected.name}`}
            </button>
          </form>
        )}
        {!!error && (
          <p role="alert" className={s.error}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
