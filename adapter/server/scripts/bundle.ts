/**
 * Builds the workspace server for one Zo workspace: one `main.mjs`, zipped,
 * with that workspace's ids compiled in. The ids come from a deploy file that
 * stays out of the repository (`adapter/server/deploy.local.json`, or the path in
 * ZO_FEED_DEPLOY):
 *
 *   { "workspaceId": "...", "workspaceName": "...", "databaseId": "...",
 *     "ownersGroupId": "...", "clientIds": ["zo-feed-dev"] }
 *
 * Prints the archive's path, SHA-256 digest and size, which
 * `zo.function.complete_source` asks for.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const deployPath = process.env.ZO_FEED_DEPLOY ?? join(root, "deploy.local.json");
const deploy = JSON.parse(readFileSync(deployPath, "utf8")) as Record<string, unknown>;
for (const key of ["workspaceId", "workspaceName", "databaseId", "ownersGroupId", "clientIds"])
  if (deploy[key] === undefined) throw new Error(`${deployPath} is missing ${key}`);

const version = `${JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version}+${new Date().toISOString().slice(0, 19)}Z`;
const out = join(root, "dist");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const build = await Bun.build({
  entrypoints: [join(root, "src/function.ts")],
  outdir: out,
  naming: "main.mjs",
  target: "node",
  format: "esm",
  minify: false,
  define: { __ZO_FEED_CONFIG__: JSON.stringify({ ...deploy, version }) },
});
if (!build.success) {
  for (const log of build.logs) console.error(log);
  process.exit(1);
}

const zip = Bun.spawnSync(["zip", "-q", "-X", "server.zip", "main.mjs"], { cwd: out });
if (zip.exitCode !== 0) throw new Error(`zip failed: ${zip.stderr.toString()}`);
const archive = readFileSync(join(out, "server.zip"));
console.log(
  JSON.stringify(
    {
      archive: join(out, "server.zip"),
      digest: createHash("sha256").update(archive).digest("hex"),
      size_bytes: archive.length,
      version,
    },
    null,
    2,
  ),
);
