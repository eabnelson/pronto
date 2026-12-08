/** Metadata shared by external preview enrichment and its web renderer. */
export type LinkPreviewMetadata = {
  url: string;
  title: string;
  description?: string | undefined;
  image?: string | undefined;
  siteName?: string | undefined;
  kind?: "video" | "post" | "place" | undefined;
  author?: string | undefined;
  actionLabel?: string | undefined;
  unavailable?: boolean | undefined;
};

export function youtubeVideoId(url: URL): string | undefined {
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const id =
    host === "youtu.be"
      ? url.pathname.split("/")[1]
      : host === "youtube.com" || host === "youtube-nocookie.com"
        ? (url.searchParams.get("v") ?? url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1])
        : undefined;
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

export function xPost(url: URL): { handle: string | undefined; id: string } | undefined {
  if (!["x.com", "twitter.com", "mobile.twitter.com", "www.x.com", "www.twitter.com"].includes(url.hostname))
    return undefined;
  const match = url.pathname.match(/^\/(?:([\w]{1,15})\/status|i\/web\/status)\/(\d+)(?:\/|$)/);
  return match ? { handle: match[1], id: match[2]! } : undefined;
}

export function linkPreviewFallback(value: string): LinkPreviewMetadata {
  const url = new URL(value);
  const host = url.hostname.replace(/^www\./, "");
  if (youtubeVideoId(url))
    return {
      url: value,
      title: "YouTube video",
      siteName: "YouTube",
      kind: "video",
      actionLabel: "Watch video",
    };
  const post = xPost(url);
  if (post)
    return {
      url: value,
      title: post.handle ? `Post by @${post.handle}` : "Post on X",
      siteName: "X",
      kind: "post",
      author: post.handle ? `@${post.handle}` : undefined,
      actionLabel: "View post",
    };
  const google = /^(?:maps\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host);
  if (
    (google && (host.startsWith("maps.") || /^\/maps(?:\/|$)/.test(url.pathname))) ||
    host === "maps.app.goo.gl" ||
    (host === "goo.gl" && url.pathname.startsWith("/maps/"))
  ) {
    let title = url.searchParams.get("query") || url.searchParams.get("q");
    let actionLabel = "Open in Google Maps";
    const route = url.pathname.match(/^\/maps\/dir\/([^/]+)\/([^/]+)/);
    const readable = (value: string) => {
      try {
        return decodeURIComponent(value.replace(/\+/g, " "));
      } catch {
        return value;
      }
    };
    const destination = url.searchParams.get("destination") ?? (route && readable(route[2]!));
    if (destination) {
      const origin = url.searchParams.get("origin") ?? (route && readable(route[1]!));
      title = origin ? `${origin} → ${destination}` : `Directions to ${destination}`;
      actionLabel = "Get directions";
    } else {
      const place = url.pathname.match(/\/maps\/(?:place|search)\/([^/]+)/)?.[1];
      if (place) {
        try {
          title = decodeURIComponent(place.replace(/\+/g, " "));
        } catch {}
      }
    }
    return {
      url: value,
      title: title?.slice(0, 300) || "Location on Google Maps",
      siteName: "Google Maps",
      kind: "place",
      actionLabel,
    };
  }
  return { url: value, title: host };
}
