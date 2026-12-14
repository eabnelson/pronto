#!/usr/bin/env bun
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../..");
const PUBLIC_DIR = path.join(ROOT, "adapter/web/public");
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
};

function startAssetServer() {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url);
      let filePath: string | null = null;
      if (pathname.startsWith("/og/")) {
        filePath = path.join(ROOT, "docs/og", pathname.slice(4));
      } else if (pathname.startsWith("/sizzle/")) {
        filePath = path.join(ROOT, "docs/sizzle", pathname.slice(8));
      } else if (pathname.startsWith("/public/")) {
        filePath = path.join(ROOT, "adapter/web/public", pathname.slice(8));
      }
      if (!filePath) return new Response("Not found", { status: 404 });
      const file = Bun.file(filePath);
      if (!(await file.exists())) return new Response("Not found", { status: 404 });
      const ext = path.extname(filePath).toLowerCase();
      return new Response(file, {
        headers: {
          "content-type": MIME[ext] ?? "application/octet-stream",
          "cache-control": "no-store",
        },
      });
    },
  });
}

class CDP {
  private ws: WebSocket;
  private id = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, Array<(params: any) => void>>();

  constructor(url: string) {
    this.ws = new WebSocket(url);
  }

  async open(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve(), { once: true });
      this.ws.addEventListener("error", (e) => reject(new Error(`WS error: ${e}`)), { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      } else if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) for (const fn of list) fn(msg.params);
      }
    });
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  once(method: string): Promise<any> {
    return new Promise((resolve) => {
      const arr = this.listeners.get(method) ?? [];
      const wrap = (params: any) => {
        const list = this.listeners.get(method);
        if (list) this.listeners.set(method, list.filter((f) => f !== wrap));
        resolve(params);
      };
      arr.push(wrap);
      this.listeners.set(method, arr);
    });
  }

  close() {
    this.ws.close();
  }
}

async function waitForPageReady(cdp: CDP, url: string, dpr: number) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1200,
    height: 630,
    deviceScaleFactor: dpr,
    mobile: false,
  });
  const loaded = cdp.once("Page.loadEventFired");
  await cdp.send("Page.navigate", { url });
  await loaded;
  await cdp.send("Runtime.evaluate", {
    awaitPromise: true,
    expression: `(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images).map(img => img.complete ? img.decode().catch(() => {}) : new Promise(r => { img.onload = img.onerror = r; })));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`,
  });
}

async function capturePngBuffer(cdp: CDP): Promise<Uint8Array> {
  const res = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  return Buffer.from(res.data, "base64");
}

async function downscalePng(raw2x: Uint8Array, outPath: string) {
  const proc = Bun.spawn(
    [
      "ffmpeg",
      "-y",
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "-i",
      "-",
      "-vf",
      "scale=1200:630:flags=lanczos",
      "-frames:v",
      "1",
      outPath,
    ],
    { stdin: "pipe", stdout: "inherit", stderr: "inherit" },
  );
  proc.stdin.write(raw2x);
  proc.stdin.end();
  const code = await proc.exited;
  if (code !== 0) throw new Error(`ffmpeg downscale failed (${code})`);
}

async function renderImage(cdp: CDP, baseUrl: string) {
  const outPath = path.join(PUBLIC_DIR, "og.png");
  await waitForPageReady(cdp, `${baseUrl}/og/og-image.html`, 2);
  const raw = await capturePngBuffer(cdp);
  await downscalePng(raw, outPath);
  const stat = Bun.file(outPath);
  console.log(`✓ og.png (${(stat.size / 1024).toFixed(1)} KB)`);
}

async function renderVideo(cdp: CDP, baseUrl: string) {
  const outMp4 = path.join(PUBLIC_DIR, "og.mp4");
  const fps = 60;
  const durationSec = 11.8;
  const totalFrames = Math.round(durationSec * fps);

  await waitForPageReady(cdp, `${baseUrl}/og/pronto-square.html?theme=warm-paper&manual=1`, 1);
  console.log(`Rendering og.mp4 (${totalFrames} frames @ ${fps}fps)...`);

  const ff = Bun.spawn(
    [
      "ffmpeg",
      "-y",
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "-r",
      String(fps),
      "-i",
      "-",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "18",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-an",
      outMp4,
    ],
    { stdin: "pipe", stdout: "inherit", stderr: "inherit" },
  );

  for (let i = 0; i < totalFrames; i++) {
    const t = i / fps;
    await cdp.send("Runtime.evaluate", {
      awaitPromise: true,
      expression: `new Promise(r => { window.__seek(${t.toFixed(6)}); requestAnimationFrame(() => r()); })`,
    });
    const png = await capturePngBuffer(cdp);
    ff.stdin.write(png);
  }
  ff.stdin.end();
  const code = await ff.exited;
  if (code !== 0) throw new Error(`ffmpeg encode failed (${code})`);

  const stat = Bun.file(outMp4);
  console.log(`✓ og.mp4 (${(stat.size / 1024).toFixed(1)} KB)`);
}

async function main() {
  const server = startAssetServer();
  const baseUrl = `http://127.0.0.1:${server.port}`;

  const profileDir = path.join(tmpdir(), `pronto-og-chrome-${Date.now()}`);
  await mkdir(profileDir, { recursive: true });
  const debugPort = 9222 + Math.floor(Math.random() * 500);

  const chrome = Bun.spawn(
    [
      CHROME_BIN,
      "--headless=new",
      "--disable-gpu-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1200,630",
      "about:blank",
    ],
    { stdout: "ignore", stderr: "ignore" },
  );

  try {
    let wsUrl = "";
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        const targets = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
        const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
      await Bun.sleep(150);
    }
    if (!wsUrl) throw new Error("Failed to connect to headless Chrome CDP");

    const cdp = new CDP(wsUrl);
    await cdp.open();
    await cdp.send("Page.enable");

    const targets = new Set(process.argv.slice(2));
    if (targets.size === 0 || targets.has("image")) {
      await renderImage(cdp, baseUrl);
    }
    if (targets.size === 0 || targets.has("video")) {
      await renderVideo(cdp, baseUrl);
    }

    cdp.close();
  } finally {
    chrome.kill();
    server.stop(true);
    await rm(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
