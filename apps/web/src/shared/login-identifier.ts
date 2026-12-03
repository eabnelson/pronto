/** Local numbers use Contact's US/Canada default; international numbers require +country code. */
export function isPhoneInput(value: string): boolean {
  return value.trim() !== "" && /^[+\d\s().-]+$/.test(value);
}
export function normalizeLoginPhone(value: string): string | undefined {
  const raw = value.trim();
  if (!isPhoneInput(raw) || raw.slice(1).includes("+")) return undefined;
  const digits = raw.replace(/\D/g, "");
  const phone = raw.startsWith("+")
    ? `+${digits}`
    : digits.length === 10
      ? `+1${digits}`
      : digits.length === 11 && digits.startsWith("1")
        ? `+${digits}`
        : "";
  return /^\+[1-9]\d{6,14}$/.test(phone) ? phone : undefined;
}
export function formatLoginIdentifier(value: string, previous?: string): string {
  // A numeric email username initially looks like a phone. Undo generated separators
  // when the user types @, while preserving email addresses pasted in full.
  if (previous && value === `${previous}@` && isPhoneInput(previous)) {
    return `${previous.replace(/[\s().-]/g, "")}@`;
  }
  if (!isPhoneInput(value) || value.trim().slice(1).includes("+")) return value;
  const digits = value.replace(/\D/g, "");
  const prefix = value.trim().startsWith("+") ? "+" : "";
  if (prefix && !digits.startsWith("1")) return `+${digits}`;
  const country = (prefix && digits.startsWith("1")) || (digits.length === 11 && digits.startsWith("1"));
  const local = country ? digits.slice(1) : digits;
  if (local.length > 10) return value;
  const groups = [local.slice(0, 3), local.slice(3, 6), local.slice(6, 10)].filter(Boolean).join("-");
  return country ? `${prefix}1${groups ? ` ${groups}` : ""}` : groups;
}
export function loginIdentifier(value: string): { kind: "email" | "phone"; value: string } | undefined {
  const phone = normalizeLoginPhone(value);
  if (phone) return { kind: "phone", value: phone };
  const email = value.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? { kind: "email", value: email } : undefined;
}
