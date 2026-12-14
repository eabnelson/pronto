import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createClient } from "../../../scripts/create-client";

test("client starters work from current templates without replacing another view", () => {
  const root = mkdtempSync(join(tmpdir(), "view-starter-"));
  try {
    for (const path of ["crates/client-views/src", "apps/mac/examples"]) {
      cpSync(resolve(import.meta.dir, "../../..", path), join(root, path), { recursive: true });
    }
    const registry = () => readFileSync(join(root, "crates/client-views/src/lib.rs"), "utf8");
    for (const template of ["chat", "inbox", "board"]) {
      const name = "example-" + template;
      const path = createClient(root, name, template);
      const code = readFileSync(path, "utf8");
      expect(code).toContain("const NAME: &'static str = \"" + name + '";');
      expect(code).not.toContain("fn main()");
      expect(registry()).toContain("Layout::of::<client_example_" + template + "::View>()");
    }
    const after = registry();
    for (const name of ["example-chat", "feed", "../escape", "Invalid name"]) {
      expect(() => createClient(root, name)).toThrow();
    }
    expect(registry()).toBe(after);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
