import type { ZoAgentChoice, ZoSetupOptions, ZoSetupView } from "../../shared/zo-setup";

/**
 * The web app's Zo setup seam (pronto-zo-reset ticket 06): `POST
 * /api/studio/zo-setup` through the Studio client's transport, which the demo
 * answers from its fixtures (AGENTS.md, demo parity).
 */
export interface ZoSetupApi {
  start(replaces?: string): Promise<ZoSetupView>;
  read(setupId: string): Promise<ZoSetupView>;
  options(setupId: string, workspaceId?: string): Promise<ZoSetupOptions>;
  choose(
    setupId: string,
    input: { workspaceId: string; agent: ZoAgentChoice; profile: { name: string; photo?: string } },
  ): Promise<ZoSetupView>;
  repair(setupId: string, fromSetupId?: string): Promise<ZoSetupView>;
  remove(setupId: string): Promise<ZoSetupView>;
  cancel(setupId: string): Promise<ZoSetupView | null>;
  installation(agentId: string): Promise<ZoSetupView | null>;
}

/** A refusal from Zo setup, with its plain message; an agent already connected names its installation. */
export class ZoSetupRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly connected?: { installationId: string; agentId: string; contactId: string | null; name: string },
  ) {
    super(message);
  }
}

export function zoSetupApi(request: typeof fetch, studioId: string): ZoSetupApi {
  async function call<T>(op: string, input: Record<string, unknown> = {}): Promise<T> {
    let response: Response;
    try {
      response = await request("/api/studio/zo-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, studioId, ...input }),
      });
    } catch {
      throw new ZoSetupRequestError("unavailable", "Couldn’t reach Zo Feed. Check your connection and try again.");
    }
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      setup?: unknown;
      options?: unknown;
      error?: { code?: string; message?: string; connected?: ZoSetupRequestError["connected"] };
    };
    if (!response.ok || body.ok !== true)
      throw new ZoSetupRequestError(
        body.error?.code ?? "unavailable",
        body.error?.message ?? "Zo setup couldn’t finish that just now. Try again.",
        body.error?.connected,
      );
    return (op === "options" ? body.options : body.setup) as T;
  }
  return {
    start: async (replaces) => await call("start", replaces ? { replaces } : {}),
    read: async (setupId) => await call("read", { setupId }),
    options: async (setupId, workspaceId) =>
      await call("options", { setupId, ...(workspaceId ? { workspaceId } : {}) }),
    choose: async (setupId, input) => await call("choose", { setupId, ...input }),
    repair: async (setupId, fromSetupId) => await call("repair", { setupId, ...(fromSetupId ? { fromSetupId } : {}) }),
    remove: async (setupId) => await call("remove", { setupId }),
    cancel: async (setupId) => await call("cancel", { setupId }),
    installation: async (agentId) => await call("installation", { agentId }),
  };
}
