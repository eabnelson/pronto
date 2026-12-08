import "server-only";
import { lookup } from "node:dns/promises";
import { createHash } from "node:crypto";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";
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
    await dispatcher.destroy();
  }
}
function decode(value: string) {
  return value
    .replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (_, entity: string) => {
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
    })
    .replace(/\s+/g, " ")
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

/** Only fixed provider endpoints; embed HTML is converted to text, never executed. */
async function providerPreview(url: URL, signal: AbortSignal) {
  const video = youtubeVideoId(url),
    post = xPost(url),
    tiktok = isTikTok(url);
  if (!video && !post && !tiktok) return;
  const endpoint = new URL(
    video
      ? "https://www.youtube.com/oembed"
      : tiktok
        ? "https://www.tiktok.com/oembed"
        : "https://publish.twitter.com/oembed",
  );
  endpoint.searchParams.set(
    "url",
    video
      ? `https://www.youtube.com/watch?v=${video}`
      : tiktok
        ? url.href
        : `https://twitter.com/${post!.handle ?? "i/web"}/status/${post!.id}`,
  );
  if (!tiktok) {
    endpoint.searchParams.set("format", "json");
    endpoint.searchParams.set("omit_script", "true");
  }
  const result = await readPublic(endpoint.href, "json", AbortSignal.any([signal, AbortSignal.timeout(3000)]));
  const data = JSON.parse(result.bytes.toString("utf8")) as Record<string, unknown>;
  const author = typeof data.author_name === "string" ? decode(data.author_name).slice(0, 100) : undefined;
  if (video && typeof data.title === "string" && data.title.trim())
    return {
      title: decode(data.title).slice(0, 300),
      author,
      imageUrl: typeof data.thumbnail_url === "string" ? publicPreviewUrl(data.thumbnail_url).href : undefined,
    };
  if (tiktok && (typeof data.title === "string" || author))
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
      imageUrl: typeof data.thumbnail_url === "string" ? publicPreviewUrl(data.thumbnail_url).href : undefined,
    };
  if (post && typeof data.html === "string") {
    const paragraph = data.html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1];
    const description =
      paragraph &&
      decode(paragraph.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " ")).slice(0, 500);
    if (description) return { title: author ? `Post by ${author}` : "Post on X", description, author };
  }
  return undefined;
}

const cache = new Map<string, { expires: number; value: LinkPreview }>();
const pending = new Map<string, Promise<LinkPreview>>();
export async function getLinkPreview(value: string): Promise<LinkPreview> {
  const url = publicPreviewUrl(value).href,
    key = createHash("sha256").update(url).digest("hex");
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.value;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 12) return { ...linkPreviewFallback(url), unavailable: true };
  const work = (async () => {
    const signal = AbortSignal.timeout(7000);
    let preview: LinkPreview = { ...linkPreviewFallback(url), unavailable: true };
    let imageUrls: string[] = [];
    let provider;
    try {
      provider = await providerPreview(new URL(url), signal);
    } catch {}
    if (provider) {
      const { imageUrl, ...metadata } = provider;
      imageUrls = imageUrl ? [imageUrl] : [];
      preview = { ...preview, ...metadata, unavailable: false };
    } else {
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
    for (const imageUrl of imageUrls) {
      try {
        const image = await readPublic(imageUrl, "image", signal);
        preview.image = `data:${image.mime};base64,${image.bytes.toString("base64")}`;
        break;
      } catch {}
    }
    if (cache.size >= 40) cache.delete(cache.keys().next().value!);
    if (!preview.unavailable)
      cache.set(key, {
        expires: Date.now() + (preview.description || preview.image ? 1800000 : 60000),
        value: preview,
      });
    return preview;
  })();
  pending.set(key, work);
  try {
    return await work;
  } finally {
    pending.delete(key);
  }
}
