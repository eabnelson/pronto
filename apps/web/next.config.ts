import type { NextConfig } from "next";

const config: NextConfig = {
  // Local mode builds into its own folder, so it can run beside the app that talks to a real workspace.
  distDir: process.env.ZO_FEED_LOCAL === "1" ? ".next-local" : ".next",
  // The shared packages ship TypeScript source.
  // libheif decodes HEIC photos with WebAssembly; load it from node_modules.
  serverExternalPackages: ["libheif-js", "@electric-sql/pglite"],
  // The Rune web client (scripts/build-canvas.sh) is static files in public/app; its page
  // loads them relative to itself.
  async redirects() {
    return [{ source: "/app", destination: "/app/index.html", permanent: false }];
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
