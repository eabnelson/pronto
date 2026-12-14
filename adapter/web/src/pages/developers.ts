import { escapeHtml, extractSections, marked } from "./docs";

export const developerPages = {
  index: ["Overview", "docs/building-clients.md"],
  quickstart: ["Quickstart", "docs/rust-clients.md"],
  architecture: ["Architecture", "ARCHITECTURE.md"],
  adapter: ["Zo adapter", "adapter/README.md"],
  framework: ["Client framework", "framework/README.md"],
  protocol: ["Workspace protocol", "docs/workspace-protocol.md"],
  pronto: ["Pronto example", "clients/pronto/README.md"],
  reference: ["Actions & schemas", ""],
  rust: ["Rust API", ""],
  compatibility: ["Zo compatibility", "docs/zo-compatibility.md"],
  maintenance: ["Maintenance", "docs/maintaining-clients.md"],
  changelog: ["Changelog", ""],
} as const;
export type Chapter = keyof typeof developerPages;
export const route = (key: string) => (key === "index" ? "/" : "/" + key);

export function developerHtml(key: Chapter, source: string, revision: string, protocol: number) {
  const path = route(key);
  const title = developerPages[key][0];
  const groups: Record<string, string> = {
    index: "Get started",
    adapter: "Layers",
    reference: "Reference",
    compatibility: "Releases",
  };
  const links = Object.entries(developerPages)
    .map(
      ([id, [label]]) =>
        `${groups[id] ? "<strong>" + groups[id] + "</strong>" : ""}
    <a href="${route(id)}" ${key === id ? 'aria-current="page"' : ""}>${escapeHtml(label)}</a>`,
    )
    .join("");
  const toc = extractSections(source)
    .filter((s) => s.level === 2)
    .map((s) => `<a href="#${s.id}">${escapeHtml(s.title)}</a>`)
    .join("");
  const next = Object.keys(developerPages)[Object.keys(developerPages).indexOf(key) + 1] as Chapter | undefined;
  const home = key === "index";
  const intro = home ? source.slice(0, source.indexOf("## ")) : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${home ? "" : escapeHtml(title) + " · "}Building clients on Zo</title>
<link rel="canonical" href="https://zo.pronto.ooo${path}">
<link rel="alternate" type="text/markdown" href="/${key}.md">
<style>
*{box-sizing:border-box}html{scroll-padding-top:90px;--bg:#fafbf9;--ink:#182725;--muted:#576b66;--line:#dce3de;--brand:#006950;--wash:#e2f3eb;--paper:#fff;color-scheme:light dark}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.66 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
a{color:var(--brand);text-underline-offset:3px}a:hover{text-decoration:underline}
header{background:var(--bg);position:sticky;top:0;border-bottom:1px solid var(--line);z-index:2}
.bar,.grid{max-width:1360px;margin:auto;padding:0 4vw}.bar,.brand,.actions,.meta,.flow,.foot{display:flex;align-items:center;gap:18px}.bar,.foot,.meta{justify-content:space-between}.bar{height:68px}
.brand{font-size:17px;font-weight:650;gap:10px;letter-spacing:-.5px}.bar a,nav a,aside a{text-decoration:none;color:inherit}
.bar svg{width:30px;color:var(--brand)}.actions{font-size:14px;color:var(--muted)}
.grid{display:grid;grid-template-columns:190px minmax(0,1fr) 180px;gap:clamp(24px,4vw,70px);padding-top:36px;padding-bottom:85px}
nav,aside{position:sticky;top:100px;align-self:start;max-height:calc(100vh - 115px);overflow:auto;font-size:14px;color:var(--muted)}
nav strong,aside strong,.meta,.flow span,.badge{display:block;font:600 11px/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:1.2px;color:var(--muted)}
nav strong{margin:20px 10px 5px}nav strong:first-child{margin-top:0}
nav a,aside a{display:block;padding:6px 10px;border-radius:7px}nav a:hover,nav a[aria-current]{color:var(--brand);background:var(--wash);text-decoration:none}nav a[aria-current]{font-weight:600}
aside a{border-left:1px solid var(--line);border-radius:0;padding:5px 12px;font-size:13px;line-height:1.35}aside strong{margin-bottom:12px}
.meta{display:flex;margin-bottom:22px;flex-wrap:wrap;gap:6px}.meta a{text-transform:none;letter-spacing:0;font-size:13px}
article{overflow-wrap:anywhere;min-width:0}h1,h2,h3{line-height:1.16;letter-spacing:-.035em;text-wrap:balance}h1{font-size:clamp(36px,4.2vw,58px);margin:0 0 16px;font-weight:660}h1+p{font-size:19px;color:var(--muted);line-height:1.55;margin-top:0}
h2{font-size:25px;margin:42px 0 16px}h3{margin:28px 0 10px;font-size:19px}p,ul,ol{margin:13px 0}li{margin:8px 0}ul,ol{padding-left:23px}
.anchor{margin-left:8px;text-decoration:none;opacity:0}h2:hover .anchor,h3:hover .anchor,.anchor:focus{opacity:.6}
code{font: .88em/1.65 ui-monospace,SFMono-Regular,monospace;background:var(--wash);border-radius:4px;padding:2px 4px}
pre{overflow:auto;background:#102825;color:#e6fff3;padding:19px 22px;border-radius:12px}pre code{background:none;padding:0}blockquote{margin-left:0;padding-left:16px;border-left:3px solid var(--brand)}
.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--paper)}
table{font-size:14px;border-collapse:collapse;width:100%;overflow-wrap:normal}th,td{padding:11px 14px;min-width:125px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}th{background:var(--wash)}tr:last-child td{border:0}td code{overflow-wrap:anywhere;white-space:normal}
.start{display:inline-block;padding:10px 17px;background:var(--brand);color:var(--paper);border-radius:9px;text-decoration:none;font-weight:600;margin:6px 15px 14px 0}
.flow{border-block:1px solid var(--line);gap:0;margin-top:25px;padding:20px 0;justify-content:space-between}.flow a{text-decoration:none;color:inherit;font-size:16px;line-height:1.35;font-weight:600}.flow span{font-size:10px;color:var(--brand)}.flow b{color:var(--muted);font-weight:400}
.foot{margin-top:48px;border-top:1px solid var(--line);padding-top:20px;font-size:14px}img{max-width:100%}details{display:none}
@media(max-width:1060px){.grid{grid-template-columns:175px minmax(0,1fr)}aside{display:none}}
@media(max-width:760px){.grid{display:block;padding:23px 5vw 60px}.bar{height:57px}.brand{font-size:15px}.actions{gap:10px}.actions a:first-child,.grid>nav{display:none}details{display:block;margin-bottom:20px;border-bottom:1px solid var(--line);padding-bottom:12px}summary{cursor:pointer;font-weight:600}nav{position:static;margin-top:15px;max-height:none}.flow a{font-size:13px}.flow span{letter-spacing:0}h1{font-size:38px}}
@media(prefers-color-scheme:dark){html{--bg:#101816;--ink:#ecf2ef;--line:#303f3c;--paper:#182420;--wash:#1b3731;--muted:#abbdb7;--brand:#77e4ba}}
</style></head><body>
<header><div class="bar"><a class="brand" href="/"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M2 10 16 3l14 7-14 7zM2 16l14 7 14-7M2 22l14 7 14-7"/></svg>Zo client development</a>
<div class="actions"><a href="/llms.txt">For agents</a><a href="https://github.com/eabnelson/pronto">GitHub ↗</a></div></div></header>
<div class="grid"><nav aria-label="Developer guides">${links}</nav><article>
<details><summary>${escapeHtml(title)}</summary><nav>${links}</nav></details>
<div class="meta"><span>Protocol v${protocol} · ${revision.slice(0, 8)}</span><a href="/${key}.md">Raw Markdown ↗</a></div>
${home ? marked.parse(intro) + '<a class="start" href="/quickstart">Build a client →</a> <a href="/architecture">Explore the architecture</a><div class="flow"><a href="/pronto"><span>Interface</span>Pronto</a><b>↔</b><a href="/framework"><span>Rust + Rune</span>Framework</a><b>↔</b><a href="/adapter"><span>Gateway</span>Adapter</a><b>↔</b><a href="/protocol"><span>Workspace</span>Zo</a></div>' : ""}
${marked.parse(source.slice(intro.length))}
<div class="foot"><a href="/capabilities.json">Capabilities JSON</a>${next ? `<a href="${route(next)}">Next · ${escapeHtml(developerPages[next][0])} →</a>` : ""}</div>
</article><aside><strong>On this page</strong>${toc}</aside></div></body></html>`;
}
