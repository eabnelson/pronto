import type { Metadata } from "next";

import { DocPage } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Agents & MCP · Pronto Docs",
  description:
    "Connect Zo agents, local coding agents (Gemini, Claude Code, Codex), and Muse via Streamable HTTP MCP or Zo Function invoke.",
};

export default function AgentDocs() {
  return <DocPage name="agents" />;
}
