import type { Metadata } from "next";

import { DocPage } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Docs · Pronto",
  description:
    "How Pronto works with a Zo workspace: Spaces, Posts, Channels, Agents & MCP, native apps, permissions, and data ownership.",
};

export default function Docs() {
  return <DocPage name="index" />;
}
