/**
 * Read-only macOS Contacts enrichment from AddressBook SQLite stores so iMessage
 * phone numbers & Apple IDs show up with full names and details in Pronto.
 */
import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ContactPayload } from "./client";

export type MacContact = {
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
};

function normalizeKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes("@")) return trimmed.toLowerCase();
  const digits = trimmed.replace(/[^0-9]/gu, "");
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return digits;
}

function addressBookDbPaths(): string[] {
  const base = join(homedir(), "Library", "Application Support", "AddressBook");
  const paths: string[] = [];
  const rootDb = join(base, "AddressBook-v22.abcddb");
  if (existsSync(rootDb)) paths.push(rootDb);
  const sources = join(base, "Sources");
  if (existsSync(sources)) {
    for (const entry of readdirSync(sources)) {
      const candidate = join(sources, entry, "AddressBook-v22.abcddb");
      if (existsSync(candidate)) paths.push(candidate);
    }
  }
  return paths;
}

export class MacContactsIndex {
  private byKey = new Map<string, MacContact>();
  private loadedAt = 0;

  refreshIfStale(maxAgeMs = 5 * 60_000): void {
    if (Date.now() - this.loadedAt < maxAgeMs) return;
    this.loadedAt = Date.now();
    const next = new Map<string, MacContact>();
    for (const dbPath of addressBookDbPaths()) {
      let db: Database | null = null;
      try {
        db = new Database(dbPath, { readonly: true });
        const people = db
          .query<
            { id: number; first: string | null; last: string | null; org: string | null; nick: string | null },
            []
          >(
            `select Z_PK as id, ZFIRSTNAME as first, ZLASTNAME as last, ZORGANIZATION as org, ZNICKNAME as nick
             from ZABCDRECORD`,
          )
          .all();
        const byId = new Map<number, MacContact>();
        for (const p of people) {
          const full = [p.first?.trim(), p.last?.trim()].filter(Boolean).join(" ").trim();
          const displayName = full || p.nick?.trim() || p.org?.trim() || "";
          if (!displayName) continue;
          byId.set(p.id, {
            displayName,
            firstName: p.first?.trim() || null,
            lastName: p.last?.trim() || null,
            phone: null,
            email: null,
          });
        }
        const phones = db
          .query<{ owner: number; val: string | null }, []>(
            `select ZOWNER as owner, ZFULLNUMBER as val from ZABCDPHONENUMBER where ZFULLNUMBER is not null`,
          )
          .all();
        for (const row of phones) {
          const person = byId.get(row.owner);
          if (!person || !row.val) continue;
          if (!person.phone) person.phone = row.val.trim();
          const key = normalizeKey(row.val);
          if (key) next.set(key, person);
        }
        const emails = db
          .query<{ owner: number; val: string | null }, []>(
            `select ZOWNER as owner, ZADDRESS as val from ZABCDEMAILADDRESS where ZADDRESS is not null`,
          )
          .all();
        for (const row of emails) {
          const person = byId.get(row.owner);
          if (!person || !row.val) continue;
          if (!person.email) person.email = row.val.trim().toLowerCase();
          const key = normalizeKey(row.val);
          if (key) next.set(key, person);
        }
      } catch {
        // Contacts DB may require Full Disk Access; degrade cleanly to handles.
      } finally {
        db?.close();
      }
    }
    if (next.size > 0) this.byKey = next;
  }

  enrich(handle: string): ContactPayload {
    this.refreshIfStale();
    const key = normalizeKey(handle);
    const hit = key ? this.byKey.get(key) : undefined;
    if (!hit) {
      return {
        handle,
        displayName: handle,
        phone: handle.includes("@") ? null : handle,
        email: handle.includes("@") ? handle : null,
      };
    }
    return {
      handle,
      displayName: hit.displayName,
      firstName: hit.firstName,
      lastName: hit.lastName,
      phone: hit.phone ?? (handle.includes("@") ? null : handle),
      email: hit.email ?? (handle.includes("@") ? handle : null),
    };
  }
}
