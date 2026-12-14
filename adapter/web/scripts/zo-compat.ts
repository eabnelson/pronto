// Keep production checks independent of private repositories, Zo accounts and SDK release timing.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { zoActionVersion } from "@zo-feed/contracts/zo";

const root = resolve(import.meta.dir, "../../..");
const baseline = resolve(root, "scripts/zo-contract.json");
const api = "https://api.zo.computer/zo-system-api/v1/openapi.json";
const changelog = "https://www.zo.computer/docs/guide/changelog.md";
const name = z.string().regex(/^[a-z][a-z0-9_.]*$/);
const version = z.number().int().positive();
const record = z.record(z.string(), z.unknown());
const contract = z.object({
  "x-zo-actions": z.array(z.looseObject({ name, version, input_schema: record, output_schema: record })).nonempty(),
  "x-zo-default-versions": z.record(name, version),
  "x-zo-resource-types": z.array(z.looseObject({ type: name, version, properties_schema: record })).nonempty(),
  "x-zo-events": z.array(z.looseObject({ name, version, payload_schema: record })).nonempty(),
  "x-zo-queries": z.record(z.string().regex(/^zo\.[a-z0-9_.]+@\d+$/), record),
  paths: z.record(z.string().regex(/^\/[a-zA-Z0-9_.{}\/-]+$/), record),
  components: z.object({ schemas: z.record(z.string().regex(/^[a-zA-Z0-9_.-]+$/), record), securitySchemes: record }),
});

type Snapshot = Record<string, string>;
type References = Map<string, Set<string>>;

// Object key order is irrelevant, but preserve array order. Hash the contract itself so a
// same-version change is visible even if a publisher hasn't updated its digest.
function hash(value: unknown): string {
  const sorted = JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
  return createHash("sha256").update(sorted).digest("hex").slice(0, 32);
}

export function snapshot(source: unknown, notes: string): Snapshot {
  const spec = contract.parse(source);
  const entries: Snapshot = {};
  function add(key: string, value: string) {
    if (Object.hasOwn(entries, key)) throw new Error(`Duplicate Zo contract entry ${key}`);
    entries[key] = value;
  }
  for (const { name, version, input_schema, output_schema, digest: _digest, ...rest } of spec["x-zo-actions"]) {
    const id = `${name}@${version}`;
    const defaults = spec["x-zo-default-versions"];
    if (!defaults[name]) throw new Error(`Missing default version for ${name}`);
    add(
      `action ${id}`,
      [
        hash(input_schema),
        hash(output_schema),
        hash(spec["x-zo-queries"][id] ?? null),
        hash([rest, defaults[name]]),
      ].join("."),
    );
  }
  for (const [action, v] of Object.entries(spec["x-zo-default-versions"])) {
    if (!entries[`action ${action}@${v}`]) throw new Error(`Missing default action ${action}@${v}`);
  }
  for (const id of Object.keys(spec["x-zo-queries"])) {
    if (!entries[`action ${id}`]) throw new Error(`Query without a matching action ${id}`);
  }
  for (const event of spec["x-zo-events"]) add(`event ${event.name}@${event.version}`, hash(event));
  for (const resource of spec["x-zo-resource-types"])
    add(`resource ${resource.type}@${resource.version}`, hash(resource));
  for (const [path, schema] of Object.entries(spec.paths)) add(`route ${path}`, hash(schema));
  for (const [key, schema] of Object.entries(spec.components.schemas)) add(`schema ${key}`, hash(schema));
  add("schema securitySchemes", hash(spec.components.securitySchemes));
  const start = notes.indexOf("# Changelog");
  if (start < 0 || !notes.includes("## ")) throw new Error("Unexpected Zo changelog format");
  add("platform changelog", hash(notes.slice(start).trim().replaceAll("\r\n", "\n")));
  return Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// Follow the same version pins as all three callers. Include the installer's
// grants and action names handed to agents as well as direct calls.
export function references(): References {
  const used: References = new Map();
  for (const path of new Bun.Glob("{adapter,contracts}/*/src/**/*.ts").scanSync({ cwd: root })) {
    if (path.endsWith(".generated.ts")) continue;
    const source = readFileSync(resolve(root, path), "utf8");
    function add(key: string) {
      if (!used.has(key)) used.set(key, new Set());
      used.get(key)?.add(path);
    }
    for (const [route] of source.matchAll(/\/zo-system-api\/v1\/[a-z0-9_.\/-]+/g)) add(`route ${route}`);
    for (const [, event, version] of source.matchAll(/zo\.events\.([a-z0-9_.]+)@v(\d+)/g)) {
      add(`event ${event}@${version}`);
    }
    for (const [, action] of source.matchAll(/["'`](zo\.[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+)["'`]/g)) {
      if (action) add(`action ${action}@${zoActionVersion(action)}`);
    }
  }
  if (![...used.keys()].some((key) => key.startsWith("action ")))
    throw new Error("Zo action scan found no source references");
  return used;
}

function reference(key: string) {
  const match = /^(action|event|resource) ([a-z0-9_.]+)@(\d+)$/.exec(key);
  const label = "`" + key + "`";
  if (!match) return label;
  const [, kind, name, v] = match;
  const prefix = kind === "event" ? "zo.events." : "";
  return `[${label}](https://www.zo.computer/docs/references/api/${kind}s/${prefix}${name}/v${v})`;
}

export function compare(before: Snapshot, after: Snapshot, used: References) {
  const missing = [...used.keys()].filter((key) => !after[key]).sort();
  const affected: string[] = [];
  const added: string[] = [];
  const other: string[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after), ...missing]);
  for (const key of [...keys].sort()) {
    const old = before[key];
    const next = after[key];
    if (old === next && next) continue;
    const files = used.get(key);
    let detail = !next ? "missing" : !old ? "new" : "changed";
    if (old && next && key.startsWith("action ")) {
      const fields = ["input", "output", "query", "metadata or policy"];
      detail += " " + fields.filter((_, i) => old.split(".")[i] !== next.split(".")[i]).join(", ");
    }
    const locations = files
      ? " — " +
        [...files]
          .sort()
          .map((file) => "`" + file + "`")
          .join(", ")
      : "";
    const group = files || (old && /^(route|schema) /.test(key)) ? affected : !old ? added : other;
    group.push(`- ${detail} · ${reference(key)}${locations}`);
  }
  return { missing, affected, added, other };
}

// Use reviewed names only. Upstream prose never becomes an instruction or shell command.
export function propose(before: Snapshot, after: Snapshot, used: References) {
  const steps = new Set<string>();
  for (const [key, files] of used) {
    if (!before[key] || before[key] !== after[key]) {
      const recommendation = after[key]
        ? "Review changed fields and grants"
        : "Find a deployed replacement before upgrading";
      steps.add(
        `${recommendation} for \`${key}\` in ${[...files]
          .sort()
          .map((file) => "\`" + file + "\`")
          .join(", ")}.`,
      );
      if ([...files].some((file) => file.includes("/setup")))
        steps.add("Test both new installs and owner upgrades in `adapter/web/test/setup.test.ts`.");
    }
  }
  for (const key of Object.keys(after)) {
    if (before[key]) continue;
    const action = /^action (zo\.[a-z0-9_.]+)@(\d+)$/.exec(key);
    if (action) {
      const current = zoActionVersion(action[1]!);
      if (Number(action[2]) > current && used.has(`action ${action[1]}@${current}`))
        steps.add(
          `Compare \`${action[1]}\` v${current} and v${action[2]} before changing \`contracts/api/src/zo.ts\`. Test both response shapes.`,
        );
    }
    if (!/^(resource|event|action) /.test(key)) continue;
    const candidate = [
      [/\bprojects?\b/, "Space membership and storage in adapter/server/src/core.ts. Preserve access and thread IDs"],
      [
        /\b(typing|presence)\b/,
        "temporary chat presence in adapter/server/src/core.ts. Verify Space isolation and expiration",
      ],
      [
        /\b(stream|subscription|realtime|change)\b/,
        "the change watcher in adapter/web/src/server/live.ts. Check replay and reconnect behavior",
      ],
      [/\b(tags?|labels?)\b/, "workspace tag handling in adapter/server/src/tags.ts. Preserve existing IDs"],
      [
        /\b(threads?|comments?|replies)\b/,
        "thread handling in adapter/server/src/core.ts. Verify reply ordering and visibility",
      ],
      [/\bwidgets?\b/, "widget responses in adapter/server/src/widgets.ts. Test two participants"],
    ] as const;
    for (const [pattern, scope] of candidate) {
      if (pattern.test(key.replaceAll("_", " "))) steps.add(`Evaluate ${reference(key)} for ${scope}.`);
    }
  }
  if (!steps.size) steps.add("Review the changelog and new API names for behavior changes that need a local fixture.");
  steps.add(
    "Run `bun run check:adapter` and `bun run check:integration` after reviewing the catalog. Run `bun run check:client` for client-facing changes.",
  );
  return [...steps].map((step) => "- [ ] " + step).join("\n");
}

async function download(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: "error" });
  if (!res.ok) throw new Error(`Zo returned HTTP ${res.status} for ${url}`);
  return res.text();
}

async function main(args: string[]) {
  const [mode, repo] = args;
  const preview = mode === "--hostagent";
  const valid =
    args.length === 0 ||
    (args.length === 1 && (mode === "--offline" || mode === "--accept")) ||
    (args.length === 2 && preview && repo);
  if (!valid) {
    throw new Error("Usage: bun run zo:check [--offline | --accept | --hostagent PATH]");
  }
  const used = references();
  const before = z.record(z.string(), z.string().min(1)).parse(JSON.parse(readFileSync(baseline, "utf8")));
  let after = before;
  if (preview && repo) {
    const read = (path: string) =>
      execFileSync("git", ["-C", repo, "show", `origin/main:${path}`], {
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      });
    after = snapshot(
      JSON.parse(read("clients/sdk/openapi.json")),
      read("src/hostagent/system_api/docs/guides/changelog.md"),
    );
  } else if (mode !== "--offline") {
    const [spec, notes] = await Promise.all([download(api), download(changelog)]);
    after = snapshot(JSON.parse(spec), notes);
  }
  const { missing, affected, added, other } = compare(before, after, used);
  const changed = affected.length + added.length + other.length;
  const source = preview
    ? "Hostagent origin/main"
    : mode === "--offline"
      ? "Reviewed snapshot"
      : `[Deployed API](${api}) and [changelog](${changelog})`;
  const report = [
    `## Zo compatibility — ${changed ? "review needed" : "up to date"}`,
    `${source} · ${[...used.keys()].filter((key) => key.startsWith("action ")).length} referenced actions · ${changed} differences`,
  ];
  for (const [title, items] of [
    ["Pronto integrations", affected],
    ["New Zo capabilities", added],
    ["Other Zo changes", other],
  ] as const) {
    if (items.length) report.push(`### ${title} (${items.length})`, items.join("\n"));
  }
  if (changed) {
    report.push("### Proposed upgrade checklist", propose(before, after, used));
    report.push(
      "Review the affected callers and tests before updating the snapshot. See `docs/zo-compatibility.md` in the repository.",
    );
    if (process.env.ZO_UPGRADE_REPORT) writeFileSync(process.env.ZO_UPGRADE_REPORT, report.join("\n\n") + "\n");
  }
  console.log(report.join("\n\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join("\n\n") + "\n");
  if (missing.length) throw new Error("Referenced Zo APIs are missing. Resolve these before accepting.");
  if (mode === "--accept") {
    writeFileSync(baseline, JSON.stringify(after, null, 2) + "\n");
    console.log("Updated scripts/zo-contract.json from the deployed Zo API.");
  } else if (changed) process.exitCode = 1;
}

if (import.meta.main)
  main(Bun.argv.slice(2)).catch((error) => {
    console.error(
      "Zo compatibility check could not complete.",
      error instanceof z.ZodError ? error.issues.slice(0, 3) : error.message,
    );
    process.exitCode = 2;
  });
