/**
 * Long posts open as a preview in feeds, with Show more to read the rest. A
 * post is long past 10 lines or 700 characters; its preview keeps the first
 * 8 lines and at most 500 characters, cut at a word. The gap means Show more
 * always reveals a real amount, never a word or two. The iOS app's
 * `PostPreview` uses the same numbers.
 */
export const LONG_POST_LINES = 10;
export const LONG_POST_CHARACTERS = 700;
export const PREVIEW_LINES = 8;
export const PREVIEW_CHARACTERS = 500;

/** The start of a long post to show in a feed, or null when the whole post reads fine. */
export function postPreview(text: string): string | null {
  const lines = text.split("\n");
  if (lines.length <= LONG_POST_LINES && [...text].length <= LONG_POST_CHARACTERS) return null;
  let preview = lines.slice(0, PREVIEW_LINES).join("\n");
  const characters = [...preview];
  if (characters.length > PREVIEW_CHARACTERS) {
    preview = characters.slice(0, PREVIEW_CHARACTERS).join("");
    // Back to the last space so no word, @tag or link is cut in half.
    const space = preview.search(/\s\S*$/u);
    if (space > PREVIEW_CHARACTERS / 2) preview = preview.slice(0, space);
  }
  return `${preview.trimEnd()}…`;
}
