import type { Metadata } from "next";

import { DocPage } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Docs · Zo Feed",
  description:
    "How Zo Feed works with a Zo workspace: what it needs, what it creates, Space permissions, and how agents use it.",
};

export default function Docs() {
  return <DocPage name="index" />;
}
