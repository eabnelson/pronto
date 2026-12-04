import "server-only";
import type { CloudResolvedReference, ZoResource, ZoResourceType } from "@zo-feed/contracts";
import type { ActionReply, ActionRequest } from "./workspace";
import { ZoError, zoInvoke } from "./zo";

/**
 * A workspace's Zo resources, read and shared as the signed-in person. The
 * workspace's own server never does this: it has its own identity in Zo and
 * sees little, while a person sees exactly what Zo lets them, so the picker
 * can never show someone a resource they could not open.
 */

/** The resource types Zo lists by type. Files and folders are found by search. */
const LISTED = ["website", "database", "machine", "function", "workflow"] as const satisfies readonly ZoResourceType[];
const isListed = (type: string): type is (typeof LISTED)[number] => (LISTED as readonly string[]).includes(type);

type ZoListed = { id: string; type: string; display_name: string | null };
type ZoSite = { id: string; generated_hostname: string | null; custom_hostname: string | null };
type ZoHit = {
  source?: string;
  resource?: ZoListed;
  file?: { id: string; name: string; media_type?: string | null };
  app_url?: string | null;
};

const reference = (resource: ZoResource, mimeType?: string | null): CloudResolvedReference => ({
  kind: "resource",
  id: resource.id,
  label: resource.label,
  resourceType: resource.resourceType,
  href: resource.href ?? null,
  available: true,
  ...(mimeType ? { mimeType } : {}),
});

/** Where each Website answers, by its id. A Website is the one resource with an address of its own. */
async function siteAddresses(accessToken: string, workspaceId: string): Promise<Map<string, string>> {
  try {
    const result = await zoInvoke<{ items?: ZoSite[]; websites?: ZoSite[] }>(
      accessToken,
      workspaceId,
      "zo.website.list",
      { workspace_id: workspaceId },
      { limit: 200 },
    );
    return new Map(
      (result.items ?? result.websites ?? []).flatMap((site) => {
        const host = site.custom_hostname ?? site.generated_hostname;
        return host ? [[site.id, `https://${host}/`] as const] : [];
      }),
    );
  } catch {
    return new Map();
  }
}

const listed = (row: ZoListed, sites: Map<string, string>): CloudResolvedReference[] =>
  isListed(row.type)
    ? [
        reference({
          id: row.id,
          label: row.display_name?.trim() || row.type,
          resourceType: row.type,
          href: sites.get(row.id) ?? null,
        }),
      ]
    : [];

const fileHit = (hit: ZoHit): CloudResolvedReference[] =>
  hit.file
    ? [
        reference(
          { id: hit.file.id, label: hit.file.name, resourceType: "file", href: hit.app_url ?? null },
          hit.file.media_type,
        ),
      ]
    : [];

/**
 * The newest few of each type and the files changed last when nothing is
 * typed; otherwise what Zo's own search finds by name. Zo answers as the
 * person, so they are offered what they can open and nothing else.
 */
export async function searchResources(
  accessToken: string,
  workspaceId: string,
  query: string,
): Promise<CloudResolvedReference[]> {
  const sites = siteAddresses(accessToken, workspaceId);
  if (!query.trim()) {
    // The files changed last in the shared part of Knowledge: every file there has `workspace` in its path.
    const recent = zoInvoke<{ hits?: ZoHit[] }>(
      accessToken,
      workspaceId,
      "zo.kb.search",
      { query: "workspace", sources: ["file"], field: "path", mode: "keyword", interpret: false },
      { limit: 8, sort: "updated_at.desc" },
    )
      .then((found) => found.hits ?? [])
      .catch(() => []);
    const pages = await Promise.all(
      LISTED.map((type) =>
        zoInvoke<{ resources?: ZoListed[] }>(
          accessToken,
          workspaceId,
          "zo.workspace.list_resources",
          { workspace_id: workspaceId },
          { limit: 8, sort: "created_at.desc", filter: { type } },
        ).catch(() => ({ resources: [] })),
      ),
    );
    const addresses = await sites;
    return [
      ...pages.flatMap((page) => (page.resources ?? []).flatMap((row) => listed(row, addresses))),
      ...(await recent).flatMap(fileHit),
    ];
  }
  const found = await zoInvoke<{ hits?: ZoHit[] }>(
    accessToken,
    workspaceId,
    "zo.kb.search",
    { query: query.trim().slice(0, 200), sources: ["file", "resource"], field: "name", interpret: false },
    { limit: 20, filter: { resource_types: [...LISTED] } },
  );
  const addresses = await sites;
  return (found.hits ?? []).flatMap((hit) => (hit.resource ? listed(hit.resource, addresses) : fileHit(hit)));
}

/** The kinds of resource Zo keeps tags on. A Knowledge folder has none. */
const TAGGED: ReadonlySet<string> = new Set(["website", "database", "machine", "function", "workflow", "file"]);
type ZoTag = { id: string; name: string };
type PostReference = { kind?: unknown; id?: unknown; resourceType?: unknown; tags?: unknown };

/**
 * A Post's references, each Zo resource with the tags it has in Zo, so the
 * Post carries them. Asked as the person: Zo shows a resource's tags only to
 * someone who can see it. Whatever the page said the tags were is dropped.
 * A Zo that does not answer leaves the Post without them, and never unposted.
 */
async function withResourceTags(
  accessToken: string | null,
  workspaceId: string,
  references: readonly PostReference[],
): Promise<PostReference[]> {
  const resources = references.filter(
    (ref): ref is PostReference & { id: string; resourceType: string } =>
      ref.kind === "resource" && typeof ref.id === "string" && typeof ref.resourceType === "string",
  );
  const tagged = resources.filter((ref) => TAGGED.has(ref.resourceType));
  let found = new Map<string, ZoTag[]>();
  if (!accessToken) found = new Map(tagged.map((ref) => [ref.id, SAMPLE_RESOURCE_TAGS[ref.id] ?? []]));
  else if (tagged.length)
    try {
      const result = await zoInvoke<{ objects?: { target?: { id?: string }; tags?: ZoTag[] }[] }>(
        accessToken,
        workspaceId,
        "zo.tag.of",
        { workspace_id: workspaceId, targets: tagged.map((ref) => ({ kind: ref.resourceType, id: ref.id })) },
      );
      for (const object of result.objects ?? [])
        if (object.target?.id)
          found.set(
            object.target.id,
            (object.tags ?? []).map((tag) => ({ id: tag.id, name: tag.name })),
          );
    } catch (error) {
      console.error("resource tags not read", error instanceof ZoError ? `${error.status} ${error.code}` : "failed");
    }
  return references.map((ref) => {
    if (ref.kind !== "resource") return ref;
    const { tags: _claimed, ...rest } = ref;
    const tags = typeof ref.id === "string" ? found.get(ref.id) : undefined;
    return tags?.length ? { ...rest, tags: tags.slice(0, 50) } : rest;
  });
}

/** The tags the sample resources have, as Zo would answer them. */
const SAMPLE_RESOURCE_TAGS: Record<string, ZoTag[]> = {
  res_launch_site: [
    { id: "tag_launch", name: "launch" },
    { id: "tag_design", name: "design" },
  ],
  res_orders: [{ id: "tag_q4_planning", name: "Q4 planning" }],
  kb_fil_brand: [{ id: "tag_brand_refresh", name: "Brand refresh" }],
};

/** Made-up resources for the app's local mode, where there is no Zo. */
export function sampleResources(query: string): CloudResolvedReference[] {
  const q = query.trim().toLowerCase();
  return (
    [
      { id: "res_launch_site", label: "Launch site", resourceType: "website", href: "https://launch.example.test/" },
      { id: "res_orders", label: "Orders", resourceType: "database", href: null },
      { id: "res_build_box", label: "Build box", resourceType: "machine", href: null },
      { id: "res_weekly_digest", label: "Weekly digest", resourceType: "workflow", href: null },
      { id: "kb_fil_brand", label: "Brand guide.pdf", resourceType: "file", href: "https://files.example.test/brand" },
    ] satisfies ZoResource[]
  )
    .filter((resource) => !q || resource.label.toLowerCase().includes(q))
    .map((resource) => reference(resource));
}

/**
 * What "view" means for each type, as Zo's built-in policies. A Website's
 * people can also visit it; a file's can read it.
 */
const VIEW_POLICIES: Record<ZoResourceType, string[]> = {
  website: ["policy_zo_websites_view", "policy_zo_website_routes_access"],
  database: ["policy_zo_databases_view"],
  machine: ["policy_zo_machines_view"],
  function: ["policy_zo_functions_view"],
  workflow: ["policy_zo_workflows_view"],
  file: ["policy_zo_knowledge_read"],
  folder: ["policy_zo_knowledge_read"],
};

export type ResourceGrant = { id: string; scopeType: string; scopeId: string };

/**
 * Lets a Space's groups view a resource, as the signed-in person: Zo allows
 * it only if they may share that resource. Returns the grants made and, when
 * Zo refused, why.
 */
async function grantView(
  accessToken: string,
  workspaceId: string,
  resource: ZoResource,
  groups: readonly string[],
): Promise<{ grants: ResourceGrant[]; refused: string | null }> {
  const grants: ResourceGrant[] = [];
  let refused: string | null = null;
  for (const group of groups) {
    try {
      const made = await zoInvoke<{ id: string }>(accessToken, workspaceId, "zo.grant.create", {
        assignee: { type: "group", id: group },
        scope: { type: resource.resourceType, id: resource.id },
        policy_ids: VIEW_POLICIES[resource.resourceType],
      });
      grants.push({ id: made.id, scopeType: resource.resourceType, scopeId: resource.id });
    } catch (error) {
      refused = error instanceof Error ? error.message : "Zo refused.";
    }
  }
  return { grants, refused };
}

async function revokeGrants(accessToken: string, workspaceId: string, grants: readonly ResourceGrant[]) {
  await Promise.all(
    grants.map(async (grant) => {
      try {
        const { revision } = await zoInvoke<{ revision: number }>(accessToken, workspaceId, "zo.grant.get", {
          grant_id: grant.id,
        });
        await zoInvoke(accessToken, workspaceId, "zo.grant.revoke", {
          grant_id: grant.id,
          scope: { type: grant.scopeType, id: grant.scopeId },
          expected_revision: revision,
        });
      } catch (error) {
        // Already gone, or no longer this person's to take back: Zo shows what is left on the resource.
        console.error("grant not taken back", error instanceof ZoError ? `${error.status} ${error.code}` : "failed");
      }
    }),
  );
}

type Forward = (request: ActionRequest) => Promise<ActionReply>;
const completed = (workspaceId: string, data: unknown): ActionReply => ({
  status: 200,
  body: { ok: true, value: { resourceId: workspaceId, status: "completed", data } },
});
const dataOf = <T>(reply: ActionReply): T | null => {
  const body = reply.body as { ok?: boolean; value?: { data?: T } } | null;
  return reply.status === 200 && body?.ok === true ? (body.value?.data ?? null) : null;
};
const inputOf = (request: ActionRequest) =>
  request.input && typeof request.input === "object" ? (request.input as Record<string, unknown>) : {};

/**
 * The actions that need Zo asked as the person, done here around the
 * workspace server's own part. Answers null for every other action.
 * `accessToken` is null in local mode, where sample resources stand in.
 */
export async function resourceAction(
  accessToken: string | null,
  workspaceId: string,
  request: ActionRequest,
  forward: Forward,
): Promise<ActionReply | null> {
  const action = typeof request.actionId === "string" ? request.actionId.replace(/^studio\./, "cloud.") : "";
  const input = inputOf(request);
  if (action === "cloud.reference.search") {
    const kinds = Array.isArray(input.kinds) ? input.kinds : [];
    if (kinds.length !== 1 || kinds[0] !== "resource") return null;
    const query = typeof input.query === "string" ? input.query : "";
    if (!accessToken) return completed(workspaceId, sampleResources(query));
    try {
      return completed(workspaceId, await searchResources(accessToken, workspaceId, query));
    } catch {
      const message = "Zo didn't answer the search. Try again.";
      return { status: 502, body: { ok: false, error: { code: "execution_failed", message }, message } };
    }
  }
  if (action === "cloud.post.create" && Array.isArray(input.references) && input.references.length) {
    const references = await withResourceTags(accessToken, workspaceId, input.references as PostReference[]);
    return forward({ ...request, input: { ...input, references } });
  }
  if (action === "cloud.space.resource.add") {
    const reply = await forward(request);
    const added = dataOf<{ groups?: string[] }>(reply);
    const resource = input.resource as ZoResource | undefined;
    if (!added || !resource || !added.groups?.length) return reply;
    if (!accessToken) return completed(workspaceId, { ...added, shared: true, refused: null });
    const { grants, refused } = await grantView(accessToken, workspaceId, resource, added.groups);
    if (grants.length)
      await forward({
        actionId: "cloud.space.resource.granted",
        input: { actorId: input.actorId, resourceId: resource.id, grants },
      });
    return completed(workspaceId, { ...added, shared: grants.length === added.groups.length, refused });
  }
  if (action === "cloud.space.resource.remove") {
    const reply = await forward(request);
    const removed = dataOf<{ grants?: ResourceGrant[] }>(reply);
    if (accessToken && removed?.grants?.length) await revokeGrants(accessToken, workspaceId, removed.grants);
    return reply;
  }
  if (action === "cloud.space.delete" && accessToken) {
    // A Zo group that still holds grants can't be deleted, so they are taken back before the Space goes.
    const held = dataOf<{ grants?: ResourceGrant[] }>(
      await forward({ actionId: "cloud.space.resource.grants", input: { actorId: input.actorId } }),
    );
    if (held?.grants?.length) await revokeGrants(accessToken, workspaceId, held.grants);
    return forward(request);
  }
  return null;
}
