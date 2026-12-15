import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createClient } from "../../../scripts/create-client";

test("remixes copy the shipping view and leave the registry and other clients alone", () => {
  const root = mkdtempSync(join(tmpdir(), "view-starter-"));
  try {
    for (const path of ["clients/views/src", "clients/pronto/src", "clients/pronto/mac/examples"]) {
      cpSync(resolve(import.meta.dir, "../../..", path), join(root, path), { recursive: true });
    }
    const registry = () => readFileSync(join(root, "clients/views/src/lib.rs"), "utf8");
    const before = registry();
    const original = readFileSync(join(root, "clients/pronto/src/view.rs"), "utf8");
    for (const template of ["pronto", "chat", "inbox", "board"]) {
      const name = "example-" + template;
      const path = createClient(root, name, template);
      expect(path).toBe(join(root, "clients", name, "view.rs"));
      const code = readFileSync(path, "utf8");
      const guide = readFileSync(join(root, "clients", name, "README.md"), "utf8");
      expect(guide).toContain("bun run preview:client " + name);
      expect(guide).toContain("ZO_FEED_STANDALONE=" + name);
      expect(code).toContain("const NAME: &'static str = \"" + name + '";');
      expect(code).not.toContain("fn main()");
      if (template === "pronto") expect(code).toBe(original.replace('"Feed"', '"example-pronto"'));
    }
    for (const name of ["example-pronto", "example-chat", "feed", "views", "pronto", "../escape", "Invalid name"]) {
      expect(() => createClient(root, name)).toThrow();
    }
    expect(registry()).toBe(before);
    expect(readFileSync(join(root, "clients/pronto/src/view.rs"), "utf8")).toBe(original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
