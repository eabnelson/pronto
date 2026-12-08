import type { NextConfig } from "next";
import {
  PRONTO_MAC_APPCAST_URL,
  PRONTO_MAC_DOWNLOAD_PATH,
  PRONTO_MAC_DOWNLOAD_URL,
  PRONTO_MAC_FEED_PATH,
} from "./src/shared/pronto-mac-release";

const config: NextConfig = {
  // Local mode builds into its own folder, so it can run beside the app that talks to a real workspace.
  distDir: process.env.ZO_FEED_LOCAL === "1" ? ".next-local" : ".next",
  // The shared packages ship TypeScript source.
  // libheif decodes HEIC photos with WebAssembly; load it from node_modules.
  serverExternalPackages: ["libheif-js", "@electric-sql/pglite"],
  // The Rune web client (scripts/build-canvas.sh) is static files in public/app; its page
  // loads them relative to itself. Pronto for Mac and its Sparkle feed live on downloads.pronto.ooo.
  async redirects() {
    return [
      { source: "/app", destination: "/app/index.html", permanent: false },
      { source: PRONTO_MAC_DOWNLOAD_PATH, destination: PRONTO_MAC_DOWNLOAD_URL, permanent: false },
      { source: PRONTO_MAC_FEED_PATH, destination: PRONTO_MAC_APPCAST_URL, permanent: false },
    ];
  },
  transpilePackages: [
    "@zo-feed/contracts",
    "@zo-feed/coordination",
    "@zo-feed/live",
    "@zo-feed/media-metadata",
    "@zo-feed/server",
  ],
};

export default config;
