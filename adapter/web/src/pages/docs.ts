import { Marked } from "marked";
import { renderOgMeta } from "./og";

export const DOCS = {
  index: {
    file: "index.md",
    href: "/docs",
    raw: "/docs.md",
    label: "Overview",
    subtitle: "Spaces, Posts, permissions & data",
  },
  channels: {
    file: "channels.md",
    href: "/docs/channels",
    raw: "/docs/channels.md",
    label: "Channels",
    subtitle: "iMessage, WhatsApp & Slack",
  },
  agents: {
    file: "agents.md",
    href: "/docs/agents",
    raw: "/docs/agents.md",
    label: "Agents & MCP",
    subtitle: "Zo agents, local runners & /mcp",
  },
  apps: {
    file: "apps.md",
    href: "/docs/apps",
    raw: "/docs/apps.md",
    label: "Mac, iPhone & Web",
    subtitle: "Native apps & cross-device sign-in",
  },
} as const;

type DocPage = { href: string; raw: string; label: string; subtitle: string };
type DocSite = {
  pages: readonly DocPage[];
  brand: string;
  title: string;
  origin: string;
  protocol?: number;
  repository?: string;
};

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

export function escapeHtml(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function extractSections(source: string): Array<{ id: string; title: string; level: 2 | 3 }> {
  const sections: Array<{ id: string; title: string; level: 2 | 3 }> = [];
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

export const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    heading({ tokens, depth, text }) {
      const html = this.parser.parseInline(tokens);
      if (depth === 2 || depth === 3) {
        const id = slug(text);
        return `<h${depth} id="${id}"><span>${html}</span><a class="anchor" href="#${id}" aria-label="Link to section">#</a></h${depth}>\n`;
      }
      return `<h${depth}>${html}</h${depth}>\n`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      if (!/^(?:https?:\/\/|\/(?!\/)|#|mailto:)/iu.test(href)) return text;
      const t = title ? ` title="${escapeHtml(title)}"` : "";
      if (href && /^https?:/u.test(href)) {
        return `<a href="${escapeHtml(href)}"${t} target="_blank" rel="noopener noreferrer">${text}</a>`;
      }
      return `<a href="${escapeHtml(href ?? "")}"${t}>${text}</a>`;
    },
    table(token) {
      const header = `<thead><tr>${token.header
        .map((cell) => `<th>${this.parser.parseInline(cell.tokens)}</th>`)
        .join("")}</tr></thead>`;
      const body = `<tbody>${token.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${this.parser.parseInline(cell.tokens)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      return `<div class="table-wrap"><table>${header}${body}</table></div>\n`;
    },
  },
});

export async function renderDocHtml(site: DocSite, doc: DocPage, source: string, revision: string): Promise<string> {
  const body = await marked.parse(source);
  const sections = extractSections(source);
  const title = `${doc.label} — ${site.title}`;
  const description = `${doc.subtitle} — ${site.brand}.`;
  const app = site.origin === "https://pronto.ooo" ? "" : "https://pronto.ooo";

  const navItems = site.pages
    .map((item) => {
      const active = item.href === doc.href ? ' class="active" aria-current="page"' : "";
      return `<a href="${item.href}"${active}><span class="nav-title">${escapeHtml(item.label)}</span><span class="nav-sub">${escapeHtml(item.subtitle)}</span></a>`;
    })
    .join("");

  const tocItems = sections
    .map((sec) => `<a href="#${sec.id}" class="toc-${sec.level}">${escapeHtml(sec.title)}</a>`)
    .join("");

  const next = site.pages[site.pages.indexOf(doc) + 1];
  const footer = [
    site.protocol ? `Protocol v${site.protocol}` : "Pronto",
    escapeHtml(revision.slice(0, 8)),
    '<a href="/llms.txt">Agent index</a>',
    '<a href="/capabilities.json">Capabilities</a>',
    site.repository && `<a href="${site.repository}">GitHub</a>`,
    next && `<a href="${next.href}">Next · ${escapeHtml(next.label)} →</a>`,
  ]
    .filter(Boolean)
    .join(" · ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${renderOgMeta({ title, description, path: doc.href, pageOrigin: site.origin })}
<link rel="alternate" type="text/markdown" href="${doc.raw}">
<link rel="icon" href="/icon-light.png" media="(prefers-color-scheme: light)">
<link rel="icon" href="/icon-dark.png" media="(prefers-color-scheme: dark)">
<style>
  :root { --bg:#0b0b0c; --fg:#f5f5f7; --muted:#9898a0; --surface:#141416; --code:#18181b; --border:rgba(255,255,255,0.09); --accent:#60a5fa; }
  @media (prefers-color-scheme: light) {
    :root { --bg:#fff; --fg:#111113; --muted:#66666e; --surface:#f7f7f9; --code:#f3f4f6; --border:rgba(0,0,0,0.08); --accent:#2563eb; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.65 -apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif; -webkit-font-smoothing:antialiased; }
  .top { position:sticky; top:0; z-index:20; backdrop-filter:blur(12px); background:color-mix(in srgb,var(--bg) 88%,transparent); border-bottom:1px solid var(--border); }
  .top-in { max-width:1200px; margin:0 auto; padding:12px 20px; display:flex; align-items:center; justify-content:space-between; gap:16px; }
  .brand { color:var(--fg); text-decoration:none; font-weight:700; font-size:17px; letter-spacing:-0.02em; }
  .top-links { display:flex; gap:14px; align-items:center; font-size:14px; }
  .top-links a { color:var(--muted); text-decoration:none; }
  .top-links a:hover { color:var(--fg); }
  .layout { max-width:1200px; margin:0 auto; padding:28px 20px 64px; display:grid; grid-template-columns:230px minmax(0,1fr) 210px; gap:36px; align-items:start; }
  .side { position:sticky; top:72px; display:flex; flex-direction:column; gap:6px; }
  .side, .toc { max-height:calc(100dvh - 88px); overflow-y:auto; }
  .side a { display:flex; flex-direction:column; padding:9px 12px; border-radius:10px; text-decoration:none; color:var(--fg); border:1px solid transparent; }
  .side a:hover { background:var(--surface); }
  .side a.active { background:var(--surface); border-color:var(--border); }
  .nav-title { font-weight:600; font-size:14px; }
  .nav-sub { font-size:12px; color:var(--muted); }
  article, .toc { min-width:0; overflow-wrap:anywhere; }
  article img { max-width:100%; }
  article h1 { margin:0 0 18px; font-size:32px; line-height:1.15; letter-spacing:-0.03em; }
  article h2 { margin:36px 0 12px; font-size:21px; line-height:1.25; letter-spacing:-0.02em; scroll-margin-top:76px; }
  article h3 { margin:24px 0 8px; font-size:16px; scroll-margin-top:76px; }
  .anchor { margin-left:8px; color:var(--muted); text-decoration:none; opacity:0; }
  h2:hover .anchor, h3:hover .anchor { opacity:0.8; }
  article a { color:var(--accent); }
  article code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:0.9em; background:var(--code); padding:2px 6px; border-radius:6px; }
  article pre { background:var(--code); border:1px solid var(--border); border-radius:12px; padding:14px 16px; overflow:auto; }
  article pre code { background:none; padding:0; font-size:13px; }
  .table-wrap { overflow-x:auto; border:1px solid var(--border); border-radius:12px; margin:16px 0; }
  table { width:100%; border-collapse:collapse; font-size:14px; overflow-wrap:normal; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--border); }
  tr:last-child td { border-bottom:0; }
  blockquote { margin:16px 0; padding:8px 16px; border-left:3px solid var(--border); color:var(--muted); }
  .toc { position:sticky; top:72px; display:flex; flex-direction:column; gap:6px; font-size:13px; }
  .toc-head { font-weight:600; font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); margin-bottom:4px; }
  .toc a { color:var(--muted); text-decoration:none; line-height:1.35; }
  .toc a:hover { color:var(--fg); }
  .toc-3 { padding-left:12px; font-size:12px; }
  @media (max-width: 1024px) { .layout { grid-template-columns:220px minmax(0,1fr); } .toc { display:none; } }
  @media (max-width: 720px) {
    .layout { grid-template-columns:minmax(0,1fr); gap:20px; }
    .side { position:static; flex-direction:row; overflow-x:auto; max-height:none; }
    .side a { flex:none; }
    .nav-sub { display:none; }
  }
  @media (max-width: 460px) {
    .top-in { flex-wrap:wrap; gap:4px 8px; }
    .top-links { flex-wrap:wrap; gap:10px; font-size:13px; }
  }
  @media (max-width: 374px) {
    .top-in { flex-direction:column; align-items:flex-start; }
    article h2, article h3 { scroll-margin-top:96px; }
  }
</style>
</head>
<body>
  <header class="top">
    <div class="top-in">
      <a class="brand" href="/">${escapeHtml(site.brand)}</a>
      <div class="top-links">
        <a href="${doc.raw}">Raw Markdown</a>
        <a href="${app}/demo">Demo</a>
        <a href="${app}/">Open app</a>
      </div>
    </div>
  </header>
  <div class="layout">
    <nav class="side" aria-label="Documentation">${navItems}</nav>
    <article>${body}<footer style="margin-top:3rem;font-size:13px;color:var(--muted)">${footer}</footer></article>
    <aside class="toc" aria-label="On this page">
      <div class="toc-head">On this page</div>
      ${tocItems}
    </aside>
  </div>
</body>
</html>`;
}
