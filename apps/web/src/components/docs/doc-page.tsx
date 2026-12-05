import { readFile } from "node:fs/promises";
import path from "node:path";
import Link from "next/link";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import s from "./docs.module.css";

/** The docs pages, written as Markdown in `content/docs` and read when the page is built. */
export const DOCS = {
  index: { file: "index.md", href: "/docs", raw: "/docs.md", label: "Overview" },
  agents: { file: "agents.md", href: "/docs/agents", raw: "/docs/agents.md", label: "For agents" },
} as const;
export type DocName = keyof typeof DOCS;

export async function readDoc(name: DocName): Promise<string> {
  return readFile(path.join(process.cwd(), "content/docs", DOCS[name].file), "utf8");
}

/** The id a heading's text gets, so `#section` links reach it. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

type Node = { type?: string; value?: string; children?: Node[] };
const textOf = (node: Node | undefined): string =>
  node?.type === "text" ? (node.value ?? "") : (node?.children ?? []).map(textOf).join("");

export async function DocPage({ name }: { name: DocName }) {
  const source = await readDoc(name);
  const sections = [...source.matchAll(/^## (.+)$/gmu)].map((match) => match[1]!.trim());
  const heading =
    (level: 2 | 3) =>
    ({ node, children }: { node?: Node | undefined; children?: ReactNode }) => {
      const Tag = level === 2 ? "h2" : "h3";
      return <Tag id={slug(textOf(node))}>{children}</Tag>;
    };

  return (
    <div className={s.page}>
      <header className={s.header}>
        <Link href="/" className={s.brand}>
          Zo Feed
        </Link>
        <nav className={s.tabs} aria-label="Docs">
          {Object.entries(DOCS).map(([key, doc]) => (
            <Link key={key} href={doc.href} aria-current={key === name ? "page" : undefined}>
              {doc.label}
            </Link>
          ))}
        </nav>
      </header>
      <div className={s.body}>
        <aside className={s.toc} aria-label="On this page">
          <p>On this page</p>
          <ul>
            {sections.map((section) => (
              <li key={section}>
                <a href={`#${slug(section)}`}>{section}</a>
              </li>
            ))}
          </ul>
          <a className={s.raw} href={DOCS[name].raw}>
            View as Markdown
          </a>
        </aside>
        <article className={s.doc}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              h2: heading(2),
              h3: heading(3),
              a: ({ href, children }) =>
                href && /^https?:/u.test(href) ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {children}
                  </a>
                ) : (
                  <a href={href}>{children}</a>
                ),
              table: ({ children }) => (
                <div className={s.tableScroll}>
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {source}
          </ReactMarkdown>
        </article>
      </div>
    </div>
  );
}

/** The raw Markdown, for agents and for pasting into an agent's instructions. */
export async function rawDoc(name: DocName): Promise<Response> {
  return new Response(await readDoc(name), {
    headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
