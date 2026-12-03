"use client";
import { subscribeToWidgetChanges } from "../widget-changes";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  mediaRatio,
  mediaShapeSchema,
  WIDGET_ACTIVE_LIMIT,
  WIDGET_READY_TIMEOUT_MS,
  type MediaPresentation,
} from "@zo-feed/live";
import type { CloudAttachment } from "@zo-feed/contracts";
import { BlockPlaceholder } from "./loading-placeholder";
import { ArtifactPostDrawer } from "./artifact-sheet";
import { Icon } from "../icons";
import { IdentityBadge } from "./identity-badge";
import { useStudioClient } from "../studio-client";
import { useActionStates } from "../use-action-states";
import { RecentItemContext, RecentItemSpaceContext } from "../use-recent-items";
import s from "../studio-app.module.css";
import {
  WIDGET_FAILURE_MESSAGES,
  WIDGET_HOST_COPY,
  WidgetHostFailureError,
  widgetFailure,
  widgetFailureForStatus,
  widgetFrame,
  widgetFrameIsReady,
  widgetHostTransition,
  type WidgetHostState,
  type WidgetPresentation,
} from "./widget-host-lifecycle";

export type WidgetDetail = {
  name?: string;
  /** The App's own host, which only this page frames (ADR 0082). */
  frameUrl?: string;
  publicationId?: string;
  publicationAccess?: string;
  presentation?: MediaPresentation | null;
  widgetHostVersion?: number;
  viewerPrincipalId?: string | null;
};
const InitialDetail = createContext<WidgetDetail | null>(null);
const SharedPage = createContext(false);
const WidgetVisibility = createContext(true);
type HostMode = "inline" | "standalone";
/** A ticket opens the frame once; the grant renews the open App. Neither is ever a cookie. */
type Session = { ticket: string; grant: string; principalId: string; expiresAt: number; frameUrl: string };
export const WidgetViewerContext = createContext<string | null>(null);
const active = new Map<string, { release: () => Promise<boolean>; pinned: () => boolean; visible: () => boolean }>();
const budgetListeners = new Set<() => void>();
const notifyBudget = () => budgetListeners.forEach((notify) => notify());
let activation = Promise.resolve();
const metadataRequests = new Map<string, Promise<WidgetDetail>>();
function widgetDetail(artifact: CloudAttachment, viewer: string | null) {
  const key = `${artifact.id}:${artifact.versionId}:${viewer}`;
  let request = metadataRequests.get(key);
  if (!request) {
    request = fetch(`/api/widgets/${encodeURIComponent(artifact.id)}`, {
      signal: AbortSignal.timeout(WIDGET_READY_TIMEOUT_MS),
    })
      .then(async (response) => {
        if (!response.ok) throw new WidgetHostFailureError(widgetFailureForStatus(response.status));
        return (await response.json()) as WidgetDetail;
      })
      .finally(() => metadataRequests.delete(key));
    metadataRequests.set(key, request);
  }
  return request;
}

/** One mounted iframe changes presentation in place, preserving its execution and input. */
export function WidgetHost({
  artifact,
  mode = "inline",
  post,
  initialDetail = null,
  sharedPage = false,
}: {
  artifact: CloudAttachment;
  mode?: HostMode;
  post?: ReactNode;
  initialDetail?: WidgetDetail | null;
  sharedPage?: boolean;
}) {
  const viewer = useContext(WidgetViewerContext);
  return (
    <InitialDetail.Provider value={initialDetail}>
      <SharedPage.Provider value={sharedPage}>
        <WidgetEntry key={`${artifact.id}:${viewer}:${mode}`} artifact={artifact} mode={mode} post={post} />
      </SharedPage.Provider>
    </InitialDetail.Provider>
  );
}

function WidgetEntry({ artifact, mode, post }: { artifact: CloudAttachment; mode: HostMode; post?: ReactNode }) {
  const recordRecentItem = useContext(RecentItemContext);
  const spaceId = useContext(RecentItemSpaceContext);
  const [presentation, setPresentation] = useState<WidgetPresentation>(mode === "standalone" ? "inline" : "compact");
  const activated = presentation === "inline";
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const preview = artifact.widgetPreview?.imageUrl;
  const entry = useRef<HTMLDivElement>(null),
    before = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const previous = before.current,
      node = entry.current;
    before.current = null;
    if (!previous || !node?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const next = node.getBoundingClientRect();
    const animation = node.animate(
      [
        {
          height: `${previous.height}px`,
          transform: `translateX(${previous.left - next.left}px) scaleX(${previous.width / (next.width || 1)})`,
          transformOrigin: "top left",
          overflow: "hidden",
          opacity: 0.8,
        },
        { height: `${next.height}px`, transform: "none", transformOrigin: "top left", overflow: "hidden", opacity: 1 },
      ],
      { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    return () => animation.cancel();
  }, [activated]);
  return (
    <div ref={entry} className={s.customWidget} data-compact={!activated || undefined} data-post-interactive>
      {!activated && (
        <button
          className={s.widgetCompactPreview}
          aria-label={`Open ${artifact.name} inline`}
          onClick={() => {
            before.current = entry.current?.getBoundingClientRect() ?? null;
            setPresentation("inline");
            recordRecentItem({ kind: "widget", id: artifact.id, name: artifact.name, spaceId });
          }}
        >
          {preview && preview !== failedPreview ? (
            <img
              className={s.widgetCompactThumbnail}
              src={preview}
              alt=""
              loading="lazy"
              onError={() => setFailedPreview(preview)}
            />
          ) : (
            <IdentityBadge
              value={artifact.avatarUrl}
              name={artifact.name}
              seed={artifact.id}
              size={36}
              fallbackIcon="app"
            />
          )}
          <span>
            <strong>{artifact.name}</strong>
            <small>Widget</small>
          </span>
          <span className={s.widgetExpandIcon}>
            <Icon name="widgetExpand" size={18} />
          </span>
        </button>
      )}
      {presentation !== "compact" && (
        <WidgetVisibility.Provider value={activated}>
          <div className={s.widgetRetained} hidden={!activated}>
            <WidgetResource
              artifact={artifact}
              mode={mode}
              post={post}
              onMinimize={
                mode === "inline"
                  ? () => {
                      before.current = entry.current?.getBoundingClientRect() ?? null;
                      setPresentation("minimized");
                    }
                  : undefined
              }
            />
          </div>
        </WidgetVisibility.Provider>
      )}
    </div>
  );
}

/** A published implementation change checkpoints the previous runtime before replacing it. */
function WidgetResource({
  artifact,
  mode,
  post,
  onMinimize,
  initialExpanded = false,
}: {
  artifact: CloudAttachment;
  mode: HostMode;
  post?: ReactNode;
  onMinimize?: (() => void) | undefined;
  initialExpanded?: boolean;
}) {
  const [version, setVersion] = useState(artifact.versionId);
  const [retry, setRetry] = useState(0);
  /** A newer published version waits for the current one's unsaved work. */
  const [updatePending, setUpdatePending] = useState(false);
  // Minimize and Load update each have their own busy and error state (ADR 0060).
  // Both buttons are disabled while their action runs; a second call is the
  // same action already on its way.
  const widgetActions = useActionStates<"minimize" | "update">();
  const minimizing = widgetActions.busy("minimize");
  const checkpointRef = useRef<() => Promise<boolean>>(async () => true);
  const minimize = () =>
    void widgetActions.run("minimize", async () => {
      if (!onMinimize) return;
      if (!(await checkpointRef.current())) throw new Error(WIDGET_HOST_COPY.minimizeNotSaved);
      onMinimize();
    });
  const loadUpdate = () =>
    void widgetActions.run("update", async () => {
      if (!(await checkpointRef.current())) throw new Error(WIDGET_HOST_COPY.updateWaiting);
      reload();
    });
  useEffect(() => {
    if (version === artifact.versionId) return;
    let disposed = false;
    void checkpointRef.current().then((saved) => {
      if (disposed) return;
      if (saved) {
        setVersion(artifact.versionId);
        setUpdatePending(false);
      } else setUpdatePending(true);
    });
    return () => {
      disposed = true;
    };
  }, [artifact.versionId, version]);
  function reload() {
    setVersion(artifact.versionId);
    setUpdatePending(false);
    setRetry((value) => value + 1);
    widgetActions.dismiss("update");
  }
  return (
    <>
      {widgetActions.error("minimize") && <p role="alert">{widgetActions.error("minimize")}</p>}
      {/* A Load update that still couldn't save says so again, as an alert. */}
      {updatePending && (
        <div role={widgetActions.error("update") ? "alert" : "status"}>
          <p>{WIDGET_HOST_COPY.updateWaiting}</p>
          <button
            className={s.smallButton}
            disabled={widgetActions.busy("update")}
            aria-busy={widgetActions.busy("update")}
            onClick={loadUpdate}
          >
            Load update
          </button>
          <button className={s.smallButton} onClick={reload}>
            Discard unsaved changes and load update
          </button>
        </div>
      )}
      <WidgetInstance
        key={`${version}:${retry}`}
        artifact={{ ...artifact, versionId: version }}
        mode={mode}
        checkpointRef={checkpointRef}
        onRetry={reload}
        post={post}
        onMinimize={onMinimize ? minimize : undefined}
        minimizing={minimizing}
        initialExpanded={initialExpanded}
      />
    </>
  );
}

function WidgetInstance({
  artifact,
  mode,
  checkpointRef,
  onRetry,
  post,
  onMinimize,
  minimizing,
  initialExpanded,
}: {
  artifact: CloudAttachment;
  mode: HostMode;
  checkpointRef: RefObject<() => Promise<boolean>>;
  onRetry: () => void;
  post?: ReactNode;
  onMinimize?: (() => void) | undefined;
  minimizing: boolean;
  initialExpanded: boolean;
}) {
  const activeInline = useContext(WidgetVisibility),
    activeRef = useRef(activeInline);
  const sharedPage = useContext(SharedPage);
  const [documentHeight, setDocumentHeight] = useState<number | null>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const client = useStudioClient();
  const viewer = useContext(WidgetViewerContext),
    initialDetail = useContext(InitialDetail),
    alive = useRef(true);
  const frame = useRef<HTMLIFrameElement>(null),
    container = useRef<HTMLDivElement>(null),
    pane = useRef<HTMLDivElement>(null);
  const port = useRef<MessagePort | null>(null),
    session = useRef<Session | null>(null),
    instance = useRef("");
  const pendingCheckpoints = useRef(new Map<string, (saved: boolean) => void>());
  const detailRef = useRef<WidgetDetail | null>(initialDetail),
    expandedRef = useRef(false),
    renewRef = useRef<() => Promise<void>>(async () => {});
  const [state, dispatch] = useReducer(widgetHostTransition, {
    kind: "activated",
  } satisfies WidgetHostState as WidgetHostState);
  const stateRef = useRef(state);
  // Each start attempt carries a token; eviction, unmount or a newer attempt makes its late results stale.
  const attempt = useRef(0);
  const [detail, setDetail] = useState<WidgetDetail | null>(initialDetail);
  const [expanded, setExpanded] = useState(initialExpanded),
    [eligible, setEligible] = useState(() => typeof IntersectionObserver === "undefined");
  const [slotCheck, setSlotCheck] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const frameSource = widgetFrame(state);
  const canStart = state.kind === "activated" || state.kind === "waitingForSlot";
  const closeExpanded = useCallback(() => {
    if (expandedRef.current && history.state?.s4Widget === instance.current) history.back();
    else setExpanded(false);
  }, []);
  useEffect(() => {
    expandedRef.current = expanded;
    stateRef.current = state;
    activeRef.current = activeInline;
  }, [expanded, state, activeInline]);
  // Reopening or expanding an evicted Widget asks for a runtime slot again.
  useEffect(() => {
    if (activeInline || expanded) dispatch({ type: "resume" });
  }, [activeInline, expanded]);
  const sendContext = useCallback(() => {
    if (!port.current && !client.widgetDocument) return;
    const theme = container.current?.closest("[data-theme]")?.getAttribute("data-theme");
    const context = {
      presentation: expandedRef.current ? "expanded" : mode,
      pageScroll: sharedPage && mode === "standalone",
      shape: artifact.presentation?.shape ?? detailRef.current?.presentation?.shape ?? "square",
      visible:
        activeRef.current &&
        !document.hidden &&
        (expandedRef.current ||
          (container.current !== null &&
            container.current.getBoundingClientRect().bottom > 0 &&
            container.current.getBoundingClientRect().top < innerHeight)),
      appearance:
        theme === "light" || theme === "dark"
          ? theme
          : matchMedia("(prefers-color-scheme:dark)").matches
            ? "dark"
            : "light",
    };
    port.current?.postMessage({ type: "s4:context", version: 1, context });
    if (client.widgetDocument) frame.current?.contentWindow?.postMessage({ type: "s4:demo-context", context }, "*");
  }, [artifact.presentation?.shape, mode, client.widgetDocument, sharedPage]);
  const checkpoint = useCallback(async () => {
    if (!port.current) return !widgetFrameIsReady(stateRef.current) || detailRef.current?.widgetHostVersion !== 1;
    const requestId = crypto.randomUUID();
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        pendingCheckpoints.current.delete(requestId);
        resolve(false);
      }, 3000);
      pendingCheckpoints.current.set(requestId, (saved) => {
        clearTimeout(timer);
        resolve(saved);
      });
      port.current!.postMessage({ type: "s4:checkpoint", version: 1, requestId });
    });
  }, []);
  useEffect(() => {
    checkpointRef.current = checkpoint;
  }, [checkpoint, checkpointRef]);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries[0]?.isIntersecting ?? false;
      setEligible(visible);
      dispatch({ type: "resume" });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    alive.current = true;
    instance.current = crypto.randomUUID();
    const checkpoints = pendingCheckpoints.current;
    return () => {
      alive.current = false;
      port.current?.close();
      port.current = null;
      session.current = null;
      checkpoints.forEach((resolve) => resolve(false));
      checkpoints.clear();
      active.delete(instance.current);
      notifyBudget();
    };
  }, [artifact.id, artifact.versionId]);
  const failed = state.kind === "error";
  useEffect(() => {
    if (!activeInline || client.widgetDocument || (!eligible && !expanded) || failed) return;
    if (detailRef.current) {
      if (!detailRef.current.frameUrl) dispatch({ type: "fail", failure: "notPublished" });
      return;
    }
    void widgetDetail(artifact, viewer)
      .then((value) => {
        if (!alive.current) return;
        detailRef.current = value;
        setDetail(value);
        if (!value.frameUrl) dispatch({ type: "fail", failure: "notPublished" });
      })
      .catch((error) => {
        if (alive.current) dispatch({ type: "fail", failure: widgetFailure(error) });
      });
  }, [artifact, eligible, expanded, viewer, failed, client.widgetDocument, activeInline]);
  useEffect(() => {
    if (!activeInline || !canStart || (!detail?.frameUrl && !client.widgetDocument) || (!eligible && !expanded)) return;
    const token = ++attempt.current;
    const current = () => alive.current && attempt.current === token;
    const id = instance.current;
    const start = async () => {
      if (!current()) return;
      if (!active.has(id) && active.size >= WIDGET_ACTIVE_LIMIT) {
        const candidate = [...active.entries()].find(
          ([other, host]) => other !== id && !host.pinned() && (!host.visible() || expandedRef.current),
        );
        if (!candidate || !(await candidate[1].release())) {
          if (current()) dispatch({ type: "waitForSlot" });
          return;
        }
        active.delete(candidate[0]);
      }
      if (!current()) {
        notifyBudget();
        return;
      }
      active.set(id, {
        pinned: () => expandedRef.current || pane.current?.contains(document.activeElement) === true,
        visible: () =>
          activeRef.current &&
          container.current !== null &&
          container.current.getBoundingClientRect().bottom > 0 &&
          container.current.getBoundingClientRect().top < innerHeight,
        release: async () => {
          if (!(await checkpoint())) return false;
          // Eviction ends this runtime: its port, session and any late start results.
          attempt.current++;
          port.current?.close();
          port.current = null;
          session.current = null;
          dispatch({ type: "evict" });
          return true;
        },
      });
      dispatch({ type: "slotGranted" });
      const fail = (error: unknown) => {
        if (current()) {
          active.delete(id);
          notifyBudget();
          dispatch({ type: "fail", failure: widgetFailure(error), dropFrame: true });
        }
      };
      if (client.widgetDocument) {
        try {
          const document = await client.widgetDocument(artifact.id);
          if (current()) dispatch({ type: "frameLoaded", frame: { srcDoc: document } });
        } catch {
          fail(new WidgetHostFailureError("unavailable"));
        }
        return;
      }
      if (!detail?.frameUrl) return;
      const sessionURL = new URL("/api/live/session", location.origin);
      sessionURL.search = new URLSearchParams({ publication: detail.publicationId ?? "", instance: id }).toString();
      // The App is on its own site, where it has no cookies. Who is looking travels in the frame's URL.
      const frameSrc = (ticket?: string) => {
        const src = new URL(detail.frameUrl!);
        src.searchParams.set("_s4_presentation", mode);
        src.searchParams.set("_s4_instance", id);
        src.searchParams.set("_s4_parent", location.origin);
        if (ticket) src.searchParams.set("_s4_ticket", ticket);
        return src.href;
      };
      try {
        const response = await fetch(sessionURL, {
          credentials: "same-origin",
          redirect: "error",
          signal: AbortSignal.timeout(WIDGET_READY_TIMEOUT_MS),
        });
        if (!response.ok) {
          if (detail.publicationAccess !== "public")
            throw new WidgetHostFailureError(widgetFailureForStatus(response.status));
          if (current()) dispatch({ type: "frameLoaded", frame: { src: frameSrc() } });
          return;
        }
        const value = (await response.json()) as Session;
        if (!current()) return;
        session.current = value;
        dispatch({ type: "frameLoaded", frame: { src: frameSrc(value.ticket) } });
      } catch (error) {
        fail(error);
      }
    };
    activation = activation
      .catch(() => {})
      .then(start)
      .catch(() => {
        if (current()) dispatch({ type: "fail", failure: "unreachable" });
      });
  }, [artifact.id, checkpoint, client, detail, eligible, expanded, canStart, slotCheck, mode, activeInline]);
  useEffect(() => {
    const notify = () => {
      sendContext();
      if ((eligible || expanded) && canStart) setSlotCheck((value) => value + 1);
    };
    budgetListeners.add(notify);
    if (budgetListeners.size === 1) window.addEventListener("scroll", notifyBudget, true);
    return () => {
      budgetListeners.delete(notify);
      if (!budgetListeners.size) window.removeEventListener("scroll", notifyBudget, true);
    };
  }, [eligible, expanded, canStart, sendContext]);
  useEffect(() => {
    if (!activeInline || (!eligible && !expanded) || client.widgetDocument) return;
    return subscribeToWidgetChanges(artifact.id, () => {
      port.current?.postMessage({ type: "s4:datachange", version: 1 });
    });
  }, [artifact.id, activeInline, client.widgetDocument, eligible, expanded]);
  const loadingFrame = state.kind === "starting" ? state.frame : null;
  useEffect(() => {
    if (!loadingFrame) return;
    const timer = setTimeout(() => dispatch({ type: "fail", failure: "startTimedOut" }), WIDGET_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [loadingFrame]);
  useEffect(() => {
    function message(event: MessageEvent) {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null" ||
        event.data?.type !== "s4:hello" ||
        event.data.version !== 1 ||
        event.data.instance !== instance.current
      )
        return;
      if (detailRef.current?.widgetHostVersion !== 1) dispatch({ type: "ready" });
      port.current?.close();
      const channel = new MessageChannel();
      port.current = channel.port1;
      channel.port1.onmessage = (event) => {
        const value = event.data;
        if (value?.version !== 1) return;
        if (value.type === "s4:ready") {
          dispatch({ type: "ready" });
          notifyBudget();
        }
        if (value.type === "s4:error") dispatch({ type: "fail", failure: "crashed" });
        if (value.type === "s4:reauthorize") void renewRef.current();
        if (value.type === "s4:escape") closeExpanded();
        if (sharedPage && mode === "standalone" && value.type === "s4:document-height") {
          const height = value.height;
          if (height === null || (Number.isInteger(height) && height > 0 && height <= 12000)) setDocumentHeight(height);
        }
        if (sharedPage && mode === "standalone" && value.type === "s4:page-scroll-to" && Number.isInteger(value.top)) {
          const stage = frame.current?.parentElement;
          if (stage?.hasAttribute("data-document-scroll") && value.top >= 0 && value.top <= stage.clientHeight) {
            window.scrollTo({ top: window.scrollY + stage.getBoundingClientRect().top + value.top });
          }
        }
        if (value.type === "s4:checkpointed") {
          pendingCheckpoints.current.get(value.requestId)?.(value.saved === true);
          pendingCheckpoints.current.delete(value.requestId);
        }
      };
      channel.port1.start();
      frame.current!.contentWindow!.postMessage({ type: "s4:connect", version: 1, instance: instance.current }, "*", [
        channel.port2,
      ]);
      sendContext();
    }
    window.addEventListener("message", message);
    return () => window.removeEventListener("message", message);
  }, [sendContext, closeExpanded, sharedPage, mode]);
  useEffect(() => {
    let renewing = false;
    const renew = async () => {
      if (!activeRef.current || renewing || !session.current || !detail?.frameUrl || document.hidden) return;
      renewing = true;
      try {
        const query = new URLSearchParams({ publication: detail.publicationId ?? "", instance: instance.current });
        const response = await fetch(`/api/live/session?${query}`, {
          credentials: "same-origin",
          redirect: "error",
          signal: AbortSignal.timeout(WIDGET_READY_TIMEOUT_MS),
        });
        if (!response.ok) throw new WidgetHostFailureError(widgetFailureForStatus(response.status));
        const value = (await response.json()) as Session;
        if (!session.current) return;
        if (value.principalId !== session.current.principalId) {
          attempt.current++;
          port.current?.close();
          port.current = null;
          session.current = null;
          active.delete(instance.current);
          notifyBudget();
          dispatch({ type: "fail", failure: "accountChanged", dropFrame: true });
          return;
        }
        if (detail.widgetHostVersion !== 1) {
          if (Date.now() > session.current.expiresAt - 60_000)
            dispatch({ type: "fail", failure: "renewalNeedsReload" });
          return;
        }
        session.current = value;
        port.current?.postMessage({ type: "s4:grant", version: 1, grant: value.grant, principalId: value.principalId });
        dispatch({ type: "renewed" });
      } catch (error) {
        if (session.current) dispatch({ type: "fail", failure: widgetFailure(error) });
      } finally {
        renewing = false;
      }
    };
    renewRef.current = renew;
    const timer = setInterval(() => {
      if (session.current && Date.now() > session.current.expiresAt - 60_000) void renew();
    }, 15_000);
    const visibility = () => {
      sendContext();
      if (!document.hidden && session.current) void renew();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visibility);
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(sendContext);
    if (frame.current) resize?.observe(frame.current);
    const theme = new MutationObserver(sendContext);
    theme.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ["data-theme"] });
    sendContext();
    return () => {
      clearInterval(timer);
      resize?.disconnect();
      theme.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
    };
  }, [detail, sendContext, frameSource]);
  useEffect(() => {
    if (!expanded || !pane.current) {
      sendContext();
      return;
    }
    const previous = document.activeElement as HTMLElement | null;
    if (history.state?.s4Widget !== instance.current)
      history.pushState({ ...history.state, s4Widget: instance.current }, "");
    const pop = () => {
      if (history.state?.s4Widget !== instance.current) setExpanded(false);
    };
    window.addEventListener("popstate", pop);
    const inert: [HTMLElement, boolean][] = [];
    for (
      let branch: HTMLElement | null = pane.current;
      branch?.parentElement && branch !== document.body;
      branch = branch.parentElement
    ) {
      for (const sibling of branch.parentElement.children)
        if (sibling !== branch && sibling instanceof HTMLElement) {
          inert.push([sibling, sibling.inert]);
          sibling.setAttribute("inert", "");
        }
    }
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    pane.current.querySelector<HTMLButtonElement>("button")?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeExpanded();
      if (event.key === "Tab") {
        const controls = pane.current?.querySelectorAll<HTMLElement>("button:not(:disabled),a[href],iframe");
        const first = controls?.[0],
          last = controls?.[controls.length - 1];
        if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        }
      }
    };
    window.addEventListener("keydown", escape);
    sendContext();
    return () => {
      inert.forEach(([node, value]) => {
        if (value) node.setAttribute("inert", "");
        else node.removeAttribute("inert");
      });
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", escape);
      window.removeEventListener("popstate", pop);
      previous?.focus({ preventScroll: true });
    };
  }, [expanded, sendContext, closeExpanded]);
  useEffect(() => {
    sendContext();
    if (!expanded) {
      if (activeInline) fullscreenButton.current?.focus({ preventScroll: true });
      else
        container.current
          ?.closest("[data-post-interactive]")
          ?.querySelector<HTMLButtonElement>("button")
          ?.focus({ preventScroll: true });
    }
  }, [activeInline, expanded, sendContext]);
  const presentation = artifact.presentation ?? detail?.presentation;
  const shape = presentation?.version === 1 ? mediaShapeSchema.safeParse(presentation.shape) : null;
  const ratio = shape?.success ? mediaRatio(shape.data) : mediaRatio("square");
  const frameStyle = { aspectRatio: ratio };
  const title = detail?.name ?? artifact.name;
  return (
    <div ref={container} className={s.widgetPlaceholder}>
      <div aria-hidden hidden={!expanded} style={frameStyle} />
      <div
        ref={pane}
        className={s.widgetPane}
        data-mode={mode}
        data-expanded={expanded || undefined}
        data-document-scroll={documentHeight !== null || undefined}
        role={expanded ? "dialog" : undefined}
        aria-modal={expanded || undefined}
        aria-label={expanded ? title : undefined}
        style={!expanded && mode === "inline" ? frameStyle : undefined}
      >
        {(expanded || mode === "inline") && (
          <header className={s.widgetHeader}>
            <strong>{title}</strong>
            <div className={s.widgetHeaderActions}>
              {expanded && (
                <button className={s.iconButton} onClick={closeExpanded} aria-label="Close Widget">
                  <Icon name="close" size={18} />
                </button>
              )}
              {onMinimize && (
                <button
                  className={s.iconButton}
                  onClick={() => {
                    if (expanded) closeExpanded();
                    onMinimize();
                  }}
                  disabled={minimizing}
                  aria-busy={minimizing}
                  aria-label={`Minimize ${title}`}
                >
                  <Icon name="minimize" size={18} />
                </button>
              )}
              {!expanded && mode === "inline" && (
                <button
                  ref={fullscreenButton}
                  className={s.iconButton}
                  onClick={() => setExpanded(true)}
                  aria-label={`Expand ${title}`}
                >
                  <span className={s.widgetExpandIcon}>
                    <Icon name="widgetExpand" size={18} />
                  </span>
                </button>
              )}
            </div>
          </header>
        )}

        <div
          className={s.widgetStage}
          data-document-scroll={documentHeight !== null || undefined}
          style={documentHeight === null ? undefined : { height: documentHeight }}
        >
          {frameSource && (
            <iframe
              ref={frame}
              src={"src" in frameSource ? frameSource.src : undefined}
              srcDoc={"srcDoc" in frameSource ? frameSource.srcDoc : undefined}
              onLoad={
                client.widgetDocument
                  ? () => {
                      dispatch({ type: "ready" });
                      sendContext();
                    }
                  : undefined
              }
              title={title}
              sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
              allow="clipboard-write"
              referrerPolicy="no-referrer"
            />
          )}
          {state.kind !== "ready" && state.kind !== "error" && (
            <div className={s.widgetCover}>
              {state.kind === "waitingForSlot" || state.kind === "evicted" ? (
                <p>{WIDGET_HOST_COPY.paused}</p>
              ) : (
                <BlockPlaceholder label={`Loading ${title}`} />
              )}
            </div>
          )}
          {state.kind === "error" && (
            <div className={s.widgetCover} role="alert">
              <p>{WIDGET_FAILURE_MESSAGES[state.failure]}</p>
              <button
                className={s.button}
                onClick={() => {
                  void checkpoint().then((saved) => {
                    if (saved) onRetry();
                    else dispatch({ type: "fail", failure: "draftNotSaved", unsaved: true });
                  });
                }}
              >
                Try again
              </button>
              {state.unsaved && (
                <>
                  <button className={s.button} onClick={() => dispatch({ type: "dismiss" })}>
                    Return to Widget
                  </button>
                  <button className={s.button} onClick={onRetry}>
                    Discard unsaved changes and restart
                  </button>
                </>
              )}
              {state.failure === "signedOut" && (
                <a href={`/sign-in?callbackURL=${encodeURIComponent(location.pathname + location.search)}`}>Sign in</a>
              )}
            </div>
          )}
        </div>
        {expanded && post && (
          <ArtifactPostDrawer open={drawerOpen} onOpen={setDrawerOpen}>
            {post}
          </ArtifactPostDrawer>
        )}
      </div>
    </div>
  );
}
