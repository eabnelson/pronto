import type { NextConfig } from "next";

const config: NextConfig = {
  // The shared packages ship TypeScript source.
  // libheif decodes HEIC photos with WebAssembly; load it from node_modules.
  serverExternalPackages: ["libheif-js"],
  transpilePackages: ["@pronto/contracts", "@pronto/coordination", "@pronto/live", "@pronto/media-metadata"],
};

export default config;
