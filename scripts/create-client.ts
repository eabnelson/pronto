import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const validName = (name: string) => name.length <= 32 && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name);
const templates = ["pronto", "chat", "board", "inbox"];
const usage = "Use bun run remix my-feed or bun run create-client my-client [pronto|chat|board|inbox].";

function starter(root: string, template: string) {
  if (template === "pronto") return readFileSync(resolve(root, "clients/pronto/src/view.rs"), "utf8");
  const path = template === "inbox" ? "clients/pronto/mac/examples/inbox.rs" : `clients/views/src/${template}.rs`;
  const base = template[0]!.toUpperCase() + template.slice(1);
  return readFileSync(resolve(root, path), "utf8")
    .split("\nfn main()")[0]!
    .replace(/^\/\/!.*\n/, "")
    .replace("struct Inbox;", "pub struct Inbox;")
    .replace("ClientView, Config,", "ClientView,")
    .replaceAll(new RegExp("\\b" + base + "\\b", "g"), "View");
}

export function createClient(root: string, name: string, template = "chat") {
  if (!validName(name) || !templates.includes(template)) {
    throw new Error(usage + " Choose a lowercase, hyphenated name.");
  }
  const client = resolve(root, "clients", name);
  const file = resolve(client, "view.rs");
  if (existsSync(client) || ["feed", "chat", "board", "pronto"].includes(name))
    throw new Error("That view already exists. Choose a unique name.");
  const source = starter(root, template).replace(
    /const NAME: &'static str = "[^"]+";/,
    `const NAME: &'static str = "${name}";`,
  );
  if (!source.includes("pub struct View;") || !source.includes('= "' + name + '";'))
    throw new Error("Template has changed.");
  const guide = [
    "# " + name,
    "",
    "Run these commands from the repository root. Edit [view.rs](view.rs) to change the home screen.",
    "",
    "## Try the sample Cloud on macOS",
    "",
    "~~~sh",
    "bun run preview:client " + name,
    "~~~",
    "",
    "The preview uses fictional data. Quit and rerun it to see your edits.",
    "",
    "## Connect to a Zo Cloud",
    "",
    "This command uses Pronto’s gateway. Sign in with Zo and choose an existing Cloud. Posts and edits are live.",
    "",
    "~~~sh",
    "env -u ZO_FEED_SAMPLE ZO_FEED_URL=https://pronto.ooo ZO_FEED_STANDALONE=" +
      name +
      " cargo run --locked -p zo-feed-mac",
    "~~~",
    "",
    "An owner installs the adapter once. Your existing Space permissions apply.",
    "See the [client guide](../../docs/rust-clients.md) for web, iOS, independent hosting and updates.",
    "",
  ].join("\n");
  mkdirSync(client);
  try {
    writeFileSync(file, source, { flag: "wx" });
    try {
      writeFileSync(resolve(client, "README.md"), guide, { flag: "wx" });
    } catch (error) {
      unlinkSync(file);
      throw error;
    }
  } catch (error) {
    rmdirSync(client);
    throw error;
  }
  return file;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const root = resolve(import.meta.dir, "..");
  if (args[0] === "--preview") {
    const [, name, ...options] = args;
    if (!name || !validName(name) || !existsSync(resolve(root, "clients", name, "view.rs"))) {
      throw new Error("Choose a generated client. Try bun run remix my-feed and then bun run preview:client my-feed.");
    }
    const child = Bun.spawn(["cargo", "run", "--locked", "-p", "zo-feed-mac", "--", ...options], {
      cwd: root,
      env: { ...process.env, ZO_FEED_SAMPLE: "1", ZO_FEED_STANDALONE: name },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    process.exit(await child.exited);
  }
  const remix = args[0] === "--remix";
  if (remix) args.shift();
  const [name, template] = args;
  if (!name || args.length > (remix ? 1 : 2)) throw new Error(usage);
  const from = remix ? "pronto" : template;
  console.log("Created", createClient(root, name, from));
  if (from === "pronto") console.log("Try changing “What’s new?” in your copy. Pronto keeps its own view.");
  console.log(`\nPreview on macOS with sample data\nbun run preview:client ${name}`);
  console.log("See the README next to your view for Zo Cloud sign-in, web and iOS builds.");
}
