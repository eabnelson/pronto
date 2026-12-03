export interface AppDataField {
  readonly name: string;
  readonly type: "string" | "number" | "boolean";
  readonly required?: boolean | undefined;
  readonly maxLength?: number | undefined;
}

/** Shared by interactive writes and background commits; declarations are trusted schema. */
export function isValidAppDataValue(
  value: unknown,
  fields: readonly AppDataField[],
  maxBytes = 32_768,
): value is Readonly<Record<string, string | number | boolean>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const names = new Set(fields.map(({ name }) => name));
  if (Object.keys(record).some((key) => !names.has(key))) return false;
  for (const field of fields) {
    if (!Object.hasOwn(record, field.name)) {
      if (field.required) return false;
      continue;
    }
    const entry = record[field.name];
    if (
      typeof entry !== field.type ||
      (typeof entry === "number" && !Number.isFinite(entry)) ||
      (typeof entry === "string" && field.maxLength !== undefined && entry.length > field.maxLength)
    )
      return false;
  }
  try {
    return new TextEncoder().encode(JSON.stringify(record)).byteLength <= maxBytes;
  } catch {
    return false;
  }
}
