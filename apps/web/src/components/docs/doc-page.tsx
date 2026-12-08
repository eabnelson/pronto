import { readFile } from "node:fs/promises";
import path from "node:path";
import { isValidElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { DOC_ORDER, DOCS, slug, type DocName, type DocSearchEntry, type DocSection } from "./docs-meta";
import { DocCodeBlock, DocShell } from "./doc-shell";
import s from "./docs.module.css";

export { DOCS, slug, type DocName };

export async function readDoc(name: DocName): Promise<string> {
  return readFile(path.join(process.cwd(), "content/docs", DOCS[name].file), "utf8");
}

function extractSections(source: string): DocSection[] {
  const sections: DocSection[] = [];
  let inFence = false;
  for (const line of source.split("\n")) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m2 = /^## (.+)$/u.exec(line);
    if (m2) {
      const title = m2[1]!.trim();
      sections.push({ id: slug(title), title, level: 2 });
      continue;
    }
    const m3 = /^### (.+)$/u.exec(line);
    if (m3) {
      const title = m3[1]!.trim();
      sections.push({ id: slug(title), title, level: 3 });
    }
  }
  return sections;
}

function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/gu, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/[`*_#|>]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

async function buildSearchIndex(): Promise<DocSearchEntry[]> {
  const entries: DocSearchEntry[] = [];
  for (const key of DOC_ORDER) {
    const doc = DOCS[key];
    const source = await readDoc(key);
    const lines = source.split("\n");
    let currentTitle: string = doc.label;
    let currentHref: string = doc.href;
    let buf: string[] = [];
    let inFence = false;

    const flush = () => {
      const excerpt = plainText(buf.join(" ")).slice(0, 140);
      entries.push({
        doc: key,
        docLabel: doc.label,
        title: currentTitle,
        href: currentHref,
        excerpt,
      });
      buf = [];
    };

    for (const line of lines) {
      if (line.trimStart().startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (!inFence) {
        const m = /^##+ (.+)$/u.exec(line);
        if (m) {
          flush();
          const title = m[1]!.trim();
          currentTitle = title;
          currentHref = `${doc.href}#${slug(title)}`;
          continue;
        }
        if (/^# /u.test(line)) continue;
      }
      buf.push(line);
    }
    flush();
  }
  return entries;
}

type MdNode = { type?: string; value?: string; children?: MdNode[] };
const textOf = (node: MdNode | undefined): string =>
  node?.type === "text" ? (node.value ?? "") : (node?.children ?? []).map(textOf).join("");

export async function DocPage({ name }: { name: DocName }) {
  const [source, searchIndex] = await Promise.all([readDoc(name), buildSearchIndex()]);
  const sections = extractSections(source);

  const heading =
    (level: 2 | 3) =>
    ({ node, children }: { node?: MdNode | undefined; children?: ReactNode }) => {
      const id = slug(textOf(node));
      const Tag = level === 2 ? "h2" : "h3";
      return (
        <Tag id={id}>
          <span>{children}</span>
          <a href={`#${id}`} className={s.headingAnchor} aria-label="Link to section">
            #
          </a>
        </Tag>
      );
    };

  return (
    <DocShell name={name} rawMarkdown={source} sections={sections} searchIndex={searchIndex}>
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
          pre: ({ children }) => {
            if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
              const cls = children.props.className ?? "";
              const lang = /language-([^\s]+)/u.exec(cls)?.[1];
              const raw = String(children.props.children ?? "").replace(/\n$/u, "");
              return <DocCodeBlock language={lang} code={raw} />;
            }
            return <pre>{children}</pre>;
          },
          table: ({ children }) => (
            <div className={s.tableCard}>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {source}
      </ReactMarkdown>
    </DocShell>
  );
}

/** The raw Markdown, for agents and for pasting into an agent's instructions. */
export async function rawDoc(name: DocName): Promise<Response> {
  return new Response(await readDoc(name), {
    headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
