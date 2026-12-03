"use client";
import { useEffect, useRef, useState } from "react";
import {
  APP_SETUP_CODE_PREFIX,
  appConnectionPrompt,
  type AppConnection,
  type AppConnections,
} from "@zo-feed/contracts";

export type AppContactActions = (
  action:
    | "profile.app.list"
    | "profile.app.create"
    | "profile.app.update"
    | "profile.app.setup"
    | "profile.app.revoke"
    | "profile.app.restore",
  payload?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/** App posting state, separate from a Contact's private name and photo. */
export function useAppContact(invoke: AppContactActions | undefined, personId: string | undefined, enabled: boolean) {
  const [listing, setListing] = useState<AppConnections | null>(null);
  const [connection, setConnection] = useState<AppConnection | null>(null);
  const [spaces, setSpaces] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [copied, setCopied] = useState(false),
    [createdId, setCreatedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const setupCode = useRef<string | null>(null),
    handoff = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !invoke) return;
    let current = true;
    invoke("profile.app.list")
      .then((data) => {
        if (!current) return;
        const list = data as unknown as AppConnections;
        const app = list.apps.find((value) => value.personId === personId) ?? null;
        setListing(list);
        setConnection(app);
        setSpaces(app?.spaceIds ?? []);
        setError("");
      })
      .catch(() => {
        if (current) setError("Couldn’t load posting settings. Try again.");
      });
    return () => {
      current = false;
    };
  }, [invoke, personId, enabled, attempt]);
  const saveSpaces = async () => {
    if (!invoke || !connection || connection.status === "revoked") return;
    if ([...spaces].sort().join("\0") === [...connection.spaceIds].sort().join("\0")) return;
    await invoke("profile.app.update", { appId: connection.id, spaceIds: spaces });
    setConnection({ ...connection, spaceIds: spaces });
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch {
      setError("Couldn’t update this App. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const copy = (name: string, avatarUrl: string | null) =>
    run(async () => {
      if (!invoke) return;
      const prepare = async () => {
        if (handoff.current) return handoff.current;
        if (!setupCode.current) {
          setupCode.current = `${APP_SETUP_CODE_PREFIX}${btoa(
            String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
          )
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replaceAll("=", "")}`;
        }
        const code = setupCode.current;
        const tokenHash = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))),
        )
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        await saveSpaces();
        const result = await invoke(
          connection ? "profile.app.setup" : "profile.app.create",
          connection
            ? { appId: connection.id, tokenHash }
            : { name: name.trim(), avatarUrl, spaceIds: spaces, tokenHash },
        );
        handoff.current = appConnectionPrompt(name.trim(), `${window.location.origin}/apps/setup/${code}`);
        setupCode.current = null;
        if (!personId) setCreatedId(result.contactId as string);
        return handoff.current;
      };
      // Start the clipboard operation in the click, retaining Safari's user gesture.
      const text = prepare();
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write)
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": text.then((value) => new Blob([value], { type: "text/plain" })) }),
        ]);
      else await navigator.clipboard.writeText(await text);
      setCopied(true);
    });
  return {
    listing,
    connection,
    spaces,
    setSpaces,
    busy,
    error,
    copied,
    createdId,
    saveSpaces,
    copy,
    retry: () => setAttempt((value) => value + 1),
    revoke: () =>
      run(async () => {
        if (invoke && connection) {
          await invoke("profile.app.revoke", { appId: connection.id });
          setConnection({ ...connection, status: "revoked", spaceIds: [] });
          setSpaces([]);
        }
      }),
    restore: (app: AppConnection, onSaved: (id: string) => void) =>
      run(async () => {
        if (invoke) {
          const result = await invoke("profile.app.restore", { appId: app.id });
          onSaved(result.contactId as string);
        }
      }),
  };
}
