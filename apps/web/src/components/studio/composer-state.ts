import type { CloudAttachment, CloudPost, CloudResolvedReference, PostPart } from "@zo-feed/contracts";
import type { MentionTag } from "./ui/mentions";
import { pendingFileId } from "./ui/post-parts-editor";
import type { PostProgress } from "./upload-progress";

/** A post being written: new, a reply, a repost, or changes to one already posted. */
export type Draft = {
  /** Tags show as names here; `serializeTags` writes them as @handle for the server. */
  text: string;
  tags?: MentionTag[];
  /**
   * Where the post goes. A reply stays in its Space; a new post starts in the
   * Space you're looking at, or your Home, and you can choose another.
   */
  destinationId: string;
  /** False while a new post is headed for your Home by default, so tagging a Space can place it. */
  chosen?: boolean;
  /**
   * Where the assistant last suggested this new post go, Home included. The
   * post goes there unless you choose, and posting records whether you did.
   */
  suggestedId?: string | undefined;
  /** Only the exact content that was judged may use its automatic placement. */
  suggestedFor?: string | undefined;
  parentId?: string;
  quote?: CloudPost | undefined;
  references: CloudResolvedReference[];
  artifactIds: string[];
  parts?: PostPart[];
  uploadedFiles?: Record<string, string>;
  pendingFiles?: number;
  editing?: { id: string; revision: number; artifacts?: Pick<CloudAttachment, "id" | "name" | "kind" | "mimeType">[] };
  clientId: string;
};

/**
 * The composer's states, the same on the web and iOS (ADR 0060):
 * - `opening`: this device's copy of the draft is being read.
 * - `editing`: being written. Its saved copy may still be arriving.
 * - `recoveringFiles`: some of the draft's files aren't on this device; reselect or discard them.
 * - `conflict`: another device changed the draft; choose which to keep. Draft sync
 *   keeps the conflict, so it's shown over the state underneath (`withConflict`).
 * - `confirmingTags`: tagged people won't see it, or its tags became another
 *   Studio's; posting again confirms.
 * - `uploading`, `posting`: on its way. Nothing can change, close or replace it.
 * - `done`: posted. `closed`: nothing open. `error`: the last post attempt failed.
 */
export const COMPOSER_STATES = [
  "closed",
  "opening",
  "editing",
  "recoveringFiles",
  "conflict",
  "confirmingTags",
  "uploading",
  "posting",
  "done",
  "error",
] as const;
export type ComposerKind = (typeof COMPOSER_STATES)[number];

/** States whose draft can be changed. */
export const COMPOSER_EDITABLE = [
  "editing",
  "recoveringFiles",
  "conflict",
  "confirmingTags",
  "error",
] as const satisfies readonly ComposerKind[];
/** States that Post works from. */
export const COMPOSER_POSTABLE = ["editing", "confirmingTags", "error"] as const satisfies readonly ComposerKind[];
/** A post on its way: it can't be changed, closed or replaced until it's posted or fails. */
export const COMPOSER_SENDING = ["uploading", "posting"] as const satisfies readonly ComposerKind[];

export const isComposer = <K extends ComposerKind>(
  state: ComposerState,
  kinds: readonly K[],
): state is Extract<ComposerState, { kind: K }> => (kinds as readonly ComposerKind[]).includes(state.kind);

/** One opened draft: what's being written, and where it's kept. */
type Opened = {
  /** This opening's id. Async work applies only while it's still the one open. */
  readonly opening: string;
  /** Where the draft syncs, such as `post:<Space id>` or `reply:<Post id>`. */
  readonly key: string;
  readonly mode: "dialog" | "inline";
  readonly draft: Draft;
  /** A new post's files, waiting to upload to wherever the post is placed. */
  readonly files: File[];
  /** This device had a draft of its own when it opened. */
  readonly hasLocal: boolean;
  /** Typing started before the saved draft arrived. */
  readonly typedEarly: boolean;
};

export type ComposerState =
  | { readonly kind: "closed" }
  | (Opened & { readonly kind: "opening" })
  | (Opened & { readonly kind: "editing" })
  | (Opened & { readonly kind: "recoveringFiles" })
  | (Opened & { readonly kind: "conflict"; readonly recovering: boolean })
  | (Opened & { readonly kind: "confirmingTags"; readonly unseen: string[] | null; readonly retagged: string | null })
  | (Opened & { readonly kind: "uploading"; readonly index: number; readonly count: number; readonly fraction: number })
  | (Opened & { readonly kind: "posting"; readonly stage: "placing" | "creating" })
  | { readonly kind: "done"; readonly opening: string }
  | (Opened & { readonly kind: "error"; readonly message: string });

/** What the composer's reducer holds; a conflict comes from draft sync. */
export type ComposerMachine = Exclude<ComposerState, { kind: "conflict" }>;
export type OpenedComposer = Extract<ComposerState, Opened>;

export type ComposerEvent =
  /** A new, reply, repost or edit composer opens, replacing an unsent one. */
  | { type: "open"; opening: string; key: string; mode: Opened["mode"]; draft: Draft }
  /** This device's copy was read: `saved` when it had one. */
  | { type: "deviceCopy"; opening: string; saved?: { draft: Draft; files: File[]; hasLocal: boolean } }
  /** The person changed the draft. Posting asks about tags again. */
  | { type: "edit"; change: (draft: Draft) => Draft; typedEarly?: boolean }
  | { type: "addFiles"; files: File[] }
  | { type: "removeFile"; file: File }
  /** Go on without the files that aren't on this device. */
  | { type: "discardMissing" }
  /** Draft sync put a saved draft in place. */
  | { type: "restored"; opening: string; change: (draft: Draft) => Draft; files: File[] }
  | { type: "post"; opening: string }
  | {
      type: "confirmTags";
      opening: string;
      unseen: string[] | null;
      retagged: string | null;
      change?: (draft: Draft) => Draft;
    }
  | { type: "upload"; opening: string; index: number; count: number; fraction: number }
  /** One file is up: a retry keeps it, and the post stays in its Space. */
  | { type: "uploaded"; opening: string; destinationId: string; uploads: Record<string, string> }
  | { type: "create"; opening: string }
  | { type: "posted"; opening: string }
  | { type: "failed"; opening: string; message: string }
  | { type: "close"; opening: string }
  /** An inline reply opens as the full composer. */
  | { type: "expand" };

const opened = (state: ComposerMachine): state is Extract<ComposerMachine, Opened> => "draft" in state;
const editing = (state: Extract<ComposerMachine, Opened>, change: Partial<Opened>): ComposerMachine => ({
  ...fields(state),
  ...change,
  kind: "editing",
});
function fields(state: Extract<ComposerState, Opened>): Opened {
  const { opening, key, mode, draft, files, hasLocal, typedEarly } = state;
  return { opening, key, mode, draft, files, hasLocal, typedEarly };
}
/** Files the draft had that this device hasn't got back yet. */
const missing = (draft: Draft, files: File[]) => (draft.pendingFiles ?? 0) > files.length;

/**
 * The composer's one transition function. An event that doesn't apply to the
 * current state, or carries another opening's id, leaves it as it is: that's
 * how a stale upload or save can't write into a newer draft.
 */
export function composerReducer(state: ComposerMachine, event: ComposerEvent): ComposerMachine {
  if ("opening" in event && event.type !== "open" && (!("opening" in state) || state.opening !== event.opening))
    return state;
  switch (event.type) {
    case "open":
      // A post on its way keeps its composer until it's posted (the caller says why).
      if (isComposer(state, COMPOSER_SENDING)) return state;
      return {
        kind: "opening",
        opening: event.opening,
        key: event.key,
        mode: event.mode,
        draft: event.draft,
        files: [],
        hasLocal: false,
        typedEarly: false,
      };
    case "deviceCopy": {
      if (state.kind !== "opening") return state;
      if (!event.saved) return { ...state, kind: "editing" };
      const { draft, files, hasLocal } = event.saved;
      return { ...state, draft, files, hasLocal, kind: missing(draft, files) ? "recoveringFiles" : "editing" };
    }
    case "edit":
      if (!isComposer(state, COMPOSER_EDITABLE)) return state;
      return {
        ...fields(state),
        draft: event.change(state.draft),
        typedEarly: state.typedEarly || event.typedEarly === true,
        kind: state.kind === "recoveringFiles" ? "recoveringFiles" : "editing",
      };
    case "addFiles": {
      if (!isComposer(state, COMPOSER_EDITABLE)) return state;
      const files = [...state.files, ...event.files];
      return {
        ...fields(state),
        files,
        kind: state.kind === "recoveringFiles" && missing(state.draft, files) ? "recoveringFiles" : "editing",
      };
    }
    case "removeFile": {
      if (!isComposer(state, COMPOSER_EDITABLE)) return state;
      const id = pendingFileId(event.file);
      return {
        ...fields(state),
        files: state.files.filter((file) => file !== event.file),
        draft: {
          ...state.draft,
          parts: (state.draft.parts ?? []).filter((p) => !("artifactId" in p && p.artifactId === id)),
        },
        kind: state.kind === "recoveringFiles" ? "recoveringFiles" : "editing",
      };
    }
    case "discardMissing": {
      if (state.kind !== "recoveringFiles") return state;
      const available = new Set(state.files.map(pendingFileId));
      return editing(state, {
        draft: {
          ...state.draft,
          pendingFiles: state.files.length,
          parts: (state.draft.parts ?? []).filter(
            (p) => !("artifactId" in p && p.artifactId.startsWith("pending-file:") && !available.has(p.artifactId)),
          ),
        },
      });
    }
    case "restored":
      if (!isComposer(state, COMPOSER_EDITABLE)) return state;
      return editing(state, { draft: event.change(state.draft), files: event.files });
    case "post":
      if (!isComposer(state, COMPOSER_POSTABLE)) return state;
      return { ...fields(state), kind: "posting", stage: "placing" };
    case "confirmTags":
      if (state.kind !== "posting") return state;
      return {
        ...fields(state),
        draft: event.change ? event.change(state.draft) : state.draft,
        kind: "confirmingTags",
        unseen: event.unseen,
        retagged: event.retagged,
      };
    case "upload":
      // Uploads start once the post is placed; progress arriving after that is late.
      if (state.kind !== "uploading" && !(state.kind === "posting" && state.stage === "placing")) return state;
      return { ...fields(state), kind: "uploading", index: event.index, count: event.count, fraction: event.fraction };
    case "uploaded":
      if (state.kind !== "uploading") return state;
      return {
        ...state,
        draft: { ...state.draft, destinationId: event.destinationId, chosen: true, uploadedFiles: event.uploads },
      };
    case "create":
      if (!isComposer(state, COMPOSER_SENDING)) return state;
      return { ...fields(state), kind: "posting", stage: "creating" };
    case "posted":
      if (state.kind !== "posting") return state;
      return { kind: "done", opening: state.opening };
    case "failed":
      if (!isComposer(state, COMPOSER_SENDING)) return state;
      return { ...fields(state), kind: "error", message: event.message };
    case "close":
      if (!opened(state) || isComposer(state, COMPOSER_SENDING)) return state;
      return { kind: "closed" };
    case "expand":
      if (!opened(state) || state.mode === "dialog") return state;
      return { ...state, mode: "dialog" };
  }
}

/** The state shown: a draft sync conflict over a draft that can be changed. */
export function withConflict(state: ComposerMachine, conflict: boolean): ComposerState {
  if (!conflict || !isComposer(state, COMPOSER_EDITABLE)) return state;
  return { ...fields(state), kind: "conflict", recovering: state.kind === "recoveringFiles" };
}

/** The progress bar's stage while a post is on its way. */
export function composerProgress(state: ComposerState): PostProgress | null {
  if (state.kind === "uploading")
    return { phase: "uploading", index: state.index, count: state.count, fraction: state.fraction };
  if (state.kind === "posting" && state.stage === "creating") return { phase: "posting" };
  return null;
}
