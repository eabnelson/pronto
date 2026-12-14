import { z } from "zod";

export const spaceCategoriesSchema = z.array(z.string().trim().min(1).max(80)).max(12);

/** Most links a Space's profile features. */
export const SPACE_LINK_LIMIT = 6;

/**
 * The links a Space's profile features, in order: web addresses shown as
 * previews under its description. Store them through `spaceLinks`.
 */
export const spaceLinksSchema = z
  .array(
    z
      .string()
      .trim()
      .url()
      .max(2000)
      .regex(/^https?:\/\//iu, "Use a web address (https://…)"),
  )
  .max(SPACE_LINK_LIMIT);

/** A Space's links as stored: in order, each once. */
export function spaceLinks(links: readonly string[]): string[] {
  return [...new Set(links)];
}

/** Keep action discovery JSON-Schema compatible; normalize only at the write boundary. */
export function parseSpaceCategories(value: unknown): string[] {
  const names = spaceCategoriesSchema.parse(value);
  return names.filter(
    (name, index) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index,
  );
}

/**
 * Broad topics for browsing Spaces, read from the emoji a Space already
 * carries. Automatic emoji come from a fixed palette, so a Space's topic
 * follows from its subject without another judgment. Emoji that describe a
 * way of working rather than a subject (folders, inboxes, tasks, stars, chat)
 * have no topic, and neither does a custom emoji outside the map.
 */
export const SPACE_TOPICS = {
  Finance: ["💰", "🧾", "🏛️", "📈", "🏦", "☂️"],
  Work: [
    "📊",
    "🤝",
    "📣",
    "✨",
    "♟️",
    "🎯",
    "🗺️",
    "🚀",
    "🏢",
    "🛍️",
    "📦",
    "⚖️",
    "📝",
    "🧑‍💼",
    "👥",
    "🗓️",
    "🛟",
    "💡",
    "🏆",
  ],
  Tech: [
    "🛠️",
    "💻",
    "📱",
    "🌐",
    "🤖",
    "🐛",
    "🧱",
    "☁️",
    "🔒",
    "🗄️",
    "🔌",
    "🧪",
    "🔬",
    "🔎",
    "⚙️",
    "🔧",
    "🔋",
    "🛰️",
    "🎮",
  ],
  Creative: ["🎨", "✍️", "📚", "🗒️", "🧠", "📄", "📰", "📷", "🎬", "🎵", "🎙️", "🎭", "👗", "🧶", "📐", "🖼️"],
  Learning: ["🎓", "🍎", "🧮", "🗣️", "🏺", "⚛️"],
  Home: ["🏠", "👨‍👩‍👧", "🧸", "🐾", "🔨", "🧹", "🚗", "🛒", "💍", "🎉", "🎁", "🎄", "❤️", "📸", "🏘️", "🏡"],
  Health: ["🩺", "💊", "🏋️", "🏃", "🧘", "🚴", "😴", "🥗", "🧬"],
  Food: ["🍳", "🧁", "🍞", "🍽️", "☕", "🍷", "🍕"],
  Travel: ["✈️", "🏖️", "🏔️", "🏕️", "🏙️", "🌍", "🏨", "⛵", "🚆"],
  Sports: ["⚽", "🏀", "🏈", "⚾", "🎾", "⛳", "🏊", "🎣"],
  Hobbies: ["🎲", "🧩", "💎", "🪵"],
  Nature: ["🌱", "🌲", "🌸", "🌊", "🐦", "🚜", "🐝"],
  Community: ["🫶", "🕊️", "🗳️", "🎟️"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SpaceTopic = string;

/** Explicit categories supersede the legacy emoji topic; an empty list clears it. */
export function spaceCategories(space: { categories?: readonly string[] | null; emoji?: string | null }): string[] {
  return space.categories
    ? [...space.categories]
    : [spaceTopic(space.emoji)].filter((value): value is string => value !== null);
}

/** Emoji arrive with and without the U+FE0F presentation selector; both mean the same picture. */
const bare = (emoji: string) => emoji.replaceAll("\uFE0F", "");

const topicByEmoji: ReadonlyMap<string, SpaceTopic> = new Map(
  (Object.entries(SPACE_TOPICS) as [SpaceTopic, readonly string[]][]).flatMap(([topic, emoji]) =>
    emoji.map((value) => [bare(value), topic] as const),
  ),
);

/** The topic a Space's emoji places it in, or null when the emoji names no subject. */
export function spaceTopic(emoji: string | null | undefined): SpaceTopic | null {
  return emoji ? (topicByEmoji.get(bare(emoji)) ?? null) : null;
}

/** The topics a person's active Spaces cover, most Spaces first: the topic feeds they can open. */
export function feedTopics(
  actors: readonly {
    kind: string;
    categories?: readonly string[] | null;
    emoji?: string | null;
    archived?: boolean;
    infrastructure?: boolean;
  }[],
): SpaceTopic[] {
  const counts = new Map<SpaceTopic, number>();
  for (const actor of actors) {
    if (actor.kind === "space" && !actor.archived && !actor.infrastructure) {
      for (const topic of spaceCategories(actor)) counts.set(topic, (counts.get(topic) ?? 0) + 1);
    }
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([topic]) => topic);
}
