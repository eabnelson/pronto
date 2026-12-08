import { statSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { clearSession, readSession } from "@/src/server/session";
import { LOCAL } from "@/src/server/workspace";

export const dynamic = "force-dynamic";

let cachedBuildTag: string | null = null;
function canvasBuildTag(): string {
  if (process.env.NODE_ENV === "production" && cachedBuildTag) return cachedBuildTag;
  try {
    const stat = statSync(path.join(process.cwd(), "public", "app", "app_bg.wasm"));
    const tag = `${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}`;
    cachedBuildTag = tag;
    return tag;
  } catch {
    return "dev";
  }
}

function renderCanvasHtml(version: string): string {
  const jsUrl = `/app/app.js?v=${version}`;
  const wasmUrl = `/app/app_bg.wasm?v=${version}`;
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Pronto</title>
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
    try { stored = localStorage.getItem("studiofour-theme"); } catch {}
    if (stored === "light") light = true;
    else if (stored === "dark") light = false;
    else light = matchMedia?.("(prefers-color-scheme: light)")?.matches ?? false;
  }
  const root = document.documentElement;
  root.dataset.theme = light ? "light" : "dark";
  if (window.self !== window.top && params.has("sample")) {
    root.dataset.embedded = "1";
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
  html[data-theme="light"], html[data-theme="light"] body {
    background: #fff;
  }
  #splash {
    --pronto-loader-background: #000;
    --pronto-line-duration: 360ms;
    --pronto-draw-easing: cubic-bezier(0.4, 0, 0.2, 1);
    position: fixed;
    inset: 0;
    z-index: 10000;
    display: grid;
    place-items: center;
    overflow: hidden;
    background: #000;
    color: #fff;
    opacity: 1;
    transition: opacity 140ms ease-out;
  }
  html[data-theme="light"] #splash {
    --pronto-loader-background: #fff;
    background: #fff;
    color: #000;
  }
  html[data-embedded="1"] #splash {
    display: none;
  }
  #splash .mark {
    transform: scale(1);
    transition: transform 160ms cubic-bezier(0.2, 0.65, 0.3, 1);
  }
  #splash .loader {
    display: block;
  }
  #splash .reveal {
    opacity: 0;
    stroke-dashoffset: 1;
    animation: pronto-reveal var(--pronto-line-duration) var(--pronto-draw-easing) forwards;
  }
  #splash .reveal.second {
    animation-delay: 260ms;
  }
  #splash[data-exiting] {
    opacity: 0;
    pointer-events: none;
  }
  #splash[data-exiting] .mark {
    transform: scale(1.18);
  }
  #splash .error {
    font: 15px/1.5 system-ui, -apple-system, sans-serif;
    max-width: 420px;
    padding: 24px;
    text-align: center;
    opacity: 0.85;
  }
  @keyframes pronto-reveal {
    0% { opacity: 0; stroke-dashoffset: 1; }
    1% { opacity: 1; }
    100% { opacity: 1; stroke-dashoffset: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    #splash { transition-duration: 100ms; }
    #splash .mark { transition: none; }
    #splash[data-exiting] .mark { transform: none; }
    #splash .reveal { animation: none; opacity: 1; stroke-dashoffset: 0; }
  }
</style>

<div id="splash" role="status" aria-label="Loading Pronto">
  <div class="mark">
    <svg aria-hidden="true" width="80" height="80" viewBox="0 0 256 256" class="loader">
      <defs>
        <mask id="pronto-line-0" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
          <path d="M 47 110 C 64 101 77 98 90 102 C 112 107 123 119 149 114 C 171 111 192 101 209 104" fill="none" stroke="white" stroke-width="22" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" class="reveal" />
        </mask>
        <mask id="pronto-line-1" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
          <path d="M 49 157 C 60 151 71 147 84 150 C 101 154 109 162 126 160 C 143 159 150 153 164 153.5" fill="none" stroke="white" stroke-width="22" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" class="reveal second" />
        </mask>
      </defs>
      <path d="M 159.803098 55.858276 C 155.467311 56.061051 147.291068 56.439009 141.633961 56.697842 C 128.568352 57.296531 114.274269 57.259743 90.94467 56.567769 C 80.116152 56.246307 70.037856 56.161781 66.628351 56.364118 C 47.747094 57.482664 34.960902 66.3811 28.658244 82.789645 C 27.076777 86.90689 25.443193 93.46444 24.621583 98.994101 C 23.803477 104.50055 23.788586 152.949684 24.602751 159.870301 C 26.13867 172.924523 28.273717 181.905734 31.138402 187.363132 C 35.60908 195.878792 46.253656 200.378814 61.919423 200.374872 C 64.930387 200.374434 73.404879 199.994286 80.751629 199.53005 C 88.098379 199.066253 99.134928 198.475885 105.277293 198.218365 C 111.419657 197.961284 117.923338 197.642888 119.729916 197.511501 C 121.536494 197.379675 137.500073 197.096754 155.204536 196.882155 C 172.908999 196.667555 189.562363 196.275144 192.21201 196.009742 C 201.167381 195.112803 209.851218 193.02418 214.547882 190.637308 C 219.509949 188.115544 224.819755 183.32428 227.252614 179.173312 C 228.910286 176.344539 230.385329 172.331966 231.256428 168.28129 C 232.254097 163.644187 232.247528 150.046021 231.238472 130.965055 C 229.198024 92.374799 226.88867 74.736468 222.827045 66.720955 C 221.265724 63.640357 218.147899 60.445889 215.478981 59.193329 C 212.753129 57.913615 208.141866 56.894924 202.28505 56.278278 C 196.432176 55.662509 169.652341 55.397544 159.803098 55.858276 Z" fill="currentColor" />
      <g fill="var(--pronto-loader-background)" stroke="var(--pronto-loader-background)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 74.182255 95.292477 C 66.546453 96.238029 54.412381 99.984324 47.898189 103.407406 C 42.487653 106.250631 40.397278 109.736779 42.077286 113.114313 C 44.083135 117.146157 47.20096 117.468057 53.814568 114.325268 C 65.673602 108.689621 78.261398 106.442019 88.184657 108.188597 C 93.292564 109.087287 96.458565 110.18919 104.739918 113.9495 C 119.586703 120.69143 126.686445 122.457715 138.989131 122.46954 C 149.255749 122.479175 157.230531 120.904277 173.38725 115.675493 C 187.449652 111.124669 195.097717 109.837948 204.766522 110.396782 C 210.853266 110.748901 212.319988 110.38014 214.518977 107.946406 C 217.347749 104.815442 216.402197 100.315859 212.484661 98.2649 C 208.798804 96.335256 197.831453 96.67555 187.17549 99.050597 C 182.562913 100.078485 178.932239 101.093673 163.744722 105.601577 C 142.612798 111.874016 130.583398 111.182479 111.408708 102.593242 C 96.685427 95.998028 85.770631 93.857288 74.182255 95.292477 Z" mask="url(#pronto-line-0)" />
        <path d="M 70.45961 143.469201 C 61.774459 144.314023 49.66973 148.895942 45.547667 152.899319 C 41.894219 156.447219 42.954516 161.940092 47.53118 163.172506 C 49.700825 163.756743 50.742728 163.463311 56.225966 160.72432 C 65.969224 155.858165 74.001378 154.718598 83.809892 156.8116 C 87.027133 157.498319 89.971089 158.492922 99.22033 162.019362 C 115.14493 168.09034 125.208336 168.405232 141.279215 163.336741 C 150.419404 160.454099 152.423501 160.061689 159.365139 159.796724 C 164.816844 159.588256 166.2078 159.395554 167.540069 158.662412 C 172.256003 156.068823 171.284612 149.627333 165.865754 147.55798 C 162.522819 146.281332 153.630514 146.902794 147.102308 148.869227 C 131.958587 153.431438 130.720917 153.673629 122.357665 153.70779 C 113.36682 153.744141 112.372217 153.522534 100.061647 148.738715 C 90.29912 144.945121 80.205933 142.701461 74.620213 143.08336 C 74.258898 143.107886 72.386626 143.281755 70.45961 143.469201 Z" mask="url(#pronto-line-1)" />
      </g>
    </svg>
  </div>
</div>

<script type="module">
import init from '${jsUrl}';

const EXIT_MS = 160;
const REDUCED_EXIT_MS = 100;
const READY_TIMEOUT_MS = 12000;
const splash = document.getElementById('splash');
const embedded = document.documentElement.dataset.embedded === '1';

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

/**
 * Serves the Rune WebGPU canvas directly at the root domain (`/`) for signed-in
 * users with a ready workspace — eliminating the React shell + redirect hop and
 * double splash screen.
 */
export async function GET(request: Request) {
  if (!LOCAL) {
    const session = await readSession();
    if (!session) {
      await clearSession();
      return NextResponse.redirect(new URL("/", request.url));
    }
    if (!session.workspaces.some((workspace) => workspace.host !== null)) {
      return NextResponse.redirect(new URL("/?setup=1", request.url));
    }
  }
  return new NextResponse(renderCanvasHtml(canvasBuildTag()), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}
