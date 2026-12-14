import { expect, test } from "bun:test";
import { zoActionVersion, zoInvocation } from "@zo-feed/contracts/zo";
import { compare, snapshot, propose } from "../scripts/zo-compat";

const notes = "# Changelog\n\n## 2026-01-01\nInitial release.";
const used = new Map([["action zo.agent.send@1", new Set(["adapter/server/src/agents.ts"])]]);

test("Zo requests pin the reviewed action version and preserve optional queries", () => {
  const action = "zo.agent.send";
  const input = { text: "Hello" };
  expect(zoInvocation(action, input)).toEqual({ action, input, options: { version: 1 } });
  const query = { limit: 2 };
  expect(zoInvocation(action, input, query).options).toEqual({ version: zoActionVersion(action), query });
});

function example() {
  return {
    "x-zo-actions": [
      { name: "zo.agent.send", version: 1, input_schema: { type: "object", required: ["text"] }, output_schema: {} },
    ],
    "x-zo-default-versions": { "zo.agent.send": 1 },
    "x-zo-queries": {},
    "x-zo-resource-types": [{ type: "agent", version: 1, properties_schema: {} }],
    "x-zo-events": [{ name: "agent.turn_ended", version: 1, payload_schema: {} }],
    paths: { "/zo-system-api/v1/invoke": {} },
    components: { schemas: { SessionView: {} }, securitySchemes: {} },
  };
}

test("same-version changes identify the affected contract parts and callers", () => {
  const spec = example();
  const before = snapshot(spec, notes);
  spec["x-zo-actions"][0]!.input_schema = { required: ["text"], type: "object" };
  expect(snapshot(spec, "---\ntitle: Changelog\n---\n" + notes + "\n")).toEqual(before);
  spec["x-zo-actions"][0]!.input_schema.required.push("session_id");
  spec["x-zo-queries"] = { "zo.agent.send@1": { limit: 10 } };
  const result = compare(before, snapshot(spec, notes), used);
  expect(result.affected).toHaveLength(1);
  expect(result.affected[0]).toContain("input, query");
  expect(result.affected[0]).toContain("adapter/server/src/agents.ts");
});

test("new events and platform notes are surfaced separately from missing dependencies", () => {
  const spec = example();
  const before = snapshot(spec, notes);
  spec["x-zo-events"].push({ name: "task.commented", version: 1, payload_schema: {} });
  const after = snapshot(spec, notes + "\nUpdated behavior.");
  delete after["action zo.agent.send@1"];
  const result = compare(before, after, used);
  expect(result.missing).toEqual(["action zo.agent.send@1"]);
  expect(result.added[0]).toContain("task.commented");
  expect(result.other[0]).toContain("platform changelog");
  expect(compare(after, after, used).missing).toEqual(result.missing);
});

test("release proposals identify replacement candidates and keep active version pins", () => {
  const before = snapshot(example(), notes);
  const after = { ...before, "resource project@1": "new", "action zo.agent.send@2": "new" };
  const report = propose(before, after, used);
  expect(report).toContain("Space membership");
  expect(report).toContain("v1 and v2");
  expect(zoActionVersion("zo.agent.send")).toBe(1);
});

test("a broken upstream export cannot pass as a clean check", () => {
  expect(() => snapshot({ ...example(), "x-zo-actions": [] }, notes)).toThrow();
  expect(() => snapshot(example(), "<html>Not found</html>")).toThrow();
});
