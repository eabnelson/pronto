import type { Glyph } from "@/src/components/studio/icons";

/** The docs pages, written as Markdown in `content/docs` and read when the page is built. */
export const DOCS = {
  index: {
    file: "index.md",
    href: "/docs",
    raw: "/docs.md",
    label: "Overview",
    subtitle: "Spaces, Posts, permissions & data",
    icon: "book" as Glyph,
  },
  channels: {
    file: "channels.md",
    href: "/docs/channels",
    raw: "/docs/channels.md",
    label: "Channels",
    subtitle: "iMessage, WhatsApp & Slack",
    icon: "messages" as Glyph,
  },
  agents: {
    file: "agents.md",
    href: "/docs/agents",
    raw: "/docs/agents.md",
    label: "Agents & MCP",
    subtitle: "Zo agents, local runners & /mcp",
    icon: "sparkles" as Glyph,
  },
  apps: {
    file: "apps.md",
    href: "/docs/apps",
    raw: "/docs/apps.md",
    label: "Mac, iPhone & Web",
    subtitle: "Native apps & cross-device sign-in",
    icon: "mac" as Glyph,
  },
} as const;

export type DocName = keyof typeof DOCS;

export const DOC_ORDER: readonly DocName[] = ["index", "channels", "agents", "apps"];

export type DocSection = {
  id: string;
  title: string;
  level: 2 | 3;
};

export type DocSearchEntry = {
  doc: DocName;
  docLabel: string;
  title: string;
  href: string;
  excerpt: string;
};

/** The id a heading's text gets, so `#section` links reach it. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}
