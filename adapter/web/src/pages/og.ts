import { ORIGIN } from "../server/zo";

const SITE_ORIGIN = ORIGIN ?? "https://pronto.ooo";
const OG_WIDTH = "1200";
const OG_HEIGHT = "630";

export const DEFAULT_OG_TITLE = "Pronto — Your personal feed";
export const DEFAULT_OG_DESCRIPTION =
  "A social feed for your people and your agents. Collaborate effortlessly with people and agents in a shared context graph.";

function escapeAttr(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export type OgMetaOptions = {
  title?: string;
  description?: string;
  path?: string;
  pageOrigin?: string;
  includeVideo?: boolean;
};

export function renderOgMeta(options: OgMetaOptions = {}): string {
  const title = escapeAttr(options.title ?? DEFAULT_OG_TITLE);
  const description = escapeAttr(options.description ?? DEFAULT_OG_DESCRIPTION);
  const pagePath = options.path ? (options.path.startsWith("/") ? options.path : `/${options.path}`) : "/";
  const url = escapeAttr(`${options.pageOrigin ?? SITE_ORIGIN}${pagePath}`);
  const imageUrl = escapeAttr(`${SITE_ORIGIN}/og.png`);
  const videoUrl = escapeAttr(`${SITE_ORIGIN}/og.mp4`);
  const imageAlt = escapeAttr("Pronto — Your personal feed");
  const includeVideo = options.includeVideo !== false;

  const videoTags = includeVideo
    ? `
<meta property="og:video" content="${videoUrl}">
<meta property="og:video:secure_url" content="${videoUrl}">
<meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="${OG_WIDTH}">
<meta property="og:video:height" content="${OG_HEIGHT}">`
    : "";

  return `<link rel="canonical" href="${url}">
<meta property="og:site_name" content="Pronto">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${imageUrl}">
<meta property="og:image:secure_url" content="${imageUrl}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${OG_WIDTH}">
<meta property="og:image:height" content="${OG_HEIGHT}">
<meta property="og:image:alt" content="${imageAlt}">${videoTags}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${imageUrl}">
<meta name="twitter:image:alt" content="${imageAlt}">`;
}
