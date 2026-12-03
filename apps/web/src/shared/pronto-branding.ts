export const PRONTO_ORIGIN = "https://pronto.ooo";
export const PRONTO_DISPLAY_NAME = "Zo Feed";
export const PRONTO_TAGLINE = "Your personal feed";
export const PRONTO_DESCRIPTION = "Your personal feed for your projects, plans, and the people in your life.";

// Keep the existing asset URL for clients that cache MCP server artwork.
export const PRONTO_MCP_ICONS = [
  {
    src: `${PRONTO_ORIGIN}/brand/pronto-icon.png`,
    mimeType: "image/png",
    sizes: ["512x512"],
    theme: "light" as const,
  },
  {
    src: `${PRONTO_ORIGIN}/brand/pronto-icon-dark.png`,
    mimeType: "image/png",
    sizes: ["512x512"],
    theme: "dark" as const,
  },
];
