import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IdleChecks } from "../../idle";

test("quiet clients align checks and keep polling on legacy servers or after work", () => {
  const checks = new IdleChecks("https://example.test", "/nonexistent/idle-test");
  expect(checks.due(100)).toBe(true);
  checks.checked(undefined, false, 100);
  expect(checks.due(200)).toBe(true);
  checks.checked(true, false, 200);
  expect(checks.due(3_599_999)).toBe(false);
  expect(checks.due(3_600_000)).toBe(true);
  checks.checked(true, true, 3_600_000);
  expect(checks.due(3_630_000)).toBe(true);
  checks.checked(true, false, 3_630_000);
  expect(checks.due(3_660_001)).toBe(false);
});

test("a local trigger wakes only peers of the same server, then goes quiet", () => {
  const dir = mkdtempSync(join(tmpdir(), "idle-test-"));
  try {
    const agent = new IdleChecks("https://a.test", dir);
    const other = new IdleChecks("https://b.test", dir);
    for (const runner of [agent, other]) runner.checked(true, false, 100);
    new IdleChecks("https://a.test/", dir).wake(200);
    expect(agent.due(300)).toBe(true);
    expect(other.due(300)).toBe(false);
    expect(agent.due(61_000)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
