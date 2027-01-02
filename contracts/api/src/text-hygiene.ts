/**
 * Unicode text hygiene shared across posts, names, channel ingests, and scraped link previews.
 *
 * Strips or detects characters that visually reverse text (BiDi overrides/embeddings/isolates)
 * or hide invisible instructions (non-flag Unicode tag characters U+E0000–U+E007F, invisible
 * blank fillers, stray variation selectors, and repeated ZWJ/ZWNJ runs) while preserving
 * legitimate RTL marks, emoji ZWJ sequences, and regional flag tag sequences.
 */

/** BiDi embeddings, overrides, and isolates that reorder surrounding text (e.g. spoofing URLs). */
const REORDERING = /[\u202A-\u202E\u2066-\u2069]/gu;

/** Control characters, BiDi controls, and invisible blank fillers that have no place in names or scraped metadata. */
const HIDING =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0]/gu;

/** Valid subdivision flag sequences such as 🏴󠁧󠁢󠁳󠁣󠁴󠁿 (U+1F3F4 + 3..6 tag chars + cancel tag). */
const FLAG_TAGS = /\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{3,6}\u{E007F}/gu;
const TAG_CHAR = /[\u{E0000}-\u{E007F}]/gu;
const SELECTORS = "\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}";
const STRAY_SELECTOR_ALL = new RegExp(`(^|[${SELECTORS}\\u200C\\u200D])[${SELECTORS}]+`, "gu");
const JOINER_RUN_ALL = /([\u200C\u200D])[\u200C\u200D]+/gu;

function mapOutsideFlags(text: string, transform: (chunk: string) => string): string {
  const flags = text.match(FLAG_TAGS);
  if (!flags) return transform(text);
  return text
    .split(FLAG_TAGS)
    .map(transform)
    .reduce((joined, part, index) => joined + (index > 0 ? flags[index - 1] : "") + part, "");
}

/** True if `text` contains BiDi override/embedding/isolate characters. */
export function hasReorderingChars(text: string): boolean {
  REORDERING.lastIndex = 0;
  return REORDERING.test(text);
}

/** True if `text` contains smuggled Unicode Tag chars outside flags, stray variation selectors, or ZWJ runs. */
export function hasStrayInvisibleMarks(text: string): boolean {
  const withoutFlags = text.replace(FLAG_TAGS, "");
  TAG_CHAR.lastIndex = 0;
  STRAY_SELECTOR_ALL.lastIndex = 0;
  JOINER_RUN_ALL.lastIndex = 0;
  return TAG_CHAR.test(withoutFlags) || STRAY_SELECTOR_ALL.test(text) || JOINER_RUN_ALL.test(text);
}

/**
 * Strips BiDi overrides, smuggled non-flag Unicode tags, stray variation selectors, and repeated
 * joiners from post/message text while keeping normal formatting, line breaks, and emoji intact.
 */
export function sanitizePostText(text: string): string {
  return mapOutsideFlags(text, (part) => part.replace(REORDERING, "").replace(TAG_CHAR, ""))
    .replace(STRAY_SELECTOR_ALL, "$1")
    .replace(JOINER_RUN_ALL, "$1");
}

/**
 * Strips all control, BiDi, zero-width filler, smuggled tag, and stray selector characters from
 * untrusted external strings (link previews, scraped titles, Space/Topic names).
 */
export function sanitizeExternalText(text: string, options: { multiline?: boolean } = {}): string {
  const cleaned = mapOutsideFlags(text, (part) => {
    if (options.multiline) {
      return part
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.replace(/\t/g, " ").replace(HIDING, "").replace(TAG_CHAR, ""))
        .join("\n");
    }
    return part.replace(/[\n\r\t]/g, " ").replace(HIDING, "").replace(TAG_CHAR, "");
  });
  return cleaned.replace(STRAY_SELECTOR_ALL, "$1").replace(JOINER_RUN_ALL, "$1");
}
