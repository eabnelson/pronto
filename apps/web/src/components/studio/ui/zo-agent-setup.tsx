"use client";
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";

import {
  ZO_AGENT_ACCESS_NOTE,
  ZO_AGENT_NAME_MAX,
  ZO_SETUP_POLL_MS,
  zoJobNote,
  zoSignInLead,
  zoSignInWaiting,
  type ZoAgentChoice,
  type ZoSetupOptions,
  type ZoSetupFlowKind,
  type ZoSetupView,
  type ZoSignInPurpose,
} from "../../../shared/zo-setup";
import { ZoSetupRequestError, type ZoSetupApi } from "../zo-setup-client";
import { IdentityBadge } from "./identity-badge";
import { Button } from "./primitives";
import { acceptsPhoto, PHOTO_OPEN_ERROR, PHOTO_TYPE_ERROR, squarePhoto } from "./square-photo";
import { Select } from "./select";
import s from "../studio-app.module.css";

/**
 * Add contact → Agent → Zo (pronto-zo-reset ticket 06), and Repair and
 * Remove on a Zo Agent's Edit contact. The whole flow is one value (ADR
 * 0060), with the server's state names; iOS mirrors it as one Swift enum
 * (ticket 09). `picking` and `naming` are the two halves of the server's
 * `choosing`.
 */
type SigningIn = Extract<ZoSetupView, { state: "signing_in" }>;
type Job = Extract<ZoSetupView, { state: "installing" | "verifying" | "repairing" | "removing" }>;

/** The Zo agent picked: the Owner's own default one, an existing one, or a new one. */
export type ZoPick =
  { kind: "default" | "existing"; zoAgentId: string; name: string } | { kind: "new"; name: string; model: string };

export type ZoSetupFlow = (
  | { kind: "starting"; purpose: ZoSignInPurpose }
  | { kind: "signing_in"; setup: SigningIn }
  | {
      kind: "picking";
      setupId: string;
      expiresAt: string;
      options: ZoSetupOptions | null;
      workspaceId: string | null;
      pick: ZoPick | null;
      notice: string | null;
      /** An agent already connected that the Owner can repair with this sign-in. */
      connected: { installationId: string; name: string } | null;
    }
  | {
      kind: "naming";
      setupId: string;
      expiresAt: string;
      options: ZoSetupOptions;
      workspaceId: string;
      pick: ZoPick;
      name: string;
      photo: string | null;
      notice: string | null;
    }
  | { kind: "installing" | "verifying" | "repairing" | "removing"; setup: Job }
  | { kind: "ready"; setup: Extract<ZoSetupView, { state: "ready" }> }
  | { kind: "failed"; setup: Extract<ZoSetupView, { state: "failed" }> }
  | { kind: "removed"; setup: Extract<ZoSetupView, { state: "removed" }> }
  | {
      kind: "error";
      purpose: ZoSignInPurpose;
      message: string;
      /** The setup it happened in, to read again; null when no sign-in started. */
      setupId: string | null;
    }
) &
  // Every state has one of the shared names, which iOS's enum uses too.
  { kind: ZoSetupFlowKind };

/** The flow a server view puts the screen in; a choice in progress stays as it is. */
export function flowFromView(view: ZoSetupView, current?: ZoSetupFlow): ZoSetupFlow {
  switch (view.state) {
    case "signing_in":
      return { kind: "signing_in", setup: view };
    case "choosing":
      if ((current?.kind === "picking" || current?.kind === "naming") && current.setupId === view.id) return current;
      return {
        kind: "picking",
        setupId: view.id,
        expiresAt: view.expiresAt,
        options: null,
        workspaceId: null,
        pick: null,
        notice: null,
        connected: null,
      };
    case "installing":
    case "verifying":
    case "repairing":
    case "removing":
      return { kind: view.state, setup: view };
    case "ready":
      return { kind: "ready", setup: view };
    case "failed":
      return { kind: "failed", setup: view };
    case "removed":
      return { kind: "removed", setup: view };
  }
}

/** The pick the Owner starts with: their own default agent, preselected, or the first one they can use. */
/**
 * The Owner's own default agent, preselected while it isn't connected. Once it
 * is, nothing is: whichever agent happened to be listed next isn't a choice
 * Zo Feed should make for them.
 */
export function defaultPick(options: ZoSetupOptions): ZoPick | null {
  const agent = options.agents.find((item) => item.isDefault && !item.connected);
  return agent ? { kind: "default", zoAgentId: agent.id, name: agent.name } : null;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

type Action =
  | { type: "flow"; flow: ZoSetupFlow }
  | { type: "view"; view: ZoSetupView }
  | { type: "options"; setupId: string; options: ZoSetupOptions }
  | { type: "pick"; pick: ZoPick }
  | { type: "workspace"; workspaceId: string }
  | { type: "name"; name: string }
  | { type: "photo"; photo: string | null }
  | { type: "notice"; notice: string | null; connected?: { installationId: string; name: string } | null }
  | { type: "back" }
  | { type: "next" };

function reduce(flow: ZoSetupFlow, action: Action): ZoSetupFlow {
  switch (action.type) {
    case "flow":
      return action.flow;
    case "view":
      return flowFromView(action.view, flow);
    case "options":
      if (flow.kind !== "picking" || flow.setupId !== action.setupId) return flow;
      return {
        ...flow,
        options: action.options,
        workspaceId: action.options.workspaceId,
        pick: flow.pick && flow.workspaceId === action.options.workspaceId ? flow.pick : defaultPick(action.options),
      };
    case "pick":
      return flow.kind === "picking" ? { ...flow, pick: action.pick, notice: null, connected: null } : flow;
    case "workspace":
      return flow.kind === "picking"
        ? { ...flow, workspaceId: action.workspaceId, options: null, pick: null, notice: null, connected: null }
        : flow;
    case "name":
      return flow.kind === "naming" ? { ...flow, name: action.name } : flow;
    case "photo":
      return flow.kind === "naming" ? { ...flow, photo: action.photo } : flow;
    case "notice":
      if (flow.kind === "picking") return { ...flow, notice: action.notice, connected: action.connected ?? null };
      return flow.kind === "naming" ? { ...flow, notice: action.notice } : flow;
    case "back":
      return flow.kind === "naming"
        ? {
            kind: "picking",
            setupId: flow.setupId,
            expiresAt: flow.expiresAt,
            options: flow.options,
            workspaceId: flow.workspaceId,
            pick: flow.pick,
            notice: null,
            connected: null,
          }
        : flow;
    case "next":
      if (flow.kind !== "picking" || !flow.options || !flow.pick || !flow.workspaceId) return flow;
      return {
        kind: "naming",
        setupId: flow.setupId,
        expiresAt: flow.expiresAt,
        options: flow.options,
        workspaceId: flow.workspaceId,
        pick: flow.pick,
        name: (flow.pick.name || "Zo").slice(0, ZO_AGENT_NAME_MAX),
        photo: null,
        notice: null,
      };
  }
}

/** What the setup is for: a new install, or a repair or removal of an installation. */
export type ZoSetupMode = { kind: "install" } | { kind: "repair" | "remove"; installationId: string };

/**
 * Runs the flow against the API: starts the sign-in, polls while Zo or the
 * job is busy, and applies each answer only while it is still the current
 * request (a generation token), so a stale poll never overwrites a choice.
 */
export function ZoAgentSetup({
  api,
  mode,
  onDone,
  onOpenContact,
  onAgent,
  onRemoved,
}: {
  api: ZoSetupApi;
  mode: ZoSetupMode;
  /** Closes the flow; `contactId` is the Agent's Contact once one exists. */
  onDone: (contactId: string | null) => void;
  onOpenContact?: ((contactId: string) => void) | undefined;
  /** The Agent's Contact, once setup has made it. */
  onAgent?: ((contactId: string) => void) | undefined;
  /** Once the removal is done: Delete contact goes on to delete the Contact, in place of the removed screen. */
  onRemoved?: (() => void) | undefined;
}) {
  const purpose: ZoSignInPurpose = mode.kind;
  const [flow, dispatch] = useReducer(reduce, { kind: "starting", purpose });
  // The host's callbacks and mode change identity with each render; the flow reads the latest ones.
  const host = useRef({ onDone, onAgent, onRemoved, mode });
  const done = useCallback((contactId: string | null) => host.current.onDone(contactId), []);
  const [busy, setBusy] = useState(false);
  // A missed poll retries on the next tick.
  const [tick, setTick] = useState(0);
  const generation = useRef(0);
  const current = useRef(flow);
  // Kept current after each render, before the effects below read them.
  useEffect(() => {
    host.current = { onDone, onAgent, onRemoved, mode };
    current.current = flow;
  });
  const fail = (error: unknown) =>
    error instanceof Error && error.message ? error.message : "Zo setup couldn’t finish that just now. Try again.";
  const setupIdOf = (value: ZoSetupFlow) =>
    value.kind === "signing_in" || "setup" in value
      ? (value as { setup: { id: string } }).setup.id
      : value.kind === "picking" || value.kind === "naming"
        ? value.setupId
        : value.kind === "error"
          ? value.setupId
          : null;

  /** Runs one request; its answer applies only if nothing newer started since. */
  const run = useCallback(
    async (work: () => Promise<ZoSetupView | null>, onError?: (error: unknown) => void) => {
      const mine = ++generation.current;
      setBusy(true);
      try {
        const view = await work();
        if (mine !== generation.current) return;
        if (view) dispatch({ type: "view", view });
        else done(null);
      } catch (error) {
        if (mine !== generation.current) return;
        if (onError) onError(error);
        else
          dispatch({
            type: "flow",
            flow: { kind: "error", purpose, message: fail(error), setupId: setupIdOf(current.current) },
          });
      } finally {
        if (mine === generation.current) setBusy(false);
      }
    },
    [done, purpose],
  );

  // Tells the host once the Agent exists, so closing the dialog still shows it.
  const agentContact = "setup" in flow ? (flow.setup.agent?.contactId ?? null) : null;
  useEffect(() => {
    if (agentContact) host.current.onAgent?.(agentContact);
  }, [agentContact]);
  const removed = flow.kind === "removed";
  useEffect(() => {
    if (removed) host.current.onRemoved?.();
  }, [removed]);
  // Leaving while Zo waits on a sign-in or a choice ends that sign-in, rather than leaving it to expire.
  useEffect(
    () => () => {
      const now = current.current;
      const id =
        now.kind === "signing_in" ? now.setup.id : now.kind === "picking" || now.kind === "naming" ? now.setupId : null;
      if (id) void api.cancel(id).catch(() => undefined);
    },
    [api],
  );

  const begin = useCallback(() => {
    const now = host.current.mode;
    void run(async () =>
      now.kind === "install"
        ? await api.start()
        : now.kind === "repair"
          ? await api.repair(now.installationId)
          : await api.remove(now.installationId),
    );
  }, [api, run]);
  // Starts once: a remount in development keeps the sign-in it already started.
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      begin();
    }
  }, [begin]);

  // Polls while the sign-in waits or the job runs.
  const pollId =
    flow.kind === "signing_in"
      ? flow.setup.id
      : ["installing", "verifying", "repairing", "removing"].includes(flow.kind)
        ? (flow as { setup: Job }).setup.id
        : null;
  const pollKind = flow.kind === "signing_in" ? "signing_in" : "job";
  useEffect(() => {
    if (!pollId) return;
    const mine = generation.current;
    const timer = setTimeout(() => {
      void api
        .read(pollId)
        .then((view) => {
          if (mine === generation.current) dispatch({ type: "view", view });
        })
        .catch(() => {
          // A missed poll is retried on the next tick.
          if (mine === generation.current) setTick((n) => n + 1);
        });
    }, ZO_SETUP_POLL_MS[pollKind]);
    return () => clearTimeout(timer);
  }, [api, flow, pollId, pollKind, tick]);

  // Back from Zo's tab: the sign-in finished there, so read it at once instead of at the next tick.
  const signingInId = flow.kind === "signing_in" ? flow.setup.id : null;
  useEffect(() => {
    if (!signingInId) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const mine = generation.current;
      void api
        .read(signingInId)
        .then((view) => {
          if (mine === generation.current) dispatch({ type: "view", view });
        })
        .catch(() => undefined);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [api, signingInId]);

  // Loads what to pick from once signed in, and again when the workspace changes.
  const optionsFor =
    flow.kind === "picking" && flow.options === null ? `${flow.setupId}:${flow.workspaceId ?? ""}` : null;
  useEffect(() => {
    if (!optionsFor || flow.kind !== "picking") return;
    const mine = generation.current;
    const { setupId, workspaceId } = flow;
    void api
      .options(setupId, workspaceId ?? undefined)
      .then((options) => {
        if (mine === generation.current) dispatch({ type: "options", setupId, options });
      })
      .catch((error: unknown) => {
        if (mine === generation.current)
          dispatch({ type: "flow", flow: { kind: "error", purpose, message: fail(error), setupId } });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when the setup or workspace changes
  }, [api, optionsFor]);

  const actions: ZoSetupActions = {
    pick: (pick) => dispatch({ type: "pick", pick }),
    workspace: (workspaceId) => {
      ++generation.current;
      dispatch({ type: "workspace", workspaceId });
    },
    next: () => dispatch({ type: "next" }),
    back: () => dispatch({ type: "back" }),
    name: (name) => dispatch({ type: "name", name }),
    photo: (photo) => dispatch({ type: "photo", photo }),
    notice: (notice) => dispatch({ type: "notice", notice }),
    connect: () => {
      const now = current.current;
      if (now.kind !== "naming" || busy) return;
      const agent: ZoAgentChoice =
        now.pick.kind === "new"
          ? { kind: "new", name: now.pick.name, model: now.pick.model }
          : now.pick.kind === "default"
            ? { kind: "default" }
            : { kind: "existing", zoAgentId: now.pick.zoAgentId };
      void run(
        async () =>
          await api.choose(now.setupId, {
            workspaceId: now.workspaceId,
            agent,
            profile: { name: now.name.trim(), ...(now.photo ? { photo: now.photo } : {}) },
          }),
        (error) => {
          if (error instanceof ZoSetupRequestError && error.connected) {
            dispatch({ type: "back" });
            dispatch({
              type: "notice",
              notice: error.message,
              connected: { installationId: error.connected.installationId, name: error.connected.name },
            });
          } else dispatch({ type: "notice", notice: fail(error) });
        },
      );
    },
    repairConnected: (installationId) => {
      const now = current.current;
      if (now.kind !== "picking" || busy) return;
      void run(
        async () => await api.repair(installationId, now.setupId),
        (error) => dispatch({ type: "notice", notice: fail(error) }),
      );
    },
    cancel: () => {
      const now = current.current;
      const id =
        now.kind === "signing_in" ? now.setup.id : now.kind === "picking" || now.kind === "naming" ? now.setupId : null;
      if (!id) {
        done(null);
        return;
      }
      void run(
        async () => {
          await api.cancel(id);
          return null;
        },
        () => done(null),
      );
    },
    signInAgain: () => {
      // Zo signed Zo Feed in as something that can't install: end that sign-in and start a new one.
      const now = current.current;
      if (now.kind !== "picking" || busy) return;
      void run(async () => {
        await api.cancel(now.setupId).catch(() => null);
        return await api.start();
      });
    },
    retry: () => {
      const now = current.current;
      if (now.kind === "failed" && now.setup.retry === "repair") void run(async () => await api.repair(now.setup.id));
      else if (now.kind === "failed") void run(async () => await api.start(now.setup.id));
      else if (now.kind === "error" && now.setupId) void run(async () => await api.read(now.setupId!));
      else begin();
    },
    done: () => {
      const now = current.current;
      done("setup" in now && now.setup.agent ? now.setup.agent.contactId : null);
    },
    open: () => {
      const now = current.current;
      const contactId = "setup" in now ? now.setup.agent?.contactId : null;
      if (contactId && onOpenContact) onOpenContact(contactId);
      else actions.done();
    },
  };
  return <ZoSetupPanel flow={flow} busy={busy} actions={actions} canOpen={!!onOpenContact} />;
}

export interface ZoSetupActions {
  pick: (pick: ZoPick) => void;
  workspace: (workspaceId: string) => void;
  next: () => void;
  back: () => void;
  name: (name: string) => void;
  photo: (photo: string | null) => void;
  notice: (notice: string | null) => void;
  connect: () => void;
  repairConnected: (installationId: string) => void;
  cancel: () => void;
  signInAgain: () => void;
  retry: () => void;
  done: () => void;
  open: () => void;
}

/** The setup screens, from the one flow value: the app's flow and the design catalog both render it. */
export function ZoSetupPanel({
  flow,
  busy = false,
  actions,
  canOpen = true,
}: {
  flow: ZoSetupFlow;
  busy?: boolean;
  actions: ZoSetupActions;
  canOpen?: boolean;
}) {
  const upload = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);
  const choosePhoto = async (file: File) => {
    if (!acceptsPhoto(file)) {
      actions.notice(PHOTO_TYPE_ERROR);
      return;
    }
    setPreparing(true);
    try {
      actions.photo(await squarePhoto(file));
      actions.notice(null);
    } catch {
      actions.notice(PHOTO_OPEN_ERROR);
    } finally {
      setPreparing(false);
    }
  };
  switch (flow.kind) {
    case "starting":
      return (
        <section className={s.field} aria-label="Zo setup" aria-busy="true">
          <p role="status">{flow.purpose === "install" ? "Starting a Zo sign-in…" : "Starting a fresh Zo sign-in…"}</p>
        </section>
      );
    case "error":
      return (
        <section className={s.field} aria-label="Zo setup">
          <div className={s.identityError} role="alert">
            <p>{flow.message}</p>
          </div>
          <div className={s.dialogFooter}>
            <Button onClick={actions.done}>Close</Button>
            <Button variant="primary" onClick={actions.retry}>
              Try again
            </Button>
          </div>
        </section>
      );
    case "signing_in": {
      const what =
        flow.setup.purpose === "install"
          ? "connect one of your Zo agents"
          : flow.setup.purpose === "repair"
            ? `repair ${flow.setup.agent?.name ?? "this Agent"}`
            : `remove ${flow.setup.agent?.name ?? "this Agent"} from Zo`;
      return (
        <section className={s.field} aria-label="Sign in to Zo">
          <h3 className={s.sectionLabel}>Sign in to Zo</h3>
          <p>{zoSignInLead(what)}</p>
          <div className={s.profileControls}>
            <a
              className={`${s.button} ${s.primary}`}
              href={flow.setup.signInUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Continue to Zo
            </a>
          </div>
          <p className={s.muted} role="status">
            {zoSignInWaiting(time(flow.setup.expiresAt))}
          </p>
          <div className={s.dialogFooter}>
            <span />
            <Button disabled={busy} onClick={actions.cancel}>
              Cancel
            </Button>
          </div>
        </section>
      );
    }
    case "picking": {
      const options = flow.options;
      const workspaces = options?.workspaces ?? [];
      const chosenWorkspace = workspaces.find((item) => item.id === flow.workspaceId);
      const models = options?.models ?? [];
      const isNew = flow.pick?.kind === "new";
      return (
        <section className={s.field} aria-label="Pick a Zo agent">
          <h3 className={s.sectionLabel}>Pick a Zo agent</h3>
          {options === null ? (
            <p role="status" aria-busy="true">
              Loading your Zo agents…
            </p>
          ) : (
            <>
              {workspaces.length > 1 && (
                <label className={s.field}>
                  Zo workspace
                  <Select value={flow.workspaceId ?? ""} onChange={(event) => actions.workspace(event.target.value)}>
                    {workspaces.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              {chosenWorkspace && !chosenWorkspace.canInstall && (
                <div className={s.identityError} role="alert">
                  <p>{chosenWorkspace.reason}</p>
                </div>
              )}
              {chosenWorkspace?.canInstall !== false && (
                <fieldset className={s.settingsChoices} style={{ padding: 0 }} disabled={busy}>
                  <legend className={s.settingsGroupTitle}>Which Zo agent?</legend>
                  <div role="radiogroup" aria-label="Which Zo agent?">
                    {options.agents.map((agent) =>
                      agent.connected ? (
                        <div key={agent.id} className={s.settingsChoice}>
                          <span>
                            <strong>{agent.name}</strong>
                            <small>Already connected as {agent.connected.name}.</small>
                          </span>
                          <Button
                            className={s.smallButton}
                            disabled={busy}
                            onClick={() => actions.repairConnected(agent.connected!.installationId)}
                          >
                            Repair
                          </Button>
                        </div>
                      ) : (
                        <label key={agent.id} className={s.settingsChoice}>
                          <span>
                            <strong>{agent.name}</strong>
                            <small>
                              {agent.isDefault
                                ? "Your agent. It acts with your Zo access."
                                : agent.model
                                  ? `An agent in this workspace · ${agent.model}`
                                  : "An agent in this workspace"}
                            </small>
                          </span>
                          <input
                            type="radio"
                            className={s.choiceRadio}
                            name="zo-agent"
                            checked={flow.pick?.kind !== "new" && flow.pick?.zoAgentId === agent.id}
                            onChange={() =>
                              actions.pick({
                                kind: agent.isDefault ? "default" : "existing",
                                zoAgentId: agent.id,
                                name: agent.name,
                              })
                            }
                          />
                        </label>
                      ),
                    )}
                    <label className={s.settingsChoice}>
                      <span>
                        <strong>A new agent</strong>
                        <small>Zo makes a new agent just for this, with a name and a model.</small>
                      </span>
                      <input
                        type="radio"
                        className={s.choiceRadio}
                        name="zo-agent"
                        checked={isNew}
                        onChange={() => actions.pick({ kind: "new", name: "", model: models[0]?.id ?? "" })}
                      />
                    </label>
                  </div>
                </fieldset>
              )}
              {isNew && flow.pick?.kind === "new" && (
                <>
                  <label className={s.field}>
                    New agent’s name in Zo
                    <input
                      className={s.input}
                      value={flow.pick.name}
                      maxLength={200}
                      placeholder="Zo Feed helper"
                      onChange={(event) =>
                        actions.pick({
                          kind: "new",
                          name: event.target.value,
                          model: (flow.pick as { model: string }).model,
                        })
                      }
                    />
                  </label>
                  {models.length > 0 ? (
                    <label className={s.field}>
                      Model
                      <Select
                        value={flow.pick.model}
                        onChange={(event) =>
                          actions.pick({
                            kind: "new",
                            name: (flow.pick as { name: string }).name,
                            model: event.target.value,
                          })
                        }
                      >
                        {models.map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.label}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ) : (
                    <p className={s.muted}>
                      Zo’s models couldn’t be loaded. Pick an existing agent instead, or try again later.
                    </p>
                  )}
                </>
              )}
              <p className={s.muted}>{ZO_AGENT_ACCESS_NOTE}</p>
            </>
          )}
          {flow.notice && (
            <div className={s.identityError} role="alert">
              <p>{flow.notice}</p>
              {flow.connected && (
                <Button
                  className={s.smallButton}
                  disabled={busy}
                  onClick={() => actions.repairConnected(flow.connected!.installationId)}
                >
                  Repair {flow.connected.name}
                </Button>
              )}
            </div>
          )}
          <div className={s.dialogFooter}>
            <Button disabled={busy} onClick={actions.cancel}>
              Cancel
            </Button>
            {chosenWorkspace?.canInstall === false ? (
              <Button variant="primary" disabled={busy} onClick={actions.signInAgain}>
                Sign in again
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={
                  busy || !flow.pick || (flow.pick.kind === "new" && (!flow.pick.name.trim() || !flow.pick.model))
                }
                onClick={actions.next}
              >
                Next
              </Button>
            )}
          </div>
        </section>
      );
    }
    case "naming":
      return (
        <section className={s.field} aria-label="Name your Agent">
          <h3 className={s.sectionLabel}>Name your Agent</h3>
          <p className={s.muted}>
            This is how {flow.pick.name || "your Zo agent"} shows in Zo Feed. People tag it and message it by this name.
          </p>
          <div className={s.identityAvatar}>
            <IdentityBadge value={flow.photo} name={flow.name.trim() || "Zo"} seed={flow.setupId} size={72} round />
            <div>
              <button
                type="button"
                className={s.button}
                disabled={preparing || busy}
                onClick={() => upload.current?.click()}
              >
                {preparing ? "Preparing photo…" : flow.photo ? "Change photo" : "Add photo"}
              </button>
              {flow.photo && (
                <button type="button" className={s.button} disabled={busy} onClick={() => actions.photo(null)}>
                  Remove photo
                </button>
              )}
            </div>
            <input
              ref={upload}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif"
              aria-label="Upload photo"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void choosePhoto(file);
                event.target.value = "";
              }}
            />
          </div>
          <label className={s.field}>
            Name
            <input
              className={s.input}
              name="name"
              value={flow.name}
              maxLength={ZO_AGENT_NAME_MAX}
              required
              autoFocus
              onChange={(event) => actions.name(event.target.value)}
            />
          </label>
          {flow.notice && (
            <div className={s.identityError} role="alert">
              <p>{flow.notice}</p>
            </div>
          )}
          <div className={s.dialogFooter}>
            <Button disabled={busy} onClick={actions.back}>
              Back
            </Button>
            <Button variant="primary" disabled={busy || preparing || !flow.name.trim()} onClick={actions.connect}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </div>
        </section>
      );
    case "installing":
    case "verifying":
    case "repairing":
    case "removing": {
      const { name } = flow.setup.agent;
      const job = flow.kind === "removing" ? "remove" : flow.kind === "repairing" ? "repair" : "install";
      const title =
        job === "remove" ? `Removing ${name} from Zo` : job === "repair" ? `Repairing ${name}` : `Connecting ${name}`;
      return (
        <section className={s.field} aria-label={title} aria-busy="true">
          <h3 className={s.sectionLabel}>{title}</h3>
          <span className={`${s.postProgressTrack} ${s.zoProgress}`} role="progressbar" aria-label={title}>
            <span className={s.postProgressFill} data-indeterminate />
          </span>
          <p className={s.muted} role="status">
            {zoJobNote(job, name)}
          </p>
        </section>
      );
    }
    case "ready":
      return (
        <section className={s.field} aria-label="Agent connected">
          <h3 className={s.sectionLabel}>{flow.setup.agent.name} is connected</h3>
          <p role="status">
            {flow.setup.agent.name} runs as {flow.setup.zoAgentName ?? "your Zo agent"}
            {flow.setup.workspaceName ? ` in ${flow.setup.workspaceName}` : ""}. It says hello in your Chat. Tag it or
            message it to ask it something.
          </p>
          <p className={s.muted}>To connect another Zo agent, run setup again.</p>
          <div className={s.dialogFooter}>
            <Button onClick={actions.done}>Done</Button>
            {canOpen && flow.setup.agent.contactId && (
              <Button variant="primary" onClick={actions.open}>
                Open {flow.setup.agent.name}
              </Button>
            )}
          </div>
        </section>
      );
    case "failed":
      return (
        <section className={s.field} aria-label="Setup didn’t finish">
          <h3 className={s.sectionLabel}>
            {flow.setup.agent ? `${flow.setup.agent.name} isn’t connected` : "Setup didn’t finish"}
          </h3>
          <div className={s.identityError} role="alert">
            <p>{flow.setup.reason}</p>
          </div>
          <div className={s.dialogFooter}>
            <Button disabled={busy} onClick={actions.done}>
              Close
            </Button>
            <Button variant="primary" disabled={busy} onClick={actions.retry}>
              {flow.setup.retry === "repair" ? "Try again" : "Start again"}
            </Button>
          </div>
        </section>
      );
    case "removed":
      return (
        <section className={s.field} aria-label="Removed from Zo">
          <h3 className={s.sectionLabel}>{flow.setup.agent.name} was removed from Zo</h3>
          <p role="status">
            Zo Feed removed everything it made in Zo and {flow.setup.agent.name}’s access stopped working. Its Contact
            stays until you delete it.
          </p>
          <div className={s.dialogFooter}>
            <span />
            <Button variant="primary" onClick={actions.done}>
              Done
            </Button>
          </div>
        </section>
      );
  }
}

/**
 * The Zo section for an Agent's Edit contact, wherever it opens (Contacts or
 * the Agent's profile), as iOS's `AgentAccountSection` reads it: its
 * installation when Zo Feed installed it, read again after a Repair or Remove,
 * else undefined, so the Agent's usual setup controls show instead.
 */
export function useZoInstallationSection({
  api,
  agentId,
  runtime,
  onChanged,
  onOpenContact,
  reads: asked = 0,
}: {
  api: ZoSetupApi | undefined;
  agentId: string | undefined;
  /** The runtime the Agent last reported: a Zo Agent's Edit contact waits for the read instead of saying how to set it up again. */
  runtime?: string | null | undefined;
  onChanged?: (() => void) | undefined;
  onOpenContact?: ((contactId: string) => void) | undefined;
  /** Bumped to read the installation again, as after a Delete contact that didn't finish. */
  reads?: number | undefined;
}): ReactNode | undefined {
  const [installation, setInstallation] = useState<ZoSetupView | null>(null);
  /** The Agent whose installation has been read at least once. */
  const [readFor, setReadFor] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!api || !agentId) return;
    let live = true;
    void api
      .installation(agentId)
      .then((found) => {
        if (live) {
          setInstallation(found);
          setReadFor(agentId);
        }
      })
      .catch(() => {
        if (live) {
          setInstallation(null);
          setReadFor(agentId);
        }
      });
    return () => {
      live = false;
    };
  }, [api, agentId, reads, asked]);
  if (api && agentId && !installation && runtime === "zo" && readFor !== agentId)
    return (
      <section className={s.field} aria-label="Zo" aria-busy="true">
        <h3 className={s.sectionLabel}>Zo</h3>
        <p className={s.muted} role="status">
          Checking Zo…
        </p>
      </section>
    );
  if (!api || !installation) return undefined;
  return (
    <ZoInstallationSection
      api={api}
      installation={installation}
      onOpenContact={onOpenContact}
      onChanged={() => {
        setReads((n) => n + 1);
        onChanged?.();
      }}
    />
  );
}

/**
 * A Zo Agent's installation on its Edit contact: how it stands, and Repair
 * and Remove, each through a fresh Zo sign-in. Nothing shows for an Agent
 * that wasn't installed from Zo Feed.
 */
export function ZoInstallationSection({
  api,
  installation,
  onChanged,
  onOpenContact,
}: {
  api: ZoSetupApi;
  installation: ZoSetupView;
  onChanged: () => void;
  onOpenContact?: ((contactId: string) => void) | undefined;
}) {
  const [running, setRunning] = useState<ZoSetupMode | null>(null);
  const [confirming, setConfirming] = useState(false);
  // After a repair or removal, the installation as it was is stale until it's read again: no Repair and Remove on one just removed.
  const [stale, setStale] = useState<ZoSetupView | null>(null);
  const checking = stale === installation;
  const name = "agent" in installation && installation.agent ? installation.agent.name : "This Agent";
  if (running)
    return (
      <section className={s.field} aria-label="Zo">
        <h3 className={s.sectionLabel}>Zo</h3>
        <ZoAgentSetup
          api={api}
          mode={running}
          onOpenContact={onOpenContact}
          onDone={() => {
            setRunning(null);
            setStale(installation);
            onChanged();
          }}
        />
      </section>
    );
  if (checking)
    return (
      <section className={s.field} aria-label="Zo" aria-busy="true">
        <h3 className={s.sectionLabel}>Zo</h3>
        <p className={s.muted} role="status">
          Checking Zo…
        </p>
      </section>
    );
  const settled = installation.state === "ready" || installation.state === "failed";
  return (
    <section className={s.field} aria-label="Zo">
      <h3 className={s.sectionLabel}>Zo</h3>
      {installation.state === "ready" && (
        <p role="status">
          Connected to {installation.zoAgentName ?? "a Zo agent"}
          {installation.workspaceName ? ` in ${installation.workspaceName}` : ""}.
        </p>
      )}
      {installation.state === "failed" && (
        <div className={s.identityError} role="alert">
          <p>{installation.reason}</p>
        </div>
      )}
      {installation.state === "removed" && <p className={s.muted}>Removed from Zo.</p>}
      {!settled && installation.state !== "removed" && (
        <p className={s.muted} role="status">
          Setup is still running in Zo.
        </p>
      )}
      {settled &&
        (confirming ? (
          <div role="group" aria-label="Remove from Zo">
            <p>
              Remove {name} from Zo? Zo Feed removes everything it made there and {name} stops working. Its Contact
              stays.
            </p>
            <div className={s.profileControls}>
              <Button
                onClick={() => {
                  setConfirming(false);
                  setRunning({ kind: "remove", installationId: installation.id });
                }}
              >
                Remove from Zo
              </Button>
              <Button onClick={() => setConfirming(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className={s.profileControls}>
            <Button
              variant={installation.state === "failed" ? "primary" : "outline"}
              onClick={() => setRunning({ kind: "repair", installationId: installation.id })}
            >
              Repair
            </Button>
            <Button onClick={() => setConfirming(true)}>Remove from Zo</Button>
          </div>
        ))}
      {settled && (
        <p className={s.muted}>
          Repair and removal each ask you to sign in to Zo again. Zo Feed keeps no Zo access between them.
        </p>
      )}
    </section>
  );
}
