import { createHash } from "node:crypto";
import type { CloudResolvedReference, ZoResource, ZoResourceType } from "@zo-feed/contracts";
import type { ActionReply, ActionRequest } from "./workspace";
import { websiteHost, websites, ZoError, zoInvoke, type ZoWebsite } from "./zo";

/**
 * A workspace's Zo resources, read as the signed-in person. The workspace's
 * own server never does this: it has its own identity in Zo and sees little,
 * while a person sees exactly what Zo lets them, so nobody is shown a
 * resource they could not open. Nothing here changes who can see what in Zo:
 * pointing at a resource in a Post gives no one access to it.
 */

/** The resource types shown, newest first, before anything is typed. */
const LISTED = ["website", "database", "machine", "function", "workflow"] as const satisfies readonly ZoResourceType[];
/**
 * Every resource type Zo finds by name that a Post can point at. Agents are
 * left out because they are tagged as who they are, and groups and service
 * accounts because they are who has access, not something to point at.
 */
const NAMED = [
  ...LISTED,
  "schedule",
  "connection",
  "machine_image",
  "event",
  "event_subscription",
] as const satisfies readonly ZoResourceType[];
const isNamed = (type: string): type is (typeof NAMED)[number] => (NAMED as readonly string[]).includes(type);

type ZoListed = { id: string; type: string; display_name: string | null };
type ZoTask = { id: string; number: number; title: string };
type ZoHit = {
  source?: string;
  resource?: ZoListed;
  file?: { id: string; name: string; media_type?: string | null };
  task?: ZoTask;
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
  const addresses = new Map<string, string>();
  try {
    for await (const site of websites(accessToken, workspaceId))
      addresses.set(site.id, `https://${websiteHost(site)}/`);
  } catch {
    // Keep any addresses Zo already returned.
  }
  return addresses;
}

const listed = (row: ZoListed, sites: Map<string, string>): CloudResolvedReference[] =>
  isNamed(row.type)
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

/** A task is named as Zo shows it: its number, then its title. */
const taskHit = (task: ZoTask | undefined): CloudResolvedReference[] =>
  task
    ? [
        reference({
          id: task.id,
          label: `#${task.number} ${task.title}`.slice(0, 200),
          resourceType: "task",
          href: null,
        }),
      ]
    : [];

type ZoEntry = { kind?: string; folder?: { id: string; name: string } };
type Folder = { id: string; name: string };
const FOLDERS_TTL_MS = 60_000;
/** How many folders are opened to look inside, past the top ones. */
const FOLDERS_OPENED = 14;
const folderLists = new Map<string, { at: number; folders: Folder[] }>();

/**
 * The Knowledge folders the person can see, two levels under each top folder.
 * Zo's search finds files, tasks and resources but no folders, so they are
 * listed and matched by name here. Remembered for a minute per person, under
 * a digest of their sign-in and never the sign-in itself. Only settled,
 * successful reads are cached so a transient error or stalled request never
 * poisons later calls.
 */
async function knowledgeFolders(accessToken: string, workspaceId: string): Promise<Folder[]> {
  const key = `${workspaceId}:${createHash("sha256").update(accessToken).digest("hex")}`;
  const now = Date.now();
  for (const [held, list] of folderLists) if (now - list.at > FOLDERS_TTL_MS) folderLists.delete(held);
  const kept = folderLists.get(key);
  if (kept) return kept.folders;
  let failed = false;
  const inside = async (folderId: string | null): Promise<Folder[]> => {
    try {
      const page = await zoInvoke<{ entries?: ZoEntry[] }>(
        accessToken,
        workspaceId,
        "zo.kb.list",
        folderId ? { folder_id: folderId } : {},
        { limit: 100 },
      );
      return (page.entries ?? []).flatMap((entry) =>
        entry.kind === "folder" && entry.folder ? [{ id: entry.folder.id, name: entry.folder.name }] : [],
      );
    } catch {
      failed = true;
      return [];
    }
  };
  // The top folders are Zo's own (the shared ones and the person's private one), so they are opened and not offered.
  const first = (await Promise.all((await inside(null)).map((top) => inside(top.id)))).flat();
  const second = (await Promise.all(first.slice(0, FOLDERS_OPENED).map((folder) => inside(folder.id)))).flat();
  const folders = [...new Map([...first, ...second].map((folder) => [folder.id, folder])).values()];
  if (!failed) folderLists.set(key, { at: Date.now(), folders });
  return folders;
}

const folderReference = (folder: Folder): CloudResolvedReference =>
  reference({ id: folder.id, label: folder.name.slice(0, 200), resourceType: "folder", href: null });

/**
 * The newest few of each type, the newest tasks and the files changed last
 * when nothing is typed; otherwise what Zo's own search finds by name among
 * files, tasks and every kind of resource, and the folders of that name. Zo
 * answers as the person, so they are offered what they can open and nothing else.
 */
export async function searchResources(
  accessToken: string,
  workspaceId: string,
  query: string,
): Promise<CloudResolvedReference[]> {
  if (!query.trim()) {
    const sites = siteAddresses(accessToken, workspaceId);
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
    const pages = Promise.all(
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
    // Someone Zo does not let list tasks is simply shown none.
    const tasks = zoInvoke<{ tasks?: ZoTask[]; items?: ZoTask[] }>(
      accessToken,
      workspaceId,
      "zo.task.list",
      { workspace_id: workspaceId },
      { limit: 5 },
    )
      .then((page) => page.tasks ?? page.items ?? [])
      .catch(() => []);
    const [addresses, resources] = await Promise.all([sites, pages]);
    return [
      ...resources.flatMap((page) => (page.resources ?? []).flatMap((row) => listed(row, addresses))),
      ...(await tasks).flatMap(taskHit),
      ...(await recent).flatMap(fileHit),
    ];
  }
  const wanted = query.trim().slice(0, 200);
  const named = wanted.toLowerCase();
  const folders = knowledgeFolders(accessToken, workspaceId).then((all) =>
    all.filter((folder) => folder.name.toLowerCase().includes(named)).map(folderReference),
  );
  // A source the person may not read is skipped by Zo, so the rest are still found.
  const found = await zoInvoke<{ hits?: ZoHit[] }>(
    accessToken,
    workspaceId,
    "zo.kb.search",
    { query: wanted, sources: ["file", "task", "resource"], field: "name", interpret: false },
    { limit: 24, filter: { resource_types: [...NAMED] } },
  );
  const addresses = found.hits?.some((hit) => hit.resource?.type === "website")
    ? await siteAddresses(accessToken, workspaceId)
    : new Map<string, string>();
  const hits = (found.hits ?? []).flatMap((hit) =>
    hit.resource ? listed(hit.resource, addresses) : hit.task ? taskHit(hit.task) : fileHit(hit),
  );
  // Zo ranks what it found; a folder is ranked beside it by whether its name starts with what was typed.
  const starts = (one: CloudResolvedReference) => (one.label.toLowerCase().startsWith(named) ? 0 : 1);
  const all = [...hits, ...(await folders)];
  return all
    .map((one, index) => ({ one, index }))
    .sort((a, b) => starts(a.one) - starts(b.one) || a.index - b.index)
    .map(({ one }) => one);
}

/** The kinds of resource Zo keeps tags on. A Knowledge folder has none. */
const TAGGED: ReadonlySet<string> = new Set([
  "website",
  "database",
  "machine",
  "function",
  "workflow",
  "file",
  "task",
  "schedule",
  "connection",
  "machine_image",
  "event",
  "event_subscription",
]);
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
      { id: "kb_folder_launch", label: "Launch assets", resourceType: "folder", href: null },
      { id: "kb_fil_notes", label: "Launch notes.md", resourceType: "file", href: null },
      { id: "tsk_launch_copy", label: "#12 Write the launch copy", resourceType: "task", href: null },
      { id: "res_monday_report", label: "Monday report", resourceType: "schedule", href: null },
      { id: "res_mail", label: "Team mailbox", resourceType: "connection", href: null },
    ] satisfies ZoResource[]
  )
    .filter((resource) => !q || resource.label.toLowerCase().includes(q))
    .map((resource) => reference(resource));
}

/** How Zo is asked for one resource, by its kind. Zo answers only someone it lets read that resource. */
const READ: Record<
  ZoResourceType,
  (workspaceId: string, id: string) => { action: string; input: unknown; query?: unknown }
> = {
  website: (_workspace, id) => ({ action: "zo.website.get", input: { website_id: id } }),
  database: (_workspace, id) => ({ action: "zo.database.get", input: { database_id: id } }),
  machine: (_workspace, id) => ({ action: "zo.machine.get", input: { machine_id: id } }),
  function: (_workspace, id) => ({ action: "zo.function.get", input: { function_id: id } }),
  workflow: (_workspace, id) => ({ action: "zo.workflow.get", input: { workflow_id: id } }),
  schedule: (_workspace, id) => ({ action: "zo.schedule.get", input: { schedule_id: id } }),
  connection: (_workspace, id) => ({ action: "zo.connection.get", input: { connection_id: id } }),
  machine_image: (_workspace, id) => ({ action: "zo.machine_image.get", input: { machine_image_id: id } }),
  event: (_workspace, id) => ({ action: "zo.event.get", input: { event_id: id } }),
  event_subscription: (_workspace, id) => ({ action: "zo.subscription.get", input: { subscription_id: id } }),
  task: (workspace, id) => ({ action: "zo.task.get", input: { workspace_id: workspace, task: id } }),
  file: (_workspace, id) => ({ action: "zo.file.get_metadata", input: { file_id: id } }),
  folder: (_workspace, id) => ({ action: "zo.kb.list", input: { folder_id: id }, query: { limit: 100 } }),
};
const isResourceType = (type: string): type is ZoResourceType => Object.hasOwn(READ, type);

/**
 * A resource as the signed-in person finds it in Zo right now. `hidden` is
 * Zo's own no: the person may not read it, or it is gone. `unknown` is a Zo
 * that did not answer, which says nothing about what they may read.
 */
type Status = { label: string; tone: "good" | "busy" | "warn" | "off" };
type Seen =
  | {
      state: "seen";
      description?: string;
      detail?: string;
      href?: string;
      status?: Status;
      items?: string[];
      mimeType?: string;
      size?: number;
    }
  | { state: "hidden" }
  | { state: "unknown" };

/** A state as Zo says it, as a label and a tone: running is good, starting is busy, failed is a warning. */
function statusOf(value: unknown): Status | undefined {
  const label = spoken(value);
  if (!label) return undefined;
  const state = text(value).toLowerCase();
  const tone =
    /^(running|ready|active|available|done|completed|complete|succeeded|healthy|published|on|enabled)$/u.test(state)
      ? "good"
      : /(ing$|^pending$|^queued$|^in_progress$|^in progress$|^open$|^todo$)/u.test(state)
        ? "busy"
        : /(fail|error|blocked|degraded|broken|expired|revoked)/u.test(state)
          ? "warn"
          : "off";
  return { label, tone };
}

/** When something next happens, in its own time zone, as people say it. */
function nextTime(at: unknown, timeZone: unknown): string {
  const when = typeof at === "string" ? new Date(at) : null;
  if (!when || Number.isNaN(when.getTime())) return "";
  try {
    return `Next ${when.toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: typeof timeZone === "string" && timeZone ? timeZone : "UTC",
      timeZoneName: "short",
    })}`;
  } catch {
    return "";
  }
}

/** A simple repeat rule in words, such as FREQ=WEEKLY;BYDAY=MO. Anything fancier is left unsaid. */
function repeatOf(rule: unknown): string {
  const parts = new Map(
    text(rule)
      .split(";")
      .map((part) => part.split("=") as [string, string]),
  );
  const every = Number(parts.get("INTERVAL") ?? "1");
  const unit = { MINUTELY: "minute", HOURLY: "hour", DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[
    parts.get("FREQ") ?? ""
  ];
  if (!unit) return "";
  const days = (parts.get("BYDAY") ?? "")
    .split(",")
    .map((day) => ({ MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" })[day])
    .filter(Boolean);
  const base = every > 1 ? `Every ${every} ${unit}s` : `Every ${unit}`;
  return days.length && unit === "week" ? `${base} on ${days.join(", ")}` : base;
}

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "");
/** A state as Zo stores it, such as `in_progress`, said as words. */
const spoken = (value: unknown) => {
  const words = text(value).replace(/_/gu, " ");
  return words ? words[0]!.toUpperCase() + words.slice(1) : "";
};
const size = (bytes: unknown) =>
  typeof bytes !== "number" || !(bytes >= 0)
    ? ""
    : bytes < 1024
      ? `${bytes} B`
      : bytes < 1024 ** 2
        ? `${Math.round(bytes / 1024)} KB`
        : bytes < 1024 ** 3
          ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
          : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The few facts worth a line under a resource's name, from what Zo answered about it. */
function seenFrom(type: ZoResourceType, result: unknown): Seen {
  const zo = record(result);
  let facts: string[] = [];
  let description = text(zo.description);
  let href: string | undefined;
  let status: Status | undefined;
  let items: string[] | undefined;
  let mimeType: string | undefined;
  let fileSize: number | undefined;
  if (type === "website") {
    const host = websiteHost(result as ZoWebsite);
    if (host) href = `https://${host}/`;
    facts = [zo.access === "public" ? "Open to anyone with the link" : zo.access ? "Sign-in required" : ""];
  } else if (type === "database") {
    const postgres = record(zo.postgres).major_version;
    status = statusOf(zo.state);
    facts = [
      typeof postgres === "number" ? `Postgres ${postgres}` : spoken(zo.engine),
      size(record(zo.storage).used_bytes),
    ];
  } else if (type === "machine") {
    const shape = record(zo.properties);
    status = statusOf(zo.state);
    facts = [
      typeof shape.vcpus === "number" ? `${shape.vcpus} vCPU` : "",
      typeof shape.memory_mib === "number" ? `${Math.round((shape.memory_mib / 1024) * 10) / 10} GB memory` : "",
    ];
  } else if (type === "task") {
    const assignee = text(record(zo.assignee).display_name);
    status = zo.is_blocked === true ? { label: "Blocked", tone: "warn" } : statusOf(zo.status);
    facts = [assignee ? `Assigned to ${assignee}` : "Unassigned"];
    description = text(zo.body);
  } else if (type === "file") {
    const version = record(zo.current_version);
    const kind =
      text(zo.media_type ?? version.media_type)
        .split("/")
        .pop() ?? "";
    facts = [kind && kind.length <= 10 ? kind.toUpperCase() : "", size(zo.byte_length ?? version.byte_length)];
    mimeType = text(zo.media_type ?? version.media_type) || undefined;
    const bytes = zo.byte_length ?? version.byte_length;
    if (typeof bytes === "number") fileSize = bytes;
  } else if (type === "folder") {
    const entries = Array.isArray(zo.entries) ? zo.entries.length : null;
    if (Array.isArray(zo.entries))
      items = zo.entries
        .map((entry) => {
          const one = record(entry);
          return text(record(one.folder).name || record(one.file).name || one.name);
        })
        .filter(Boolean)
        .slice(0, 5);
    const more = typeof zo.next_cursor === "string";
    facts = [
      entries === null
        ? ""
        : entries === 0
          ? "Empty"
          : `${entries}${more ? "+" : ""} ${entries === 1 ? "item" : "items"}`,
    ];
  } else if (type === "schedule") {
    status = zo.lifecycle === "active" ? undefined : statusOf(zo.lifecycle);
    facts = [repeatOf(zo.rrule), zo.lifecycle === "active" ? nextTime(zo.next_due_at, zo.timezone) : ""];
  } else {
    status = zo.enabled === false ? { label: "Off", tone: "off" } : statusOf(zo.state ?? zo.status ?? zo.lifecycle);
  }
  const detail = facts.filter(Boolean).join(" · ");
  return {
    state: "seen",
    ...(description ? { description: description.slice(0, 300) } : {}),
    ...(detail ? { detail: detail.slice(0, 120) } : {}),
    ...(href ? { href } : {}),
    ...(status ? { status } : {}),
    ...(items?.length ? { items } : {}),
    ...(mimeType ? { mimeType } : {}),
    ...(fileSize !== undefined ? { size: fileSize } : {}),
  };
}

const SEEN_FRESH_MS = 60_000;
const SEEN_KEPT_MS = 10 * 60_000;
const SEEN_WAIT_MS = 6_000;
const SEEN_HELD = 4_000;
const seenByPerson = new Map<string, { at: number; refreshAt: number; value: Seen }>();

/** One resource, asked for as the person. Never throws: Zo's no is `hidden`, no answer is `unknown`. */
async function readSeen(
  accessToken: string,
  workspaceId: string,
  type: ZoResourceType,
  id: string,
  signal: AbortSignal,
): Promise<Seen> {
  const { action, input, query } = READ[type](workspaceId, id);
  try {
    const result = await zoInvoke<unknown>(accessToken, workspaceId, action, input, query, signal);
    return seenFrom(type, result);
  } catch (error) {
    // Refused, not found, or not an id Zo knows: this person does not get to see it.
    if (error instanceof ZoError && [400, 403, 404, 410, 422].includes(error.status)) return { state: "hidden" };
    return { state: "unknown" };
  }
}

/**
 * A resource as one person sees it, remembered for a minute. After that the
 * last settled answer is returned while Zo is asked again behind it, so a feed
 * is never held up by resources it has shown before or by a stalled request.
 */
async function see(
  accessToken: string,
  personId: string,
  workspaceId: string,
  type: ZoResourceType,
  id: string,
  signal: AbortSignal,
): Promise<Seen> {
  const key = `${workspaceId}:${personId}:${type}:${id}`;
  const now = Date.now();
  const held = seenByPerson.get(key);
  if (held && now - held.at < SEEN_KEPT_MS && (now < held.refreshAt || signal.aborted)) return held.value;
  if (signal.aborted) return { state: "unknown" };
  if (held && now - held.at < SEEN_KEPT_MS) {
    // A failed refresh must not extend the lifetime of the last known permissions.
    held.refreshAt = now + SEEN_FRESH_MS;
    void readSeen(accessToken, workspaceId, type, id, signal).then((answer) => {
      if (answer.state !== "unknown" && seenByPerson.get(key) === held) {
        seenByPerson.set(key, { at: Date.now(), refreshAt: Date.now() + SEEN_FRESH_MS, value: answer });
      }
    });
    return held.value;
  }
  const answer = await readSeen(accessToken, workspaceId, type, id, signal);
  if (answer.state !== "unknown") {
    if (seenByPerson.size >= SEEN_HELD)
      for (const old of [...seenByPerson.keys()].slice(0, 500)) seenByPerson.delete(old);
    seenByPerson.set(key, { at: Date.now(), refreshAt: Date.now() + SEEN_FRESH_MS, value: answer });
  }
  return answer;
}

/** What the sample resources say about themselves in local mode. */
const SAMPLE_SEEN: Record<string, Seen> = {
  res_launch_site: {
    state: "seen",
    description: "The public page for the spring launch, with the countdown and the sign-up form.",
    detail: "Open to anyone with the link",
  },
  res_orders: {
    state: "seen",
    description: "Every order since January.",
    detail: "Postgres 18 · 31.3 MB",
    status: { label: "Available", tone: "good" },
  },
  res_build_box: {
    state: "seen",
    description: "Builds and tests the site.",
    detail: "2 vCPU · 4 GB memory",
    status: { label: "Stopped", tone: "off" },
  },
  res_weekly_digest: { state: "seen", description: "Sends the week's numbers every Monday." },
  kb_fil_brand: { state: "seen", detail: "PDF · 2.4 MB", mimeType: "application/pdf", size: 2_516_582 },
  kb_fil_notes: { state: "seen", detail: "MD · 1 KB", mimeType: "text/markdown", size: 812 },
  kb_folder_launch: {
    state: "seen",
    detail: "12 items",
    items: ["Hero photo.jpg", "Countdown.html", "Press kit", "Launch notes.md", "Logo.svg"],
  },
  tsk_launch_copy: {
    state: "seen",
    description: "Headline, three short paragraphs and the sign-up line. Keep it under 120 words.",
    detail: "Assigned to Sam Okafor",
    status: { label: "In progress", tone: "busy" },
  },
  res_monday_report: {
    state: "seen",
    description: "Runs the weekly digest at 9:00 on Mondays.",
    detail: "Every week on Mon · Next Mon, Dec 8, 9:00 AM PST",
  },
  res_mail: { state: "seen", detail: "Ready" },
};

type Shown = Record<string, unknown> & { id: string; resourceType: string };
type LocatedResource = { item: Shown; among: unknown[] | null; compact: boolean };
/** Every Zo resource in a reply: the ones Posts point at, and the ones Spaces list. */
function resourcesIn(
  value: unknown,
  found: LocatedResource[],
  among: unknown[] | null,
  depth = 0,
  compact = false,
) {
  if (!value || typeof value !== "object" || depth > 14) return;
  if (Array.isArray(value)) {
    for (const item of value) resourcesIn(item, found, value, depth + 1, compact);
    return;
  }
  const one = value as Record<string, unknown>;
  if (
    typeof one.id === "string" &&
    typeof one.resourceType === "string" &&
    (one.kind === "resource" || typeof one.addedBy === "string")
  ) {
    found.push({ item: one as Shown, among, compact });
    return;
  }
  const activity = !!one.via && record(one.via).kind === "zo_activity";
  for (const child of Object.values(one)) resourcesIn(child, found, null, depth + 1, activity);
}

/** The first paint may include the tag already visible in a Post, never a
 * destination, preview or Space attachment before Zo confirms access. */
export function deferPreviews(reply: ActionReply, directoryPending: boolean) {
  const body = reply.body as { ok?: boolean; value?: { data?: Record<string, unknown> } } | null;
  const data = body?.value?.data;
  if (reply.status !== 200 || !body?.ok || !data) return;
  const found: LocatedResource[] = [];
  resourcesIn(data, found, null);
  if (!directoryPending && !found.length) return;
  for (const { item, among } of found) {
    if (typeof item.addedBy === "string" && among) {
      among.splice(among.indexOf(item), 1);
      continue;
    }
    for (const key of Object.keys(item)) {
      if (!["kind", "id", "resourceType", "label"].includes(key)) delete item[key];
    }
    item.href = null;
    item.available = false;
  }
  data.previewsPending = true;
}

/**
 * Settles every Zo resource in a reply for the person reading it. Each is
 * asked for in Zo as them, so what they see follows their own permissions:
 * one they can read gains what Zo says about it now, and one they cannot is
 * left off a Space's page and marked unavailable on a Post, with its address
 * and description taken away. A Zo that did not answer leaves only the name.
 */
export async function seeResources(
  accessToken: string | null,
  personId: string,
  workspaceId: string,
  reply: ActionReply,
): Promise<void> {
  const body = reply.body as { ok?: boolean; value?: { data?: unknown } } | null;
  if (reply.status !== 200 || body?.ok !== true || !body.value?.data) return;
  const found: LocatedResource[] = [];
  resourcesIn(body.value.data, found, null);
  if (!found.length) return;
  const wanted = new Map<string, { type: string; id: string }>();
  for (const { item } of found) wanted.set(`${item.resourceType}:${item.id}`, { type: item.resourceType, id: item.id });
  const answers = new Map<string, Seen>();
  const asking = [...wanted].slice(0, 120);
  // Share one deadline across every batch. Cached answers remain usable
  // when Zo is slow, and outstanding requests stop at the deadline.
  const signal = AbortSignal.timeout(SEEN_WAIT_MS);
  for (let start = 0; start < asking.length; start += 12)
    await Promise.all(
      asking.slice(start, start + 12).map(async ([key, { type, id }]) => {
        answers.set(
          key,
          !isResourceType(type)
            ? { state: "hidden" }
            : accessToken
              ? await see(accessToken, personId, workspaceId, type, id, signal)
              : (SAMPLE_SEEN[id] ?? { state: "seen" }),
        );
      }),
    );
  for (const { item, among, compact } of found) {
    const answer = answers.get(`${item.resourceType}:${item.id}`) ?? { state: "unknown" };
    for (const key of ["description", "detail", "status", "items", "mimeType", "size"]) delete item[key];
    if (answer.state === "seen") {
      // Activity tags link to the source. Keep ticket bodies out of summaries, including on older clients.
      if (!compact && answer.description) item.description = answer.description;
      if (answer.detail) item.detail = answer.detail;
      if (answer.href) item.href = answer.href;
      if (answer.status) item.status = answer.status;
      if (answer.items) item.items = answer.items;
      if (answer.mimeType) item.mimeType = answer.mimeType;
      if (answer.size !== undefined) item.size = answer.size;
      continue;
    }
    item.href = null;
    if (answer.state === "unknown") continue;
    // On a Space's page it is simply not listed. On a Post the tag in the text stays, with nothing behind it.
    if (typeof item.addedBy === "string" && among) among.splice(among.indexOf(item), 1);
    else item.available = false;
  }
}

type Forward = (request: ActionRequest) => Promise<ActionReply>;
const completed = (workspaceId: string, data: unknown): ActionReply => ({
  status: 200,
  body: { ok: true, value: { resourceId: workspaceId, status: "completed", data } },
});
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
  return null;
}
