/**
 * Writes adapter/web/.env.local with a random session secret if it has none.
 * The secret encrypts the sign-in cookie; it never leaves this computer.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("../.env.local", import.meta.url));
const current = existsSync(path) ? readFileSync(path, "utf8") : "";
if (/^ZO_FEED_SESSION_SECRET=.{32,}/m.test(current)) console.log(".env.local already has a session secret.");
else {
  writeFileSync(
    path,
    `${current}${current && !current.endsWith("\n") ? "\n" : ""}ZO_FEED_SESSION_SECRET=${randomBytes(32).toString("base64url")}\n`,
    {
      mode: 0o600,
    },
  );
  console.log("Wrote a session secret to adapter/web/.env.local.");
}
