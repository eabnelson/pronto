/**
 * Builds the workspace server once for every workspace, for the web app's
 * setup to install: the same `main.mjs` the `bundle` script makes, with the
 * workspace's ids left as one name (`__ZO_FEED_INSTALL__`) that setup fills in
 * by putting a line in front. Written as a module the web app imports, so the
 * server travels inside the app that installs it.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const target = resolve(root, "../web/src/server/server-template.generated.ts");

const build = await Bun.build({
  entrypoints: [join(root, "src/function.ts")],
  target: "node",
  format: "esm",
  minify: true,
  define: { __ZO_FEED_CONFIG__: "__ZO_FEED_INSTALL__" },
});
if (!build.success) {
  for (const log of build.logs) console.error(log);
  process.exit(1);
}

const source = await build.outputs[0]!.text();
if (!source.includes("__ZO_FEED_INSTALL__")) throw new Error("The bundle has no place for a workspace's ids.");
const digest = createHash("sha256").update(source).digest("hex");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;
writeFileSync(
  target,
  [
    "// Made by adapter/server/scripts/template.ts. Not kept in git.",
    `export const SERVER_VERSION = ${JSON.stringify(version)};`,
    `export const SERVER_DIGEST = ${JSON.stringify(digest)};`,
    `export const SERVER_TEMPLATE = ${JSON.stringify(source)};`,
    "",
  ].join("\n"),
);
console.log(`Server template ${version}+${digest.slice(0, 10)} (${Buffer.byteLength(source)} bytes).`);
