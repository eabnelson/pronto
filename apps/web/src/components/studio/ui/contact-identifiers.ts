/**
 * The phone numbers and emails an owner keeps for a Contact, as `person.create`
 * and `person.identifier.assign` take them. The iOS app reads them the same
 * way (ContactIdentifierInput in apps/ios).
 */
export type ContactIdentifierKind = "phone" | "email";

export interface ContactIdentifierInput {
  issuer: string;
  kind: ContactIdentifierKind;
  value: string;
}

export const PHONE_HINT = "Include the country code, like +44 20 7946 0958. A 10-digit number is read as a US number.";

/**
 * A phone number as the server keeps it (E.164), or null. Spaces, dashes,
 * dots and brackets are dropped; a 10-digit number, or 11 starting with 1,
 * is read as a US number. Anything else needs its country code.
 */
export function contactPhone(text: string): string | null {
  const trimmed = text.trim();
  if (!/^[+0-9\s().-]+$/u.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/gu, "");
  const international = trimmed.startsWith("+") ? digits : trimmed.startsWith("00") ? digits.slice(2) : null;
  const e164 =
    international !== null
      ? `+${international}`
      : digits.length === 10
        ? `+1${digits}`
        : digits.length === 11 && digits.startsWith("1")
          ? `+${digits}`
          : null;
  return e164 !== null && /^\+[1-9][0-9]{6,14}$/u.test(e164) ? e164 : null;
}

/** An email address, trimmed, or null. */
export function contactEmail(text: string): string | null {
  const trimmed = text.trim();
  return trimmed.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(trimmed) ? trimmed : null;
}

/**
 * What the server is given for one phone number or email. Phones are kept as
 * iMessage numbers, so someone texting the Studio from that number is this
 * Contact; emails as account emails, so the Contact links and shows as
 * verified when they sign up with it (ADR 0029).
 */
export function contactIdentifier(kind: ContactIdentifierKind, text: string): ContactIdentifierInput | null {
  const value = kind === "phone" ? contactPhone(text) : contactEmail(text);
  return value === null ? null : { issuer: kind === "phone" ? "imessage" : "email", kind, value };
}

/** Why a typed phone number or email can't be kept. */
export function invalidIdentifierMessage(kind: ContactIdentifierKind, text: string): string {
  return kind === "phone"
    ? `“${text.trim()}” isn’t a phone number we can use. ${PHONE_HINT}`
    : `“${text.trim()}” isn’t an email address.`;
}

/** The Contact an action error says already has a phone number or email. */
export function existingContactId(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("actionError" in error)) return undefined;
  const actionError = (error as { actionError?: unknown }).actionError;
  if (typeof actionError !== "object" || actionError === null) return undefined;
  const id = (actionError as { existingPersonId?: unknown }).existingPersonId;
  return typeof id === "string" ? id : undefined;
}
