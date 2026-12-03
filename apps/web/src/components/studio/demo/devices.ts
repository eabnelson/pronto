import {
  DEVICE_ACCESS_NEEDS_MAC,
  deviceActionRequestSchema,
  deviceSettingValueSchema,
  type DeviceActionResult,
  type OverviewDevice,
  type OverviewDeviceAction,
  type OverviewDeviceSetting,
} from "@zo-feed/contracts";

/**
 * The demo's Devices as the server would keep them (ADR 0065): the same
 * settings and actions `channel.settings.update` takes, simulated. A change
 * waits for a moment, as it does while a real Mac applies it, and then reads
 * as applied (full access for an Agent reads as held by its Mac, ADR 0073); an action is refused while one is under way and then answers
 * once. Nothing here is a demo-only screen: Connections renders these through
 * the components the signed-in app uses.
 */

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Agent = Mutable<OverviewDevice["agents"][number]>;
type Channel = Mutable<OverviewDevice["channels"][number]>;
type Device = Mutable<Omit<OverviewDevice, "agents" | "channels">> & { agents: Agent[]; channels: Channel[] };

/** How long the demo's Mac takes to apply a change or finish an action. */
export const DEMO_DEVICE_DELAY_MS = 1_200;

export function createDemoDevices(initial: readonly OverviewDevice[], now: () => number = Date.now) {
  const devices = structuredClone(initial) as unknown as Device[];
  /** What settles when it is next read, once its time has come. */
  const pending: { at: number; settle: () => void }[] = [];
  const later = (settle: () => void) => {
    pending.push({ at: now() + DEMO_DEVICE_DELAY_MS, settle });
  };
  const settle = () => {
    const time = now();
    for (const entry of pending.filter(({ at }) => at <= time)) {
      pending.splice(pending.indexOf(entry), 1);
      entry.settle();
    }
  };
  const owned = (hostId: unknown): Device => {
    const device = devices.find((candidate) => candidate.hostId !== null && candidate.hostId === hostId);
    if (device === undefined) throw new Error("This Mac isn't one of yours, or it was already removed.");
    return device;
  };
  const next = <T>(current: OverviewDeviceSetting<T> | undefined, wanted: T): OverviewDeviceSetting<T> => ({
    wanted,
    revision: (current?.revision ?? 0) + 1,
    appliedRevision: current?.appliedRevision ?? null,
    status: "waiting",
  });
  const applied = <T>(setting: OverviewDeviceSetting<T>): OverviewDeviceSetting<T> => ({
    wanted: setting.wanted,
    revision: setting.revision,
    appliedRevision: setting.revision,
    status: "applied",
  });

  function health(device: Device): DeviceActionResult {
    const checks = [
      ...device.channels.map((channel) => ({
        kind: "channel" as const,
        id: channel.connectionId,
        status: "ok" as const,
        ...(channel.running?.wanted === false ? { code: "paused" } : {}),
      })),
      ...device.agents
        .filter(({ management }) => management !== "view_only")
        .map((agent) => ({
          kind: "agent" as const,
          id: agent.id,
          status: "ok" as const,
          ...(agent.state === "stopped" ? { code: "paused" } : {}),
        })),
    ];
    return { code: "healthy", checks };
  }

  return {
    list(): readonly OverviewDevice[] {
      settle();
      return structuredClone(devices) as unknown as OverviewDevice[];
    },

    rename(hostId: unknown, name: unknown) {
      const device = owned(hostId);
      const cleaned = typeof name === "string" ? name.trim() : "";
      if (cleaned === "" || cleaned.length > 160) throw new Error("Give the Device a name.");
      device.name = cleaned;
      return { host: { id: device.hostId, name: cleaned } };
    },

    /**
     * Removes the Mac; a view-only machine stays. Returns the Agents Zo Feed ran there, for the caller to
     * delete their Contacts; one that ran there by itself was never the Device's.
     */
    remove(hostId: unknown): readonly string[] {
      const device = owned(hostId);
      devices.splice(devices.indexOf(device), 1);
      return device.agents.filter(({ management }) => management !== "view_only").map(({ id }) => id);
    },

    set(hostId: unknown, raw: unknown) {
      const device = owned(hostId);
      const parsed = deviceSettingValueSchema.safeParse(raw);
      if (!parsed.success) throw new Error("That setting can't be changed here.");
      if (device.management !== "managed")
        throw new Error(
          "This Mac's Zo Feed is too old to take settings from here. Update Zo Feed on that Mac, then try again.",
        );
      const setting = parsed.data;
      const missing = () => new Error("This Device doesn't run that Channel or Agent.");
      let revision: number;
      if (setting.kind === "device") {
        device.update = next(device.update, true);
        revision = device.update.revision;
        // The Mac installs it, relaunches, and reports the version it now runs.
        later(() => {
          if (device.update?.revision !== revision) return;
          device.update = applied(device.update);
          if (device.release !== undefined) {
            device.prontoVersion = device.release.latestVersion;
            device.release = { latestVersion: device.release.latestVersion, current: true };
          }
        });
      } else if (setting.kind === "channel") {
        const channel = device.channels.find(({ connectionId }) => connectionId === setting.id);
        if (channel === undefined) throw missing();
        channel.running = next(channel.running, setting.value);
        revision = channel.running.revision;
        later(() => {
          if (channel.running?.revision === revision) channel.running = applied(channel.running);
        });
      } else {
        // An Agent that runs there by itself takes no settings, as on the server.
        const agent = device.agents.find(({ id, management }) => id === setting.id && management !== "view_only");
        if (agent === undefined) throw missing();
        if (setting.key === "running") {
          agent.settings = { ...agent.settings, running: next(agent.settings.running, setting.value) };
          revision = agent.settings.running!.revision;
          later(() => {
            if (agent.settings.running?.revision !== revision) return;
            agent.settings = { ...agent.settings, running: applied(agent.settings.running) };
            agent.state = setting.value ? "running" : "stopped";
            agent.connected = setting.value;
          });
        } else if (setting.key === "model") {
          agent.settings = { ...agent.settings, model: next(agent.settings.model, setting.value) };
          revision = agent.settings.model!.revision;
          later(() => {
            if (agent.settings.model?.revision !== revision) return;
            agent.settings = { ...agent.settings, model: applied(agent.settings.model) };
            agent.model = setting.value;
          });
        } else {
          agent.settings = { ...agent.settings, access: next(agent.settings.access, setting.value) };
          revision = agent.settings.access!.revision;
          later(() => {
            if (agent.settings.access?.revision !== revision) return;
            // Full access is turned on at the Mac, never from here (ADR 0073): the demo's Mac holds it, as a real one does.
            if (setting.value === "full" && agent.access !== "full") {
              agent.settings = {
                ...agent.settings,
                access: { ...agent.settings.access, status: "failed", failureCode: DEVICE_ACCESS_NEEDS_MAC },
              };
              return;
            }
            agent.settings = { ...agent.settings, access: applied(agent.settings.access) };
            agent.access = setting.value;
          });
        }
      }
      return { setting: { hostId: device.hostId, wanted: setting.value, revision, status: "waiting", changed: true } };
    },

    act(hostId: unknown, raw: unknown) {
      settle();
      const device = owned(hostId);
      const parsed = deviceActionRequestSchema.safeParse(raw);
      if (!parsed.success) throw new Error("That can't be done from here.");
      const action = parsed.data;
      const target:
        { healthCheck?: OverviewDeviceAction | undefined; restart?: OverviewDeviceAction | undefined } | undefined =
        action.kind === "device"
          ? device
          : action.kind === "channel"
            ? device.channels.find(({ connectionId }) => connectionId === action.id)
            : device.agents.find(({ id, management }) => id === action.id && management !== "view_only");
      if (target === undefined) throw new Error("This Device doesn't run that Channel or Agent.");
      const key = action.kind === "device" ? ("healthCheck" as const) : ("restart" as const);
      const current = target[key];
      // A repeat while one is under way is refused with a reason, as on the server.
      if (current?.status === "requested" || current?.status === "running") {
        throw new Error("That is already under way on this Device. Wait for it to finish, then try again.");
      }
      const asked: OverviewDeviceAction = {
        revision: (current?.revision ?? 0) + 1,
        status: "running",
        requestedAt: new Date(now()).toISOString(),
        settledAt: null,
      };
      target[key] = asked;
      later(() => {
        if (target[key]?.revision !== asked.revision) return;
        const settledAt = new Date(now()).toISOString();
        if (action.kind === "device") {
          target[key] = { ...asked, status: "done", settledAt, result: health(device) };
          return;
        }
        const paused =
          action.kind === "channel"
            ? (target as Channel).running?.wanted === false
            : (target as Agent).state === "stopped";
        target[key] = paused
          ? {
              ...asked,
              status: "failed",
              settledAt,
              failureCode: action.kind === "channel" ? "channel_paused" : "agent_paused",
            }
          : {
              ...asked,
              status: "done",
              settledAt,
              result: { code: action.kind === "agent" ? "restarting_after_run" : "restarted" },
            };
      });
      return { action: { hostId: device.hostId, target: action, revision: asked.revision, status: "requested" } };
    },
  };
}
