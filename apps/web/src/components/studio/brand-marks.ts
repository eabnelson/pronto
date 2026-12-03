/**
 * The channels' own marks, in their own colors (pronto-hub ticket 18). The
 * maintainer asked on 2026-11-11 that iMessage, WhatsApp and Slack be drawn in
 * their app-icon colors wherever they are used. Each is a rounded app-icon
 * tile with the mark on it, the same shape and size for all three, on web, iOS
 * and the Mac.
 *
 * This is the one source. The web's `Icon` draws these in place of the
 * single-color glyph of the same name (`glyphs.ts`), and
 * `apps/ios/scripts/generate-glyphs.ts` writes them into the shared asset
 * catalog as full-color images, which `GlyphIcon` and `Image(_:)` then draw
 * for the same glyph. So a call site names the glyph and never the colors.
 *
 * The colors are the brands' constants, not design tokens: they don't follow
 * light or dark, and a mark that should recede is drawn at reduced opacity.
 *
 * The outlines are from Simple Icons (CC0; iMessage and Slack as in
 * simple-icons 16.33.0, the same source as the iMessage glyph in `glyphs.ts`;
 * WhatsApp as in simple-icons 13.0.0). The names and marks are trademarks of
 * Apple, WhatsApp and Slack; they are used here only to name the channel.
 */

/** The brands' own colors. */
export const BRAND_COLORS = {
  imessageTop: "#5BF675",
  imessageBottom: "#0CBD2A",
  whatsapp: "#25D366",
  slackBlue: "#36C5F0",
  slackGreen: "#2EB67D",
  slackYellow: "#ECB22E",
  slackRed: "#E01E5A",
  white: "#FFFFFF",
} as const;

export interface BrandMark {
  /** The tile's fill, top to bottom; the same color twice is a flat fill. */
  readonly tile: readonly [top: string, bottom: string];
  /** A white tile is edged with a hairline so it shows on a light page. */
  readonly edged?: boolean;
  /** The mark, in a 24-unit box, before `scale` shrinks it onto the tile. */
  readonly paths: readonly { readonly d: string; readonly fill: string }[];
  /** How much of the 24-unit box the mark takes on the tile. */
  readonly scale: number;
}

/** The glyphs that are a brand's mark. */
export type BrandGlyph = "imessage" | "whatsapp" | "slack";

export const brandMarks: Readonly<Record<BrandGlyph, BrandMark>> = {
  imessage: {
    tile: [BRAND_COLORS.imessageTop, BRAND_COLORS.imessageBottom],
    paths: [
      {
        d: "M12 4.154a8.809 7.337 0 0 1 8.809 7.338A8.809 7.337 0 0 1 12 18.828a8.809 7.337 0 0 1-2.492-.303A8.656 7.337 0 0 1 5.93 19.93a9.929 7.337 0 0 0 1.54-2.155 8.809 7.337 0 0 1-4.279-6.283A8.809 7.337 0 0 1 12 4.154",
        fill: BRAND_COLORS.white,
      },
    ],
    scale: 0.7,
  },
  whatsapp: {
    tile: [BRAND_COLORS.whatsapp, BRAND_COLORS.whatsapp],
    paths: [
      {
        d: "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z",
        fill: BRAND_COLORS.white,
      },
    ],
    scale: 0.56,
  },
  slack: {
    tile: [BRAND_COLORS.white, BRAND_COLORS.white],
    edged: true,
    paths: [
      {
        fill: BRAND_COLORS.slackRed,
        d: "M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z",
      },
      {
        fill: BRAND_COLORS.slackBlue,
        d: "M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z",
      },
      {
        fill: BRAND_COLORS.slackGreen,
        d: "M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z",
      },
      {
        fill: BRAND_COLORS.slackYellow,
        d: "M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z",
      },
    ],
    scale: 0.5,
  },
};

export function isBrandGlyph(name: string): name is BrandGlyph {
  return Object.hasOwn(brandMarks, name);
}

/** One drawn element: its tag, its attributes, and what it holds. */
export type BrandElement = readonly [
  tag: string,
  attributes: Readonly<Record<string, string>>,
  children?: readonly BrandElement[],
];

/**
 * A mark as elements of a 24-unit drawing: the tile, inset like every other
 * glyph so it sits at their visual size, then the mark on it. `gradientId`
 * names the tile's gradient, which a page that draws the mark more than once
 * must keep distinct.
 */
export function brandMarkElements(mark: BrandMark, gradientId: string): readonly BrandElement[] {
  const [top, bottom] = mark.tile;
  const gradient = top !== bottom;
  const tile = { x: "2", y: "2", width: "20", height: "20", rx: "4.6" };
  return [
    ...(gradient
      ? [
          [
            "defs",
            {},
            [
              [
                "linearGradient",
                { id: gradientId, x1: "12", y1: "2", x2: "12", y2: "22", gradientUnits: "userSpaceOnUse" },
                [
                  ["stop", { offset: "0", stopColor: top }],
                  ["stop", { offset: "1", stopColor: bottom }],
                ],
              ],
            ],
          ] as const,
        ]
      : []),
    ["rect", { ...tile, fill: gradient ? `url(#${gradientId})` : top }],
    ...(mark.edged
      ? [
          [
            "rect",
            {
              x: "2.25",
              y: "2.25",
              width: "19.5",
              height: "19.5",
              rx: "4.35",
              fill: "none",
              stroke: "#000000",
              strokeOpacity: "0.14",
              strokeWidth: "0.5",
            },
          ] as const,
        ]
      : []),
    [
      "g",
      { transform: `translate(12 12) scale(${mark.scale}) translate(-12 -12)` },
      mark.paths.map(({ d, fill }) => ["path", { d, fill }] as const),
    ],
  ];
}
