"use client";
import { useState } from "react";
import type { PeopleGraph } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { Button } from "./primitives";
import { Icon } from "../icons";
import { formatLoginIdentifier } from "../../../shared/login-identifier";
import s from "../studio-app.module.css";

type Person = PeopleGraph["people"][number];

/**
 * An account named the way `person.link` takes it: the email or phone number
 * they sign in with. There are no usernames (ADR 0055).
 */
export type AccountReference = { email: string } | { phone: string };

/** An address with @ is an email; "+1 (212) 555-0148" is a phone number in international format. */
export function accountReference(value: string): AccountReference | null {
  const text = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text)) return { email: text.toLowerCase() };
  const phone = text.replace(/[\s().-]/gu, "");
  if (/^\+[1-9][0-9]{6,14}$/u.test(phone)) return { phone };
  return null;
}

/**
 * How a Contact's link to their account reads (ADR 0029): proven by them, or
 * made by the owner. Null when there is no account to speak of.
 */
export function accountLinkLabel(person: Pick<Person, "accountStatus" | "verified" | "linkSource">): string | null {
  if (person.accountStatus !== "linked") return null;
  if (person.linkSource === "owner") return "Linked by you";
  return person.verified ? "Verified" : null;
}

/** How a revealed phone number or email reads: phone numbers grouped, emails as they are. */
export function revealedValue(kind: string, value: string): string {
  return kind === "phone" ? formatLoginIdentifier(value) : value;
}

/**
 * Your own contact info for a Contact (ADR 0029). Their account isn't shown
 * here: the badge by their name says they're verified, and Edit contact links
 * one by hand. The Studio owner can reveal any phone number or email in full
 * to check it, and copy it; it hides again when they leave the page.
 */
export function ContactInfo({
  person,
  reveal,
}: {
  person: Person;
  /** The owner's `person.identifier.reveal`: the full value behind a masked one. */
  reveal?: ((personId: string, identifierId: string) => Promise<string>) | undefined;
}) {
  const [shown, setShown] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState<string | null>(null),
    [copied, setCopied] = useState<string | null>(null),
    [error, setError] = useState("");
  // An agent Contact is an agent, never someone you have contact info for (tickets 05, 07).
  if (person.kind === "agent" || person.contactInfo === undefined) return null;
  const toggle = async (id: string) => {
    if (shown[id] !== undefined) {
      setShown((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));
      return;
    }
    if (!reveal) return;
    setBusy(id);
    setError("");
    try {
      const value = await reveal(person.id, id);
      setShown((current) => ({ ...current, [id]: value }));
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Couldn’t show this. Try again.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className={s.contactHalves} aria-label="Contact info">
      <div className={s.contactHalf}>
        <h3 className={s.contactHalfLabel}>Your contact info</h3>
        {person.contactInfo.length ? (
          <ul className={s.contactInfoList}>
            {person.contactInfo.map((info) => {
              const value = shown[info.id];
              const label = value === undefined ? info.maskedValue : revealedValue(info.kind, value);
              return (
                <li key={info.id}>
                  <Icon name={info.kind === "phone" ? "phone" : info.kind === "email" ? "mail" : "at"} size={16} />
                  {reveal && info.kind !== "opaque" ? (
                    <button
                      type="button"
                      className={s.contactInfoReveal}
                      aria-label={value === undefined ? `Show ${info.maskedValue} in full` : `Hide ${label}`}
                      aria-busy={busy === info.id}
                      disabled={busy === info.id}
                      onClick={() => void toggle(info.id)}
                    >
                      {label}
                    </button>
                  ) : (
                    <span>{label}</span>
                  )}
                  {value !== undefined && (
                    <button
                      type="button"
                      className={s.contactInfoAction}
                      onClick={() => {
                        void navigator.clipboard?.writeText(value).then(() => {
                          setCopied(info.id);
                          setTimeout(() => setCopied((current) => (current === info.id ? null : current)), 1500);
                        });
                      }}
                    >
                      <Icon name={copied === info.id ? "check" : "copy"} size={14} />
                      {copied === info.id ? "Copied" : "Copy"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={s.muted}>No phone numbers or emails yet.</p>
        )}
        {error && (
          <p className={s.identityError} role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * Edit contact's "Link to an account" (ADR 0029): the owner links a Contact
 * with no account to someone's account by the email or phone number they
 * sign in with. It shows as Linked by you until they prove a match.
 */
export function LinkAccountButton({
  person,
  link,
  onLinked,
}: {
  person: Person;
  link: (personId: string, account: AccountReference) => Promise<void>;
  onLinked?: (() => void) | undefined;
}) {
  const [linking, setLinking] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  if (person.kind === "agent" || person.kind === "app" || person.accountStatus === "linked") return null;
  return (
    <>
      <div className={s.contactLinkRow}>
        <span className={s.muted}>
          No Zo Feed account yet. Theirs links when they sign in with a phone number or email you have for them.
        </span>
        <Button
          onClick={() => {
            setError("");
            setLinking(true);
          }}
        >
          Link to an account
        </Button>
      </div>
      {linking && (
        <Dialog
          title="Link to their account"
          onClose={() => {
            if (!saving) setLinking(false);
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const account = accountReference(String(new FormData(e.currentTarget).get("account") ?? ""));
              if (!account) {
                setError(
                  "Enter the email or phone number they sign in with. A phone number starts with + and its country code.",
                );
                return;
              }
              setSaving(true);
              setError("");
              try {
                await link(person.id, account);
                setLinking(false);
                onLinked?.();
              } catch (failure) {
                setError(
                  failure instanceof Error && failure.message
                    ? failure.message
                    : "Couldn’t link this account. Try again.",
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            <label className={s.field}>
              Their email or phone number
              <input
                className={s.input}
                name="account"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={320}
                placeholder="name@example.com or +1 212 555 0148"
                required
                data-autofocus=""
              />
            </label>
            {error && (
              <p className={s.identityError} role="alert">
                {error}
              </p>
            )}
            <div className={s.dialogFooter}>
              <span className={s.muted}>
                That account gets {person.name}’s access to your Spaces. {person.name} shows as Linked by you until they
                prove an email or phone number you have for them.
              </span>
              <button className={`${s.button} ${s.primary}`} disabled={saving} type="submit">
                {saving ? "Linking…" : "Link"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
