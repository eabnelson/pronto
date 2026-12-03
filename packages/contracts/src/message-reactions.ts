/**
 * Reactions to a Chat Message (ADR 0086): any member reacts with one emoji.
 * The six a message menu offers first are the same on web and iOS, and "more"
 * opens the rest. The server accepts any single emoji, not only these.
 */
export const MESSAGE_REACTIONS = ["❤️", "👍", "👎", "😂", "‼️", "❓"] as const;

/** What "more" offers, after the six above. */
export const MORE_MESSAGE_REACTIONS = [
  "🎉",
  "🙏",
  "🔥",
  "👏",
  "😮",
  "😢",
  "😡",
  "🤔",
  "👀",
  "✅",
  "💯",
  "🙌",
  "😍",
  "🥳",
  "😅",
  "🤝",
  "💪",
  "✨",
  "🚀",
  "👋",
  "😎",
  "🤣",
  "🫶",
  "⭐",
] as const;

/** The longest emoji stored: a family or a flag sequence fits with room to spare. */
export const MESSAGE_REACTION_MAX_LENGTH = 32;

// One emoji and nothing else: a keycap, a flag, or a pictograph shown as an
// emoji (by default, or with its presentation selector or a skin tone),
// optionally followed by a subdivision flag's tags or joined to others.
// Letters, digits alone, punctuation, markup, combining marks and bare text
// symbols such as © never match, so a reaction can't carry text.
const PICTOGRAPH = String.raw`(?:\p{Emoji_Presentation}\p{Emoji_Modifier}?|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}))`;
const SINGLE_EMOJI = new RegExp(
  String.raw`^(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|${PICTOGRAPH}(?:[\u{E0020}-\u{E007F}]+|(?:\u200D${PICTOGRAPH})*))$`,
  "u",
);

/**
 * Whether `value` is exactly one emoji: one grapheme, made only of emoji code
 * points. Stricter than `isSingleEmoji` for a Space's emoji, which accepts any
 * one grapheme that carries an emoji selector.
 */
export function isReactionEmoji(value: string): boolean {
  if (value.length === 0 || value.length > MESSAGE_REACTION_MAX_LENGTH || !SINGLE_EMOJI.test(value)) return false;
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value);
  let count = 0;
  for (const _ of graphemes) if (++count > 1) return false;
  return count === 1;
}
