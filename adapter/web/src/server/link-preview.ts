import { lookup } from "node:dns/promises";
import { createHash } from "node:crypto";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";
import { sanitizeExternalText } from "@zo-feed/contracts/feed";
import { linkPreviewFallback, youtubeVideoId, xPost, type LinkPreviewMetadata } from "../shared/link-preview";

/**
 * What a link in a Post shows of the page it leads to: its title, a line
 * about it and its picture. The page is fetched by this server for whoever is
 * signed in, so it is only ever a public address: http or https, no port, no
 * sign-in in the address, and an address that resolves to the public
 * internet, checked again at every redirect and for the picture.
 */
export type LinkPreview = LinkPreviewMetadata;
export function publicPreviewUrl(value: string): URL {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/iu.test(url.hostname) ||
    url.href.length > 2048
  )
    throw new Error("invalid_url");
  url.hash = "";
  return url;
}
export function publicPreviewAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.parse(address);
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || ip.match(ipaddr.parseCIDR("2000::/3")));
}
/** DNS is checked at connection time, including every redirect and image fetch. */
async function readPublic(url: string, kind: "html" | "image" | "json", signal: AbortSignal) {
  const dispatcher = new Agent({
    connect: {
      lookup(hostname, options, callback) {
        void lookup(hostname, { all: true, verbatim: true }).then(
          (addresses) => {
            if (!addresses.length || addresses.some((a) => !publicPreviewAddress(a.address)))
              callback(new Error("private_address"), "", 4);
            else if (options.all) callback(null, addresses);
            else callback(null, addresses[0]!.address, addresses[0]!.family);
          },
          () => callback(new Error("dns_unavailable"), "", 4),
        );
      },
    },
  });
  try {
    let target = publicPreviewUrl(url);
    for (let redirects = 0; redirects <= 3; redirects++) {
      const options = {
        dispatcher,
        signal,
        redirect: "manual" as const,
        headers: {
          "User-Agent": "ZoFeed-LinkPreview/1.0",
          Accept:
            kind === "json"
              ? "application/json"
              : kind === "image"
                ? "image/png,image/jpeg,image/webp,image/gif"
                : "text/html,application/xhtml+xml",
        },
      };
      const response = await fetch(target, options);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location || redirects === 3) throw new Error("redirect_limit");
        target = publicPreviewUrl(new URL(location, target).href);
        continue;
      }
      const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
      if (
        !response.ok ||
        !response.body ||
        !(kind === "json"
          ? mime === "application/json"
          : kind === "image"
            ? ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)
            : ["text/html", "application/xhtml+xml"].includes(mime))
      ) {
        await response.body?.cancel();
        throw new Error("preview_unavailable");
      }
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          const limit = kind === "image" ? 2_000_000 : 512_000;
          if (size > limit) {
            if (kind !== "html") throw new Error("preview_too_large");
            chunks.push(part.value.subarray(0, part.value.length - (size - limit)));
            break;
          }
          chunks.push(part.value);
        }
      } finally {
        await reader.cancel();
      }
      return { bytes: Buffer.concat(chunks), mime, url: target.href };
    }
    throw new Error("redirect_limit");
  } finally {
    if (typeof dispatcher.destroy === "function") await dispatcher.destroy();
    else if (typeof dispatcher.close === "function") await dispatcher.close();
  }
}
function decodeEntities(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (_, entity: string) => {
    if (entity.startsWith("#")) {
      const n = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return (
      (
        {
          amp: "&",
          quot: '"',
          apos: "'",
          lt: "<",
          gt: ">",
          nbsp: " ",
        } as Record<string, string>
      )[entity.toLowerCase()] ?? ""
    );
  });
}

function decode(value: string) {
  return sanitizeExternalText(decodeEntities(value)).replace(/\s+/g, " ").trim();
}

function decodeMultiline(value: string) {
  return sanitizeExternalText(decodeEntities(value), { multiline: true })
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export function parseOpenGraph(
  html: string,
  url: string,
): LinkPreview & { imageUrl?: string | undefined; imageUrls: string[] } {
  const head = html
    .slice(0, 512_000)
    .split(/<\/head\s*>/i)[0]!
    .replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "");
  const meta = new Map<string, string>();
  for (const tag of head.match(/<meta\s+(?:"[^"]*"|'[^']*'|[^'">])*>/gi) ?? []) {
    const attrs = new Map<string, string>();
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
      attrs.set(m[1]!.toLowerCase(), decode(m[2] ?? m[3] ?? m[4] ?? ""));
    const key = (attrs.get("property") ?? attrs.get("name"))?.toLowerCase();
    if (key && !meta.get(key)) meta.set(key, attrs.get("content") ?? "");
  }
  const title =
    meta.get("og:title") ||
    meta.get("twitter:title") ||
    decode(head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") ||
    new URL(url).hostname;
  const description = meta.get("og:description") || meta.get("twitter:description") || meta.get("description");
  const imageUrls: string[] = [];
  for (const key of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]) {
    try {
      const image = meta.get(key);
      if (image) imageUrls.push(publicPreviewUrl(new URL(image, url).href).href);
    } catch {}
  }
  return {
    url,
    title: title.slice(0, 300),
    description: description?.slice(0, 500),
    siteName: meta.get("og:site_name")?.slice(0, 100),
    imageUrl: imageUrls[0],
    imageUrls: [...new Set(imageUrls)].slice(0, 3),
  };
}

function isTikTok(url: URL): boolean {
  const host = url.hostname.replace(/^(www|m|vm|vt)\./, "").toLowerCase();
  return host === "tiktok.com";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function cleanPublicUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    return publicPreviewUrl(value).href;
  } catch {
    return undefined;
  }
}

/** Prefer Retina-sized `pbs.twimg.com` variants (`large` -> `medium`) so photos stay crisp and under 2 MB. */
function twimgMediaCandidates(rawUrl: string): string[] {
  const out: string[] = [];
  try {
    const parsed = publicPreviewUrl(rawUrl);
    if (parsed.hostname.toLowerCase() === "pbs.twimg.com" && parsed.pathname.startsWith("/media/")) {
      for (const size of ["large", "medium"]) {
        const variant = new URL(parsed.href);
        variant.searchParams.set("name", size);
        out.push(variant.href);
      }
    }
    out.push(parsed.href);
  } catch {}
  return [...new Set(out)];
}

/** Upgrade tiny 48px `_normal` X profile avatars to crisp 200px / 73px variants. */
function twimgAvatarCandidates(rawUrl: string): string[] {
  const out: string[] = [];
  try {
    const parsed = publicPreviewUrl(rawUrl);
    if (parsed.hostname.toLowerCase() === "pbs.twimg.com" && parsed.pathname.includes("/profile_images/")) {
      const upgraded200 = parsed.href.replace(/_normal(\.[a-z0-9]+)$/i, "_200x200$1");
      const upgradedBigger = parsed.href.replace(/_normal(\.[a-z0-9]+)$/i, "_bigger$1");
      if (upgraded200 !== parsed.href) out.push(upgraded200);
      if (upgradedBigger !== parsed.href) out.push(upgradedBigger);
    }
    out.push(parsed.href);
  } catch {}
  return [...new Set(out)];
}

function formatPublishedDate(raw: unknown): string | undefined {
  let date: Date | undefined;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    date = new Date(raw > 1e12 ? raw : raw * 1000);
  } else if (typeof raw === "string" && raw.trim()) {
    date = new Date(raw);
  }
  if (!date || Number.isNaN(date.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  } catch {
    return undefined;
  }
}

function stripTrailingMediaLinks(text: string): string {
  return text
    .replace(/(?:^|\s)(?:https?:\/\/)?(?:pic\.(?:twitter|x)\.com)\/[^\s]+/gi, "")
    .replace(/\s+https?:\/\/t\.co\/[A-Za-z0-9]+$/gi, "")
    .trim();
}

function formatHandle(handle: unknown): string | undefined {
  if (typeof handle !== "string") return undefined;
  const clean = handle.trim().replace(/^@+/, "");
  return clean && /^[\w]{1,20}$/.test(clean) ? `@${clean}` : undefined;
}

type ProviderResult = Partial<LinkPreview> & {
  imageUrls?: string[];
  avatarUrls?: string[];
};

function cleanFxTweetText(tweet: Record<string, unknown>): string {
  let text = typeof tweet.text === "string" ? tweet.text : "";
  const rawText = asRecord(tweet.raw_text);
  const facets = asArray(rawText?.facets);
  for (const item of facets) {
    const facet = asRecord(item);
    if (!facet) continue;
    const type = typeof facet.type === "string" ? facet.type : "";
    const original = typeof facet.original === "string" ? facet.original : "";
    const display = typeof facet.display === "string" ? facet.display : "";
    if (!original) continue;
    if (type === "media") {
      text = text.split(original).join("");
    } else if (type === "url" && display) {
      text = text.split(original).join(display);
    }
  }
  return decodeMultiline(stripTrailingMediaLinks(text)).slice(0, 900);
}

function fxTweetMedia(tweet: Record<string, unknown>): { urls: string[]; mediaKind?: "photo" | "video" | undefined } {
  const media = asRecord(tweet.media);
  const urls: string[] = [];
  let mediaKind: "photo" | "video" | undefined;
  if (media) {
    const photos = asArray(media.photos);
    for (const p of photos) {
      const url = cleanPublicUrl(asRecord(p)?.url);
      if (url) {
        urls.push(...twimgMediaCandidates(url));
        mediaKind ??= "photo";
        break;
      }
    }
    const videos = asArray(media.videos);
    if (!urls.length) {
      for (const v of videos) {
        const rec = asRecord(v);
        const thumb = cleanPublicUrl(rec?.thumbnail_url);
        if (thumb) {
          urls.push(...twimgMediaCandidates(thumb));
          mediaKind = "video";
          break;
        }
      }
    }
    if (!urls.length) {
      for (const item of asArray(media.all)) {
        const rec = asRecord(item);
        const type = typeof rec?.type === "string" ? rec.type : "";
        const candidate = cleanPublicUrl(rec?.thumbnail_url ?? rec?.url);
        if (candidate) {
          urls.push(...twimgMediaCandidates(candidate));
          mediaKind = type === "video" || type === "gif" ? "video" : "photo";
          break;
        }
      }
    }
    if (!urls.length) {
      const extThumb = cleanPublicUrl(asRecord(media.external)?.thumbnail_url);
      if (extThumb) urls.push(extThumb);
    }
  }
  const articleCover = cleanPublicUrl(asRecord(asRecord(asRecord(tweet.article)?.cover_media)?.media_info)?.original_img_url);
  if (!urls.length && articleCover) {
    urls.push(...twimgMediaCandidates(articleCover));
    mediaKind ??= "photo";
  }
  return { urls: [...new Set(urls)], mediaKind };
}

export function parseFxTwitterPost(data: unknown, fallbackHandle?: string): ProviderResult | undefined {
  const root = asRecord(data);
  const tweet = asRecord(root?.tweet);
  if (!tweet) return undefined;

  const authorObj = asRecord(tweet.author);
  const authorName = typeof authorObj?.name === "string" ? decode(authorObj.name).slice(0, 100) : undefined;
  const authorHandle = formatHandle(authorObj?.screen_name) ?? formatHandle(fallbackHandle);
  const avatarUrl = cleanPublicUrl(authorObj?.avatar_url);

  const article = asRecord(tweet.article);
  const articleTitle = typeof article?.title === "string" ? decode(article.title).slice(0, 300) : undefined;
  const articlePreview = typeof article?.preview_text === "string" ? decodeMultiline(article.preview_text).slice(0, 900) : undefined;

  const text = cleanFxTweetText(tweet);
  const description = text || articlePreview || undefined;

  let media = fxTweetMedia(tweet);
  const quote = asRecord(tweet.quote);
  let quoteAuthor: string | undefined;
  let quoteText: string | undefined;
  if (quote) {
    const qa = asRecord(quote.author);
    const qName = typeof qa?.name === "string" ? decode(qa.name).slice(0, 80) : undefined;
    const qHandle = formatHandle(qa?.screen_name);
    quoteAuthor = qName && qHandle ? `${qName} ${qHandle}` : qName ?? qHandle;
    quoteText = cleanFxTweetText(quote).slice(0, 400) || undefined;
    if (!media.urls.length) {
      media = fxTweetMedia(quote);
    }
  }

  if (!description && !media.urls.length && !articleTitle && !quoteText) return undefined;

  const author = authorName || authorHandle;
  const title = articleTitle || (author ? `Post by ${author}` : "Post on X");
  return {
    title,
    description,
    siteName: "X",
    kind: "post",
    author,
    authorHandle,
    mediaKind: media.mediaKind,
    publishedAt: formatPublishedDate(tweet.created_timestamp ?? tweet.created_at),
    quoteAuthor,
    quoteText,
    actionLabel: "View post",
    imageUrls: media.urls,
    avatarUrls: avatarUrl ? twimgAvatarCandidates(avatarUrl) : [],
  };
}

function cleanSyndicationText(tweet: Record<string, unknown>): string {
  let text = typeof tweet.text === "string" ? tweet.text : "";
  const entities = asRecord(tweet.entities);
  for (const item of asArray(entities?.media)) {
    const shortUrl = asRecord(item)?.url;
    if (typeof shortUrl === "string" && shortUrl) text = text.split(shortUrl).join("");
  }
  for (const item of asArray(entities?.urls)) {
    const rec = asRecord(item);
    const shortUrl = typeof rec?.url === "string" ? rec.url : "";
    const display = typeof rec?.display_url === "string" ? rec.display_url : "";
    if (shortUrl && display) text = text.split(shortUrl).join(display);
  }
  return decodeMultiline(stripTrailingMediaLinks(text)).slice(0, 900);
}

function syndicationMedia(tweet: Record<string, unknown>): {
  urls: string[];
  mediaKind?: "photo" | "video" | undefined;
} {
  const urls: string[] = [];
  let mediaKind: "photo" | "video" | undefined;
  for (const detail of asArray(tweet.mediaDetails)) {
    const rec = asRecord(detail);
    const type = typeof rec?.type === "string" ? rec.type : "";
    const mediaUrl = cleanPublicUrl(rec?.media_url_https);
    if (mediaUrl) {
      urls.push(...twimgMediaCandidates(mediaUrl));
      mediaKind = type === "video" || type === "animated_gif" ? "video" : "photo";
      break;
    }
  }
  if (!urls.length) {
    for (const p of asArray(tweet.photos)) {
      const url = cleanPublicUrl(asRecord(p)?.url);
      if (url) {
        urls.push(...twimgMediaCandidates(url));
        mediaKind = "photo";
        break;
      }
    }
  }
  if (!urls.length) {
    const poster = cleanPublicUrl(asRecord(tweet.video)?.poster);
    if (poster) {
      urls.push(...twimgMediaCandidates(poster));
      mediaKind = "video";
    }
  }
  if (!urls.length) {
    const bindings = asRecord(asRecord(tweet.card)?.binding_values);
    for (const key of ["photo_image_full_size_large", "summary_photo_image_large", "thumbnail_image_large"]) {
      const imgUrl = cleanPublicUrl(asRecord(asRecord(bindings?.[key])?.image_value)?.url);
      if (imgUrl) {
        urls.push(...twimgMediaCandidates(imgUrl));
        mediaKind = "photo";
        break;
      }
    }
  }
  return { urls: [...new Set(urls)], mediaKind };
}

export function parseSyndicationTweet(data: unknown, fallbackHandle?: string): ProviderResult | undefined {
  const tweet = asRecord(data);
  if (!tweet) return undefined;
  const user = asRecord(tweet.user);
  const authorName = typeof user?.name === "string" ? decode(user.name).slice(0, 100) : undefined;
  const authorHandle = formatHandle(user?.screen_name) ?? formatHandle(fallbackHandle);
  const avatarUrl = cleanPublicUrl(user?.profile_image_url_https);
  const description = cleanSyndicationText(tweet) || undefined;
  let media = syndicationMedia(tweet);

  const quoted = asRecord(tweet.quoted_tweet);
  let quoteAuthor: string | undefined;
  let quoteText: string | undefined;
  if (quoted) {
    const qu = asRecord(quoted.user);
    const qName = typeof qu?.name === "string" ? decode(qu.name).slice(0, 80) : undefined;
    const qHandle = formatHandle(qu?.screen_name);
    quoteAuthor = qName && qHandle ? `${qName} ${qHandle}` : qName ?? qHandle;
    quoteText = cleanSyndicationText(quoted).slice(0, 400) || undefined;
    if (!media.urls.length) {
      media = syndicationMedia(quoted);
    }
  }

  if (!description && !media.urls.length && !quoteText) return undefined;

  const author = authorName || authorHandle;
  return {
    title: author ? `Post by ${author}` : "Post on X",
    description,
    siteName: "X",
    kind: "post",
    author,
    authorHandle,
    mediaKind: media.mediaKind,
    publishedAt: formatPublishedDate(tweet.created_at),
    quoteAuthor,
    quoteText,
    actionLabel: "View post",
    imageUrls: media.urls,
    avatarUrls: avatarUrl ? twimgAvatarCandidates(avatarUrl) : [],
  };
}

export function parseXOembed(data: unknown, fallbackHandle?: string): ProviderResult | undefined {
  const rec = asRecord(data);
  if (!rec || typeof rec.html !== "string") return undefined;
  const authorName = typeof rec.author_name === "string" ? decode(rec.author_name).slice(0, 100) : undefined;
  const handleFromUrl =
    typeof rec.author_url === "string"
      ? formatHandle(rec.author_url.replace(/\/+$/, "").split("/").pop())
      : undefined;
  const authorHandle = handleFromUrl ?? formatHandle(fallbackHandle);
  const paragraph = rec.html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1];
  const raw =
    paragraph &&
    paragraph
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, "");
  const description = raw ? decodeMultiline(stripTrailingMediaLinks(raw)).slice(0, 900) : undefined;
  if (!description) return undefined;
  const author = authorName || authorHandle;
  return {
    title: author ? `Post by ${author}` : "Post on X",
    description,
    siteName: "X",
    kind: "post",
    author,
    authorHandle,
    actionLabel: "View post",
  };
}

function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "") || "a";
}

async function fetchXPostPreview(
  post: { handle: string | undefined; id: string },
  signal: AbortSignal,
): Promise<ProviderResult | undefined> {
  // 1. FxTwitter API: full Note Tweet text, X Articles, photos, video thumbnails, avatars & quotes.
  try {
    const fxUrl = `https://api.fxtwitter.com/${post.handle ?? "i"}/status/${post.id}`;
    const res = await readPublic(fxUrl, "json", AbortSignal.any([signal, AbortSignal.timeout(3500)]));
    const parsed = parseFxTwitterPost(JSON.parse(res.bytes.toString("utf8")), post.handle);
    if (parsed) return parsed;
  } catch {}

  // 2. X's official embed syndication CDN endpoint.
  try {
    const synUrl = new URL("https://cdn.syndication.twimg.com/tweet-result");
    synUrl.searchParams.set("id", post.id);
    synUrl.searchParams.set("token", syndicationToken(post.id));
    const res = await readPublic(synUrl.href, "json", AbortSignal.any([signal, AbortSignal.timeout(3000)]));
    const parsed = parseSyndicationTweet(JSON.parse(res.bytes.toString("utf8")), post.handle);
    if (parsed) return parsed;
  } catch {}

  // 3. Publish oEmbed fallback (text-only when rich endpoints fail).
  try {
    const endpoint = new URL("https://publish.x.com/oembed");
    endpoint.searchParams.set("url", `https://x.com/${post.handle ?? "i/web"}/status/${post.id}`);
    endpoint.searchParams.set("format", "json");
    endpoint.searchParams.set("omit_script", "true");
    const res = await readPublic(endpoint.href, "json", AbortSignal.any([signal, AbortSignal.timeout(3000)]));
    const parsed = parseXOembed(JSON.parse(res.bytes.toString("utf8")), post.handle);
    if (parsed) return parsed;
  } catch {}

  return undefined;
}

/** Only fixed provider endpoints; embed HTML is converted to text, never executed. */
async function providerPreview(url: URL, signal: AbortSignal): Promise<ProviderResult | undefined> {
  const video = youtubeVideoId(url),
    post = xPost(url),
    tiktok = isTikTok(url);
  if (post) return fetchXPostPreview(post, signal);
  if (!video && !tiktok) return undefined;
  const endpoint = new URL(video ? "https://www.youtube.com/oembed" : "https://www.tiktok.com/oembed");
  endpoint.searchParams.set("url", video ? `https://www.youtube.com/watch?v=${video}` : url.href);
  if (!tiktok) {
    endpoint.searchParams.set("format", "json");
    endpoint.searchParams.set("omit_script", "true");
  }
  const result = await readPublic(endpoint.href, "json", AbortSignal.any([signal, AbortSignal.timeout(3000)]));
  const data = JSON.parse(result.bytes.toString("utf8")) as Record<string, unknown>;
  const author = typeof data.author_name === "string" ? decode(data.author_name).slice(0, 100) : undefined;
  if (video && typeof data.title === "string" && data.title.trim()) {
    const thumb = cleanPublicUrl(data.thumbnail_url);
    return {
      title: decode(data.title).slice(0, 300),
      author,
      imageUrls: thumb ? [thumb] : [],
    };
  }
  if (tiktok && (typeof data.title === "string" || author)) {
    const thumb = cleanPublicUrl(data.thumbnail_url);
    return {
      title:
        typeof data.title === "string" && data.title.trim()
          ? decode(data.title).slice(0, 300)
          : author
            ? `TikTok by ${author}`
            : "TikTok video",
      siteName: "TikTok",
      kind: "video" as const,
      author,
      actionLabel: "Watch video",
      imageUrls: thumb ? [thumb] : [],
    };
  }
  return undefined;
}

export function sniffImageDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 10) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length >= 24 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(12) === 0x49484452
  ) {
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 1 < bytes.length) {
      if (bytes[at] !== 0xff) break;
      let marker = bytes[at + 1]!;
      while (marker === 0xff && at + 2 < bytes.length) {
        at += 1;
        marker = bytes[at + 1]!;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        at += 2;
        continue;
      }
      if (at + 4 > bytes.length) break;
      const length = view.getUint16(at + 2);
      if (length < 2 || at + 2 + length > bytes.length) break;
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc &&
        length >= 7 &&
        at + 9 <= bytes.length
      ) {
        const height = view.getUint16(at + 5);
        const width = view.getUint16(at + 7);
        return width > 0 && height > 0 ? { width, height } : undefined;
      }
      at += 2 + length;
    }
    return undefined;
  }
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
    if (chunk === "VP8X") {
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return { width, height };
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
  }
  return undefined;
}

async function fetchFirstDataImage(
  urls: string[],
  signal: AbortSignal,
): Promise<{ dataUrl: string; width?: number | undefined; height?: number | undefined } | undefined> {
  for (const imageUrl of urls) {
    try {
      const image = await readPublic(imageUrl, "image", signal);
      const dims = sniffImageDimensions(image.bytes);
      return {
        dataUrl: `data:${image.mime};base64,${image.bytes.toString("base64")}`,
        ...(dims ? { width: dims.width, height: dims.height } : {}),
      };
    } catch {}
  }
  return undefined;
}

const cache = new Map<string, { expires: number; value: LinkPreview }>();
const pending = new Map<string, Promise<LinkPreview>>();
let activeFetches = 0;
export async function getLinkPreview(value: string): Promise<LinkPreview> {
  const url = publicPreviewUrl(value).href,
    key = createHash("sha256").update(url).digest("hex");
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.value;
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  if (activeFetches >= 12) return { ...linkPreviewFallback(url), unavailable: true };
  activeFetches += 1;
  const work = (async (): Promise<LinkPreview> => {
    try {
      const signal = AbortSignal.timeout(8000);
      let preview: LinkPreview = { ...linkPreviewFallback(url), unavailable: true };
      let imageUrls: string[] = [];
      let avatarUrls: string[] = [];
      let provider: ProviderResult | undefined;
      try {
        provider = await providerPreview(new URL(url), signal);
      } catch {}
      if (provider) {
        const { imageUrls: pImages = [], avatarUrls: pAvatars = [], ...metadata } = provider;
        imageUrls = pImages;
        avatarUrls = pAvatars;
        preview = { ...preview, ...metadata, unavailable: false };
      } else if (!xPost(new URL(url))) {
        // X blocks HTML scraping with a JS/login shell, so skip wasting time scraping x.com HTML.
        try {
          const page = await readPublic(url, "html", signal);
          const {
            imageUrl: parsedImage,
            imageUrls: candidates,
            ...metadata
          } = parseOpenGraph(page.bytes.toString("utf8"), page.url);
          const resolved = linkPreviewFallback(page.url);
          const fallback = resolved.kind ? resolved : linkPreviewFallback(url);
          const consentPage = fallback.kind && /^(Before you continue|Sign in|Log in)/i.test(metadata.title);
          const genericTitle =
            metadata.title === new URL(page.url).hostname ||
            (fallback.kind && /^(Google Maps|Google|YouTube|X|Twitter)(?:\s*[-–|].*)?$/i.test(metadata.title));
          preview = consentPage
            ? { ...fallback, url, unavailable: true }
            : {
                ...fallback,
                ...metadata,
                url,
                siteName: fallback.siteName ?? metadata.siteName,
                unavailable: metadata.title === new URL(page.url).hostname && !metadata.description && !parsedImage,
                title: genericTitle ? fallback.title : metadata.title,
              };
          imageUrls = consentPage ? [] : candidates;
        } catch {}
      }
      const [imageData, avatarData] = await Promise.all([
        imageUrls.length ? fetchFirstDataImage(imageUrls, signal) : Promise.resolve(undefined),
        avatarUrls.length ? fetchFirstDataImage(avatarUrls, signal) : Promise.resolve(undefined),
      ]);
      if (imageData) {
        preview.image = imageData.dataUrl;
        if (imageData.width && imageData.height) {
          preview.imageWidth = imageData.width;
          preview.imageHeight = imageData.height;
        }
      }
      if (avatarData) preview.authorAvatar = avatarData.dataUrl;
      if (!preview.unavailable) {
        if (!cache.has(key) && cache.size >= 40) cache.delete(cache.keys().next().value!);
        cache.set(key, {
          expires: Date.now() + (preview.description || preview.image ? 1800000 : 60000),
          value: preview,
        });
      }
      return preview;
    } finally {
      pending.delete(key);
      activeFetches -= 1;
    }
  })();
  pending.set(key, work);
  return work;
}
