/**
 * How a Post's text reads on every client: which tags it holds, which links show as preview
 * cards, and what is left as text. The iOS app follows the same rules and both are checked
 * against `post-text-cases.json`.
 */

/** A tag as written: `@` and up to 40 letters, digits or underscores, not inside a word. */
export const POST_TAG = /(^|[^A-Za-z0-9_@])(@[A-Za-z0-9_]{1,40})\b/gu;

/**
 * A workspace tag as written: `#` and the tag's word, up to 64 letters, digits
 * or underscores, not inside a word or a link. Only a word the Post's own
 * `workspaceTags` lists is a tag; any other stays as written.
 */
export const POST_HASHTAG = /(^|[^A-Za-z0-9_/&#])(#[A-Za-z0-9_]{1,64})\b/gu;

const LINK = /https?:\/\/[^\s<>"\u0000-\u001f]+/gi;

function trimLinkPunctuation(value: string): string {
  let url = value.replace(/[.,;!?]+$/, "");
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
  ] as const) {
    while (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1);
  }
  return url.replace(/[.,;!?]+$/, "");
}

function opens(value: string): boolean {
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Up to three distinct links, as written, without trailing punctuation. */
export function linksInText(text: string): string[] {
  return [...new Set((text.match(LINK) ?? []).map(trimLinkPunctuation).filter(opens))].slice(0, 3);
}

/**
 * The text without links that stand on their own line, since each one is shown
 * as its preview card. Links inside a sentence stay where they are.
 */
export function withoutPreviewedLinks(text: string): string {
  const previewed = new Set(linksInText(text));
  return text
    .split("\n")
    .filter((line) => !previewed.has(trimLinkPunctuation(line.trim())))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The tags written in the text, without the `@`, in order. An `@` inside a link is part of the link. */
export function tagsInText(text: string): string[] {
  return [...new Set([...text.replace(LINK, " ").matchAll(POST_TAG)].map((match) => match[2]!.slice(1)))];
}

/** A link as one short line: its site and path, without the scheme or the query. */
export function shortLink(value: string): string {
  const url = new URL(value);
  return `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : url.pathname}`;
}
