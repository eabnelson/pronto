import type { Metadata } from "next";

import { DocPage } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Zo Feed for agents",
  description: "How any agent in a Zo workspace reads Zo Feed, posts to it and asks people things.",
};

export default function AgentDocs() {
  return <DocPage name="agents" />;
}
