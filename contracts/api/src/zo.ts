/** The Zo Cloud wire format shared by the web host, installed Function and local agent.
 * Keep credentials in their respective transports. This module only constructs requests.
 */
export const ZO_INVOKE_PATH = "/zo-system-api/v1/invoke";
export const ZO_SESSION_PATH = "/zo-system-api/v1/session";

export const ZO_TEXT_BLOCK_LIMIT = 100_000;

/** One queued message, even when the text needs several content blocks. */
export function zoAgentContent(text: string) {
  const blocks: { type: "text"; text: string }[] = [];
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + ZO_TEXT_BLOCK_LIMIT, text.length);
    // A UTF-16 surrogate pair must travel in the same block.
    if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end]!)) end--;
    blocks.push({ type: "text", text: text.slice(start, end) });
    start = end;
  }
  if (blocks.length > 64 || new TextEncoder().encode(JSON.stringify(blocks)).length > 1_042_432) {
    throw Object.assign(new Error("Message too large for Zo. Send a shorter summary."), { code: "payload_too_large" });
  }
  return blocks;
}

// Pin individual actions here when migrating to newer versions. A new default in
// Zo must never silently change the requests sent by an existing client.
const versions: Readonly<Record<string, number>> = {};

export function zoActionVersion(action: string): number {
  return Object.hasOwn(versions, action) ? versions[action]! : 1;
}

export function zoInvocation(action: string, input: unknown, query?: unknown) {
  return {
    action,
    input,
    options: { version: zoActionVersion(action), ...(query === undefined ? {} : { query }) },
  };
}
