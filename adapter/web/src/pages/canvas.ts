import { CANVAS_BUILD_TAG } from "../server/canvas-tag.generated";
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

export const PRONTO_MARK_SVG = `<svg aria-hidden="true" width="80" height="80" viewBox="0 0 256 256" class="loader">
  <path d="M 159.803098 55.858276 C 155.467311 56.061051 147.291068 56.439009 141.633961 56.697842 C 128.568352 57.296531 114.274269 57.259743 90.94467 56.567769 C 80.116152 56.246307 70.037856 56.161781 66.628351 56.364118 C 47.747094 57.482664 34.960902 66.3811 28.658244 82.789645 C 27.076777 86.90689 25.443193 93.46444 24.621583 98.994101 C 23.803477 104.50055 23.788586 152.949684 24.602751 159.870301 C 26.13867 172.924523 28.273717 181.905734 31.138402 187.363132 C 35.60908 195.878792 46.253656 200.378814 61.919423 200.374872 C 64.930387 200.374434 73.404879 199.994286 80.751629 199.53005 C 88.098379 199.066253 99.134928 198.475885 105.277293 198.218365 C 111.419657 197.961284 117.923338 197.642888 119.729916 197.511501 C 121.536494 197.379675 137.500073 197.096754 155.204536 196.882155 C 172.908999 196.667555 189.562363 196.275144 192.21201 196.009742 C 201.167381 195.112803 209.851218 193.02418 214.547882 190.637308 C 219.509949 188.115544 224.819755 183.32428 227.252614 179.173312 C 228.910286 176.344539 230.385329 172.331966 231.256428 168.28129 C 232.254097 163.644187 232.247528 150.046021 231.238472 130.965055 C 229.198024 92.374799 226.88867 74.736468 222.827045 66.720955 C 221.265724 63.640357 218.147899 60.445889 215.478981 59.193329 C 212.753129 57.913615 208.141866 56.894924 202.28505 56.278278 C 196.432176 55.662509 169.652341 55.397544 159.803098 55.858276 Z" fill="currentColor" />
  <g class="static-waves" fill="var(--pronto-loader-background)" stroke="var(--pronto-loader-background)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M 74.182255 95.292477 C 66.546453 96.238029 54.412381 99.984324 47.898189 103.407406 C 42.487653 106.250631 40.397278 109.736779 42.077286 113.114313 C 44.083135 117.146157 47.20096 117.468057 53.814568 114.325268 C 65.673602 108.689621 78.261398 106.442019 88.184657 108.188597 C 93.292564 109.087287 96.458565 110.18919 104.739918 113.9495 C 119.586703 120.69143 126.686445 122.457715 138.989131 122.46954 C 149.255749 122.479175 157.230531 120.904277 173.38725 115.675493 C 187.449652 111.124669 195.097717 109.837948 204.766522 110.396782 C 210.853266 110.748901 212.319988 110.38014 214.518977 107.946406 C 217.347749 104.815442 216.402197 100.315859 212.484661 98.2649 C 208.798804 96.335256 197.831453 96.67555 187.17549 99.050597 C 182.562913 100.078485 178.932239 101.093673 163.744722 105.601577 C 142.612798 111.874016 130.583398 111.182479 111.408708 102.593242 C 96.685427 95.998028 85.770631 93.857288 74.182255 95.292477 Z" />
    <path d="M 70.45961 143.469201 C 61.774459 144.314023 49.66973 148.895942 45.547667 152.899319 C 41.894219 156.447219 42.954516 161.940092 47.53118 163.172506 C 49.700825 163.756743 50.742728 163.463311 56.225966 160.72432 C 65.969224 155.858165 74.001378 154.718598 83.809892 156.8116 C 87.027133 157.498319 89.971089 158.492922 99.22033 162.019362 C 115.14493 168.09034 125.208336 168.405232 141.279215 163.336741 C 150.419404 160.454099 152.423501 160.061689 159.365139 159.796724 C 164.816844 159.588256 166.2078 159.395554 167.540069 158.662412 C 172.256003 156.068823 171.284612 149.627333 165.865754 147.55798 C 162.522819 146.281332 153.630514 146.902794 147.102308 148.869227 C 131.958587 153.431438 130.720917 153.673629 122.357665 153.70779 C 113.36682 153.744141 112.372217 153.522534 100.061647 148.738715 C 90.29912 144.945121 80.205933 142.701461 74.620213 143.08336 C 74.258898 143.107886 72.386626 143.281755 70.45961 143.469201 Z" />
  </g>
</svg>`;

export function renderCanvasHtml(version = canvasBuildTag(), initialSession?: CanvasBootstrapSession | null): string {
  const jsUrl = `/app/app.js?v=${version}`;
  const wasmUrl = `/app/app_bg.wasm?v=${version}`;
  const bootstrapJson = initialSession ? safeInlineJson(initialSession) : "null";
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Pronto</title>
${renderOgMeta({ path: "/" })}
<link rel="icon" href="/icon-light.png" media="(prefers-color-scheme: light)">
<link rel="icon" href="/icon-dark.png" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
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
    try { stored = localStorage.getItem("pronto-theme"); } catch {}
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
              !parsed.knownDigest &&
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
  #splash .mark {
    position: relative;
    width: 80px;
    height: 80px;
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1);
    transition:
      transform 320ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 220ms ease-out 40ms;
    will-change: transform, opacity;
  }
  #splash .mark-pulse {
    position: relative;
    width: 100%;
    height: 100%;
    will-change: transform, opacity;
    animation: pronto-mark-breathe var(--pronto-breathe-duration) ease-in-out infinite;
  }
  #splash .loader { display: block; width: 80px; height: 80px; }
  #splash .static-waves { display: none; }
  /* GPU-composited travelling sine waves + synced round caps so the logo waves smoothly on the compositor thread while WASM & feed load. */
  #splash .wave-slot {
    position: absolute;
    overflow: hidden;
    pointer-events: none;
  }
  #splash .wave-0 { left: 19.5313%; top: 34.7656%; width: 60.9375%; height: 15.625%; }
  #splash .wave-1 { left: 19.9219%; top: 52.7344%; width: 44.5313%; height: 15.625%; }
  #splash .wave-track {
    height: 100%;
    will-change: transform;
    animation: pronto-wave-shift var(--pronto-wave-duration) linear infinite;
  }
  #splash .wave-0 .wave-track { width: 253.8462%; }
  #splash .wave-1 .wave-track { width: 321.0526%; animation-delay: -1053ms; }
  #splash .wave-track svg { display: block; width: 100%; height: 100%; }
  #splash .wave-cap {
    position: absolute;
    width: 5.625%;
    height: 5.625%;
    border-radius: 50%;
    background: var(--pronto-loader-background);
    pointer-events: none;
    will-change: transform;
  }
  #splash .cap-0l { left: 16.7188%; top: 39.7656%; animation: pronto-cap-0 var(--pronto-wave-duration) linear infinite; }
  #splash .cap-0r { left: 77.6563%; top: 39.7656%; animation: pronto-cap-0 var(--pronto-wave-duration) linear -1104.5ms infinite; }
  #splash .cap-1l { left: 17.1094%; top: 57.7344%; animation: pronto-cap-1 var(--pronto-wave-duration) linear -1053ms infinite; }
  #splash .cap-1r { left: 61.6406%; top: 57.7344%; animation: pronto-cap-1 var(--pronto-wave-duration) linear -1141.5ms infinite; }
  #splash[data-exiting] {
    opacity: 0;
    pointer-events: none;
  }
  #splash[data-exiting] .mark {
    opacity: 0;
    transform: translate3d(0, 0, 0) scale(1.24);
  }
  #splash .error {
    font: 15px/1.5 system-ui, -apple-system, sans-serif;
    max-width: 420px;
    padding: 24px;
    text-align: center;
    opacity: 0.85;
  }
  @keyframes pronto-mark-breathe {
    0%, 100% { transform: scale(1); opacity: 0.96; }
    50% { transform: scale(1.028); opacity: 1; }
  }
  @keyframes pronto-wave-shift {
    from { transform: translate3d(-33.3333%, 0, 0); }
    to { transform: translate3d(0%, 0, 0); }
  }
  @keyframes pronto-cap-0 {
    0%, 100% { transform: translate3d(0, 0%, 0); }
    6.25% { transform: translate3d(0, 19.134%, 0); }
    12.5% { transform: translate3d(0, 35.355%, 0); }
    18.75% { transform: translate3d(0, 46.194%, 0); }
    25% { transform: translate3d(0, 50%, 0); }
    31.25% { transform: translate3d(0, 46.194%, 0); }
    37.5% { transform: translate3d(0, 35.355%, 0); }
    43.75% { transform: translate3d(0, 19.134%, 0); }
    50% { transform: translate3d(0, 0%, 0); }
    56.25% { transform: translate3d(0, -19.134%, 0); }
    62.5% { transform: translate3d(0, -35.355%, 0); }
    68.75% { transform: translate3d(0, -46.194%, 0); }
    75% { transform: translate3d(0, -50%, 0); }
    81.25% { transform: translate3d(0, -46.194%, 0); }
    87.5% { transform: translate3d(0, -35.355%, 0); }
    93.75% { transform: translate3d(0, -19.134%, 0); }
  }
  @keyframes pronto-cap-1 {
    0%, 100% { transform: translate3d(0, 0%, 0); }
    6.25% { transform: translate3d(0, 17.274%, 0); }
    12.5% { transform: translate3d(0, 31.918%, 0); }
    18.75% { transform: translate3d(0, 41.703%, 0); }
    25% { transform: translate3d(0, 45.139%, 0); }
    31.25% { transform: translate3d(0, 41.703%, 0); }
    37.5% { transform: translate3d(0, 31.918%, 0); }
    43.75% { transform: translate3d(0, 17.274%, 0); }
    50% { transform: translate3d(0, 0%, 0); }
    56.25% { transform: translate3d(0, -17.274%, 0); }
    62.5% { transform: translate3d(0, -31.918%, 0); }
    68.75% { transform: translate3d(0, -41.703%, 0); }
    75% { transform: translate3d(0, -45.139%, 0); }
    81.25% { transform: translate3d(0, -41.703%, 0); }
    87.5% { transform: translate3d(0, -31.918%, 0); }
    93.75% { transform: translate3d(0, -17.274%, 0); }
  }
  @media (prefers-reduced-motion: reduce) {
    #splash { transition-duration: 140ms; transition-delay: 0ms; }
    #splash .mark { transition: opacity 140ms ease-out; }
    #splash[data-exiting] .mark { transform: none; }
    #splash .mark-pulse { animation: none; }
    #splash .wave-slot, #splash .wave-cap { display: none; }
    #splash .static-waves { display: inline; }
  }
</style>
<div id="splash" role="status" aria-label="Loading Pronto">
  <div class="mark">
    <div class="mark-pulse">
      ${PRONTO_MARK_SVG}
      <div class="wave-slot wave-0" aria-hidden="true">
        <div class="wave-track">
          <svg viewBox="0 0 396 40" preserveAspectRatio="none">
            <path d="M 0 20 C 28.01 10.40 37.99 10.40 66 20 C 94.01 29.60 103.99 29.60 132 20 C 160.01 10.40 169.99 10.40 198 20 C 226.01 29.60 235.99 29.60 264 20 C 292.01 10.40 301.99 10.40 330 20 C 358.01 29.60 367.99 29.60 396 20" fill="none" stroke="var(--pronto-loader-background)" stroke-width="14.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
      </div>
      <div class="wave-cap cap-0l" aria-hidden="true"></div>
      <div class="wave-cap cap-0r" aria-hidden="true"></div>
      <div class="wave-slot wave-1" aria-hidden="true">
        <div class="wave-track">
          <svg viewBox="0 0 366 40" preserveAspectRatio="none">
            <path d="M 0 20 C 25.89 11.33 35.11 11.33 61 20 C 86.89 28.67 96.11 28.67 122 20 C 147.89 11.33 157.11 11.33 183 20 C 208.89 28.67 218.11 28.67 244 20 C 269.89 11.33 279.11 11.33 305 20 C 330.89 28.67 340.11 28.67 366 20" fill="none" stroke="var(--pronto-loader-background)" stroke-width="14.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
      </div>
      <div class="wave-cap cap-1l" aria-hidden="true"></div>
      <div class="wave-cap cap-1r" aria-hidden="true"></div>
    </div>
  </div>
</div>
<script type="module">
import init from '${jsUrl}';

const MIN_SPLASH_MS = 360;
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
window.__prontoReady = () => {
  if (markReady) {
    const fn = markReady;
    markReady = null;
    fn();
  }
};

try {
  await init({ module_or_path: '${wasmUrl}' });
  if (!splash || embedded) {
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
