/// <reference lib="dom" />
export const WIDGET_HOST_VERSION = 1;
export const WIDGET_READY_TIMEOUT_MS = 10_000;
export const WIDGET_ACTIVE_LIMIT = 3;

export interface WidgetRuntimeConfig {
  base: string;
  grant: string;
  parentOrigin?: string | undefined;
  instance?: string | undefined;
  principalId?: string | undefined;
  shape: string;
}

/** Serialized into the isolated document; it has no imports or external dependencies. */
const WIDGET_RUNTIME_SOURCE = String.raw`function installWidgetRuntime(config) {
  let grant = config.grant;
  let port;
  let hostVisible = true;
  let checkpoint;
  let startupFailed = false;
  const nativeFetch = window.fetch.bind(window);
  // Per-document only: never share authorized data across Widgets or people.
  // This also bounds older published sources which still poll every 900ms.
  const reads = new Map();
  // Hidden checkpoints may confirm their own save briefly, without resuming polling.
  let activeUntil = 0, blockedUntil = 0, blockedResponse, reconcileUntil = 0;
  const active = () => { activeUntil = Date.now() + 20000; };
  document.addEventListener("pointerdown", active);
  document.addEventListener("keydown", active);
  const context = {
    presentation: window.parent === window ? "standalone" : "inline",
    shape: config.shape,
    width: innerWidth,
    height: innerHeight,
    visible: !document.hidden,
    appearance: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    principalId: config.principalId
  };
  const send = (type, extra = {}) => port?.postMessage({ type, version: 1, ...extra });
  let pageObserver;
  let previousHeight;
  const setPageScroll = (enabled) => {
    if (!enabled && pageObserver) {
      pageObserver.disconnect();
      pageObserver = undefined;
      previousHeight = undefined;
      delete document.documentElement.dataset.s4PageScroll;
      send("s4:document-height", { height: null });
    }
    if (!enabled || pageObserver || typeof ResizeObserver !== "function") return;
    const main = document.querySelector("main[data-s4-page-content]");
    if (!main) return;
    document.documentElement.dataset.s4PageScroll = "true";
    const report = () => {
      const height = Math.min(12000, Math.ceil(main.getBoundingClientRect().height));
      if (height <= 0 || height === previousHeight) return;
      previousHeight = height;
      send("s4:document-height", { height });
    };
    pageObserver = new ResizeObserver(report);
    pageObserver.observe(main);
    report();
  };
  const applyContext = (value) => {
    const wasVisible = context.visible;
    if (["inline", "expanded", "standalone"].includes(String(value.presentation)))
      context.presentation = String(value.presentation);
    if (["landscape", "square", "portrait", "tall"].includes(String(value.shape)))
      context.shape = String(value.shape);
    if (typeof value.visible === "boolean")
      hostVisible = value.visible;
    context.visible = hostVisible && !document.hidden;
    if (!wasVisible && context.visible) reads.clear();
    if (value.appearance === "light" || value.appearance === "dark")
      context.appearance = value.appearance;
    context.width = innerWidth;
    context.height = innerHeight;
    document.documentElement.dataset.s4Presentation = context.presentation;
    document.documentElement.dataset.s4Appearance = context.appearance;
    if (typeof value.pageScroll === "boolean") setPageScroll(value.pageScroll && context.presentation === "standalone");
    window.dispatchEvent(new CustomEvent("s4:context", { detail: { ...context } }));
  };
  window.fetch = async (input, init = {}) => {
    const target = new URL(input instanceof Request ? input.url : String(input), config.base);
    if (!target.href.startsWith(config.base))
      throw new Error("Widget requests must stay within this Widget");
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    if (grant)
      headers.set("authorization", "Bearer " + grant);
    const method = String(init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const dataRead = method === "GET" && target.pathname.startsWith(new URL("_data/", config.base).pathname);
    if (!dataRead && method !== "GET" && method !== "HEAD") { reads.clear(); active(); reconcileUntil = Date.now() + 10000; }
    if (dataRead && Date.now() < blockedUntil) return blockedResponse.clone();
    if (dataRead && !context.visible && Date.now() >= reconcileUntil) throw new Error("Widget is paused while hidden");
    const held = dataRead ? reads.get(target.href) : undefined;
    if (held && (!held.settled || Date.now() - held.at < (Date.now() < activeUntil ? 5000 : 30000))) return (await held.response).clone();
    const load = async () => {
      let response;
      try {
        const signal = init.signal ?? (input instanceof Request ? input.signal : undefined);
        response = await nativeFetch(input instanceof Request ? new Request(target, input) : target, { ...init, headers, credentials: "omit", redirect: "error", ...(dataRead ? { signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]) } : {}) });
      } catch (error) {
        if (!dataRead) throw error;
        response = new Response("Connection unavailable", { status: 503, headers: { "retry-after": "30" } });
      }
      const dailyQuota = dataRead && (response.status === 403 || response.status === 429) && /text\/(?:html|plain)/i.test(response.headers.get("content-type") || "") && /\b1027\b/.test(await response.clone().text());
      if (dataRead && (dailyQuota || response.status === 429 || response.status >= 500)) {
        const after = response.headers.get("retry-after"), seconds = Number(after);
        blockedUntil = dailyQuota ? Math.ceil((Date.now() + 1) / 86400000) * 86400000 : Math.max(Date.now() + 30000, after && Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(after || "") || 0);
        blockedResponse = response.clone();
      }
      if (!dailyQuota && (response.status === 401 || response.status === 403)) {
        send("s4:reauthorize");
        notifyNative("s4:reauthorize");
      }
      return response;
    };
    const response = load();
    if (dataRead) {
      if (reads.size >= 32) reads.delete(reads.keys().next().value);
      const entry = { at: Date.now(), response, settled: false };
      reads.set(target.href, entry);
      response.then(() => { entry.settled = true; }, () => { entry.settled = true; });
      response.catch(() => { if (reads.get(target.href) === entry) reads.delete(target.href); });
      return (await response).clone();
    }
    try { return await response; } finally { if (method !== "GET" && method !== "HEAD") { reads.clear(); reconcileUntil = Date.now() + 10000; } }
  };
  const dataChanged = () => {
    if (!context.visible) return;
    reads.clear();
    window.dispatchEvent(new CustomEvent("s4:datachange"));
  };
  const api = Object.freeze({
    get context() {
      return { ...context };
    },
    scrollPageTo(top) {
      if (!pageObserver || !port || !Number.isFinite(top)) return false;
      send("s4:page-scroll-to", { top: Math.max(0, Math.round(top)) });
      return true;
    },
    ready() {
      startupFailed = false;
      document.documentElement.dataset.s4Ready = "true";
      send("s4:ready");
      notifyNative("s4:ready");
    },
    error(message) {
      startupFailed = true;
      send("s4:error", { message: String(message).slice(0, 300) });
      notifyNative("s4:error");
    },
    setCheckpoint(save) {
      checkpoint = save;
    },
    async checkpoint() {
      await checkpoint?.();
    }
  });
  Object.defineProperty(window, "StudioWidget", { value: api, writable: false });
  const notifyNative = (type) => {
    const native = window.webkit?.messageHandlers?.studioWidget;
    native?.postMessage({ type, version: 1, instance: config.instance });
  };
  window.addEventListener("message", (event) => {
    if (event.source !== parent || event.origin !== config.parentOrigin || event.data?.type !== "s4:connect" || event.data.instance !== config.instance || event.ports.length !== 1)
      return;
    port?.close();
    const connectedPort = event.ports[0];
    port = connectedPort;
    connectedPort.onmessage = async (event) => {
      const message = event.data;
      if (message?.version !== 1)
        return;
      if (message.type === "s4:datachange") dataChanged();
      if (message.type === "s4:context" && message.context && typeof message.context === "object")
        applyContext(message.context);
      if (message.type === "s4:grant" && typeof message.grant === "string" && message.grant !== grant && message.principalId === context.principalId) {
        grant = message.grant; reads.clear();
      }
      if (message.type === "s4:checkpoint" && typeof message.requestId === "string") {
        try {
          await checkpoint?.();
          send("s4:checkpointed", { requestId: message.requestId, saved: true });
        } catch {
          send("s4:checkpointed", { requestId: message.requestId, saved: false });
        }
      }
    };
    connectedPort.start();
    send("s4:connected");
    if (document.documentElement.dataset.s4Ready === "true")
      send("s4:ready");
  });
  const ready = api.ready;
  Object.defineProperty(window, "__s4Host", { value: Object.freeze({
    update(value) {
      if (value.instance !== config.instance)
        return;
      if (typeof value.grant === "string" && value.grant !== grant && value.principalId === context.principalId) {
        grant = value.grant; reads.clear();
      }
      if (value.dataChanged === true) dataChanged();
      if (value.context && typeof value.context === "object")
        applyContext(value.context);
    },
    checkpoint: async () => {
      await checkpoint?.();
      return true;
    }
  }) });
  window.addEventListener("s4:ready", () => {
    document.documentElement.dataset.s4Ready = "true";
    ready();
  });
  const mode = new URL(location.href).searchParams.get("_s4_presentation");
  applyContext({ presentation: mode === "inline" || mode === "expanded" ? mode : context.presentation });
  addEventListener("resize", () => applyContext({}));
  // A keyboard can shrink the visual viewport without resizing the document.
  // Keep the editor reachable inside the Widget's own overflow containers.
  const revealEditor = () => window.requestAnimationFrame(() => {
    document.documentElement.style.setProperty('--s4-visible-height', Math.min(innerHeight, window.visualViewport?.height ?? innerHeight) + 'px');
    const editor = document.activeElement;
    if (editor?.matches("textarea,input:not([type=checkbox]):not([type=radio]),[contenteditable=true]"))
      editor.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  document.addEventListener("focusin", revealEditor);
  window.visualViewport?.addEventListener("resize", revealEditor);
  document.addEventListener("visibilitychange", () => applyContext({}));
  addEventListener("keydown", (event) => {
    if (event.key === "Escape")
      send("s4:escape");
  });
  addEventListener("load", () => {
    // Loaded custom source may omit ready(); do not leave its UI behind a skeleton.
    if (!startupFailed && document.documentElement.dataset.s4Ready !== "true")
      api.ready();
    if (config.instance && config.parentOrigin && parent !== window)
      parent.postMessage({ type: "s4:hello", version: 1, instance: config.instance }, config.parentOrigin);
    notifyNative("s4:hello");
  }, { once: true });
}`;

export function widgetRuntimeScript(config: WidgetRuntimeConfig): string {
  return `(${WIDGET_RUNTIME_SOURCE})(${JSON.stringify(config).replaceAll("<", "\\u003c")});`;
}

export const WIDGET_HOST_CSS = `
:root[data-s4-presentation],:root[data-s4-presentation] *{scrollbar-width:none!important}
:root[data-s4-presentation]::-webkit-scrollbar,:root[data-s4-presentation] *::-webkit-scrollbar{display:none!important}
:root[data-s4-presentation=inline],:root[data-s4-presentation=expanded]{width:100vw;height:min(100dvh,var(--s4-visible-height,100dvh));overflow:hidden}
:root[data-s4-presentation=inline] body,:root[data-s4-presentation=expanded] body{min-height:0;height:100%;overflow:hidden}
:root[data-s4-presentation=standalone][data-s4-page-scroll],:root[data-s4-presentation=standalone][data-s4-page-scroll] body{height:auto;min-height:0;overflow:visible}
:root[data-s4-presentation=standalone][data-s4-page-scroll] main[data-s4-page-content]{height:auto;min-height:0;max-height:none;overflow:visible;touch-action:auto}
`;
export const WIDGET_FRAME_CSS = `
[hidden]{display:none!important}
:root[data-s4-presentation=inline] main,:root[data-s4-presentation=expanded] main{max-width:none;height:100%;min-height:0;padding:16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;overflow-x:hidden}
:root[data-s4-presentation=inline] h1{font-size:17px;line-height:22px;margin:0}
:root[data-s4-presentation] main>header>*{min-width:0;max-width:100%;overflow-wrap:break-word}
.s4-content{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}
.s4-actions{flex:none;display:flex;flex-wrap:wrap;gap:8px}
:root[data-s4-appearance=light]{color-scheme:light;--s4-canvas:#fff;--s4-surface:#fff;--s4-raised:#f1f1f1;--s4-text:#101010;--s4-muted:#727272;--s4-line:#e6e6e6;--s4-link:#0075cf;--s4-danger:#e0203a}
:root[data-s4-appearance=dark]{color-scheme:dark;--s4-canvas:#101010;--s4-surface:#181818;--s4-raised:#262626;--s4-text:#f3f5f7;--s4-muted:#969696;--s4-line:#282828;--s4-link:#18a3fe;--s4-danger:#ff3040}
@media(max-height:310px){:root[data-s4-presentation=inline] main{padding:12px;gap:8px}.s4-optional{display:none}}
@media(max-height:180px),(max-width:260px){:root[data-s4-presentation=inline] main,:root[data-s4-presentation=expanded] main{display:block;overflow-y:auto;overflow-x:hidden}:root[data-s4-presentation] main>*{margin-bottom:8px}.s4-content{overflow:visible;max-height:none}}
`;
