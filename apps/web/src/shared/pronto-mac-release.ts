export const PROJECT_URL = "https://github.com/eabnelson/pronto";

/** The older Mac bundle has its own signed Sparkle feed and download bucket. */
export const PRONTO_DOWNLOADS_ORIGIN = "https://downloads.pronto.ooo";

/** The newest DMG, replaced by each release. Old releases keep their own key. */
export const PRONTO_MAC_LATEST_DMG_KEY = "mac/Pronto.dmg";
/** Sparkle's feed, signed with the release's EdDSA key. */
export const PRONTO_MAC_APPCAST_KEY = "mac/appcast.xml";

export const PRONTO_MAC_DOWNLOAD_URL = `${PRONTO_DOWNLOADS_ORIGIN}/${PRONTO_MAC_LATEST_DMG_KEY}`;
export const PRONTO_MAC_APPCAST_URL = `${PRONTO_DOWNLOADS_ORIGIN}/${PRONTO_MAC_APPCAST_KEY}`;

/** Switch new downloads only after the notarized disk image is public. */
export async function macInstaller(): Promise<string> {
  const release = `${PROJECT_URL}/releases/download/v0.1.2006/Pronto.dmg`;
  try {
    const result = await fetch(release, { method: "HEAD", signal: AbortSignal.timeout(3000) });
    if (result.ok && result.headers.get("content-disposition")?.includes("Pronto.dmg")) return release;
  } catch {
    // Keep the existing download available while the release host is unreachable.
  }
  return PRONTO_MAC_DOWNLOAD_URL;
}

/** What the app's Info.plist names as `SUFeedURL`, which redirects to the appcast. */
export const PRONTO_MAC_FEED_PATH = "/download/appcast.xml";
export const PRONTO_MAC_DOWNLOAD_PATH = "/download";
/** The hosts that redirect those paths, as a Next.js `has` host pattern. */
export const PRONTO_MAC_DOWNLOAD_HOSTS = "(?:www\\.)?pronto\\.ooo";

/** Each build's DMG, immutable once published. */
export function prontoMacReleaseKey(build: number, version: string): string {
  if (!Number.isSafeInteger(build) || build < 1) throw new Error("invalid Pronto for Mac build");
  if (!/^\d+\.\d+\.\d+$/u.test(version)) throw new Error("invalid Pronto for Mac version");
  return `mac/releases/${build}/Pronto-${version}.dmg`;
}

export interface ProntoMacAppcastItem {
  /** `CFBundleShortVersionString`, shown to people. */
  readonly version: string;
  /** `CFBundleVersion`, which Sparkle compares. */
  readonly build: number;
  readonly minimumSystemVersion: string;
  readonly url: string;
  readonly length: number;
  /** `sign_update`'s EdDSA signature of the DMG. */
  readonly edSignature: string;
  readonly publishedAt: Date;
  /**
   * What this release, or one before it, needs from the Owner at the Mac
   * (`apps/ios/Mac/release.json`): the app holds such an update for its Owner
   * instead of installing it by itself, and every client says why. Written as
   * `<pronto:needsOwner>`, one `<since>:<reason>` per entry
   * (`parseProntoReleaseOwnerNeeds` in the contracts reads it back).
   */
  readonly needsOwner?: readonly { readonly since: string; readonly reason: string }[];
}

/** Sparkle's feed with the newest build only. `sign_update` signs it afterwards. */
export function prontoMacAppcast(item: ProntoMacAppcastItem): string {
  prontoMacReleaseKey(item.build, item.version);
  if (!/^\d+\.\d+(\.\d+)?$/u.test(item.minimumSystemVersion)) throw new Error("invalid minimum macOS version");
  if (!Number.isSafeInteger(item.length) || item.length < 1) throw new Error("invalid DMG length");
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(item.edSignature)) throw new Error("invalid EdDSA signature");
  const url = new URL(item.url);
  if (url.protocol !== "https:") throw new Error("the DMG must be served over HTTPS");
  const needs = (item.needsOwner ?? [])
    .map(({ since, reason }) => {
      if (!/^\d+\.\d+\.\d+$/u.test(since) || !/^[a-z_]{1,40}$/u.test(reason))
        throw new Error("invalid needsOwner entry");
      return `${since}:${reason}`;
    })
    .join(",");
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" xmlns:pronto="https://pronto.ooo/xml-namespaces/appcast">
  <channel>
    <title>Zo Feed</title>
    <link>https://pronto.ooo${PRONTO_MAC_FEED_PATH}</link>
    <item>
      <title>Zo Feed ${item.version}</title>
      <pubDate>${item.publishedAt.toUTCString()}</pubDate>
      <sparkle:version>${item.build}</sparkle:version>
      <sparkle:shortVersionString>${item.version}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${item.minimumSystemVersion}</sparkle:minimumSystemVersion>${
        needs === ""
          ? ""
          : `
      <pronto:needsOwner>${needs}</pronto:needsOwner>`
      }
      <enclosure url="${escapeXml(url.href)}" length="${item.length}" type="application/octet-stream" sparkle:edSignature="${item.edSignature}"/>
    </item>
  </channel>
</rss>
`;
}

/** The newest build an appcast offers, or undefined when it names none. */
export function prontoMacAppcastBuild(xml: string): number | undefined {
  const builds = [...xml.matchAll(/<sparkle:version>(\d+)<\/sparkle:version>/gu)].map((match) => Number(match[1]));
  return builds.length === 0 ? undefined : Math.max(...builds);
}

/** Whether `sign_update` embedded the feed's signature. */
export function prontoMacAppcastIsSigned(xml: string): boolean {
  return /<!--\s*sparkle-signatures:/u.test(xml);
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/**
 * Where web and iOS Connections send an Owner to turn on iMessage or WhatsApp:
 * the download page on pronto.ooo, which redirects to the newest DMG. Always
 * this absolute link, since only pronto.ooo redirects `/download`.
 */
export const PRONTO_MAC_DOWNLOAD_LINK = `https://pronto.ooo${PRONTO_MAC_DOWNLOAD_PATH}`;
