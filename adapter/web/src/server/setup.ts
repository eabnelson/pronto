import { documentation } from "./documentation";
import { SERVER_DIGEST, SERVER_TEMPLATE, SERVER_VERSION } from "./server-template.generated";
import { seal, unseal, type Session } from "./session";
import {
  advanceSetup,
  installMark,
  resetWorkspace,
  type SetupCursor,
  type SetupDeps,
  type SetupStep,
} from "./setup-core";
import { health } from "./workspace";
import { CLIENT_ID, zoInvoke } from "./zo";

/** What the setup screen is told after each step. `cursor` is opaque to it: it hands it back with the next call. */
export type SetupAnswer =
  | { state: "working"; step: SetupStep; cursor: string; waitMs: number }
  | { state: "ready"; host: string }
  | { state: "not_owner" }
  | { state: "failed"; message: string; cursor: string };

type Sealed = { who: string; workspace: string; template: string; cursor: SetupCursor };
/** A setup left alone this long starts over, which makes nothing twice. */
const KEEP_MS = 2 * 60 * 60_000;

export function setupDeps(session: Session, workspaceId: string, background = false): SetupDeps {
  return {
    publishedGuide: async () => {
      const { files } = await documentation("client");
      return files["/docs/workspace.md"]!;
    },
    zo: (action, input, query) =>
      zoInvoke(
        session.accessToken,
        workspaceId,
        action,
        input,
        query,
        background ? AbortSignal.timeout(action === "zo.function.invoke" ? 30_000 : 10_000) : undefined,
      ),
    async put(url, headers, body) {
      const response = await fetch(url, { method: "PUT", headers, body: new Uint8Array(body), cache: "no-store" });
      if (!response.ok) throw new Error("Zo did not take the server's files.");
    },
    health,
    async move(host, workspace) {
      const response = await fetch(`https://${host}/move?workspace=${encodeURIComponent(workspace)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${session.idToken}` },
        cache: "no-store",
        signal: AbortSignal.timeout(55_000),
      });
      const body = (await response.json().catch(() => ({}))) as { left?: unknown; copiedFrom?: unknown };
      if (!response.ok || typeof body.left !== "number")
        throw new Error("The workspace's server could not finish migrating access and files. Retry setup.");
      return {
        left: body.left,
        copiedFrom: Array.isArray(body.copiedFrom) ? body.copiedFrom.filter((id) => typeof id === "string") : [],
      };
    },
    clientId: CLIENT_ID,
    template: { version: SERVER_VERSION, digest: SERVER_DIGEST, source: SERVER_TEMPLATE },
  };
}

/**
 * One step of setting up Zo Feed in a workspace, as the signed-in person.
 *
 * Where the setup has got to travels with the page, encrypted, because this
 * server keeps nothing. It names the addresses the next step asks, so it is
 * only taken back from the person and workspace it was made for; anything else
 * starts the setup again from what the workspace already has.
 */
export async function setupStep(session: Session, workspaceId: string, given: unknown): Promise<SetupAnswer> {
  const kept = typeof given === "string" && given ? await unseal<Sealed>(given) : null;
  const template = installMark(SERVER_DIGEST);
  const cursor =
    kept && kept.template === template && kept.who === session.person.id && kept.workspace === workspaceId
      ? kept.cursor
      : {};
  const keep = (next: SetupCursor) =>
    seal(
      { who: session.person.id, workspace: workspaceId, template, cursor: next } satisfies Sealed,
      Date.now() + KEEP_MS,
    );

  const progress = await advanceSetup(setupDeps(session, workspaceId), workspaceId, cursor);
  if (progress.state === "working")
    return { state: "working", step: progress.step, cursor: await keep(progress.cursor), waitMs: progress.waitMs };
  if (progress.state === "failed")
    return { state: "failed", message: progress.message, cursor: await keep(progress.cursor) };
  if (progress.state === "ready") return { state: "ready", host: progress.host };
  return progress;
}

export type ResetAnswer =
  { state: "reset"; cursor: string } | { state: "not_owner" } | { state: "failed"; message: string };

/** Removes the workspace's existing Zo Feed data and returns a sealed fresh-setup cursor. */
export async function resetSetup(session: Session, workspaceId: string): Promise<ResetAnswer> {
  const result = await resetWorkspace(
    {
      zo: (action, input, query) => zoInvoke(session.accessToken, workspaceId, action, input, query),
      health,
    },
    workspaceId,
  );
  if (result.state !== "reset") return result;
  const cursor = await seal(
    {
      who: session.person.id,
      workspace: workspaceId,
      template: installMark(SERVER_DIGEST),
      cursor: { fresh: true },
    } satisfies Sealed,
    Date.now() + KEEP_MS,
  );
  return { state: "reset", cursor };
}

/**
 * Whether this person could update the workspace's server to the one this app
 * carries: it answers, it was made from another template, and they own the
 * workspace. Anything that does not answer says no; nothing is offered then.
 */
export async function adapterHealth(session: Session, workspaceId: string, host: string) {
  const found = await health(host, workspaceId);
  if (!found?.serves) return { reachable: false, update: false };
  const info = { reachable: true, version: found.version, protocol: found.protocol, moving: found.moving };
  if (found.template === installMark(SERVER_DIGEST) && !found.moving) return { ...info, current: true, update: false };
  const workspace = await zoInvoke<{ caller?: { workspace_membership?: string } }>(
    session.accessToken,
    workspaceId,
    "zo.workspace.get",
    { workspace_id: workspaceId },
  ).catch(() => null);
  return { ...info, current: false, update: workspace?.caller?.workspace_membership === "owner" };
}
