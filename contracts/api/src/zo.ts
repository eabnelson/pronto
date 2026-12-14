/** The Zo Cloud wire format shared by the web host, installed Function and local agent.
 * Keep credentials in their respective transports. This module only constructs requests.
 */
export const ZO_INVOKE_PATH = "/zo-system-api/v1/invoke";
export const ZO_SESSION_PATH = "/zo-system-api/v1/session";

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
