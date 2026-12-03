"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CloudActor, CloudChatMessage, CloudResolvedReference, PostPart } from "@zo-feed/contracts";
import { ReferenceBadge } from "./ui/add-picker";
import { useChats } from "./use-chats";
import type { StudioActions } from "./use-studio-actions";
import { useStudioClient } from "./studio-client";
import { useSyncedDraft } from "./use-synced-draft";
import { savePostDraftFiles, loadPostDraftFiles, clearPostDraftFiles } from "./ui/post-draft-files";
import { draftReferences, restoreDraftFiles, syncDraftFiles } from "./ui/synced-draft-files";

/**
 * The Chat seam of the Studio app (ADR 0029): Messages' chats, and the
 * message being written with its context and files. Unsent text is a draft
 * that stays with its chat (ADR 0058).
 */
export function useStudioChat(
  actions: StudioActions,
  options: {
    active: boolean;
    chatId: string | null;
    meId: string;
    studioId?: string;
    busy?: boolean;
    actors: readonly CloudActor[];
    /** Home, where a chat with a person keeps the files you send. */
    homeId?: string;
    setToast: (title: string) => void;
    uploadFiles?: (files: readonly File[], destination: CloudActor) => Promise<string[]>;
  },
) {
  const { meId, actors, setToast } = options;
  const client = useStudioClient();
  const [message, setMessage] = useState("");
  const [chatRefs, setChatRefs] = useState<CloudResolvedReference[]>([]);
  const [chatFiles, setChatFiles] = useState<string[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  /** The message the next send quotes. It stays with the open chat and is not part of the draft. */
  const [replyTo, setReplyTo] = useState<CloudChatMessage | null>(null);
  /** The parts of files uploaded for a send that didn't finish, so a retry sends the same body. */
  const uploadedParts = useRef<PostPart[]>([]);
  const pendingTurn = useRef<string | null>(null);
  // Messages: one chat per Contact (ADR 0029).
  const chats = useChats(actions, { active: options.active, chatId: options.chatId });
  const draftKey = options.active && chats.openChatId ? `chat:${chats.openChatId}` : null;
  const cacheKey = draftKey ? `studiofour:chat-draft:${meId}:${draftKey}` : null;
  const [localLoadedKey, setLocalLoadedKey] = useState<string | null>(null);
  const [hasLocalDraft, setHasLocalDraft] = useState(false);
  const [missingFiles, setMissingFiles] = useState(0);
  // The demo keeps no storage, so each chat's unsent message waits here while another chat is open.
  const demoDrafts = useRef(
    new Map<string, { message: string; references: CloudResolvedReference[]; artifactIds: string[] }>(),
  );
  useEffect(() => {
    if (!cacheKey || !client.demo) return;
    const saved = demoDrafts.current.get(cacheKey);
    if (saved) {
      setMessage(saved.message);
      setChatRefs(saved.references);
      setChatFiles(saved.artifactIds);
    }
  }, [cacheKey, client.demo]);
  useEffect(() => {
    if (!cacheKey || client.demo) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      let saved: {
        message: string;
        references: CloudResolvedReference[];
        artifactIds: string[];
        clientId: string;
        pendingFiles?: number;
      } | null = null;
      try {
        saved = JSON.parse(localStorage.getItem(cacheKey) ?? "null");
      } catch {}
      const files = await loadPostDraftFiles(cacheKey).catch(() => []);
      if (!active) return;
      setMessage(saved?.message ?? "");
      setChatRefs(saved?.references ?? []);
      setChatFiles(saved?.artifactIds ?? []);
      setPendingFiles(files);
      setMissingFiles(Math.max(0, (saved?.pendingFiles ?? 0) - files.length));
      pendingTurn.current = saved?.clientId ?? null;
      setHasLocalDraft(
        !!(saved?.message || saved?.references?.length || saved?.artifactIds?.length || saved?.pendingFiles),
      );
      setLocalLoadedKey(cacheKey);
    })();
    return () => {
      active = false;
    };
  }, [cacheKey, client.demo]);
  useEffect(() => {
    if (!cacheKey || client.demo || localLoadedKey !== cacheKey) return;
    try {
      if (message || chatRefs.length || chatFiles.length || pendingFiles.length || missingFiles)
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
            message,
            references: chatRefs,
            artifactIds: chatFiles,
            clientId: pendingTurn.current ?? (pendingTurn.current = crypto.randomUUID()),
            pendingFiles: pendingFiles.length + missingFiles,
          }),
        );
      else localStorage.removeItem(cacheKey);
    } catch {}
  }, [cacheKey, client.demo, localLoadedKey, message, chatRefs, chatFiles, pendingFiles.length, missingFiles]);
  useEffect(() => {
    if (!cacheKey || client.demo || localLoadedKey !== cacheKey || missingFiles) return;
    if (pendingFiles.length)
      void savePostDraftFiles(cacheKey, pendingFiles).catch(() =>
        setToast("Attachments could not be saved on this device. Keep this Chat open until sent."),
      );
    else void clearPostDraftFiles(cacheKey).catch(() => {});
  }, [cacheKey, client.demo, localLoadedKey, pendingFiles, missingFiles, setToast]);
  const draftSync = useSyncedDraft({
    actions,
    key: draftKey,
    enabled: !client.demo && localLoadedKey === cacheKey,
    paused: options.busy,
    restoreEmpty: true,
    hasLocalDraft,
    token: JSON.stringify([message, chatRefs, chatFiles, pendingFiles.map((f) => [f.name, f.size, f.lastModified])]),
    capture: async () => {
      if (missingFiles) throw new Error("Reselect or discard missing draft attachments before syncing.");
      return {
        text: message,
        clientId: pendingTurn.current ?? (pendingTurn.current = crypto.randomUUID()),
        tags: [],
        parts: [],
        references: draftReferences(chatRefs),
        artifactIds: chatFiles,
        files: await syncDraftFiles(pendingFiles, actions, client),
      };
    },
    restore: async (data, stillCurrent) => {
      const files = data ? await restoreDraftFiles(data.files, actions, client) : [];
      if (stillCurrent && !stillCurrent()) return false;
      setMessage(data?.text ?? "");
      setChatRefs(
        (data?.references ?? []).map((r) => ({ ...r, available: r.available ?? true })) as CloudResolvedReference[],
      );
      setChatFiles(data?.artifactIds ?? []);
      setPendingFiles(files);
      setMissingFiles(0);
      pendingTurn.current = data?.clientId ?? null;
      return true;
    },
  });
  // Chat tags are context, the same references "Add context" finds.
  // Not yourself or anything archived, as on iOS.
  const hiddenKey = [meId, ...actors.filter((a) => a.archived).map((a) => a.id)].join(",");
  const hiddenMentions = useMemo(() => new Set(hiddenKey.split(",")), [hiddenKey]);
  const chatMentions = useCallback(
    async (query: string) =>
      ((await actions("studio.reference.search", { query })).data as CloudResolvedReference[])
        .filter(
          (r): r is CloudResolvedReference & { handle: string } =>
            r.kind !== "artifact" && r.kind !== "post" && !!r.handle && !hiddenMentions.has(r.id),
        )
        .map((r) => ({
          id: r.id,
          label: r.label,
          handle: r.handle,
          badge: <ReferenceBadge reference={r} size={28} />,
          choose: () => setChatRefs((v) => [...v.filter((item) => item.id !== r.id), r]),
        })),
    [actions, hiddenMentions, setChatRefs],
  );
  /** Adds a reference to the message, once. */
  const addChatRef = (r: CloudResolvedReference) => setChatRefs((v) => [...v.filter((item) => item.id !== r.id), r]);
  /** Opening another chat shows its own unsent message, if any; this one keeps its draft. */
  function selectChat() {
    if (client.demo && cacheKey) {
      if (message || chatRefs.length || chatFiles.length)
        demoDrafts.current.set(cacheKey, { message, references: chatRefs, artifactIds: chatFiles });
      else demoDrafts.current.delete(cacheKey);
    }
    clearMessage();
    pendingTurn.current = null;
  }
  function clearMessage() {
    setMessage("");
    setChatFiles([]);
    setChatRefs([]);
    setPendingFiles([]);
    setMissingFiles(0);
    setReplyTo(null);
    uploadedParts.current = [];
  }
  /**
   * A person is sent Posts and Artifacts by reference: they see each one only
   * if their own access lets them, and sending it shares nothing. An Agent
   * gets whatever is picked as context.
   */
  const addChatItem = (r: CloudResolvedReference) => {
    if (chats.transcript?.chat.kind === "person" && r.kind !== "artifact" && r.kind !== "post") return;
    addChatRef(r);
  };
  async function send() {
    if (
      (!client.demo && localLoadedKey !== cacheKey) ||
      missingFiles ||
      !draftSync.ready ||
      draftSync.conflict ||
      (!message.trim() && !chatRefs.length && !chatFiles.length && !pendingFiles.length)
    )
      return;
    const chatId = chats.openChatId;
    if (!chatId) return;
    const clientId = pendingTurn.current ?? crypto.randomUUID();
    pendingTurn.current = clientId;
    let attached = chatFiles;
    if (pendingFiles.length) {
      // A chat with an Agent keeps its files in the Space it works in; one with a person, in your Home.
      const destination = actors.find((a) => a.id === (chats.transcript?.chat.destinationId ?? options.homeId));
      if (!destination || !options.uploadFiles) throw new Error("Files can't be added to this chat.");
      const uploaded = await options.uploadFiles(pendingFiles, destination);
      uploadedParts.current = [
        ...uploadedParts.current,
        ...uploaded.map((artifactId, index): PostPart => {
          const type = pendingFiles[index]?.type ?? "";
          const kind = type.startsWith("image/") ? "image" : type.startsWith("video/") ? "video" : "file";
          return { id: `file:${artifactId}`, kind, artifactId };
        }),
      ];
      attached = [...attached, ...uploaded];
      setChatFiles(attached);
      setPendingFiles([]);
    }
    // Photos and files go as ordered parts after the text; text alone is its own shorthand.
    const text = message.trim();
    const parts: PostPart[] = [
      ...(text ? [{ id: "text", kind: "text" as const, text }] : []),
      ...attached.map(
        (artifactId): PostPart =>
          uploadedParts.current.find((part) => "artifactId" in part && part.artifactId === artifactId) ?? {
            id: `file:${artifactId}`,
            kind: "file",
            artifactId,
          },
      ),
    ];
    const synced = await draftSync.flush();
    if (synced?.conflict)
      throw new Error("This draft changed on another device. Choose which version to keep before sending.");
    await actions(
      "chat.send",
      {
        chatId,
        clientId,
        ...(attached.length ? { body: { version: 1, parts } } : { text: message }),
        references: chatRefs.map(({ kind, id }) => ({ kind, id })),
        ...(replyTo ? { replyToId: replyTo.id } : {}),
        sourceDraft: !client.demo && options.studioId ? draftSync.source(options.studioId, clientId) : undefined,
      },
      clientId,
    );
    pendingTurn.current = null;
    await draftSync.clear();
    if (cacheKey && !client.demo) {
      localStorage.removeItem(cacheKey);
      void clearPostDraftFiles(cacheKey).catch(() => {});
    }
    if (cacheKey) demoDrafts.current.delete(cacheKey);
    setMessage("");
    setChatRefs([]);
    setChatFiles([]);
    setPendingFiles([]);
    setReplyTo(null);
    uploadedParts.current = [];
    await chats.reload();
  }
  /** Changes the words of a message you sent. The chat is read again either way, so a refusal shows what is there. */
  async function editMessage(target: CloudChatMessage, text: string) {
    try {
      await actions("chat.message.edit", { messageId: target.id, text }, crypto.randomUUID());
    } finally {
      await chats.reload();
    }
  }
  /** Takes back a message you sent. */
  async function unsendMessage(target: CloudChatMessage) {
    if (replyTo?.id === target.id) setReplyTo(null);
    try {
      await actions("chat.message.unsend", { messageId: target.id }, crypto.randomUUID());
    } finally {
      await chats.reload();
    }
  }
  /** Sets your reaction to a message, or takes it back. */
  async function reactToMessage(target: CloudChatMessage, emoji: string, active: boolean) {
    try {
      await actions("chat.message.react", { messageId: target.id, emoji, active }, crypto.randomUUID());
    } finally {
      await chats.reload();
    }
  }
  /**
   * The person changed the message: it shows, and while it has text the
   * Chat's other people see them typing (ticket 25). A draft restored, sent
   * or cleared is not typing.
   */
  const { typed } = chats;
  const typeMessage = useCallback(
    (text: string) => {
      setMessage(text);
      if (text.trim()) typed();
    },
    [typed],
  );
  return {
    chats,
    editMessage,
    unsendMessage,
    reactToMessage,
    message,
    setMessage,
    typeMessage,
    chatRefs,
    setChatRefs,
    addChatRef,
    addChatItem,
    replyTo,
    setReplyTo,
    chatFiles,
    setChatFiles,
    hiddenMentions,
    chatMentions,
    selectChat,
    clearMessage,
    send,
    draftSync,
    pendingFiles,
    setPendingFiles,
    missingFiles,
    setMissingFiles,
    draftReady: client.demo || (localLoadedKey === cacheKey && draftSync.ready),
  };
}
