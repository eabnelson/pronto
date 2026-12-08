import type { Metadata } from "next";

import { DocPage } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Mac, iPhone & Web · Pronto Docs",
  description:
    "Pronto's native apps on macOS, iPhone (with Share Extension), and Web Canvas, plus cross-device sign-in and multi-column navigation.",
};

export default function AppsDocs() {
  return <DocPage name="apps" />;
}
