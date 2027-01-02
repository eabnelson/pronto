import type { ActionEnvelope, Caller, Server } from "@zo-feed/server";
import { cachedAgents, seenAgents } from "./agents";
import { changes, publish } from "./live";
import { deferPreviews, resourceAction, seeResources } from "./resources";
import type { Session } from "./session";
import { CLIENT_ID, websites, zoInvoke } from "./zo";

/** ZO_FEED_LOCAL=1 runs the workspace server in this process with a made-up workspace and no Zo. */
export const LOCAL = process.env.ZO_FEED_LOCAL === "1";
/** The Website a workspace's Zo Feed server answers on. Setup creates it under this slug. */
const WEBSITE_SLUG = "zo-feed";

export type ServerHealth = {
  version: string;
  serves: boolean;
  clients?: string[];
  protocol?: number;
  template?: string | null;
  shared?: boolean;
  moving?: boolean;
};

/** A workspace server's own answer at an address, or null when no Zo Feed server answers there. */
export async function health(host: string, workspaceId: string): Promise<ServerHealth | null> {
  try {
    const response = await fetch(`https://${host}/health?workspace=${encodeURIComponent(workspaceId)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json()) as {
      service?: unknown;
      version?: unknown;
      serves?: unknown;
      clients?: unknown;
      protocol?: { version?: unknown };
      template?: unknown;
      shared?: unknown;
      moving?: unknown;
    };
    if (!response.ok || body.service !== "zo-feed") return null;
    return {
      version: typeof body.version === "string" ? body.version : "",
      serves: body.serves === true,
      ...(typeof body.protocol?.version === "number" ? { protocol: body.protocol.version } : {}),
      template: typeof body.template === "string" ? body.template : null,
      shared: body.shared === true,
      moving: body.moving === true,
      ...(Array.isArray(body.clients)
        ? { clients: body.clients.filter((id): id is string => typeof id === "string") }
        : {}),
    };
  } catch {
    return null;
  }
}

/** What a sign-in keeps of one workspace. */
export type Place = {
  /** Where its Zo Feed server answers, or null when it has none this app can use. */
  host: string | null;
  /** A Zo Feed server is there, but it does not take this app's sign-ins yet. */
  installed: boolean;
  /** This person is an owner, who can set Zo Feed up or let this app in. */
  owner: boolean;
};

/**
 * Looks for a workspace's Zo Feed server as the signed-in person. Its Website must serve
 * this workspace and take this app's sign-ins. When there is no server this
 * app can use, it also asks whether the person is an owner.
 */
export async function look(accessToken: string, workspaceId: string): Promise<Place> {
  let installed = false;
  try {
    for await (const site of websites(accessToken, workspaceId)) {
      if (site.slug !== WEBSITE_SLUG) continue;
      // Keep authenticated requests on Zo's stable host even if a custom domain is later released.
      const host = site.generated_hostname;
      const found = await health(host, workspaceId);
      installed = found?.serves === true;
      if (installed && found?.clients?.includes(CLIENT_ID)) return { host, installed, owner: false };
      break;
    }
  } catch {
    // A member who cannot list Websites may still be able to run setup.
  }
  const owner = await zoInvoke<{ caller?: { workspace_membership?: string } }>(
    accessToken,
    workspaceId,
    "zo.workspace.get",
    { workspace_id: workspaceId },
  ).then(
    (workspace) => workspace.caller?.workspace_membership === "owner",
    () => false,
  );
  return { host: null, installed, owner };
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
  // Keep the flag inline so Bun drops the local database import from the Vercel bundle.
  if (process.env.ZO_FEED_LOCAL !== "1") throw new Error("The sample database is only available in local mode.");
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
  workspaces: [{ id: "wsp_local", name: "Sample Cloud", ready: true }],
};

export type ActionRequest = {
  actionId?: unknown;
  input?: unknown;
  knownDigest?: unknown;
  knownPosts?: unknown;
  knownDirectory?: unknown;
  feedFirst?: unknown;
  preload?: unknown;
  /** Sample mode only: which of the made-up people acts, so two of them can be tried against each other. */
  as?: unknown;
};
export type ActionReply = { status: number; body: unknown; serverTiming?: string | undefined };

/**
 * One action for a workspace, as the signed-in person. Most go straight to the
 * workspace's server; the few that touch Zo resources also ask Zo, as the person.
 */
export async function act(session: Session | null, workspaceId: string, request: ActionRequest): Promise<ActionReply> {
  const forward = (next: ActionRequest) => send(session, workspaceId, next);
  // Signed out, the workspace's server is asked anyway: it answers that the person must sign in.
  if (!LOCAL && !session) return forward(request);
  // Only a new, full page can opt in. Deltas and writes always use the normal path.
  if (request.feedFirst === true && request.actionId === "studio.state.read" &&
      !request.knownDigest && !request.knownDirectory &&
      (!request.knownPosts || (Array.isArray(request.knownPosts) && !request.knownPosts.length))) {
    const agents = LOCAL ? [] : cachedAgents(session!.person.id, workspaceId);
    const reply = await send(session, workspaceId, request, agents ?? []);
    deferPreviews(reply, agents === undefined);
    return reply;
  }
  const handled = await resourceAction(LOCAL ? null : session!.accessToken, workspaceId, request, forward);
  const reply = handled ?? (await forward(request));
  // A write is committed. Other readers need not wait for this person's Zo previews.
  if (reply.status === 200 && changes(request.actionId))
    publish(workspaceId, { type: /^(studio|cloud)\.typing\.set$/.test(String(request.actionId)) ? "typing" : "feed" });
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
async function send(session: Session | null, workspaceId: string, request: ActionRequest, directory?: string[]): Promise<ActionReply> {
  if (LOCAL) {
    const { server, answer, workspaceId: id } = await local();
    const who =
      typeof request.as === "string" && /^usr_(alex|sam|jo)$/u.test(request.as) ? request.as : LOCAL_SESSION.person.id;
    const caller: Caller = { kind: "person", id: who, via: { kind: "web", label: null } };
    const result: ActionEnvelope = await answer(server, caller, request, id);
    if ("status" in result) {
      const { status, ...rest } = result;
      return { status, body: rest };
    }
    return { status: 200, body: result };
  }
  const refuse = (status: number, code: string, message: string): ActionReply => ({
    status,
    body: { ok: false, error: { code, message }, message },
  });
  if (!session) return refuse(401, "signed_out", "Sign in with Zo again.");
  const workspace = session.workspaces.find((candidate) => candidate.id === workspaceId);
  if (!workspace?.host) return refuse(404, "not_found", "Pronto isn’t set up in that Zo Cloud.");
  const agentIds = directory ?? await seenAgents(session.accessToken, session.person.id, workspaceId);
  let response: Response;
  try {
    response = await fetch(`https://${workspace.host}/actions`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.idToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        actionId: request.actionId,
        input: request.input,
        knownDigest: request.knownDigest,
        knownPosts: request.knownPosts,
        knownDirectory: request.knownDirectory,
        agentIds,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    return refuse(502, "execution_failed", "The Cloud's server did not answer. Try again.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (body === null) return refuse(502, "execution_failed", "The Cloud's server did not answer. Try again.");
  const serverTiming = response.headers.get("server-timing") ?? undefined;
  return { status: response.status, body, ...(serverTiming ? { serverTiming } : {}) };
}
