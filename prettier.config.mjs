/**
 * One style for TypeScript, JavaScript, CSS and JSON. `bun run format` writes it and
 * `bun run lint` (so CI) fails on a file that differs. `.prettierignore` lists what is left alone.
 *
 * The values are what the code mostly did before it was formatted, so they are spelled out even
 * where they are Prettier's defaults: a new major version then cannot change them.
 *
 * @type {import("prettier").Config}
 */
export default {
  // The code favors long lines. At 100, most one-line returns and SQL calls broke over several
  // lines; past 120, little more fits on a line.
  printWidth: 120,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,
  trailingComma: "all",
  arrowParens: "always",
  endOfLine: "lf",
  // The text of a template string is never rewritten: SQL, HTML, CSS and generated Swift are
  // written in them, and some of that text is published or compared byte for byte.
  embeddedLanguageFormatting: "off",
  // JSON with comments is read by other tools (Wrangler reads apps/live-worker/wrangler.jsonc),
  // and not every reader accepts a trailing comma.
  overrides: [{ files: "*.jsonc", options: { trailingComma: "none" } }],
};
