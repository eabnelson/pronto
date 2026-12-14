import { existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

const templates = ["chat", "board", "inbox"];

export function createClient(root: string, name: string, template = "chat") {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || name.length > 32 || !templates.includes(template)) {
    throw new Error("Use bun run create-client my-chat [chat|board|inbox] with a lowercase, hyphenated name.");
  }
  const dir = resolve(root, "clients/views/src");
  const module = "client_" + name.replaceAll("-", "_");
  const client = resolve(root, "clients", name);
  const file = resolve(client, "view.rs");
  const registry = resolve(dir, "lib.rs");
  const original = readFileSync(registry, "utf8");
  const marker = "pub const VIEWS: &[feed_ui::Layout] = &[";
  const end = original.indexOf("\n];", original.indexOf(marker));
  if (!original.includes(marker) || end < 0) throw new Error("Cannot locate the view registry.");
  if (existsSync(client) || original.includes(module + ";") || ["feed", "chat", "board", "pronto"].includes(name))
    throw new Error("That view already exists. Choose a unique name.");
  const path =
    template === "inbox" ? resolve(root, "clients/pronto/mac/examples/inbox.rs") : resolve(dir, template + ".rs");
  const base = template[0]!.toUpperCase() + template.slice(1);
  const source = readFileSync(path, "utf8")
    .split("\nfn main()")[0]!
    .replace(/^\/\/!.*\n/, "")
    .replace("struct Inbox;", "pub struct Inbox;")
    .replace("ClientView, Config,", "ClientView,")
    .replaceAll(new RegExp("\\b" + base + "\\b", "g"), "View")
    .replace('= "View";', '= "' + name + '";');
  if (!source.includes("pub struct View;") || !source.includes('= "' + name + '";'))
    throw new Error("Template has changed.");
  const next = (
    original.slice(0, end) +
    "\n    feed_ui::Layout::of::<" +
    module +
    "::View>()," +
    original.slice(end)
  ).replace(marker, `#[path = "../../${name}/view.rs"]\npub mod ${module};\n${marker}`);
  mkdirSync(client);
  let created = false;
  try {
    writeFileSync(file, source, { flag: "wx" });
    created = true;
    if (readFileSync(registry, "utf8") !== original) throw new Error("Registry changed during generation.");
    writeFileSync(registry, next);
  } catch (error) {
    if (created) unlinkSync(file);
    rmdirSync(client);
    throw error;
  }
  return file;
}

if (import.meta.main) {
  const [name, template, extra] = process.argv.slice(2);
  if (!name || extra) throw new Error("Use bun run create-client my-chat [chat|board|inbox]");
  console.log("Created", createClient(resolve(import.meta.dir, ".."), name, template));
  console.log(`ZO_FEED_SAMPLE=1 ZO_FEED_STANDALONE=${name} cargo run -p zo-feed-mac`);
  console.log("See docs/rust-clients.md for dedicated web and iOS builds.");
}
