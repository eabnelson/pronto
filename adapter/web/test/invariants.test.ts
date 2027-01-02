import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { gifBudgetProblem, withoutMetadata } from "@zo-feed/media-metadata";
import { parseOpenGraph, sniffImageDimensions } from "../src/server/link-preview";
import { issuePushHandle, relayPushNotes } from "../src/server/push-relay";
import { SERVER_TEMPLATE } from "../src/server/server-template.generated";

const SRC_DIR = join(import.meta.dir, "../src");

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walkTs(full));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".generated.ts")) out.push(full);
  }
  return out.sort();
}

describe("gateway static invariants & budgets", () => {
  test("no un-allowlisted module-level Promise caches or raw innerHTML", () => {
    const allowedPromises = new Set([
      "server/agents.ts",
      "server/link-preview.ts",
      "server/session.ts",
      "server/workspace.ts",
    ]);
    const allowedHtml = new Set(["pages/agents.ts", "pages/canvas.ts", "pages/setup.ts"]);
    const badPromise: string[] = [];
    const badHtml: string[] = [];
    for (const full of walkTs(SRC_DIR)) {
      const rel = relative(SRC_DIR, full);
      const text = readFileSync(full, "utf8");
      for (const line of text.split("\n")) {
        if (
          /^(export\s+)?(let|const)\s+\w+.*Promise</.test(line) &&
          !/=>\s*new Promise/.test(line) &&
          !allowedPromises.has(rel)
        ) {
          badPromise.push(`${rel}: ${line.trim()}`);
        }
      }
      if (/dangerouslySetInnerHTML|\.innerHTML\s*=/.test(text) && !allowedHtml.has(rel)) {
        badHtml.push(rel);
      }
    }
    expect(badPromise).toEqual([]);
    expect(badHtml).toEqual([]);
  });

  test("embedded Zo Function template stays under bundle size ceiling", () => {
    const bytes = Buffer.byteLength(SERVER_TEMPLATE, "utf8");
    expect(bytes).toBeGreaterThan(50_000);
    expect(bytes).toBeLessThan(750_000);
  });
});

describe("media metadata, link previews, & stateless push relay", () => {
  test("strips GIF comments/trailing junk while keeping NETSCAPE loop and rejecting pixel bombs", async () => {
    // Minimal 2x2 GIF89a with NETSCAPE2.0 loop + comment block + trailing junk bytes.
    const gif = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
      0x02, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00, // 2x2, 2-color GCT
      0x00, 0x00, 0x00, 0xff, 0xff, 0xff, // GCT
      // NETSCAPE2.0 loop extension (loop forever)
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
      // Comment extension ("secret")
      0x21, 0xfe, 0x06, 0x73, 0x65, 0x63, 0x72, 0x65, 0x74, 0x00,
      // Image descriptor 2x2 + minimal LZW block
      0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00,
      0x02, 0x02, 0x4c, 0x01, 0x00,
      0x3b, // trailer
      0xde, 0xad, 0xbe, 0xef, // trailing junk
    ]);
    expect(gifBudgetProblem(gif)).toBeNull();
    const cleaned = await withoutMetadata(gif);
    expect(cleaned?.format).toBe("gif");
    expect(Buffer.from(cleaned!.bytes).includes(Buffer.from("NETSCAPE2.0"))).toBe(true);
    expect(Buffer.from(cleaned!.bytes).includes(Buffer.from("secret"))).toBe(false);
    expect(cleaned!.bytes[cleaned!.bytes.length - 1]).toBe(0x3b);

    // Oversized width (> 1280) is rejected immediately.
    const wideGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x05, 0x02, 0x00, 0x00, 0x00, 0x00, 0x3b]);
    expect(gifBudgetProblem(wideGif)).toBe("gif_too_wide");

    // 1280x1280 logical screen with 40 1x1 delta frames exceeds 50M composited pixels.
    const frame = [0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x00];
    const deltaBomb = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00, 0x05, 0x00, 0x05, 0x00, 0x00, 0x00,
      ...Array.from({ length: 40 }, () => frame).flat(),
      0x3b,
    ]);
    expect(gifBudgetProblem(deltaBomb)).toBe("gif_too_long");
  });

  test("sniffs image dimensions and strips hidden Unicode controls from OG metadata", () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 0);
    new DataView(png.buffer).setUint32(16, 1200, false);
    new DataView(png.buffer).setUint32(20, 630, false);
    expect(sniffImageDimensions(png)).toEqual({ width: 1200, height: 630 });

    const html = `<html><head><meta property="og:title" content="Launch \u202EPlan\u202C \u{E0041}"/></head></html>`;
    const parsed = parseOpenGraph(html, "https://example.test/post");
    expect(parsed.title).toBe("Launch Plan");
  });

  test("stateless push relay guards against misconfiguration and marks tampered/410 handles gone", async () => {
    const prevSecret = process.env.ZO_FEED_SESSION_SECRET;
    const prevKey = process.env.APNS_KEY;
    const prevKeyId = process.env.APNS_KEY_ID;
    const prevTeamId = process.env.APNS_TEAM_ID;
    process.env.ZO_FEED_SESSION_SECRET = "test-secret-for-push-relay-invariants-0123456789";
    delete process.env.APNS_KEY;
    delete process.env.APNS_KEY_ID;
    delete process.env.APNS_TEAM_ID;
    try {
      const bad = await issuePushHandle({ token: "not-hex", env: "sandbox", app: "ooo.pronto.app" });
      expect(bad.ok).toBe(false);

      const issued = await issuePushHandle({
        token: "a".repeat(64),
        env: "sandbox",
        app: "ooo.pronto.app",
      });
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;

      // Without APNs keys or session secret, relay must NEVER report handles as `gone`.
      const unconfigured = await relayPushNotes(
        [
          { handle: issued.handle, sealed: "A".repeat(48) },
          { handle: "tampered-handle-value-00000000", sealed: "B".repeat(48) },
        ],
        "alert",
      );
      expect(unconfigured.gone).toEqual([]);
      expect(unconfigured.failed.every((f) => f.reason === "relay-unconfigured")).toBe(true);

      // With APNs configured, tampered handles and APNs 410 responses are marked `gone`.
      const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      process.env.APNS_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      process.env.APNS_KEY_ID = "TESTKEY123";
      process.env.APNS_TEAM_ID = "TESTTEAM99";
      const outcome = await relayPushNotes(
        [
          { handle: issued.handle, sealed: "A".repeat(48) },
          { handle: "tampered-handle-value-00000000", sealed: "B".repeat(48) },
        ],
        "alert",
        (async () =>
          new Response(JSON.stringify({ reason: "Unregistered" }), { status: 410 })) as unknown as typeof fetch,
      );
      expect(outcome.gone.sort()).toEqual([issued.handle, "tampered-handle-value-00000000"].sort());
    } finally {
      if (prevSecret === undefined) delete process.env.ZO_FEED_SESSION_SECRET;
      else process.env.ZO_FEED_SESSION_SECRET = prevSecret;
      if (prevKey === undefined) delete process.env.APNS_KEY;
      else process.env.APNS_KEY = prevKey;
      if (prevKeyId === undefined) delete process.env.APNS_KEY_ID;
      else process.env.APNS_KEY_ID = prevKeyId;
      if (prevTeamId === undefined) delete process.env.APNS_TEAM_ID;
      else process.env.APNS_TEAM_ID = prevTeamId;
    }
  });
});
