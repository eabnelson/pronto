import type { AppDataField } from "./data-values";
import type { WidgetWritePolicy } from "./widget-data";

export const APP_DATA_OPERATIONS = ["read", "append", "update", "delete"] as const;
export type AppDataOperation = (typeof APP_DATA_OPERATIONS)[number];
export interface AppDataCollection {
  readonly audience?: "space" | "public" | "personal" | undefined;
  readonly writePolicy?: WidgetWritePolicy | undefined;
  readonly guestOperations?: readonly string[] | undefined;
  readonly name: string;
  readonly operations: readonly AppDataOperation[];
  readonly publicOperations: readonly AppDataOperation[];
  readonly maxRecords: number;
  readonly fields: readonly (AppDataField & { readonly required: boolean })[];
}

/** Read the published declaration; descriptions never authorize an operation. */
export function appDataCollection(content: unknown, name: string): AppDataCollection | undefined {
  if (typeof content !== "object" || content === null) return undefined;
  const data: unknown = Reflect.get(content, "data");
  if (typeof data !== "object" || data === null) return undefined;
  const collections: unknown = Reflect.get(data, "collections");
  if (!Array.isArray(collections)) return undefined;
  return collections.find(
    (candidate): candidate is AppDataCollection =>
      typeof candidate === "object" && candidate !== null && Reflect.get(candidate, "name") === name,
  );
}

export function allowsAppDataOperation(
  collection: AppDataCollection,
  operation: AppDataOperation,
  access: "public" | "authenticated",
): boolean {
  return (
    collection.operations.includes(operation) &&
    (operation === "read" || collection.writePolicy === undefined) &&
    (access !== "public" ||
      collection.audience === "space" ||
      collection.audience === "personal" ||
      collection.publicOperations.includes(operation))
  );
}

/** Same canonical digest for interactive and agent mutations. */
export async function hashAppDataValue(value: Readonly<Record<string, unknown>>): Promise<string> {
  const canonical = Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
  const bytes = new TextEncoder().encode(JSON.stringify(canonical));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function allowsWidgetGuestWrite(content: unknown, collection: AppDataCollection, operation: string): boolean {
  return (
    typeof content === "object" &&
    content !== null &&
    Array.isArray(Reflect.get(content, "guestNames")) &&
    collection.audience === "public" &&
    collection.publicOperations.includes("read") &&
    collection.writePolicy !== undefined &&
    collection.guestOperations?.includes(operation) === true
  );
}
