"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { draftContentKey, type CloudDraftData, type CloudDraftState } from "@zo-feed/contracts";
import { startPolling } from "./poll-activity";
import type { StudioActions } from "./use-studio-actions";

/** Serialize autosaves with the send/discard tombstone, including writes already in flight. */
export class DraftSession {
  revision = 0;
  closed = false;
  /**
   * The other device's draft while the person chooses which to keep. This is
   * the only place a conflict is kept; it ends when a choice is applied.
   */
  conflict: CloudDraftState | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    readonly actions: StudioActions,
    readonly key: string,
  ) {}
  async read() {
    const state = (await this.actions("studio.draft.read", { key: this.key })).data as CloudDraftState;
    this.revision = state.revision;
    return state;
  }
  /** Autosaves, unless a conflict is waiting for the person to choose. */
  save(draft: CloudDraftData | null): Promise<CloudDraftState> {
    return this.enqueue(async () => (this.conflict ? this.conflict : this.write(draft)));
  }
  /**
   * Keeps this draft over a conflict. The conflict stays until the server
   * takes it, so a failed save leaves the choice open.
   */
  keep(draft: CloudDraftData | null): Promise<CloudDraftState> {
    return this.enqueue(() => this.write(draft));
  }
  async clear() {
    const result = await this.save(null);
    this.closed = !result.conflict;
    return result;
  }
  private enqueue(work: () => Promise<CloudDraftState>) {
    const next = this.queue
      .catch(() => {})
      .then(() => (this.closed ? { revision: this.revision, draft: null } : work()));
    this.queue = next;
    return next;
  }
  private async write(draft: CloudDraftData | null) {
    if (
      draft &&
      !draft.text.trim() &&
      !draft.parts.length &&
      !draft.references.length &&
      !draft.artifactIds.length &&
      !draft.files.length &&
      !draft.quotedPostId
    )
      draft = null;
    const state = (
      await this.actions("studio.draft.save", {
        key: this.key,
        revision: this.revision,
        draft,
      })
    ).data as CloudDraftState;
    this.revision = state.revision;
    this.conflict = state.conflict ? state : null;
    return state;
  }
}
interface Options {
  actions: StudioActions;
  key: string | null;
  token: string;
  enabled: boolean;
  capture: () => Promise<CloudDraftData | null>;
  restore: (data: CloudDraftData | null, stillCurrent?: () => boolean) => Promise<void | boolean>;
  restoreEmpty?: boolean;
  paused?: boolean | undefined;
  hasLocalDraft?: boolean;
  /**
   * The person started typing before the saved draft arrived. An empty saved
   * draft (none, or one already sent or discarded) then leaves their text as
   * it is; a different saved draft still asks which to keep.
   */
  editedBeforeLoad?: boolean;
}
type Identity = { key: string | null; enabled: boolean; actions: StudioActions };
type Session = DraftSession & {
  identity: Identity;
  capture: Options["capture"];
  token: string;
  savedToken: string;
  busy: boolean;
  loaded: boolean;
  /** What stops this draft syncing, shown with a way to fix it. */
  problem: string | null;
  /** The conflict choice being applied; a newer choice replaces it. */
  resolving: string | null;
  load: () => Promise<void>;
};
/** What the screen shows of one session; it never outlives that session. */
type View = Pick<Session, "identity" | "loaded" | "conflict" | "problem" | "resolving">;
const CONFLICT = "This draft changed on another device. Choose which version to keep.";
export function useSyncedDraft(options: Options) {
  const identity = useMemo<Identity>(
    () => ({
      key: options.key,
      enabled: options.enabled,
      actions: options.actions,
    }),
    [options.key, options.enabled, options.actions],
  );
  const sessions = useRef(new WeakMap<Identity, Session>());
  const callbacks = useRef(options),
    activeSession = useRef<Session | null>(null);
  const getSession = () => sessions.current.get(identity);
  const [view, setView] = useState<View | null>(null);
  // Another draft's session, even one that failed to load, shows nothing here.
  const shown = view?.identity === identity ? view : null;
  useLayoutEffect(() => {
    callbacks.current = options;
    const current = sessions.current.get(identity);
    activeSession.current = current ?? null;
    if (current) {
      current.capture = options.capture;
      current.token = options.token;
    }
  });
  /** Shows the session's sync state, if it's still the one on screen. */
  const show = useCallback((current: Session) => {
    if (activeSession.current !== current) return;
    const { identity, loaded, conflict, problem, resolving } = current;
    setView({ identity, loaded, conflict, problem, resolving });
  }, []);
  const report = useCallback(
    (current: Session, state: CloudDraftState) => {
      current.problem = state.conflict ? CONFLICT : null;
      show(current);
    },
    [show],
  );
  useEffect(() => {
    if (!identity.enabled || !identity.key) return;
    const current: Session = Object.assign(new DraftSession(identity.actions, identity.key), {
      identity,
      capture: callbacks.current.capture,
      token: callbacks.current.token,
      savedToken: "",
      busy: false,
      loaded: false,
      problem: null,
      resolving: null,
      load: async () => {},
    });
    sessions.current.set(identity, current);
    activeSession.current = current;
    let active = true;
    const valid = () => active && activeSession.current === current;
    current.load = async () => {
      try {
        const state = await current.read();
        if (!valid()) return;
        current.problem = null;
        current.conflict = null;
        const typedOverEmpty = callbacks.current.editedBeforeLoad === true && !state.draft;
        if (callbacks.current.hasLocalDraft && state.revision > 0 && !typedOverEmpty) {
          let same = false;
          try {
            same = draftContentKey(await current.capture()) === draftContentKey(state.draft);
          } catch {}
          if (!valid()) return;
          if (!same) {
            current.conflict = { ...state, conflict: true };
            current.loaded = true;
            report(current, current.conflict);
            return;
          }
        }
        if (!typedOverEmpty && (state.draft || state.revision > 0 || callbacks.current.restoreEmpty))
          await callbacks.current.restore(state.draft);
        if (valid()) {
          current.loaded = true;
          show(current);
        }
      } catch {
        if (valid()) {
          current.problem = "Draft sync is unavailable. Your draft is kept on this device; reconnect to sync it.";
          show(current);
        }
      }
    };
    void current.load();
    return () => {
      active = false;
      if (current.loaded && !current.closed && !current.conflict)
        void current
          .capture()
          .then((data) => current.save(data))
          .catch(() => {});
    };
    // A session belongs to exactly one destination and opening; callbacks update separately.
  }, [identity, show, report]);
  const loaded = shown?.loaded === true,
    conflicted = !!shown?.conflict;
  useEffect(() => {
    const current = sessions.current.get(identity);
    if (!current || !loaded || conflicted || options.paused) return;
    if (current.closed) {
      if (current.token === current.savedToken) return;
      current.closed = false;
    }
    const timer = setTimeout(() => {
      const token = current.token;
      current.busy = true;
      void current
        .capture()
        .then((data) => (current.token === token && !current.closed ? current.save(data) : null))
        .then((state) => {
          if (!state) return;
          current.savedToken = token;
          report(current, state);
        })
        .catch(() => {
          current.problem = "Draft sync failed. Your draft is kept on this device. Try again when connected.";
          show(current);
        })
        .finally(() => {
          current.busy = false;
        });
    }, 600);
    return () => clearTimeout(timer);
  }, [identity, options.token, options.paused, loaded, conflicted, show, report]);
  useEffect(() => {
    const current = sessions.current.get(identity);
    if (!current || !loaded) return;
    const refresh = async () => {
      if (
        current.closed ||
        current.busy ||
        current.conflict ||
        current.resolving ||
        current.token !== current.savedToken ||
        callbacks.current.paused
      )
        return;
      try {
        const state = (await current.actions("studio.draft.read", { key: current.key })).data as CloudDraftState;
        if (
          activeSession.current !== current ||
          current.busy ||
          current.conflict ||
          current.token !== current.savedToken ||
          state.revision === current.revision
        )
          return;
        const token = current.token;
        const applied = await callbacks.current.restore(
          state.draft,
          () =>
            activeSession.current === current &&
            current.token === token &&
            !current.conflict &&
            !callbacks.current.paused,
        );
        if (applied !== false) current.revision = state.revision;
      } catch {}
    };
    // Every 10 seconds while someone is here; at once when they return.
    return startPolling({
      wait: true,
      delay: () => 10_000,
      check: () => refresh().then(() => false),
    });
  }, [identity, loaded]);
  return {
    ready: (!options.enabled || options.key === null || loaded) && !shown?.resolving,
    problem: shown?.problem ?? null,
    conflict: conflicted,
    source(studioId: string, clientId: string) {
      const session = getSession();
      return session ? { studioId, key: session.key, revision: session.revision, clientId } : undefined;
    },
    async retry() {
      const session = getSession();
      if (!session) return;
      if (!session.loaded) return session.load();
      try {
        report(session, await session.save(await session.capture()));
      } catch {
        session.problem = "Draft sync is still unavailable. Your draft is kept on this device.";
        show(session);
      }
    },
    /**
     * Ends a conflict with the person's choice: their draft, saved over the
     * other device's, or the other device's, put in place of theirs.
     */
    async resolve(keepLocal: boolean) {
      const session = getSession(),
        conflict = session?.conflict;
      if (!session || !conflict) return;
      const choice = crypto.randomUUID();
      session.resolving = choice;
      show(session);
      const current = () => activeSession.current === session && session.resolving === choice;
      try {
        if (keepLocal) {
          const local = await session.capture(),
            data = local ? { ...local, clientId: crypto.randomUUID() } : null;
          const applied = await callbacks.current.restore(data, current);
          if (applied === false || !current()) return;
          report(session, await session.keep(data));
        } else {
          const applied = await callbacks.current.restore(conflict.draft, current);
          if (applied === false || !current() || session.conflict !== conflict) return;
          session.conflict = null;
          session.problem = null;
        }
      } catch {
        session.problem = "This draft couldn't sync. Your local version is preserved. Try again when connected.";
      } finally {
        if (session.resolving === choice) session.resolving = null;
        show(session);
      }
    },
    async clear() {
      const session = getSession();
      if (!session) return;
      session.savedToken = session.token;
      const state = await session.clear();
      report(session, state);
      return state;
    },
    async flush() {
      const session = getSession();
      if (!session || session.closed) return;
      const state = await session.save(await session.capture());
      report(session, state);
      return state;
    },
  };
}
