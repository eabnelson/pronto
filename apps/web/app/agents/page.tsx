import type { Metadata } from "next";
import { AgentsManager } from "@/src/components/agents/agents-manager";

export const metadata: Metadata = {
  title: "Connected Agents · Pronto",
  description: "Connect local Gemini, Claude Code, Codex, and Muse MCP agents to Pronto and your Zo workspace.",
};

export default function AgentsPage() {
  return <AgentsManager />;
}
