import { AGENT_DEVICE_STATUS_LABELS, agentDeviceStatus } from "./agent-device-status-label";
import { CHANNEL_STATUS_LABELS } from "./channel-status-label";
import {
  DEVICE_ACCESS_NEEDS_MAC,
  DEVICE_AGENT_ACCESS_DEFAULT,
  type DeviceActionResult,
  type DeviceAgentAccess,
} from "./devices";
import type { OverviewDevice, OverviewDeviceAction, OverviewDeviceSetting } from "./studio-overview";

/**
 * What Devices say on web and iOS (ADR 0065, pronto-hub tickets 11 and 12),
 * word for word. `apps/ios/scripts/generate-status-words.ts` writes every
 * string here into the shared Swift package (`DeviceCopy.swift` in ProntoKit),
 * and `check:ios` fails when the Swift copy drifts. `{name}` and the other
 * placeholders are filled by `fillDeviceCopy` here and `DeviceCopy.fill` there.
 *
 * The choices of which string to show are below; iOS mirrors them in
 * `DeviceView.swift`, and both are tested against the demo's Devices.
 */
export const DEVICE_COPY = {
  heading: "Devices",
  description: "The machines that stay on for you: each Mac that runs Zo Feed, with its channels and Agents.",
  loading: "Loading your Devices…",
  unavailable: "Your Devices couldn’t be loaded right now.",
  empty: "No Devices yet. Download Zo Feed on a Mac to turn on iMessage, WhatsApp or Slack, or to run an Agent there.",
  download: "Download Zo Feed",
  retry: "Try again",

  online: "Online",
  offline: "Offline",
  notSeen: "Not seen yet",
  statusUnknown: "Status unavailable",
  needsAttention: "Needs attention",
  needsUpdate: "Needs a Zo Feed update",
  version: "Zo Feed {version}",
  upToDate: "Up to date",
  updateAvailable: "Update available",
  update: "Update",
  updateReady: "Zo Feed {version} is ready for {name}. It installs by itself when nothing there is busy.",
  updating: "Updating {name}…",
  updateNeedsPermission: "Zo Feed {version} needs a new macOS permission on {name}.",
  updateNeedsRelink: "Zo Feed {version} needs an account linked again on {name}.",
  updateNeedsOwner: "Zo Feed {version} needs you at {name} to finish updating.",
  lastSeen: "Last seen {when}",
  lastSeenNow: "Seen just now",

  channels: "Channels",
  agents: "Agents",
  noChannels: "No channels on this Mac.",
  noAgents: "No Agents on this Mac.",
  agentOffline: "Offline",
  /** After what runs an Agent that this machine runs by itself, never added in Zo Feed for Mac. */
  agentNotManaged: "Not run by Zo Feed",
  agentSettings: "{name} settings",
  openContact: "Open {name}",
  options: "{name} options",
  defaultModel: "CLI default",
  otherModel: "Other…",
  modelName: "Model name",
  modelHint: "Any model its CLI accepts. It applies from its next run.",
  model: "Model",
  access: "Access",
  accessFull: "Full access",
  accessContained: "Contained",
  /** Under the access control: what each choice lets a run use, for whom, and what a waiting request leaves on the Mac. */
  accessDetail:
    "Contained runs use Zo Feed and the web. Full access also gives every request this Agent answers your shell and files on {name}: yours, and those of anyone who can use it, including people in a connected group chat. While a request waits on someone's answer, its model session stays in the CLI's history on {name} for up to 7 days, where full-access runs can read it.",
  /** Full access was asked for from here; the Agent stays contained until its Owner turns it on at the Mac. */
  accessNeedsMac: "Still contained. Turn on full access in Zo Feed on {name} to finish.",
  runsOn: "Runs on {name}",

  viewOnlyMachine: "This machine doesn’t run Zo Feed for Mac, so it’s shown here and managed on the machine itself.",
  viewOnlyOldPronto: "This Mac’s Zo Feed is from before Devices. Update Zo Feed on it to manage it from here.",
  openOnMac: "Open Zo Feed on this Mac",
  openOnMacDetail: "Linking an account and granting macOS permissions happen on the Mac’s own screen.",

  tagAndAgents: "Tag and Agents",
  pause: "Pause",
  start: "Start",
  restart: "Restart",
  checkHealth: "Check health",
  rename: "Rename",
  renameLabel: "Device name",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  done: "Done",
  setModel: "Set model",

  waitingOffline: "Waiting until {name} is back online.",
  applying: "Applying on {name}…",
  tryAgain: "Try again",

  restarting: "Restarting…",
  checking: "Checking…",
  asked: "Asked {name}…",

  remove: "Remove this Device",
  removeQuestion: "Remove {name}?",
  removeDetail:
    "{name} stops running your channels and Agents, and people who message its channels get no reply. " +
    "To use it again, set it up again in Zo Feed for Mac.",
  removeDetailNoAgents:
    "{name} stops running your channels, and people who message them get no reply. " +
    "To use it again, set it up again in Zo Feed for Mac.",
  // For a Device with a sign-in recorded on it (`signInRecorded`): removing it ends that sign-in, and the
  // access token the machine holds lasts ten minutes at most (ADR 0084). Not said of any other Device.
  removeDetailSignedOut:
    "{name} stops running your channels and Agents, and people who message its channels get no reply. " +
    "Zo Feed is signed out on it within ten minutes. To use it again, sign in and set it up again in Zo Feed for Mac.",
  removeDetailNoAgentsSignedOut:
    "{name} stops running your channels, and people who message them get no reply. " +
    "Zo Feed is signed out on it within ten minutes. To use it again, sign in and set it up again in Zo Feed for Mac.",
  removeContacts: "Also delete its Agents’ Contacts",
  removeContactsDetail: "Their Posts stay. Left off, the Contacts stay in your Studio and stop answering.",
  removeConfirm: "Remove",
  removeConfirmWithContacts: "Remove and delete Contacts",
  removing: "Removing…",
  removed: "Removed {name}.",
  removeFailed: "Couldn’t remove this Device. Try again.",
  actionFailed: "That didn’t work. Try again.",
} as const;

/**
 * Why a setting wasn't applied or an action didn't run, by the Device's
 * reason code. A code that isn't here reads as `other`.
 */
export const DEVICE_FAILURE_COPY = {
  timed_out: "{name} didn’t answer in time.",
  device_offline: "{name} is offline, so it wasn’t done.",
  agent_not_found: "{name} no longer runs that Agent.",
  channel_not_found: "{name} no longer runs that channel.",
  agent_paused: "It’s paused. Start it instead.",
  channel_paused: "It’s paused. Start it instead.",
  action_in_progress: "That is already under way on {name}.",
  agent_launch_failed: "{name} couldn’t start it.",
  launch_agent_unavailable: "{name} couldn’t restart its channels.",
  launch_agent_not_running: "{name} restarted its channels, but they didn’t come back. Open Zo Feed on this Mac.",
  full_disk_access_required: "Zo Feed needs Full Disk Access on {name}. Open Zo Feed on this Mac.",
  update_not_supported: "Update Zo Feed on {name} to do this from here.",
  update_needs_owner: "This update needs you at {name}. Open Zo Feed on this Mac.",
  update_app_not_running: "Zo Feed isn’t open on {name}. Open Zo Feed on this Mac.",
  update_setup_open: "A setup is open on {name}. Finish it there, then update.",
  update_download_failed: "{name} couldn’t download the update. It still runs the version it had.",
  update_install_failed: "{name} couldn’t install the update. It still runs the version it had.",
  full_access_needs_mac: "Still contained. Turn on full access in Zo Feed on {name} to finish.",
  setting_not_supported: "Update Zo Feed on {name} to do this from here.",
  action_not_supported: "Update Zo Feed on {name} to do this from here.",
  other: "{name} couldn’t do that.",
} as const;

/** What a finished action says, by its result code. `{count}` is how many checks need attention. */
export const DEVICE_RESULT_COPY = {
  restarted: "Restarted.",
  restarting_after_run: "Restarting once the run it’s on finishes.",
  healthy: "Everything is working.",
  needs_attention: "{count} need attention.",
  needs_attention_one: "1 needs attention.",
  other: "Done.",
} as const;

/** One line of a health check, by its code. A code that isn't here reads as `other`. */
export const DEVICE_CHECK_COPY = {
  ok: "Working",
  paused: "Paused",
  host_stopped: "Zo Feed isn’t running its channels. Open Zo Feed on this Mac.",
  full_disk_access_required: "Needs Full Disk Access. Open Zo Feed on this Mac.",
  credential_store_inaccessible: "The Keychain is locked. Open Zo Feed on this Mac.",
  runtime_command_missing: "Its CLI wasn’t found on this Mac.",
  agent_revoked: "Its access was removed. Open Zo Feed on this Mac to connect it again.",
  credential_missing: "Its credential is missing. Open Zo Feed on this Mac to connect it again.",
  other: "Needs attention. Open Zo Feed on this Mac.",
  thisDevice: "This Mac",
} as const;

/** The model names Claude Code takes by alias, offered beside its own default; any other CLI's are typed. */
export const DEVICE_MODEL_CHOICES: Readonly<Record<string, readonly string[]>> = {
  claude: ["opus", "sonnet", "haiku"],
};

export function fillDeviceCopy(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{([a-z]+)\}/gu, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

function lookup<T extends { readonly other: string }>(table: T, code: string | undefined): string {
  return code !== undefined && Object.hasOwn(table, code)
    ? (table as unknown as Record<string, string>)[code]!
    : table.other;
}

/** Why something failed on a Device, in plain words. */
export function deviceFailureMessage(code: string | undefined, name: string): string {
  return fillDeviceCopy(lookup(DEVICE_FAILURE_COPY, code), { name });
}

type DeviceChannel = OverviewDevice["channels"][number];
type DeviceAgent = OverviewDevice["agents"][number];

export type DeviceStatus = "online" | "offline" | "notSeen" | "statusUnknown" | "needsAttention" | "needsUpdate";

/** An Agent's status on its Device, in the generated status words. */
export function deviceAgentStatusLabel(agent: Pick<DeviceAgent, "state" | "reason" | "connected">): string {
  // A view-only Device's Agent reports no state: it is connected, or it isn't.
  if (agent.state === null) return agent.connected ? AGENT_DEVICE_STATUS_LABELS.running : DEVICE_COPY.agentOffline;
  return AGENT_DEVICE_STATUS_LABELS[agentDeviceStatus(agent.state, agent.reason)];
}

/** The CLIs an Agent runs on, by the name people know them. */
export const DEVICE_RUNTIME_NAMES: Readonly<Record<string, string>> = { claude: "Claude Code", codex: "Codex" };

/**
 * Whether Zo Feed runs this Agent on this Device, so its model, access, Pause
 * and Restart are offered. An Agent the machine runs by itself is shown under
 * its Device and takes no settings (`management: "view_only"`).
 */
export function deviceAgentManaged(
  device: Pick<OverviewDevice, "management" | "hostId">,
  agent: Pick<DeviceAgent, "management">,
): boolean {
  return device.management === "managed" && device.hostId !== null && agent.management !== "view_only";
}

/** What runs an Agent: "Codex", or "Claude Code · sonnet". Undefined when it didn't say. */
export function deviceAgentRunsLine(agent: Pick<DeviceAgent, "runtime" | "model" | "settings">): string | undefined {
  const runtime = agent.runtime ? (DEVICE_RUNTIME_NAMES[agent.runtime] ?? agent.runtime) : undefined;
  const model = agent.settings.model === undefined ? agent.model : agent.settings.model.wanted;
  const line = [runtime, model].filter(Boolean).join(" · ");
  return line === "" ? undefined : line;
}

/**
 * The access an Agent's control shows (ADR 0073). What the Owner asked for,
 * as soon as it is asked, except a raise its Mac is holding: that Agent is
 * still contained, and the control says so. With nothing known, contained.
 */
export function deviceAgentShownAccess(agent: Pick<DeviceAgent, "access" | "settings">): DeviceAgentAccess {
  const setting = agent.settings.access;
  if (setting === undefined) return agent.access ?? DEVICE_AGENT_ACCESS_DEFAULT;
  if (setting.status === "failed" && setting.failureCode === DEVICE_ACCESS_NEEDS_MAC) return "contained";
  return setting.wanted;
}

/** Whether an Agent on a Device needs its Owner (its access was removed, its CLI is gone, it failed). */
export function deviceAgentNeedsAttention(agent: Pick<DeviceAgent, "state" | "reason">): boolean {
  if (agent.state === null) return false;
  const status = agentDeviceStatus(agent.state, agent.reason);
  return (
    status === "accessRemoved" || status === "cliMissing" || status === "cliSignedOut" || status === "needsAttention"
  );
}

/** Whether the Owner paused it and the Device did: a paused Agent or Channel offers Start. */
export function deviceAgentPaused(agent: Pick<DeviceAgent, "state" | "settings">): boolean {
  return agent.settings.running === undefined ? agent.state === "stopped" : !agent.settings.running.wanted;
}

export function deviceChannelPaused(channel: Pick<DeviceChannel, "running">): boolean {
  return channel.running?.wanted === false;
}

/** A Channel's status on its Device, in the generated status words. Only active channels are listed on one. */
export function deviceChannelStatusLabel(channel: Pick<DeviceChannel, "running">): string {
  return deviceChannelPaused(channel) ? CHANNEL_STATUS_LABELS.paused : CHANNEL_STATUS_LABELS.active;
}

export function deviceStatus(device: OverviewDevice): DeviceStatus {
  if (device.kind === "mac" && device.management === "view_only") return "needsUpdate";
  if (device.presence.connected === null) return device.presence.lastSeenAt === null ? "notSeen" : "statusUnknown";
  if (!device.presence.connected) return device.presence.lastSeenAt === null ? "notSeen" : "offline";
  return device.agents.some(deviceAgentNeedsAttention) ? "needsAttention" : "online";
}

/**
 * What a Device says about updating (pronto-hub ticket 13), as one value:
 * - `none`: nothing to say (no version, or nothing is known about the newest release);
 * - `current`: it runs the newest release;
 * - `available`: an update is waiting for it, and **Update** installs it there;
 * - `updating`: the Owner pressed Update and the Device hasn't answered;
 * - `failed`: it couldn't, with why, and **Update** tries again;
 * - `needsOwner`: the release needs the Owner at the Mac, where it is installed.
 */
export type DeviceUpdateState =
  | { readonly kind: "none" }
  | { readonly kind: "current" }
  | { readonly kind: "available"; readonly text: string }
  | { readonly kind: "updating"; readonly text: string }
  | { readonly kind: "failed"; readonly text: string }
  | { readonly kind: "needsOwner"; readonly text: string };

export function deviceUpdateState(
  device: Pick<OverviewDevice, "name" | "presence" | "management" | "update" | "release">,
): DeviceUpdateState {
  if (device.management !== "managed") return { kind: "none" };
  const { release, update, name } = device;
  if (release?.current === true) return { kind: "current" };
  // Asked for: under way until the Device answers, whatever is known about the release.
  if (update?.status === "waiting") {
    return {
      kind: "updating",
      text: fillDeviceCopy(device.presence.connected === false ? DEVICE_COPY.waitingOffline : DEVICE_COPY.updating, {
        name,
      }),
    };
  }
  if (release === undefined) {
    return update?.status === "failed"
      ? { kind: "failed", text: deviceFailureMessage(update.failureCode, name) }
      : { kind: "none" };
  }
  if (release.needsOwner !== undefined) {
    const text =
      release.needsOwner === "permission"
        ? DEVICE_COPY.updateNeedsPermission
        : release.needsOwner === "relink"
          ? DEVICE_COPY.updateNeedsRelink
          : DEVICE_COPY.updateNeedsOwner;
    return { kind: "needsOwner", text: fillDeviceCopy(text, { version: release.latestVersion, name }) };
  }
  if (update?.status === "failed") return { kind: "failed", text: deviceFailureMessage(update.failureCode, name) };
  return { kind: "available", text: fillDeviceCopy(DEVICE_COPY.updateReady, { version: release.latestVersion, name }) };
}

/** Whether **Update** is offered: an update is waiting, or the last try failed. */
export function deviceOffersUpdate(state: DeviceUpdateState): boolean {
  return state.kind === "available" || state.kind === "failed";
}

/** The Device's version, and whether it is current when that is known: "Zo Feed 0.1.512 · Up to date". */
export function deviceVersionLine(device: Pick<OverviewDevice, "prontoVersion" | "release">): string | undefined {
  if (!device.prontoVersion) return undefined;
  const version = fillDeviceCopy(DEVICE_COPY.version, { version: device.prontoVersion });
  if (device.release === undefined) return version;
  return `${version} · ${device.release.current ? DEVICE_COPY.upToDate : DEVICE_COPY.updateAvailable}`;
}

/** The Device's one plain status line. */
export function deviceStatusLine(device: OverviewDevice): string {
  return DEVICE_COPY[deviceStatus(device)];
}

/**
 * What removing a Device does, for its confirmation. It says Zo Feed is signed
 * out on the machine only when a sign-in is recorded on it (`signInRecorded`):
 * a Device set up before sign-ins were recorded stays signed in until its
 * helper records it. `runsAgents`: Zo Feed runs Agents on it, which stop too.
 */
export function deviceRemovalDetail(
  device: Pick<OverviewDevice, "name" | "signInRecorded">,
  runsAgents: boolean,
): string {
  const text = device.signInRecorded
    ? runsAgents
      ? DEVICE_COPY.removeDetailSignedOut
      : DEVICE_COPY.removeDetailNoAgentsSignedOut
    : runsAgents
      ? DEVICE_COPY.removeDetail
      : DEVICE_COPY.removeDetailNoAgents;
  return fillDeviceCopy(text, { name: device.name });
}

/** Why a view-only Device offers no controls, in one sentence; undefined for one that is managed. */
export function deviceViewOnlyReason(device: Pick<OverviewDevice, "kind" | "management">): string | undefined {
  if (device.management !== "view_only") return undefined;
  return device.kind === "mac" ? DEVICE_COPY.viewOnlyOldPronto : DEVICE_COPY.viewOnlyMachine;
}

/** When a Device was last seen, in a few words. */
export function deviceLastSeen(lastSeenAt: string | null, now = Date.now()): string | undefined {
  if (lastSeenAt === null) return undefined;
  const seconds = Math.max(0, Math.round((now - Date.parse(lastSeenAt)) / 1_000));
  if (seconds < 120) return DEVICE_COPY.lastSeenNow;
  const when =
    seconds < 3_600
      ? `${Math.floor(seconds / 60)} min ago`
      : seconds < 86_400
        ? `${Math.floor(seconds / 3_600)} hr ago`
        : seconds < 86_400 * 2
          ? "yesterday"
          : `${Math.floor(seconds / 86_400)} days ago`;
  return fillDeviceCopy(DEVICE_COPY.lastSeen, { when });
}

/**
 * What a setting says while its Device hasn't applied it: quiet while it
 * waits, and why with Try again when it failed. Undefined once applied (or
 * never set), when there is nothing to say.
 *
 * `needsMac` is an Agent's full access asked for from here and held by its
 * Mac (ADR 0073): nothing failed and nothing is retried from here, so it
 * offers no Try again. It ends when the Owner sets the access at the Mac, or
 * sets it again from any client.
 */
export type DeviceSettingNote =
  | { readonly kind: "waiting"; readonly text: string }
  | { readonly kind: "needsMac"; readonly text: string }
  | { readonly kind: "failed"; readonly text: string };

export function deviceSettingNote(
  setting: Pick<OverviewDeviceSetting<unknown>, "status" | "failureCode"> | undefined,
  device: Pick<OverviewDevice, "name" | "presence">,
): DeviceSettingNote | undefined {
  if (setting === undefined || setting.status === "applied") return undefined;
  if (setting.status === "failed" && setting.failureCode === DEVICE_ACCESS_NEEDS_MAC) {
    return { kind: "needsMac", text: fillDeviceCopy(DEVICE_COPY.accessNeedsMac, { name: device.name }) };
  }
  if (setting.status === "failed")
    return { kind: "failed", text: deviceFailureMessage(setting.failureCode, device.name) };
  return {
    kind: "waiting",
    text: fillDeviceCopy(device.presence.connected === false ? DEVICE_COPY.waitingOffline : DEVICE_COPY.applying, {
      name: device.name,
    }),
  };
}

/** Whether an action is asked for and not answered yet: its button waits, and a repeat would be refused. */
export function deviceActionRunning(action: Pick<OverviewDeviceAction, "status"> | undefined): boolean {
  return action?.status === "requested" || action?.status === "running";
}

/** How many of a health check's lines need attention. */
export function deviceChecksNeedingAttention(result: DeviceActionResult | undefined): number {
  return result?.checks?.filter(({ status }) => status === "attention").length ?? 0;
}

/**
 * What an action says: under way, how it went, or why it didn't. Undefined
 * when it was never asked. `working` is the words for it under way
 * (`DEVICE_COPY.restarting` or `checking`).
 */
export type DeviceActionNote =
  | { readonly kind: "running"; readonly text: string }
  | { readonly kind: "done"; readonly text: string; readonly attention: boolean }
  | { readonly kind: "failed"; readonly text: string };

export function deviceActionNote(
  action: OverviewDeviceAction | undefined,
  device: Pick<OverviewDevice, "name">,
  working: string,
): DeviceActionNote | undefined {
  if (action === undefined) return undefined;
  if (deviceActionRunning(action)) return { kind: "running", text: working };
  if (action.status === "failed")
    return { kind: "failed", text: deviceFailureMessage(action.failureCode, device.name) };
  const count = deviceChecksNeedingAttention(action.result);
  const code = action.result?.code === "needs_attention" && count === 1 ? "needs_attention_one" : action.result?.code;
  return { kind: "done", text: fillDeviceCopy(lookup(DEVICE_RESULT_COPY, code), { count }), attention: count > 0 };
}

/** One line of a health check: what it looked at, by the Device's own names, and what it found. */
export function deviceCheckLines(
  result: DeviceActionResult | undefined,
  device: Pick<OverviewDevice, "channels" | "agents">,
  channelName: (channel: DeviceChannel) => string,
): readonly { readonly key: string; readonly name: string; readonly text: string; readonly attention: boolean }[] {
  return (result?.checks ?? []).map((check, index) => {
    const name =
      check.kind === "device"
        ? DEVICE_CHECK_COPY.thisDevice
        : check.kind === "channel"
          ? (() => {
              const found = device.channels.find(({ connectionId }) => connectionId === check.id);
              return found ? channelName(found) : DEVICE_COPY.channels;
            })()
          : (device.agents.find(({ id }) => id === check.id)?.name ?? DEVICE_COPY.agents);
    const text =
      check.status === "ok" && check.code === undefined ? DEVICE_CHECK_COPY.ok : lookup(DEVICE_CHECK_COPY, check.code);
    return { key: `${check.kind}:${check.id ?? ""}:${index}`, name, text, attention: check.status === "attention" };
  });
}
