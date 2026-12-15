import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import {
  agentReplySchema,
  cloudActionSchemas,
  historyLimit,
  nativeWidgetDefinitionSchema,
  workspaceProtocol,
} from "@zo-feed/contracts/feed";
import { agentGuide } from "../src/server/agent-guide";
import { MCP_TOOLS } from "../../server/src/mcp";
import { DOCS, renderDocHtml } from "../src/pages/docs";
import { developerPages } from "../src/pages/developers";
import { references } from "./zo-compat";

const root = join(import.meta.dir, "../../..");
const repo = "https://github.com/eabnelson/pronto";
const read = (file: string) => readFileSync(join(root, file), "utf8");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16);
const schema = (s: z.ZodType) => z.toJSONSchema(s, { io: "input", unrepresentable: "any" });
type Files = Record<string, string>;
const diagram = "docs/assets/zo-cloud.svg";
const diagramUrl = "/zo-cloud.svg";

function chapter(file: string, revision: string) {
  return read(file)
    .replace(/<p align="center">[\s\S]*?<\/p>/g, "")
    .replace(/\]\((?![a-z]+:|#|\/)([^)\s#]+)(#[^)]*)?\)/gi, (_, href: string, anchor = "") => {
      const target = posix.normalize(posix.join(posix.dirname(file), href)).replace(/\/$/, "");
      if (target.startsWith("../") || !existsSync(join(root, target)))
        throw Error(file + " links to missing " + target);
      if (target === diagram) return "](" + diagramUrl + ")";
      const page = developerPages.find((p) => p.file === target);
      return (
        "](" +
        (page
          ? page.href
          : repo +
            "/" +
            (statSync(join(root, target)).isDirectory() ? "tree" : "blob") +
            "/" +
            revision +
            "/" +
            target) +
        anchor +
        ")"
      );
    });
}

function rustReference(revision: string) {
  const sources = {
    "Headless client": "framework/feed-core/src/client.rs",
    "Cloud state": "framework/feed-core/src/lib.rs",
    "Feed requests": "framework/feed-client/src/lib.rs",
    "Zo transport": "framework/zo-client/src/lib.rs",
    "Live updates": "framework/zo-sync/src/lib.rs",
  };
  const lines = [
    "# Rust API",
    "Public function signatures from the shared client crates. Follow a source link to see the types and implementation. See the [quickstart](/quickstart) for complete examples.",
  ];
  for (const [title, file] of Object.entries(sources)) {
    const src = read(file);
    lines.push("## " + title, "[Source](" + repo + "/blob/" + revision + "/" + file + ")");
    for (const match of src.matchAll(/^ *pub (?:async )?fn \w+[^{;]*\{/gm)) {
      const line = src.slice(0, match.index).split("\n").length;
      const signature = match[0].slice(0, -1).trim().replace(/\s+/g, " ");
      lines.push(
        "~~~rust\n" +
          signature +
          "\n~~~\n[Line " +
          line +
          "](" +
          repo +
          "/blob/" +
          revision +
          "/" +
          file +
          "#L" +
          line +
          ")",
      );
    }
  }
  return lines.join("\n\n") + "\n";
}

function changeLog() {
  const lines = [
    "# Changelog",
    "Recent changes on the main branch, grouped by the paths each commit touched. Follow the commit for the diff. [Published Mac releases](" +
      repo +
      "/releases) and [client updates](https://pronto.ooo/docs/apps) have their own release schedules.",
    "## Repository history",
    "| Date | Commit | Areas changed |\n| --- | --- | --- |",
  ];
  for (const row of git("log", "--first-parent", "-24", "--format=@@%H %cs", "--name-only")
    .split("@@")
    .filter(Boolean)) {
    const [meta, ...paths] = row.trim().split("\n");
    const [sha, date] = meta!.split(" ");
    const areas = new Set(
      paths
        .filter(Boolean)
        .map((p) =>
          p.endsWith(".md")
            ? "Guides"
            : p === "scripts/zo-contract.json"
              ? "Zo API"
              : p.startsWith("clients/")
                ? "Client"
                : p.startsWith("adapter/")
                  ? "Adapter"
                  : p.startsWith("framework/")
                    ? "Framework"
                    : p.startsWith("contracts/")
                      ? "Contracts"
                      : "Build & maintenance",
        ),
    );
    lines.push(
      "| " + date + " | [" + sha!.slice(0, 8) + "](" + repo + "/commit/" + sha + ") | " + [...areas].join(", ") + " |",
    );
  }
  return lines.join("\n");
}

function discovery(
  files: Files,
  origin: string,
  title: string,
  revision: string,
  pages: [string, string][],
  capabilities: object,
) {
  const urls = pages.map(([title, path]) => "- [" + title + "](" + origin + path + ")");
  files["/llms.txt"] =
    [
      "# " + title,
      "> Source revision " + revision,
      "## Guides",
      urls.join("\n"),
      "## Machine-readable files",
      "- [Capabilities](" + origin + "/capabilities.json)\n- [Complete guide](" + origin + "/llms-full.txt)",
    ].join("\n\n") + "\n";
  files["/llms-full.txt"] = pages
    .map(([, path]) => files[path]!.replace(/\]\(\/(?!\/)/g, "](" + origin + "/"))
    .join("\n\n---\n\n");
  files["/capabilities.json"] =
    JSON.stringify(
      {
        format: 1,
        site: origin,
        revision,
        version: digest(capabilities),
        pages: pages.map(([, path]) => origin + path),
        ...capabilities,
      },
      null,
      2,
    ) + "\n";
}

function checkLinks(files: Files) {
  for (const [path, html] of Object.entries(files)) {
    if (!html.startsWith("<!doctype html>")) continue;
    for (const [, href] of html.matchAll(/<a [^>]*href="([/#][^"]*)"/g)) {
      const [url, anchor] = href!.split("#");
      if (["/demo", "/download", "/"].includes(url!) && path.startsWith("/docs")) continue;
      const target = files[url || path];
      if (!target || (anchor && !target.includes('id="' + anchor + '"')))
        throw Error(path + " has broken link " + href);
    }
  }
}

export async function generateDocs() {
  const generated = join(root, "adapter/web/src/server/docs-content.generated.ts");
  // The Vercel CLI uploads the locally built fallback without the native source trees.
  if (!existsSync(join(root, "framework/feed-core/src/lib.rs")) && existsSync(generated)) return;
  const revision = git("rev-parse", "HEAD");
  const widgets = schema(nativeWidgetDefinitionSchema);
  const types = widgets.oneOf!.map(
    (item) => (item as { properties: { type: { const: string } } }).properties.type.const,
  );
  const tools = MCP_TOOLS.map((tool) => "| `" + tool.name + "` | " + tool.description.replaceAll("|", "\\|") + " |");
  const client: Files = {};
  const pages: [string, string][] = [];
  const clientSite = {
    origin: "https://pronto.ooo",
    title: "Pronto Docs",
    brand: "Pronto Docs",
    pages: Object.values(DOCS),
  };
  for (const doc of clientSite.pages) {
    const source = read("adapter/web/content/docs/" + doc.file).replace(
      "<!-- generated:tools -->",
      ["| Tool | What it does |", "| --- | --- |", ...tools].join("\n"),
    );
    client[doc.raw] = source;
    client[doc.href] = await renderDocHtml(clientSite, doc, source, revision);
    pages.push([doc.label, doc.raw]);
  }
  client["/docs/workspace.md"] =
    agentGuide("https://pronto.ooo") + "\nClient reference version " + digest(client["/docs/agents.md"]) + "\n";
  pages.push(["Zo Cloud agent guidance", "/docs/workspace.md"]);
  client["/agent-setup.md"] = read("adapter/web/content/docs/agent-setup.md");
  pages.push(["Connect an agent", "/agent-setup.md"]);
  const examples = [client["/docs/agents.md"], client["/agent-setup.md"]].join("\n").match(/FEED: \{[^\n`]+\}/g) ?? [];
  if (!examples.length) throw Error("Missing interactive reply examples");
  for (const example of examples) agentReplySchema.parse(JSON.parse(example.slice(5)));
  for (const tool of MCP_TOOLS)
    if (!client["/docs/agents.md"]!.includes("`" + tool.name + "`")) throw Error("Missing " + tool.name);
  discovery(client, clientSite.origin, "Pronto client", revision, pages, {
    widgets: types,
    tools: MCP_TOOLS,
    reply: schema(agentReplySchema),
  });
  // The contracts package also contains legacy schemas. Only advertise dispatched operations.
  const dispatch = read("adapter/server/src/core.ts").split("async function handle(caller")[1]?.split("default:")[0];
  const operations = [...(dispatch ?? "").matchAll(/case "([^"]+)":/g)].map((match) => match[1]!).sort();
  if (!operations.includes("cloud.post.create") || !operations.includes("guide"))
    throw Error("Cannot find workspace dispatch");
  const actions = Object.fromEntries(
    Object.entries(cloudActionSchemas)
      .filter(([name]) => operations.includes(name))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, def]) => {
        const json = schema(def);
        // The gateway supplies the workspace ID from the outer envelope.
        if (json.properties) delete json.properties.studioId;
        if (json.required) json.required = json.required.filter((key) => key !== "studioId");
        return [name, json] as const;
      }),
  );
  const pins = [...references().keys()]
    .filter((k) => k.startsWith("action "))
    .map((k) => k.slice(7))
    .sort();
  const fields = Object.entries(actions).map(([name, def]) => {
    const required = new Set(def.required ?? []);
    return (
      "| `" +
      name +
      "` | " +
      Object.keys(def.properties ?? {})
        .map((k) => "`" + k + "`" + (required.has(k) ? "" : "?"))
        .join(", ") +
      " |"
    );
  });
  const reference =
    [
      "# Actions and schemas",
      "Client protocol **v" +
        workspaceProtocol.version +
        "** · " +
        fields.length +
        " action schemas · " +
        pins.length +
        " Zo API pins",
      "Use [capabilities.json](/capabilities.json) for input schemas and feature negotiation. This describes the repository at this revision. Check the installed Function’s guide and the caller’s permissions before invoking a feature.",
      "## Request format",
      "Send an authenticated POST to `/api/studio/actions` with `Content-Type: application/json` and `x-studio-four-content: 1`. Use the client library for sign-in and token renewal.",
      '~~~json\n{"studioId":"<Zo Cloud id>","actionId":"studio.state.read","input":{}}\n~~~',
      "Read `value.data` on success, preserve local state on `unchanged` and handle refusals when `ok` is false. Feed operations use `studio.*` at the gateway and `cloud.*` in the Zo Function. Upload actions retain their `artifact.*` names.",
      "## Features",
      workspaceProtocol.features.map((f) => "`" + f + "`").join(" · "),
      "## Widget types",
      types.join(" · "),
      "## Cloud inputs",
      "A question mark indicates an optional field. JSON Schema describes the input structure. The adapter applies additional validation and access checks.",
      ["| Action | Input fields |", "| --- | --- |", ...fields].join("\n"),
      "## Other server operations",
      "These handlers validate inputs directly or use a different schema. Invoke the installed Function with the `guide` action to check availability and examples for your role.",
      operations
        .filter((name) => !Object.hasOwn(actions, name))
        .map((name) => "- `" + name + "`")
        .join("\n"),
      "## Zo versions",
      pins.map((p) => "- `" + p + "`").join("\n"),
    ].join("\n\n") + "\n";
  for (const feature of workspaceProtocol.features) {
    if (!read("docs/workspace-protocol.md").includes("`" + feature + "`"))
      throw Error("Explain the new protocol feature in docs/workspace-protocol.md: " + feature);
  }
  const developer: Files = {};
  const guides: [string, string][] = [];
  const developerSite = {
    origin: "https://zo.pronto.ooo",
    title: "Building clients on Zo",
    brand: "Zo Client Docs",
    pages: developerPages,
    protocol: workspaceProtocol.version,
    repository: repo,
  };
  developer[diagramUrl] = read(diagram);
  for (const doc of developerSite.pages) {
    const { key, file } = doc;
    const source =
      key === "reference"
        ? reference
        : key === "rust"
          ? rustReference(revision)
          : key === "changelog"
            ? changeLog()
            : chapter(file, revision);
    developer[doc.raw] = source;
    developer[doc.href] = await renderDocHtml(developerSite, doc, source, revision);
    guides.push([doc.label, doc.raw]);
  }
  discovery(developer, developerSite.origin, developerSite.title, revision, guides, {
    protocol: workspaceProtocol,
    historyLimit,
    operations,
    actions,
    widgets,
    zoActions: pins,
    zoSnapshot: digest(JSON.parse(read("scripts/zo-contract.json"))),
  });
  const bundles: Record<string, string> = {};
  for (const [name, files] of Object.entries({ client, developer })) {
    checkLinks(files);
    const json = JSON.stringify({ revision, timestamp: Number(git("show", "-s", "--format=%ct", revision)), files });
    bundles[name] = gzipSync(json).toString("base64");
    if (process.env.DOCS_OUT) {
      mkdirSync(process.env.DOCS_OUT, { recursive: true });
      writeFileSync(join(process.env.DOCS_OUT, name + ".json"), json);
    }
  }
  writeFileSync(
    generated,
    "// Generated by scripts/generate-docs.ts\nexport const bundles = " + JSON.stringify(bundles) + ";\n",
  );
}
