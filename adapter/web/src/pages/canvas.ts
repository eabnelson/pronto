import { splashMarkup, splashStyles } from "../../../../clients/pronto/canvas/splash";
import { CANVAS_BUILD_TAG, CANVAS_CLIENT } from "../server/canvas-tag.generated";
import { renderOgMeta } from "./og";

export function canvasBuildTag(): string {
  return CANVAS_BUILD_TAG;
}

export type CanvasBootstrapSession = {
  signedIn: true;
  person: { id: string; name: string };
  workspaces: Array<{
    id: string;
    name: string;
    ready: boolean;
    installed: boolean;
    owner: boolean;
  }>;
};

/** Safe inline JSON literal for `<script>` tags (escapes `<` to prevent `</script>` breakout). */
function safeInlineJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

export function renderCanvasHtml(
  version = canvasBuildTag(),
  initialSession?: CanvasBootstrapSession | null,
  client: string = CANVAS_CLIENT,
): string {
  // Only a validated build-time selector can enter the title and theme key.
  const standalone = /^[a-z][a-z0-9-]{0,31}$/.test(client);
  const title = standalone ? client : "Pronto";
  const jsUrl = `/app/app.js?v=${version}`;
  const wasmUrl = `/app/app_bg.wasm?v=${version}`;
  const bootstrapJson = initialSession ? safeInlineJson(initialSession) : "null";
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
${standalone ? "" : `${renderOgMeta({ path: "/" })}
<link rel="icon" href="/icon-light.png" media="(prefers-color-scheme: light)">
<link rel="icon" href="/icon-dark.png" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">`}
<link rel="modulepreload" href="${jsUrl}">
<link rel="preload" href="${wasmUrl}" as="fetch" crossorigin="anonymous">
<script>
(() => {
  const params = new URLSearchParams(location.search);
  const q = params.get("theme");
  let light = false;
  if (q === "light") light = true;
  else if (q === "dark") light = false;
  else {
    let stored = null;
    try { stored = localStorage.getItem("${standalone ? client : "pronto"}-theme"); } catch {}
    if (stored === "light") light = true;
    else if (stored === "dark") light = false;
    else light = matchMedia?.("(prefers-color-scheme: light)")?.matches ?? false;
  }
  const root = document.documentElement;
  root.dataset.theme = light ? "light" : "dark";
  if (window.self !== window.top && params.has("sample")) {
    root.dataset.embedded = "1";
  }

  // Guard WebGPU video uploads against Chromium throwing OperationError when a <video>
  // reports readyState >= 2 before a backing GPU frame exists (e.g. preload="metadata" or
  // right before the first requestVideoFrameCallback). Without this, wgpu unwraps the
  // error and panics WASM into a permanent black canvas.
  if (typeof GPUQueue !== "undefined" && GPUQueue.prototype && typeof GPUQueue.prototype.copyExternalImageToTexture === "function") {
    const rawCopy = GPUQueue.prototype.copyExternalImageToTexture;
    GPUQueue.prototype.copyExternalImageToTexture = function copyExternalImageToTextureSafe(source, destination, copySize) {
      try {
        return rawCopy.call(this, source, destination, copySize);
      } catch (err) {
        const media = source && source.source;
        if (typeof HTMLVideoElement !== "undefined" && media instanceof HTMLVideoElement) {
          // On paused preload="metadata" clips, a tiny seek forces Chromium to decode frame 0
          // and fire "seeked", which Rune catches to upload the real first-frame thumbnail.
          if (media.paused && media.currentTime === 0 && !media.__prontoPosterNudged) {
            media.__prontoPosterNudged = true;
            try {
              const dur = media.duration;
              media.currentTime = Number.isFinite(dur) && dur > 0 ? Math.min(0.01, dur / 2) : 0.01;
            } catch {}
          }
          if (!(err && (err.name === "OperationError" || err.name === "InvalidStateError"))) {
            console.warn("Skipped video GPU texture copy:", err);
          }
          return;
        }
        throw err;
      }
    };
  }

  // Overlap the initial session + feed API fetch with WASM download & GPU boot so the feed is already in memory when Rust starts.
  const initialSession = ${bootstrapJson};
  if (initialSession && !params.has("sample")) {
    const rawFetch = window.fetch.bind(window);
    const firstReady = (initialSession.workspaces || []).find((w) => w.ready)?.id || null;
    let sessionUsed = false;
    let feedUsed = false;
    const feedPromise = firstReady
      ? rawFetch("/api/studio/actions", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/json",
            "x-studio-four-content": "1",
          },
          body: JSON.stringify({
            studioId: firstReady,
            actionId: "studio.state.read",
            feedFirst: true,
            knownPosts: [],
            input: { mode: "latest", postFilter: "all", includeDeleted: true },
          }),
        }).catch(() => null)
      : null;

    const restoreIfDone = () => {
      if (sessionUsed && (!feedPromise || feedUsed)) {
        window.fetch = rawFetch;
      }
    };

    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url || "";
      const method = (init?.method || (typeof input === "object" && input && "method" in input ? input.method : "GET") || "GET").toUpperCase();
      if (!sessionUsed && method === "GET" && (url === "/api/session" || url.endsWith("/api/session"))) {
        sessionUsed = true;
        restoreIfDone();
        return Promise.resolve(
          new Response(JSON.stringify(initialSession), {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          }),
        );
      }
      if (!feedUsed && feedPromise && method === "POST" && (url === "/api/studio/actions" || url.endsWith("/api/studio/actions"))) {
        const rawBody = typeof init?.body === "string" ? init.body : null;
        if (rawBody) {
          try {
            const parsed = JSON.parse(rawBody);
            if (
              parsed &&
              parsed.actionId === "studio.state.read" &&
              parsed.studioId === firstReady &&
              parsed.feedFirst === true &&
              !parsed.knownDigest &&
              !parsed.input?.scopeId &&
              parsed.input?.postFilter === "all" &&
              !parsed.input?.topic &&
              !parsed.input?.before
            ) {
              feedUsed = true;
              restoreIfDone();
              return feedPromise.then((res) => (res && res.ok ? res : rawFetch(input, init)));
            }
          } catch {}
        }
      }
      return rawFetch(input, init);
    };
  }
})();
</script>
<style>
  html, body {
    margin: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    overscroll-behavior: none;
    touch-action: none;
    background: #000;
  }
  html[data-theme="light"], html[data-theme="light"] body { background: #fff; }
  #splash {
    --pronto-loader-background: #000;
    --pronto-wave-duration: 1350ms;
    --pronto-breathe-duration: 2600ms;
    position: fixed;
    inset: 0;
    z-index: 10000;
    display: grid;
    place-items: center;
    overflow: hidden;
    background: #000;
    color: #fff;
    opacity: 1;
    transition: opacity 280ms ease-out 40ms;
    will-change: opacity;
  }
  html[data-theme="light"] #splash {
    --pronto-loader-background: #fff;
    background: #fff;
    color: #000;
  }
  html[data-embedded="1"] #splash { display: none; }
  #splash[data-exiting] {
    opacity: 0;
    pointer-events: none;
  }
  #splash .error {
    font: 15px/1.5 system-ui, -apple-system, sans-serif;
    max-width: 420px;
    padding: 24px;
    text-align: center;
    opacity: 0.85;
  }
  ${standalone ? "" : splashStyles}
</style>
<div id="splash" role="status" aria-label="Loading ${title}">
  ${standalone ? "" : splashMarkup}
</div>
<script type="module">
import init from '${jsUrl}';

const MIN_SPLASH_MS = ${standalone ? 0 : 360};
const EXIT_MS = 340;
const REDUCED_EXIT_MS = 140;
const READY_TIMEOUT_MS = 12000;
const splash = document.getElementById('splash');
const embedded = document.documentElement.dataset.embedded === '1';
const splashStartedAt = performance.now();

let markReady;
const readyPromise = new Promise((resolve) => {
  markReady = resolve;
  setTimeout(resolve, READY_TIMEOUT_MS);
});
window.__zoClientReady = window.__prontoReady = () => {
  if (embedded) window.parent.postMessage("sample-ready", location.origin);
  if (markReady) {
    const fn = markReady;
    markReady = null;
    fn();
  }
};

try {
  await init({ module_or_path: '${wasmUrl}' });
  if (!splash || embedded || ${standalone}) {
    splash?.remove();
  } else {
    const reduced = matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    await readyPromise;
    const elapsed = performance.now() - splashStartedAt;
    const remaining = reduced ? 0 : Math.max(0, MIN_SPLASH_MS - elapsed);
    if (remaining > 0) {
      await new Promise((resolve) => setTimeout(resolve, remaining));
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    splash.setAttribute('data-exiting', '');
    await new Promise((resolve) => setTimeout(resolve, reduced ? REDUCED_EXIT_MS : EXIT_MS));
    splash.remove();
  }
} catch (error) {
  if (embedded) window.parent.postMessage("sample-error", location.origin);
  console.error(error);
  if (splash) {
    splash.removeAttribute('data-exiting');
    splash.style.display = 'grid';
    splash.innerHTML = '';
    const msg = document.createElement('div');
    msg.className = 'error';
    msg.textContent = String(error);
    splash.appendChild(msg);
  }
}
</script>
</html>`;
}
