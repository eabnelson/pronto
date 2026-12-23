import {
  advanceSetup,
  installMark,
  planUpdate,
  refreshInstalledGuide,
  rootRoute,
  runPending,
  type FunctionState,
  type Route,
  type SetupCursor,
  type SetupDeps,
} from "./setup-core";
import type { ActionReply } from "./workspace";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Unchanged responses omit the owner hint, and so does a server that failed to answer. The failure may be
 * one the update fixes, so it must not wait for a good read. `planUpdate` confirms ownership with Zo first.
 */
export function shouldCheckAdapter(reply: ActionReply, tokenLifetimeMs: number) {
  if (tokenLifetimeMs < 180_000) return false;
  if (reply.status >= 500) return true;
  const feed = reply.body as { ok?: boolean; unchanged?: boolean; value?: { data?: { isOwner?: boolean } } } | null;
  return (
    reply.status === 200 && feed?.ok === true && (feed.unchanged === true || feed.value?.data?.isOwner === true)
  );
}

/** Only the gateway can initiate a code-only rollout. No client-supplied cursor or destination. */
export async function updateAdapter(
  deps: SetupDeps,
  workspaceId: string,
  host: string,
  { pause = sleep, expiresAt = Infinity } = {},
) {
  const now = deps.now ?? Date.now;
  const deadline = Math.min(now() + 190_000, expiresAt - 85_000);
  const plan = await planUpdate(deps, workspaceId, host);
  if (!plan) return;
  const { ids, route, previous } = plan;
  const fn = () => deps.zo<FunctionState>("zo.function.get", { function_id: ids.functionId });
  const active = await deps.health(host, workspaceId);
  if (active?.version !== plan.health.version || active.moving || now() >= deadline) return;

  // Use the installer's upload/build steps only. Stop before its activation,
  // migration and resource cleanup paths. Keep time for verification and rollback.
  let cursor: SetupCursor = { ids };
  // Pin the preflight client list and installation identity throughout staging.
  const staging = { ...deps, health: async () => plan.health };
  while (!cursor.deploymentId) {
    if (now() >= deadline) throw new Error("Adapter build timed out");
    const result = await advanceSetup(staging, workspaceId, cursor);
    if (result.state === "ready") return;
    if (result.state !== "working" || !["build", "start"].includes(result.step))
      throw new Error("Adapter staging failed");
    cursor = result.cursor;
    await pause(result.waitMs);
  }
  const candidate = cursor.deploymentId;
  let state = await fn();
  for (;;) {
    if (state.active_deployment_id !== previous) return;
    const deployment = state.deployments?.find((item) => item.id === candidate);
    if (!deployment || /fail|cancel|error/.test(deployment.status) || now() >= deadline)
      throw new Error("Adapter did not start");
    if (deployment.status === "ready") break;
    await pause(3000);
    state = await fn();
  }

  const activate = (deploymentId: string, revision: number) =>
    deps.zo("zo.function.activate", {
      function_id: ids.functionId,
      deployment_id: deploymentId,
      expected_revision: revision,
    });
  const point = async (current: Route, deploymentId: string) => {
    const next = await deps.zo<Route>("zo.website_route.update", {
      website_id: ids.websiteId,
      route_id: current.id,
      expected_revision: current.revision,
      target: { ...route.target, deployment_id: deploymentId },
    });
    if (next.state !== "published")
      await deps.zo("zo.website_route.publish", {
        website_id: ids.websiteId,
        route_id: current.id,
        expected_revision: next.revision,
      });
  };
  // Other owners and other gateway instances can race us. Never repoint a changed route.
  const current = await rootRoute(deps.zo, ids.websiteId);
  if (current?.id !== route.id || current.revision !== route.revision || now() >= deadline) return;
  try {
    await activate(candidate, state.revision);
    type Run = {
      run_id?: string;
      status?: string;
      state?: string;
      result_available?: boolean;
      result?: { ok?: boolean; result?: { studioId?: string; posts?: unknown } };
    };
    let run = await deps.zo<Run>("zo.function.invoke", {
      function_id: ids.functionId,
      contract_version: 1,
      input: { action: "cloud.state.read", input: { limit: 1 } },
    });
    const runId = run.run_id;
    while (runId && now() < deadline + 25_000) {
      const state = run.state ?? run.status ?? "";
      if (!runPending(state) && !(state === "succeeded" && run.result_available === false)) break;
      await pause(1500);
      run = await deps.zo<Run>("zo.function.get_run", { function_id: ids.functionId, run_id: runId });
    }
    if (
      (run.state ?? run.status) !== "succeeded" ||
      run.result_available === false ||
      !run.result?.ok ||
      run.result.result?.studioId !== workspaceId ||
      !Array.isArray(run.result.result.posts) ||
      (await fn()).active_deployment_id !== candidate
    )
      throw new Error("Adapter feed check failed");
    await point(route, candidate);
    for (let i = 0; i < 4 && now() < deadline + 45_000; i++) {
      const check = await deps.health(host, workspaceId);
      if (
        check?.serves &&
        !check.moving &&
        check.version === cursor.version &&
        check.template === installMark(deps.template.digest)
      ) {
        await refreshInstalledGuide(deps);
        return;
      }
      await pause(1500);
    }
    throw new Error("Adapter route check failed");
  } catch (error) {
    const latest = await fn();
    if (latest.active_deployment_id === candidate) {
      await activate(previous, latest.revision);
      const live = await rootRoute(deps.zo, ids.websiteId);
      if (live?.id === route.id && live.target?.deployment_id === candidate) await point(live, previous);
    }
    throw error;
  }
}

const running = new Set<string>();
const checked = new Map<string, number>();

/** Coalesce reads across tabs. Only timestamps survive the request, never the owner's session. */
export function scheduleUpdate(workspaceId: string, personId: string, task: () => Promise<void>) {
  const key = JSON.stringify([workspaceId, personId]);
  if (running.has(workspaceId) || (checked.get(key) ?? 0) > Date.now()) return;
  running.add(workspaceId);
  return task()
    .catch(() => {
      console.warn("Cloud adapter update deferred. See Cloud health.");
    })
    .finally(() => {
      running.delete(workspaceId);
      if (checked.size >= 1024) checked.delete(checked.keys().next().value!);
      checked.set(key, Date.now() + 15 * 60_000);
    });
}
