/**
 * The Zo Feed base style for Apps, taken from the cloud's semantic tokens
 * (apps/web/src/components/studio/ui/tokens.module.css). Every rule
 * uses :where() so it has zero specificity and any App CSS overrides it.
 */
const DARK = {
  canvas: "#101010",
  surface: "#181818",
  raised: "#262626",
  text: "#f3f5f7",
  muted: "#969696",
  line: "#282828",
  link: "#18a3fe",
  danger: "#ff3040",
} as const;

const LIGHT = {
  canvas: "#fff",
  surface: "#fff",
  raised: "#f1f1f1",
  text: "#101010",
  muted: "#727272",
  line: "#e6e6e6",
  link: "#0075cf",
  danger: "#e0203a",
} as const;

function tokens(palette: Readonly<Record<string, string>>): string {
  return Object.entries(palette)
    .map(([name, value]) => `--s4-${name}:${value}`)
    .join(";");
}

export const WIDGET_CONTROL_STYLE = {
  minHeight: 48,
  cornerRadius: 10,
  selectedColor: "#0095f6",
  selectedOpacity: "11%",
} as const;

export const WIDGET_RSVP_CHOICES = [
  ["going", "Yes"],
  ["not_going", "No"],
  ["maybe", "Maybe"],
] as const;

export const APP_STUDIO_BASE_CSS = [
  "[hidden]{display:none!important}",
  `:where(:root){color-scheme:dark;${tokens(DARK)}}`,
  `@media (prefers-color-scheme:light){:where(:root){color-scheme:light;${tokens(LIGHT)}}}`,
  ":where(*,*::before,*::after){box-sizing:border-box}",
  ":where(html){background:var(--s4-canvas);-webkit-text-size-adjust:100%}",
  ":where(body){margin:0;min-height:100dvh;background:var(--s4-canvas);color:var(--s4-text);font:15px/21px system-ui,-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}",
  ":where(main){width:100%;max-width:640px;margin:0 auto;padding:24px 16px calc(32px + env(safe-area-inset-bottom))}",
  ":where(h1,.app-title){margin:0 0 16px;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.01em}",
  ":where(h2){margin:24px 0 8px;font-size:17px;line-height:22px;font-weight:600}",
  ":where(h3){margin:16px 0 4px;font-size:15px;line-height:21px;font-weight:600}",
  ":where(p){margin:0 0 12px}",
  ":where(small,.muted){color:var(--s4-muted)}",
  ":where(small){font-size:13px;line-height:18px}",
  ":where(a){color:var(--s4-link);text-decoration:none}",
  ":where(a:hover){text-decoration:underline}",
  ":where(hr){border:0;border-top:1px solid var(--s4-line);margin:16px 0}",
  ":where(img,video,canvas,svg){max-width:100%}",
  ":where(img,video){height:auto;border-radius:10px}",
  ":where(ul,ol){margin:0 0 12px;padding-left:20px}",
  ":where(ul.list,ol.list){list-style:none;margin:0;padding:0}",
  ":where(.list>li){display:flex;align-items:center;gap:12px;min-height:52px;padding:8px 0;border-bottom:1px solid var(--s4-line)}",
  ":where(.list>li:last-child){border-bottom:0}",
  ":where(table){width:100%;border-collapse:collapse}",
  ":where(th,td){padding:10px 8px;border-bottom:1px solid var(--s4-line);text-align:left}",
  ":where(th){color:var(--s4-muted);font-weight:600;font-size:13px}",
  ":where(.card){background:var(--s4-surface);border:1px solid var(--s4-line);border-radius:16px;padding:16px}",
  ":where(.stack){display:flex;flex-direction:column;gap:12px}",
  ":where(.row){display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
  ":where(label){display:block;margin:0 0 6px;color:var(--s4-muted);font-size:13px;line-height:18px}",
  ":where(button,.button){display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 16px;border:1px solid var(--s4-line);border-radius:10px;background:transparent;color:var(--s4-text);font:inherit;font-weight:600;text-decoration:none;cursor:pointer;touch-action:manipulation}",
  ":where(button.primary,.button.primary,button[type=submit]){background:var(--s4-text);border-color:var(--s4-text);color:var(--s4-canvas)}",
  ":where(button.danger){color:var(--s4-danger)}",
  ":where(button:hover,.button:hover){background:var(--s4-raised);text-decoration:none}",
  ":where(button.primary:hover,.button.primary:hover,button[type=submit]:hover){background:var(--s4-text);opacity:.88}",
  ":where(button:disabled){opacity:.4;cursor:default}",
  `:where(.widget-choice){min-height:${WIDGET_CONTROL_STYLE.minHeight}px;border:0;border-radius:${WIDGET_CONTROL_STYLE.cornerRadius}px;background:var(--s4-raised);color:var(--s4-text)}`,
  `:where(.widget-choice[aria-pressed=true],.widget-choice[aria-checked=true]){background:color-mix(in srgb,${WIDGET_CONTROL_STYLE.selectedColor} ${WIDGET_CONTROL_STYLE.selectedOpacity},var(--s4-canvas));color:var(--s4-link)}`,
  ":where(button:focus-visible,.button:focus-visible,a:focus-visible,summary:focus-visible,[tabindex]:focus-visible){outline:2px solid var(--s4-link);outline-offset:2px}",
  // Text fields show the caret instead of a focus ring, as in the cloud. 16px text keeps iOS from zooming.
  ":where(input:not([type=checkbox],[type=radio],[type=range],[type=color]),textarea,select){width:100%;min-height:44px;padding:10px 14px;border:1px solid var(--s4-line);border-radius:12px;background:var(--s4-surface);color:var(--s4-text);font:inherit;font-size:16px;outline:none}",
  ":where(textarea){min-height:88px;resize:vertical}",
  ":where(input,textarea)::placeholder{color:var(--s4-muted)}",
  ":where(input[type=checkbox],input[type=radio],input[type=range]){accent-color:var(--s4-link)}",
  ":where(input[type=checkbox],input[type=radio]){width:20px;height:20px;margin:0}",
  "@media (prefers-reduced-motion:reduce){:where(*){animation-duration:.01ms!important;transition-duration:.01ms!important}}",
].join("");

/**
 * Plain-selector equivalent of the base page colors and title, for the social
 * image renderer, which ignores :where() rules. Previews use the dark default.
 */
export const APP_STUDIO_SOCIAL_CSS = `body{background:${DARK.canvas};color:${DARK.text}}h1,.app-title{font-weight:600}`;

/**
 * The App's emoji, or else the first letter of its name on the cloud's neutral
 * badge, as an inline SVG so it needs no request and fits the App's CSP.
 */
export function widgetFavicon(name: string, icon: string | undefined): string {
  const glyph = icon?.trim()
    ? `<text x="32" y="52" font-size="52" text-anchor="middle">${escapeIconText(icon.trim())}</text>`
    : `<rect width="64" height="64" rx="14" fill="#262626"/><text x="32" y="43" font-family="system-ui,-apple-system,sans-serif" font-size="32" font-weight="600" fill="#f3f5f7" text-anchor="middle">${escapeIconText((name.match(/[\p{L}\p{N}]/u)?.[0] ?? "A").toUpperCase())}</text>`;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${glyph}</svg>`)}`;
}

function escapeIconText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
