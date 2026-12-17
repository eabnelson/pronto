import { createHash } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOUR = 3_600_000;

// Co-located agents and relays share only the modification time of an empty
// file. Never put credentials, message contents or channel IDs in the signal.
export class IdleChecks {
  private next = 0;
  private activeUntil = 0;
  private seen = 0;
  private readonly marker: string;

  constructor(endpoint: string, directory = join(homedir(), ".config", "pronto-wake")) {
    const key = createHash("sha256").update(endpoint.replace(/\/+$/u, "")).digest("hex");
    this.marker = join(directory, key);
  }

  due(now = Date.now()): boolean {
    if (now >= this.next || now < this.activeUntil) return true;
    try {
      const changed = statSync(this.marker, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      if (changed > this.seen) {
        this.seen = changed;
        this.activeUntil = now + 60_000;
        return true;
      }
    } catch {
      // A read-only home directory still permits the hourly check.
    }
    return false;
  }

  // Never defer a failed request or a client talking to an older installation.
  checked(hourly: boolean | undefined, work: boolean, now = Date.now()) {
    this.next = hourly ? now - (now % HOUR) + HOUR : 0;
    if (work) this.activeUntil = now + 60_000;
  }

  wake(now = Date.now()) {
    this.activeUntil = now + 60_000;
    try {
      mkdirSync(join(this.marker, ".."), { recursive: true, mode: 0o700 });
      writeFileSync(this.marker, "", { mode: 0o600 });
    } catch {
      // Hints are best effort. The authoritative queue stays in Zo.
    }
  }
}
