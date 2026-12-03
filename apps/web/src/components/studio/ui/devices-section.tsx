"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AGENT_DEVICE_STATUS_LABELS,
  DEVICE_AGENT_MODEL_PATTERN,
  DEVICE_COPY,
  DEVICE_MODEL_CHOICES,
  channelTitle,
  deviceActionNote,
  deviceActionRunning,
  deviceAgentManaged,
  deviceAgentRunsLine,
  deviceAgentNeedsAttention,
  deviceAgentPaused,
  deviceAgentShownAccess,
  deviceAgentStatusLabel,
  deviceChannelPaused,
  deviceChannelStatusLabel,
  deviceCheckLines,
  deviceLastSeen,
  deviceOffersUpdate,
  deviceSettingNote,
  deviceStatus,
  deviceStatusLine,
  deviceUpdateState,
  deviceVersionLine,
  deviceRemovalDetail,
  deviceViewOnlyReason,
  fillDeviceCopy,
  type CloudActor,
  type DeviceActionRequest,
  type DeviceAgentAccess,
  type DeviceSettingValue,
  type OverviewDevice,
  type OverviewDeviceAction,
  type OverviewDeviceSetting,
} from "@zo-feed/contracts";
import { Icon, type Glyph } from "../icons";
import { pollBackoff, startPolling } from "../poll-activity";
import { Menu } from "./menu";
import { Avatar } from "./primitives";
import { Select } from "./select";
import { PRONTO_MAC_DOWNLOAD_LINK } from "../../../shared/pronto-mac-release";
import s from "../studio-app.module.css";

/** A compact outlined button, for a control on a row. */
const small = `${s.button} ${s.smallButton}`;

type Actions = (actionId: string, input?: Record<string, unknown>) => Promise<unknown>;
type DeviceChannel = OverviewDevice["channels"][number];
type DeviceAgent = OverviewDevice["agents"][number];

/**
 * How often an open Devices list checks the server (pronto-hub ticket 11).
 * It is the app's own polling (`poll-activity`): every few seconds while a
 * change is waiting for a Device or an action is under way, otherwise backing
 * off to `DEVICES_POLL_MAX_MS`, and not at all in a hidden tab or after ten
 * minutes without input. So a change made on iOS or on the Mac shows here
 * within `DEVICES_POLL_MAX_MS` at worst while someone is looking.
 */
export const DEVICES_POLL_WORKING_MS = 3_000;
export const DEVICES_POLL_MAX_MS = 15_000;

/** What the Owner's Devices are, as one value: iOS's `DevicesLoad` has the same states (ADR 0060). */
export type DevicesLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly devices: readonly OverviewDevice[] }
  /** The server tried and couldn't. */
  | { readonly kind: "unavailable" }
  /** A server from before Devices: nothing to show, and nothing is wrong. */
  | { readonly kind: "unsupported" };

/** What a channel's tag and Agents are now, as the hosts view returns them beside the Devices. */
export interface DeviceChannelBinding {
  readonly connectionId: string;
  readonly handle: string | null;
  readonly triggerAliases?: readonly string[];
  readonly agentRoute?: unknown;
  readonly handleReview?: "pending" | "confirmed" | "unconfigured";
}

/** Whether a Device still has something the Owner is waiting on: polling stays fast until it settles. */
export function devicesWorking(devices: readonly OverviewDevice[]): boolean {
  const waiting = (setting: Pick<OverviewDeviceSetting<unknown>, "status"> | undefined) =>
    setting?.status === "waiting";
  return devices.some(
    (device) =>
      waiting(device.update) ||
      deviceActionRunning(device.healthCheck) ||
      device.channels.some((channel) => waiting(channel.running) || deviceActionRunning(channel.restart)) ||
      device.agents.some(
        (agent) =>
          waiting(agent.settings.running) ||
          waiting(agent.settings.model) ||
          waiting(agent.settings.access) ||
          deviceActionRunning(agent.restart),
      ),
  );
}

/** What the server said when it refused, or the fallback. The demo answers with a plain message. */
function refusal(failure: unknown, fallback: string): string {
  const error = (failure as { actionError?: { remediation?: unknown; code?: unknown; message?: unknown } }).actionError;
  if (typeof error?.remediation === "string") return error.remediation;
  if (error?.code === "demo_unavailable" && typeof error.message === "string") return error.message;
  return fallback;
}

/**
 * The Owner's Devices, kept fresh while the screen is open. `initial` is what
 * the overview already loaded; after that the lighter hosts view is read on
 * the app's polling rules. Every write goes to `channel.settings.update`, the
 * same record iOS and Zo Feed for Mac edit, and is followed by a read.
 */
export function useDevices(
  actions: Actions,
  options: {
    readonly enabled: boolean;
    readonly initial: DevicesLoad;
    /** Each read also carries this Studio's channel tags and Agents. */
    readonly onBindings?: (bindings: readonly DeviceChannelBinding[]) => void;
  },
) {
  const { enabled, initial, onBindings } = options;
  const [load, setLoad] = useState<DevicesLoad>(initial);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  // What the overview loaded replaces the placeholder once; later reads are this hook's own.
  const adopted = useRef(false);
  useEffect(() => {
    if (adopted.current || initial.kind === "loading") return;
    adopted.current = true;
    setLoad(initial);
  }, [initial]);
  const bindings = useRef(onBindings);
  useEffect(() => {
    bindings.current = onBindings;
  }, [onBindings]);
  // Only the newest read applies, so a slow one never undoes a later change.
  const generation = useRef(0);
  const refresh = useCallback(async (): Promise<boolean> => {
    const token = ++generation.current;
    let value: { data?: { devices?: readonly OverviewDevice[]; bindings?: readonly DeviceChannelBinding[] } };
    try {
      value = (await actions("channel.settings.read", { payload: { view: "hosts" } })) as typeof value;
    } catch {
      // What is shown stays; a list that never loaded says so.
      if (token === generation.current && loadRef.current.kind === "loading") setLoad({ kind: "unavailable" });
      return false;
    }
    if (token !== generation.current) return false;
    const devices = value.data?.devices;
    if (devices === undefined) {
      setLoad({ kind: "unsupported" });
      return false;
    }
    const before = loadRef.current;
    const changed = before.kind !== "loaded" || JSON.stringify(before.devices) !== JSON.stringify(devices);
    if (changed) setLoad({ kind: "loaded", devices });
    if (value.data?.bindings !== undefined) bindings.current?.(value.data.bindings);
    return changed;
  }, [actions]);
  useEffect(() => {
    if (!enabled) return;
    return startPolling({
      check: refresh,
      wait: true,
      delay: (quiet) =>
        loadRef.current.kind === "loaded" && devicesWorking(loadRef.current.devices)
          ? DEVICES_POLL_WORKING_MS
          : Math.min(DEVICES_POLL_MAX_MS, pollBackoff(quiet)),
    });
  }, [enabled, refresh]);
  const update = useCallback(
    async (payload: Record<string, unknown>) => {
      try {
        return await actions("channel.settings.update", { payload });
      } finally {
        // Whatever happened, show what the record says now.
        await refresh();
      }
    },
    [actions, refresh],
  );
  return {
    load,
    refresh,
    set: (hostId: string, setting: DeviceSettingValue) => update({ scope: "device_setting", hostId, setting }),
    act: (hostId: string, action: DeviceActionRequest) => update({ scope: "device_action", hostId, action }),
    rename: (hostId: string, name: string) => update({ scope: "channel_host", hostId, name }),
    remove: async (hostId: string, deleteAgentContacts: boolean) => {
      await update({
        scope: "channel_host",
        hostId,
        status: "removed",
        ...(deleteAgentContacts ? { deleteAgentContacts } : {}),
      });
    },
  };
}

export type DevicesApi = ReturnType<typeof useDevices>;

const providerGlyphs: Record<string, Glyph> = { imessage: "imessage", whatsapp: "whatsapp", slack: "slack" };
const runtimeGlyphs: Record<string, Glyph> = { claude: "claude", codex: "openai" };

/** A Slack workspace is its own channel, so it is named; the others are their provider (`channelTitle`). */
export function deviceChannelName(channel: Pick<DeviceChannel, "provider" | "name">): string {
  return channelTitle(channel);
}

/**
 * What one Device card is doing, as one value (ADR 0060). iOS's `DeviceFlow`
 * has the same states and one more, for the editor it presents itself; here
 * Connections presents the channel editor. A request names the control that
 * made it, so its failure shows beside that control and nowhere else.
 */
type DeviceFlow =
  | { kind: "idle" }
  | { kind: "renaming"; text: string; saving: boolean; error?: string }
  | { kind: "enteringModel"; agentId: string; text: string }
  | { kind: "confirmingRemoval"; deleteContacts: boolean }
  | { kind: "removing"; deleteContacts: boolean }
  | { kind: "removeFailed"; deleteContacts: boolean; message: string };

type DeviceRequest = { key: string; state: "sending" } | { key: string; state: "failed"; message: string } | null;

/** The Studio's own record of an Agent: its Contact, when it is one here. */
export type DeviceAgentContact = (agentId: string) => CloudActor | undefined;

/**
 * The Owner's Devices (ADR 0065): one card per machine that stays on, with
 * its Channels and Agents, where the Macs section was (ADR 0063). A managed
 * Device takes every change here; a view-only one shows what is known.
 */
export function DevicesSection({
  api,
  prontoMacAvailable,
  editChannel,
  contact,
  onAgent,
}: {
  api: DevicesApi;
  /** Whether Zo Feed for Mac has a release to download yet. */
  prontoMacAvailable: boolean;
  /** Opens the tag-and-Agents editor for one of this Studio's channels; null when it isn't in this Studio. */
  editChannel: (connectionId: string) => (() => void) | null;
  /** The Agent's Contact in this Studio, for its avatar and its link. */
  contact?: DeviceAgentContact | undefined;
  /** Opens an Agent's Contact, as the Contacts list does. */
  onAgent?: ((agentId: string) => void) | undefined;
}) {
  const { load } = api;
  const [removed, setRemoved] = useState<string | null>(null);
  if (load.kind === "unsupported") return null;
  return (
    <section className={s.settingsSection} aria-labelledby="connections-devices">
      <h2 id="connections-devices">{DEVICE_COPY.heading}</h2>
      <p className={s.muted}>{DEVICE_COPY.description}</p>
      {load.kind === "loading" && (
        <div className={s.settingsRow} role="status">
          <span className={s.muted}>{DEVICE_COPY.loading}</span>
        </div>
      )}
      {load.kind === "unavailable" && (
        <div className={s.settingsRow}>
          <div>
            <span className={s.muted} role="alert">
              {DEVICE_COPY.unavailable}
            </span>
          </div>
          <button type="button" className={small} onClick={() => void api.refresh()}>
            {DEVICE_COPY.retry}
          </button>
        </div>
      )}
      {load.kind === "loaded" && load.devices.length === 0 && (
        <div className={s.settingsRow}>
          <Icon name="mac" size={24} />
          <div>
            <span className={s.muted}>{DEVICE_COPY.empty}</span>
          </div>
          {prontoMacAvailable && (
            <a className={small} href={PRONTO_MAC_DOWNLOAD_LINK}>
              {DEVICE_COPY.download} <Icon name="external" size={14} />
            </a>
          )}
        </div>
      )}
      {load.kind === "loaded" &&
        load.devices.map((device) => (
          <DeviceCard
            key={device.id}
            device={device}
            api={api}
            editChannel={editChannel}
            contact={contact}
            onAgent={onAgent}
            onRemoved={() => setRemoved(device.name)}
          />
        ))}
      {removed && (
        <p className={s.muted} role="status">
          {fillDeviceCopy(DEVICE_COPY.removed, { name: removed })}
        </p>
      )}
    </section>
  );
}

/** The dot beside a status word: answering, needs its Owner, or neither. */
function State({ state, children }: { state: "on" | "attention" | "idle"; children: ReactNode }) {
  return (
    <span className={s.itemState} data-state={state}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}

function DeviceCard({
  device,
  api,
  editChannel,
  contact,
  onAgent,
  onRemoved,
}: {
  device: OverviewDevice;
  api: DevicesApi;
  editChannel: (connectionId: string) => (() => void) | null;
  contact?: DeviceAgentContact | undefined;
  onAgent?: ((agentId: string) => void) | undefined;
  onRemoved: () => void;
}) {
  const [flow, setFlow] = useState<DeviceFlow>({ kind: "idle" });
  const [request, setRequest] = useState<DeviceRequest>(null);
  /** The Agents whose settings are open; each row's are closed until asked for. */
  const [open, setOpen] = useState<readonly string[]>([]);
  const managed = device.management === "managed" && device.hostId !== null;
  const hostId = device.hostId ?? "";
  const viewOnly = deviceViewOnlyReason(device);
  const sending = request?.state === "sending";
  /** Runs one change; a failure shows beside the control that asked. A second press while one is going is ignored by the disabled control. */
  const run = async (key: string, work: () => Promise<unknown>) => {
    setRequest({ key, state: "sending" });
    try {
      await work();
      setRequest(null);
    } catch (failure) {
      setRequest({ key, state: "failed", message: refusal(failure, DEVICE_COPY.actionFailed) });
    }
  };
  const failed = (key: string) => (request?.state === "failed" && request.key === key ? request.message : undefined);
  const set = (key: string, setting: DeviceSettingValue) => run(key, () => api.set(hostId, setting));
  const act = (key: string, action: DeviceActionRequest) => run(key, () => api.act(hostId, action));
  const status = deviceStatus(device);
  const seen = device.presence.connected === true ? undefined : deviceLastSeen(device.presence.lastSeenAt);
  const detail = [deviceStatusLine(device), deviceVersionLine(device), seen].filter(Boolean).join(" · ");
  const idle = flow.kind === "idle";
  const rename = async () => {
    if (flow.kind !== "renaming") return;
    const name = flow.text.trim();
    if (name === "" || name === device.name) {
      setFlow({ kind: "idle" });
      return;
    }
    setFlow({ ...flow, saving: true });
    try {
      await api.rename(hostId, name);
      setFlow({ kind: "idle" });
    } catch (failure) {
      setFlow({ kind: "renaming", text: flow.text, saving: false, error: refusal(failure, DEVICE_COPY.actionFailed) });
    }
  };
  const remove = async (deleteContacts: boolean) => {
    setFlow({ kind: "removing", deleteContacts });
    try {
      await api.remove(hostId, deleteContacts);
      onRemoved();
    } catch (failure) {
      setFlow({ kind: "removeFailed", deleteContacts, message: refusal(failure, DEVICE_COPY.removeFailed) });
    }
  };
  const update = deviceUpdateState(device);
  const healthNote = deviceActionNote(device.healthCheck, device, DEVICE_COPY.checking);
  const healthLines =
    device.healthCheck?.status === "done" ? deviceCheckLines(device.healthCheck.result, device, deviceChannelName) : [];
  const removing = flow.kind === "confirmingRemoval" || flow.kind === "removing" || flow.kind === "removeFailed";
  // Only the Agents Zo Feed runs here are this Device's to stop, or to delete with it.
  const ownAgents = device.agents.filter((agent) => deviceAgentManaged(device, agent));
  return (
    <article
      className={s.deviceCard}
      data-device={device.id}
      data-management={device.management}
      aria-label={device.name}
    >
      <header className={s.itemHead}>
        <Icon name={device.kind === "mac" ? "mac" : "machine"} size={24} />
        <div className={s.itemTitle}>
          {flow.kind === "renaming" ? (
            <form
              className={s.deviceInline}
              onSubmit={(event) => {
                event.preventDefault();
                void rename();
              }}
            >
              <input
                className={s.input}
                aria-label={DEVICE_COPY.renameLabel}
                value={flow.text}
                maxLength={160}
                autoFocus
                disabled={flow.saving}
                onChange={(event) => setFlow({ kind: "renaming", text: event.target.value, saving: false })}
              />
              <button type="submit" className={small} disabled={flow.saving || flow.text.trim() === ""}>
                {flow.saving ? DEVICE_COPY.saving : DEVICE_COPY.save}
              </button>
              <button type="button" className={small} disabled={flow.saving} onClick={() => setFlow({ kind: "idle" })}>
                {DEVICE_COPY.cancel}
              </button>
            </form>
          ) : (
            <strong>{device.name}</strong>
          )}
          <span className={s.itemFacts} data-status={status}>
            <State
              state={
                status === "online"
                  ? "on"
                  : status === "needsAttention" || status === "needsUpdate"
                    ? "attention"
                    : "idle"
              }
            >
              {detail}
            </State>
          </span>
          {flow.kind === "renaming" && flow.error && (
            <span className={s.deviceFailed} role="alert">
              {flow.error}
            </span>
          )}
        </div>
        {managed && (
          <Menu
            label={fillDeviceCopy(DEVICE_COPY.options, { name: device.name })}
            disabled={!idle}
            items={[
              {
                label: DEVICE_COPY.rename,
                icon: "compose",
                onSelect: () => setFlow({ kind: "renaming", text: device.name, saving: false }),
              },
              {
                label: DEVICE_COPY.checkHealth,
                icon: "health",
                disabled: sending || deviceActionRunning(device.healthCheck),
                onSelect: () => void act("device:health", { kind: "device", action: "health_check" }),
              },
              {
                label: DEVICE_COPY.remove,
                icon: "delete",
                destructive: true,
                separator: true,
                onSelect: () => setFlow({ kind: "confirmingRemoval", deleteContacts: false }),
              },
            ]}
          />
        )}
      </header>

      {/* An update that is waiting or failed, and what a health check found, stay on the card. */}
      {managed && update.kind !== "none" && update.kind !== "current" && (
        <div
          className={s.deviceUpdate}
          data-update={update.kind}
          role={update.kind === "updating" ? "status" : undefined}
        >
          <p className={update.kind === "failed" ? s.deviceFailed : s.deviceNote}>
            {update.text}
            {/* It needs the Mac's screen: the one thing to do is there. */}
            {update.kind === "needsOwner" && (
              <>
                {" "}
                <strong>{DEVICE_COPY.openOnMac}</strong>
              </>
            )}
          </p>
          {deviceOffersUpdate(update) && (
            <button
              type="button"
              className={small}
              disabled={sending}
              onClick={() => void set("device:update", { kind: "device", key: "update", value: true })}
            >
              <Icon name="refresh" size={14} /> {DEVICE_COPY.update}
            </button>
          )}
        </div>
      )}
      <Failure message={failed("device:update")} />
      {managed && healthNote && (
        <p
          className={
            healthNote.kind === "failed" || (healthNote.kind === "done" && healthNote.attention)
              ? s.deviceFailed
              : s.deviceNote
          }
          role="status"
          data-health={healthNote.kind}
        >
          {healthNote.text}
        </p>
      )}
      {managed && healthLines.length > 0 && (
        <ul className={s.deviceChecks} aria-label={DEVICE_COPY.checkHealth}>
          {healthLines.map((line) => (
            <li key={line.key} data-attention={line.attention}>
              <strong>{line.name}</strong> <span className={s.muted}>{line.text}</span>
            </li>
          ))}
        </ul>
      )}
      <Failure message={failed("device:health")} />

      {(device.kind === "mac" || device.channels.length > 0) && (
        <div className={s.deviceGroup} role="group" aria-label={`${DEVICE_COPY.channels}: ${device.name}`}>
          <h3>{DEVICE_COPY.channels}</h3>
          {device.channels.length === 0 && <p className={s.deviceNote}>{DEVICE_COPY.noChannels}</p>}
          {device.channels.map((channel) => {
            const paused = deviceChannelPaused(channel);
            const key = `channel:${channel.connectionId}`;
            const edit = managed ? editChannel(channel.connectionId) : null;
            return (
              <div className={s.deviceRow} key={channel.connectionId} data-channel={channel.connectionId}>
                <Icon name={providerGlyphs[channel.provider] ?? "link"} size={20} />
                <div className={s.itemTitle}>
                  <strong>{deviceChannelName(channel)}</strong>
                  <span className={s.itemFacts}>
                    <State state={paused ? "idle" : "on"}>{deviceChannelStatusLabel(channel)}</State>
                  </span>
                  <SettingNote
                    setting={channel.running}
                    device={device}
                    disabled={sending}
                    onRetry={
                      managed && channel.running
                        ? () =>
                            void set(`${key}:running`, {
                              kind: "channel",
                              id: channel.connectionId,
                              key: "running",
                              value: channel.running!.wanted,
                            })
                        : undefined
                    }
                  />
                  <ActionNote action={channel.restart} device={device} working={DEVICE_COPY.restarting} />
                  <Failure message={failed(`${key}:running`) ?? failed(`${key}:restart`)} />
                </div>
                {managed && (
                  <Menu
                    label={fillDeviceCopy(DEVICE_COPY.options, { name: deviceChannelName(channel) })}
                    disabled={sending}
                    items={[
                      ...(edit
                        ? [
                            {
                              label: DEVICE_COPY.tagAndAgents,
                              icon: "compose" as const,
                              disabled: !idle,
                              onSelect: edit,
                            },
                          ]
                        : []),
                      {
                        label: paused ? DEVICE_COPY.start : DEVICE_COPY.pause,
                        onSelect: () =>
                          void set(`${key}:running`, {
                            kind: "channel",
                            id: channel.connectionId,
                            key: "running",
                            value: paused,
                          }),
                      },
                      {
                        label: DEVICE_COPY.restart,
                        icon: "refresh",
                        disabled: paused || deviceActionRunning(channel.restart),
                        onSelect: () =>
                          void act(`${key}:restart`, { kind: "channel", id: channel.connectionId, action: "restart" }),
                      },
                    ]}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className={s.deviceGroup} role="group" aria-label={`${DEVICE_COPY.agents}: ${device.name}`}>
        <h3>{DEVICE_COPY.agents}</h3>
        {device.agents.length === 0 && <p className={s.deviceNote}>{DEVICE_COPY.noAgents}</p>}
        {device.agents.map((agent) => {
          const runs = deviceAgentManaged(device, agent);
          const paused = deviceAgentPaused(agent);
          const key = `agent:${agent.id}`;
          const actor = contact?.(agent.id);
          const shown = open.includes(agent.id);
          const attention = deviceAgentNeedsAttention(agent);
          const label = deviceAgentStatusLabel(agent);
          const facts = [
            deviceAgentRunsLine(agent),
            // It runs on this Mac by itself: Zo Feed shows it and doesn't manage it.
            managed && !runs ? DEVICE_COPY.agentNotManaged : undefined,
          ].filter((fact): fact is string => fact !== undefined);
          const identity = (
            <>
              {actor ? (
                <Avatar actor={actor} size={28} />
              ) : (
                <Icon name={runtimeGlyphs[agent.runtime ?? ""] ?? "agent"} size={20} />
              )}
              <span className={s.itemTitle}>
                <strong>{actor?.name ?? agent.name}</strong>
                <span className={s.itemFacts}>
                  <State state={attention ? "attention" : label === AGENT_DEVICE_STATUS_LABELS.running ? "on" : "idle"}>
                    {label}
                  </State>
                  {facts.map((fact) => (
                    <span key={fact}>{fact}</span>
                  ))}
                </span>
              </span>
            </>
          );
          return (
            <div
              className={s.deviceAgent}
              key={agent.id}
              data-agent={agent.id}
              data-agent-management={runs ? "managed" : "view_only"}
            >
              <div className={s.deviceRow}>
                {/* An Agent that is a Contact here opens that Contact, as the Contacts list does. */}
                {actor && onAgent ? (
                  <button
                    type="button"
                    className={s.deviceAgentLink}
                    aria-label={fillDeviceCopy(DEVICE_COPY.openContact, { name: actor.name })}
                    onClick={() => onAgent(agent.id)}
                  >
                    {identity}
                  </button>
                ) : (
                  <div className={s.deviceAgentLink}>{identity}</div>
                )}
                {runs && (
                  <button
                    type="button"
                    className={s.iconButton}
                    aria-expanded={shown}
                    aria-controls={`device-agent-${device.id}-${agent.id}`}
                    aria-label={fillDeviceCopy(DEVICE_COPY.agentSettings, { name: agent.name })}
                    data-open={shown}
                    onClick={() =>
                      setOpen((current) => (shown ? current.filter((id) => id !== agent.id) : [...current, agent.id]))
                    }
                  >
                    <Icon name="chevron" size={18} />
                  </button>
                )}
              </div>
              <div className={s.deviceAgentNotes}>
                {attention && (
                  <span className={s.deviceNote}>
                    <strong>{DEVICE_COPY.openOnMac}</strong>
                  </span>
                )}
                {/* While its settings are closed, a change that is waiting or failed still says so. */}
                {runs && !shown && (
                  <>
                    <SettingNote
                      setting={agent.settings.model}
                      device={device}
                      disabled={sending}
                      onRetry={
                        agent.settings.model
                          ? () =>
                              void set(`${key}:model`, {
                                kind: "agent",
                                id: agent.id,
                                key: "model",
                                value: agent.settings.model!.wanted,
                              })
                          : undefined
                      }
                    />
                    <SettingNote
                      setting={agent.settings.access}
                      device={device}
                      disabled={sending}
                      onRetry={
                        agent.settings.access
                          ? () =>
                              void set(`${key}:access`, {
                                kind: "agent",
                                id: agent.id,
                                key: "access",
                                value: agent.settings.access!.wanted,
                              })
                          : undefined
                      }
                    />
                  </>
                )}
                <SettingNote
                  setting={agent.settings.running}
                  device={device}
                  disabled={sending}
                  onRetry={
                    runs && agent.settings.running
                      ? () =>
                          void set(`${key}:running`, {
                            kind: "agent",
                            id: agent.id,
                            key: "running",
                            value: agent.settings.running!.wanted,
                          })
                      : undefined
                  }
                />
                <ActionNote action={agent.restart} device={device} working={DEVICE_COPY.restarting} />
                <Failure
                  message={
                    failed(`${key}:running`) ??
                    failed(`${key}:restart`) ??
                    failed(`${key}:model`) ??
                    failed(`${key}:access`)
                  }
                />
              </div>
              {runs && shown && (
                <div
                  className={s.deviceAgentPanel}
                  id={`device-agent-${device.id}-${agent.id}`}
                  role="group"
                  aria-label={fillDeviceCopy(DEVICE_COPY.agentSettings, { name: agent.name })}
                >
                  <DeviceAgentSettings
                    agent={agent}
                    device={device}
                    disabled={sending}
                    entering={flow.kind === "enteringModel" && flow.agentId === agent.id ? flow.text : undefined}
                    onEnter={(text) =>
                      setFlow(
                        text === undefined ? { kind: "idle" } : { kind: "enteringModel", agentId: agent.id, text },
                      )
                    }
                    onSet={(setting) => void set(`${key}:${setting.key}`, setting)}
                  />
                  <div className={s.deviceControls}>
                    <button
                      type="button"
                      className={small}
                      disabled={sending}
                      onClick={() =>
                        void set(`${key}:running`, { kind: "agent", id: agent.id, key: "running", value: paused })
                      }
                    >
                      {paused ? DEVICE_COPY.start : DEVICE_COPY.pause}
                    </button>
                    <button
                      type="button"
                      className={small}
                      disabled={sending || paused || deviceActionRunning(agent.restart)}
                      onClick={() => void act(`${key}:restart`, { kind: "agent", id: agent.id, action: "restart" })}
                    >
                      {DEVICE_COPY.restart}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {managed && removing && (
        <div
          role="group"
          aria-label={fillDeviceCopy(DEVICE_COPY.removeQuestion, { name: device.name })}
          className={s.deviceConfirm}
        >
          <p>
            <strong>{fillDeviceCopy(DEVICE_COPY.removeQuestion, { name: device.name })}</strong>
          </p>
          <p>{deviceRemovalDetail(device, ownAgents.length > 0)}</p>
          {ownAgents.length > 0 && (
            <label className={s.deviceCheckbox}>
              <input
                type="checkbox"
                checked={flow.deleteContacts}
                disabled={flow.kind === "removing"}
                onChange={(event) => setFlow({ kind: "confirmingRemoval", deleteContacts: event.target.checked })}
              />
              <span>
                {DEVICE_COPY.removeContacts}
                <span className={s.muted}>{DEVICE_COPY.removeContactsDetail}</span>
              </span>
            </label>
          )}
          {flow.kind === "removeFailed" && (
            <span className={s.deviceFailed} role="alert">
              {flow.message}
            </span>
          )}
          <div className={s.deviceControls}>
            <button
              type="button"
              className={small}
              disabled={flow.kind === "removing"}
              onClick={() => setFlow({ kind: "idle" })}
            >
              {DEVICE_COPY.cancel}
            </button>
            <button
              type="button"
              className={`${small} ${s.deviceDanger}`}
              disabled={flow.kind === "removing"}
              onClick={() => void remove(flow.deleteContacts)}
            >
              {flow.kind === "removing"
                ? DEVICE_COPY.removing
                : flow.deleteContacts
                  ? DEVICE_COPY.removeConfirmWithContacts
                  : DEVICE_COPY.removeConfirm}
            </button>
          </div>
        </div>
      )}

      {/* One muted note per card: why it offers no controls, or what only the Mac's own screen does. */}
      <p className={s.deviceFootnote}>{viewOnly ?? DEVICE_COPY.openOnMacDetail}</p>
    </article>
  );
}

function Failure({ message }: { message: string | undefined }) {
  return message ? (
    <span className={s.deviceFailed} role="alert">
      {message}
    </span>
  ) : null;
}

/**
 * A setting's apply status, quiet while it waits and plain when it failed, with Try again.
 * Full access its Mac is holding (ADR 0073) says where it is turned on, and offers nothing to retry.
 */
function SettingNote({
  setting,
  device,
  onRetry,
  disabled,
}: {
  setting: Pick<OverviewDeviceSetting<unknown>, "status" | "failureCode"> | undefined;
  device: OverviewDevice;
  onRetry?: (() => void) | undefined;
  disabled?: boolean | undefined;
}) {
  const note = deviceSettingNote(setting, device);
  if (note === undefined) return null;
  if (note.kind === "waiting")
    return (
      <span className={s.deviceNote} role="status" data-apply="waiting">
        {note.text}
      </span>
    );
  if (note.kind === "needsMac")
    return (
      <span className={s.deviceNote} role="status" data-apply="needs-mac">
        <strong>{note.text}</strong>
      </span>
    );
  return (
    <span className={s.deviceFailed} role="status" data-apply="failed">
      {note.text}{" "}
      {onRetry && (
        <button type="button" className={s.deviceLink} disabled={disabled} onClick={onRetry}>
          {DEVICE_COPY.tryAgain}
        </button>
      )}
    </span>
  );
}

function ActionNote({
  action,
  device,
  working,
}: {
  action: OverviewDeviceAction | undefined;
  device: OverviewDevice;
  working: string;
}) {
  const note = deviceActionNote(action, device, working);
  if (note === undefined) return null;
  return (
    <span className={note.kind === "failed" ? s.deviceFailed : s.deviceNote} role="status" data-action={note.kind}>
      {note.text}
    </span>
  );
}

const OTHER_MODEL = "\u0000other";

/**
 * An Agent's model and access on the Device that runs it: the same two
 * settings from the Devices list and from the Agent's Edit contact page.
 */
export function DeviceAgentSettings({
  agent,
  device,
  entering,
  onEnter,
  onSet,
  disabled,
}: {
  agent: DeviceAgent;
  device: OverviewDevice;
  /** The model name being typed, when the Owner chose Other…. */
  entering: string | undefined;
  onEnter: (text: string | undefined) => void;
  onSet: (setting: Extract<DeviceSettingValue, { kind: "agent"; key: "model" | "access" }>) => void;
  disabled?: boolean | undefined;
}) {
  // What the Owner wants is what the control shows, as soon as it is asked for; the note says whether the Device has it yet.
  const model = agent.settings.model === undefined ? agent.model : agent.settings.model.wanted;
  // Except full access its Mac is holding: that Agent is still contained, and the control says so (ADR 0073).
  const access: DeviceAgentAccess = deviceAgentShownAccess(agent);
  const choices = DEVICE_MODEL_CHOICES[agent.runtime ?? ""] ?? [];
  const listed = model === null || choices.includes(model);
  const modelId = `device-model-${device.id}-${agent.id}`;
  const accessId = `device-access-${device.id}-${agent.id}`;
  const valid = entering !== undefined && DEVICE_AGENT_MODEL_PATTERN.test(entering.trim());
  return (
    <div className={s.deviceSettings}>
      <label htmlFor={modelId}>{DEVICE_COPY.model}</label>
      <Select
        compact
        id={modelId}
        disabled={disabled}
        value={entering !== undefined ? OTHER_MODEL : (model ?? "")}
        onChange={(event) => {
          const choice = event.target.value;
          if (choice === OTHER_MODEL) {
            onEnter(listed ? "" : (model ?? ""));
            return;
          }
          onEnter(undefined);
          onSet({ kind: "agent", id: agent.id, key: "model", value: choice === "" ? null : choice });
        }}
      >
        <option value="">{DEVICE_COPY.defaultModel}</option>
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
        {!listed && model !== null && <option value={model}>{model}</option>}
        <option value={OTHER_MODEL}>{DEVICE_COPY.otherModel}</option>
      </Select>
      {entering !== undefined && (
        <form
          className={s.deviceInline}
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            onEnter(undefined);
            onSet({ kind: "agent", id: agent.id, key: "model", value: entering.trim() });
          }}
        >
          <input
            className={s.input}
            aria-label={DEVICE_COPY.modelName}
            placeholder={DEVICE_COPY.modelName}
            value={entering}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(event) => onEnter(event.target.value)}
          />
          <button type="submit" className={small} disabled={disabled || !valid}>
            {DEVICE_COPY.setModel}
          </button>
          <button type="button" className={small} onClick={() => onEnter(undefined)}>
            {DEVICE_COPY.cancel}
          </button>
          <span className={s.muted}>{DEVICE_COPY.modelHint}</span>
        </form>
      )}
      <SettingNote
        setting={agent.settings.model}
        device={device}
        disabled={disabled}
        onRetry={
          agent.settings.model
            ? () => onSet({ kind: "agent", id: agent.id, key: "model", value: agent.settings.model!.wanted })
            : undefined
        }
      />
      <label htmlFor={accessId}>{DEVICE_COPY.access}</label>
      <Select
        compact
        id={accessId}
        disabled={disabled}
        value={access}
        onChange={(event) =>
          onSet({
            kind: "agent",
            id: agent.id,
            key: "access",
            value: event.target.value === "contained" ? "contained" : "full",
          })
        }
      >
        <option value="contained">{DEVICE_COPY.accessContained}</option>
        <option value="full">{DEVICE_COPY.accessFull}</option>
      </Select>
      <span className={s.muted}>{fillDeviceCopy(DEVICE_COPY.accessDetail, { name: device.name })}</span>
      <SettingNote
        setting={agent.settings.access}
        device={device}
        disabled={disabled}
        onRetry={
          agent.settings.access
            ? () => onSet({ kind: "agent", id: agent.id, key: "access", value: agent.settings.access!.wanted })
            : undefined
        }
      />
    </div>
  );
}

/**
 * The Agent's model and access on its Edit contact page, for an Agent a
 * managed Device runs: the same settings as in the Devices list. Renders
 * nothing for an Agent that runs somewhere Zo Feed doesn't manage.
 */
export function ContactDeviceSettings({ actions, agentId }: { actions: Actions; agentId: string }) {
  const api = useDevices(actions, { enabled: true, initial: { kind: "loading" } });
  const { refresh } = api;
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const [entering, setEntering] = useState<string | undefined>(undefined);
  const [request, setRequest] = useState<DeviceRequest>(null);
  if (api.load.kind !== "loaded") return null;
  const device = api.load.devices.find((candidate) =>
    candidate.agents.some((agent) => agent.id === agentId && deviceAgentManaged(candidate, agent)),
  );
  const agent = device?.agents.find(({ id }) => id === agentId);
  if (device === undefined || agent === undefined) return null;
  return (
    <section className={s.field} aria-label={DEVICE_COPY.heading}>
      <h3 className={s.sectionLabel}>{fillDeviceCopy(DEVICE_COPY.runsOn, { name: device.name })}</h3>
      <DeviceAgentSettings
        agent={agent}
        device={device}
        entering={entering}
        onEnter={setEntering}
        disabled={request?.state === "sending"}
        onSet={(setting) => {
          setRequest({ key: setting.key, state: "sending" });
          void api.set(device.hostId!, setting).then(
            () => setRequest(null),
            (failure: unknown) =>
              setRequest({ key: setting.key, state: "failed", message: refusal(failure, DEVICE_COPY.actionFailed) }),
          );
        }}
      />
      <Failure message={request?.state === "failed" ? request.message : undefined} />
    </section>
  );
}
