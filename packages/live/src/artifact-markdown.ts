import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

/** Document pages and client previews identify Markdown by the same metadata. */
export function isMarkdownArtifact(artifact: {
  kind: string;
  name: string;
  mimeType?: string | null | undefined;
}): boolean {
  const mime = artifact.mimeType?.split(";")[0]?.trim().toLowerCase();
  return (
    artifact.kind === "structured_text" ||
    mime === "text/markdown" ||
    mime === "text/x-markdown" ||
    /\.(md|markdown)$/iu.test(artifact.name)
  );
}

/** Raw HTML and unsafe URL protocols stay disabled, including in public Live documents. */
export function renderArtifactMarkdown(text: string): string {
  return micromark(text, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
}

/** Standalone documents need no scripts or remote assets to be readable on mobile. */
export const ARTIFACT_DOCUMENT_CSS = `
:root{color-scheme:light dark}
body{font:16px/1.7 system-ui,-apple-system,sans-serif;max-width:72ch;margin:2rem auto;padding:0 1.25rem 5rem;overflow-wrap:anywhere;color:light-dark(#18181b,#f3f5f7);background:light-dark(#fff,#101010)}
h1,h2,h3,h4,h5,h6{line-height:1.3;letter-spacing:-.025em;margin:1.5em 0 .6em}h1{font-size:clamp(1.7rem,5vw,2.2rem)}h2{font-size:1.4rem}h3{font-size:1.15rem}
main>:first-child,.document>:first-child{margin-top:0}p,ul,ol,blockquote,pre,table{margin:0 0 1em}li{margin:.3em 0}a{color:light-dark(#0075cf,#18a3fe);text-underline-offset:3px}
pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:1rem;background:light-dark(#f1f1f1,#262626);border-radius:12px}code{overflow-wrap:anywhere}
blockquote{border-left:3px solid light-dark(#e6e6e6,#383838);padding-left:1rem;margin-left:0}table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse;text-align:left;font-size:.9rem}th,td{padding:.6rem .75rem;border:1px solid light-dark(#e6e6e6,#383838)}th{background:light-dark(#f1f1f1,#262626)}img{max-width:100%;height:auto}.contains-task-list{list-style:none;padding-left:0}hr{border:0;border-top:1px solid light-dark(#e6e6e6,#383838);margin:1.5rem 0}
`;
