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
  // Serve the Rune WebGPU canvas directly at the clean root domain (`/`) when signed in,
  // and map Rune's root-relative lazy Inter font fetches to `public/app/`.
  async rewrites() {
    const beforeFiles = [
      { source: "/Inter-Regular.ttf", destination: "/app/Inter-Regular.ttf" },
      { source: "/Inter-Medium.ttf", destination: "/app/Inter-Medium.ttf" },
      { source: "/Inter-SemiBold.ttf", destination: "/app/Inter-SemiBold.ttf" },
      {
        source: "/",
        has: [{ type: "cookie" as const, key: "zf_session.0" }],
        missing: [
          { type: "query" as const, key: "setup" },
          { type: "query" as const, key: "signin" },
        ],
        destination: "/api/canvas",
      },
      ...(process.env.ZO_FEED_LOCAL === "1"
        ? [
            {
              source: "/",
              missing: [{ type: "query" as const, key: "setup" }],
              destination: "/api/canvas",
            },
          ]
        : []),
    ];
    return { beforeFiles };
  },
  async redirects() {
    return [
      {
        source: "/demo",
        destination: "/app/index.html?sample=1",
        permanent: false,
      },
      {
        source: "/app",
        missing: [{ type: "query", key: "sample" }],
        destination: "/",
        permanent: false,
      },
      {
        source: "/demo",
        destination: "/app/index.html?sample=1",
        permanent: false,
      },
      {
        source: "/app",
        has: [{ type: "query", key: "sample" }],
        destination: "/app/index.html",
        permanent: false,
      },
      {
        source: "/app/index.html",
        missing: [{ type: "query", key: "sample" }],
        destination: "/",
        permanent: false,
      },
      { source: PRONTO_MAC_DOWNLOAD_PATH, destination: PRONTO_MAC_DOWNLOAD_URL, permanent: false },
      { source: PRONTO_MAC_FEED_PATH, destination: PRONTO_MAC_APPCAST_URL, permanent: false },
    ];
  },
  async headers() {
    const immutable = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
    return [
      { source: "/app/app.js", headers: immutable },
      { source: "/app/app_bg.wasm", headers: immutable },
      { source: "/app/snippets/:path*", headers: immutable },
      { source: "/app/Inter-:face.ttf", headers: immutable },
      { source: "/Inter-:face.ttf", headers: immutable },
      {
        source: "/app/index.html",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
      },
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
