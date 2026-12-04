import "server-only";
import type { ActionEnvelope, Caller, Server } from "@zo-feed/server";
import { seenAgents } from "./agents";
import { changes, publish } from "./live";
import { resourceAction, seeResources } from "./resources";
import type { Session } from "./session";
import { zoInvoke } from "./zo";

/** ZO_FEED_LOCAL=1 runs the workspace server in this process with a made-up workspace and no Zo. */
export const LOCAL = process.env.ZO_FEED_LOCAL === "1";
/** The Website a workspace's Zo Feed server answers on. Setup creates it under this slug. */
const WEBSITE_SLUG = "zo-feed";

type ZoWebsite = { slug: string; generated_hostname: string | null; custom_hostname: string | null };

/**
 * Where a workspace's Zo Feed server answers, or null when the workspace has
 * none. Found with one listing as the signed-in person, then confirmed by the
 * server's own health answer.
 */
export async function discover(accessToken: string, workspaceId: string): Promise<string | null> {
  let sites: ZoWebsite[];
  try {
    const result = await zoInvoke<{ items?: ZoWebsite[]; websites?: ZoWebsite[] }>(
      accessToken,
      workspaceId,
      "zo.website.list",
      { workspace_id: workspaceId },
      { limit: 200 },
    );
    sites = result.items ?? result.websites ?? [];
  } catch {
    return null;
  }
  const site = sites.find((candidate) => candidate.slug === WEBSITE_SLUG);
  const host = site?.custom_hostname ?? site?.generated_hostname;
  if (!host) return null;
  try {
    const health = await fetch(`https://${host}/health?workspace=${encodeURIComponent(workspaceId)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await health.json()) as { service?: string; serves?: boolean };
    return health.ok && body.service === "zo-feed" && body.serves === true ? host : null;
  } catch {
    return null;
  }
}

type LocalServer = {
  server: Server;
  answer: typeof import("@zo-feed/server").answer;
  workspaceId: string;
  files: import("@zo-feed/server/local").LocalFiles;
};
const globals = globalThis as { zoFeedLocal?: Promise<LocalServer> };
/** The sample workspace's server, kept for the life of this process. */
export function local(): Promise<LocalServer> {
  globals.zoFeedLocal ??= (async () => {
    const [{ createLocalServer, LOCAL_WORKSPACE_ID, SAMPLE_EVERYWHERE }, { answer }] = await Promise.all([
      import("@zo-feed/server/local"),
      import("@zo-feed/server"),
    ]);
    const { server, files } = await createLocalServer({ everywhere: SAMPLE_EVERYWHERE });
    return { server, answer, workspaceId: LOCAL_WORKSPACE_ID, files };
  })();
  return globals.zoFeedLocal;
}

export const LOCAL_SESSION = {
  person: { id: "usr_alex", name: "Alex Rivera" },
  workspaces: [{ id: "wsp_local", name: "Sample workspace", ready: true }],
};

export type ActionRequest = {
  actionId?: unknown;
  input?: unknown;
  knownDigest?: unknown;
  /** Sample mode only: which of the made-up people acts, so two of them can be tried against each other. */
  as?: unknown;
};
export type ActionReply = { status: number; body: unknown };

/**
 * One action for a workspace, as the signed-in person. Most go straight to the
 * workspace's server; the few that touch Zo resources also ask Zo, as the person.
 */
export async function act(session: Session | null, workspaceId: string, request: ActionRequest): Promise<ActionReply> {
  const forward = (next: ActionRequest) => send(session, workspaceId, next);
  // Signed out, the workspace's server is asked anyway: it answers that the person must sign in.
  if (!LOCAL && !session) return forward(request);
  const handled = await resourceAction(LOCAL ? null : session!.accessToken, workspaceId, request, forward);
  const reply = handled ?? (await forward(request));
  // What a Post or a Space shows of a Zo resource is what Zo lets this person see of it. The
  // picker's own list of resources is already Zo's answer to them.
  const picking = handled !== null && /^(cloud|studio)\.reference\.search$/u.test(String(request.actionId));
  if (!picking)
    await seeResources(
      LOCAL ? null : session!.accessToken,
      LOCAL ? LOCAL_SESSION.person.id : session!.person.id,
      workspaceId,
      reply,
    );
  // Everyone with this workspace open hears that it changed, and reads again.
  if (reply.status === 200 && changes(request.actionId)) publish(workspaceId);
  if (!handled && request.actionId === "artifact.upload.prepare") return throughThisApp(reply, workspaceId);
  return reply;
}

/**
 * A reserved upload, re-addressed to this app. The store takes a file's bytes
 * from a server, not from a page, so the browser sends them here and
 * `/api/studio/uploads` passes them on.
 */
function throughThisApp(reply: ActionReply, workspaceId: string): ActionReply {
  const body = reply.body as { ok?: boolean; value?: { data?: { uploadIntentId?: unknown } } } | null;
  const id = body?.ok === true ? body.value?.data?.uploadIntentId : undefined;
  if (reply.status !== 200 || typeof id !== "string") return reply;
  return {
    status: 200,
    body: {
      ...body,
      value: {
        ...body!.value,
        data: {
          uploadIntentId: id,
          uploadUrl: `/api/studio/uploads/${encodeURIComponent(id)}?studio=${encodeURIComponent(workspaceId)}`,
          method: "PUT",
          requiredHeaders: { "Content-Type": "application/octet-stream" },
        },
      },
    },
  };
}

/** Sends one action to a workspace's server as the signed-in person. */
async function send(session: Session | null, workspaceId: string, request: ActionRequest): Promise<ActionReply> {
  if (LOCAL) {
    const { server, answer, workspaceId: id } = await local();
    const who =
      typeof request.as === "string" && /^usr_(alex|sam|jo)$/u.test(request.as) ? request.as : LOCAL_SESSION.person.id;
    const caller: Caller = { kind: "person", id: who, via: { kind: "web", label: null } };
    const result: ActionEnvelope = await answer(server, caller, request, id);
    if (result.ok) return { status: 200, body: result };
    const { status, ...rest } = result;
    return { status, body: rest };
  }
  const refuse = (status: number, code: string, message: string): ActionReply => ({
    status,
    body: { ok: false, error: { code, message }, message },
  });
  if (!session) return refuse(401, "signed_out", "Sign in with Zo again.");
  const workspace = session.workspaces.find((candidate) => candidate.id === workspaceId);
  if (!workspace?.host) return refuse(404, "not_found", "Zo Feed isn't set up in that workspace.");
  const agentIds = await seenAgents(session.accessToken, session.person.id, workspaceId);
  let response: Response;
  try {
    response = await fetch(`https://${workspace.host}/actions`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.idToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        actionId: request.actionId,
        input: request.input,
        knownDigest: request.knownDigest,
        agentIds,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    return refuse(502, "execution_failed", "The workspace's server did not answer. Try again.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (body === null) return refuse(502, "execution_failed", "The workspace's server did not answer. Try again.");
  return { status: response.status, body };
}
