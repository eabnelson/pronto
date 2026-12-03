import { z } from "zod";

/**
 * Devices (ADR 0065): a machine signed in to Zo Feed that runs Channels or
 * Agents. The Owner's settings for it are stored on the server; the Device
 * applies them and reports the revision it applied, or why it couldn't.
 *
 * Shared by the server, the helper in Zo Feed for Mac (`pronto device sync`)
 * and the clients that show Devices.
 */

/** Whether a Device has applied a setting (`device_setting.apply_status`, ADR 0060). */
export const DEVICE_SETTING_APPLY_STATUSES = ["waiting", "applied", "failed"] as const;
export type DeviceSettingApplyStatus = (typeof DEVICE_SETTING_APPLY_STATUSES)[number];

export const DEVICE_SETTING_TARGET_KINDS = ["device", "channel", "agent"] as const;
export type DeviceSettingTargetKind = (typeof DEVICE_SETTING_TARGET_KINDS)[number];

/**
 * The settings a Device applies, by what they are set on:
 * - a Device: `update` (install the waiting update now; each request is a new revision);
 * - a Channel on it: `running` (false pauses it on that Device);
 * - an Agent on it: `running`, `model` (null is the CLI's own default) and `access`.
 *
 * `access` is not applied like the others (ADR 0073). `contained` applies at
 * once. `full` asked from anywhere but the Mac is never applied by the Device:
 * it answers `failed` with `DEVICE_ACCESS_NEEDS_MAC` and keeps the Agent
 * contained until its Owner turns full access on at that Mac, which arrives
 * here as the Device's own edit.
 *
 * A Channel's tag and its Channel Agent Mapping are settings too, but the
 * server is where they take effect (the Device reads them for each turn), so
 * they have no apply status and stay where they were.
 */
export const DEVICE_SETTING_KEYS = {
  device: ["update"],
  channel: ["running"],
  agent: ["running", "model", "access"],
} as const satisfies Record<DeviceSettingTargetKind, readonly string[]>;
export type DeviceSettingKey = (typeof DEVICE_SETTING_KEYS)[DeviceSettingTargetKind][number];

export const DEVICE_AGENT_ACCESS = ["full", "contained"] as const;
export type DeviceAgentAccess = (typeof DEVICE_AGENT_ACCESS)[number];

/** What an Agent has when nothing says otherwise, everywhere a default is chosen (ADR 0073). */
export const DEVICE_AGENT_ACCESS_DEFAULT = "contained" as const satisfies DeviceAgentAccess;

/**
 * Why a Device answers `access: "full"` with `failed` when it was asked from
 * web, iOS or any client but the Mac itself (ADR 0073): the Agent stays
 * contained, the Mac shows its Owner that full access was asked for, and it
 * is turned on there or not at all. The setting leaves this state when the
 * Owner sets the Agent's access at the Mac (either value: the Device's own
 * edit, a new revision) or sets it again from any client.
 */
export const DEVICE_ACCESS_NEEDS_MAC = "full_access_needs_mac" as const;

/** A model name as a CLI takes it: no spaces, nothing a shell or a log would mind. */
export const DEVICE_AGENT_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,119}$/u;

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/u);
const reasonCode = z.string().regex(/^[a-z][a-z0-9_]{0,79}$/u);

/** One setting and its value, checked against what that key takes. */
export const deviceSettingValueSchema = z.union([
  z.object({ kind: z.literal("device"), key: z.literal("update"), value: z.literal(true) }).strict(),
  z.object({ kind: z.literal("channel"), id: identifier, key: z.literal("running"), value: z.boolean() }).strict(),
  z.object({ kind: z.literal("agent"), id: identifier, key: z.literal("running"), value: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal("agent"),
      id: identifier,
      key: z.literal("model"),
      value: z.string().regex(DEVICE_AGENT_MODEL_PATTERN).nullable(),
    })
    .strict(),
  z
    .object({ kind: z.literal("agent"), id: identifier, key: z.literal("access"), value: z.enum(DEVICE_AGENT_ACCESS) })
    .strict(),
]);
export type DeviceSettingValue = z.infer<typeof deviceSettingValueSchema>;

/**
 * The Device protocol this code speaks. A helper from before Devices reports
 * none. 1: settings. 2: also actions (restart, health check). 3: installs an
 * update when asked (`update`), and reports the app's own version. 4: holds a
 * raise of an Agent's access to full for its Owner at the Mac (ADR 0073).
 */
export const DEVICE_PROTOCOL_VERSION = 4 as const;
/** The first protocol whose helper runs actions. An older one is never given any, and a request for one is refused. */
export const DEVICE_ACTIONS_PROTOCOL = 2 as const;

/**
 * The first protocol whose Mac installs an update when asked (pronto-hub ticket 13), and whose
 * `prontoVersion` is the app's version, the one a release is published as. An older one is refused
 * `update`, and nothing is claimed about whether it is current.
 */
export const DEVICE_UPDATE_PROTOCOL = 3 as const;

/**
 * The first protocol whose Mac holds `access: "full"` for its Owner to confirm
 * there (ADR 0073). An older one would apply it the moment it arrived, so the
 * server refuses to store that raise for it: its Owner updates Zo Feed on that
 * Mac, or turns full access on at the Mac itself. Lowering to `contained` is
 * stored for any protocol.
 */
export const DEVICE_ACCESS_CONFIRMATION_PROTOCOL = 4 as const;

/**
 * Actions (pronto-hub ticket 12): what the Owner asks a Device to do once,
 * as opposed to a setting it keeps. Restart a Channel or an Agent (the turn
 * or run in progress finishes first), and check the Device's health.
 *
 * An action's lifecycle (`device_action.status`, ADR 0060):
 * - `requested`: stored, and the Device was told once. It hasn't taken it yet.
 * - `running`: the Device fetched it. It is given to a Device exactly once.
 * - `done`: the Device answered with a result the Owner can read.
 * - `failed`: the Device said why it couldn't, never picked it up
 *   (`device_offline`), or took it and never answered (`timed_out`).
 */
export const DEVICE_ACTION_STATUSES = ["requested", "running", "done", "failed"] as const;
export type DeviceActionStatus = (typeof DEVICE_ACTION_STATUSES)[number];

export const DEVICE_ACTIONS = {
  device: ["health_check"],
  channel: ["restart"],
  agent: ["restart"],
} as const satisfies Record<DeviceSettingTargetKind, readonly string[]>;
export type DeviceActionName = (typeof DEVICE_ACTIONS)[DeviceSettingTargetKind][number];

/** One action and what it is asked of. */
export const deviceActionRequestSchema = z.union([
  z.object({ kind: z.literal("device"), action: z.literal("health_check") }).strict(),
  z.object({ kind: z.literal("channel"), id: identifier, action: z.literal("restart") }).strict(),
  z.object({ kind: z.literal("agent"), id: identifier, action: z.literal("restart") }).strict(),
]);
export type DeviceActionRequest = z.infer<typeof deviceActionRequestSchema>;

/** Why an action that was asked for didn't run, when the Device never took it or never answered. */
export const DEVICE_ACTION_NOT_PICKED_UP = "device_offline" as const;
export const DEVICE_ACTION_TIMED_OUT = "timed_out" as const;

/**
 * What a Device answers a finished action with. `code` says what happened
 * (`restarted`, `restarting_after_run`, `healthy`, `needs_attention`); a
 * health check lists one `check` per thing it looked at. Clients turn the
 * codes into words (`device-copy.ts`); nothing here is shown as it is.
 */
export const deviceActionResultSchema = z
  .object({
    code: reasonCode,
    checks: z
      .array(
        z
          .object({
            kind: z.enum(DEVICE_SETTING_TARGET_KINDS),
            /** The connection or Agent id; absent for the Device itself. */
            id: identifier.optional(),
            status: z.enum(["ok", "attention"]),
            code: reasonCode.optional(),
          })
          .strict(),
      )
      .max(60)
      .optional(),
  })
  .strict();
export type DeviceActionResult = z.infer<typeof deviceActionResultSchema>;

const actionTarget = z
  .object({
    kind: z.enum(DEVICE_SETTING_TARGET_KINDS),
    id: identifier.optional(),
    action: z.string().regex(/^[a-z][a-z_]{0,29}$/u),
  })
  .strict();

/** What a Device says about one Agent it runs. */
export const deviceAgentReportSchema = z
  .object({
    id: identifier,
    runtime: z.enum(["claude", "codex"]),
    model: z.string().regex(DEVICE_AGENT_MODEL_PATTERN).nullable(),
    access: z.enum(DEVICE_AGENT_ACCESS),
    /** The Agent's lifecycle state on the Device (`packages/agent-delivery/src/lifecycle.mjs`). */
    state: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/u),
    reason: reasonCode.nullable().optional(),
  })
  .strict();
export type DeviceAgentReport = z.infer<typeof deviceAgentReportSchema>;

const settingTarget = z
  .object({
    kind: z.enum(DEVICE_SETTING_TARGET_KINDS),
    /** The connection or Agent id; absent for the Device itself. */
    id: identifier.optional(),
    key: z.string().regex(/^[a-z]{1,20}$/u),
  })
  .strict();

/**
 * `POST /api/channel/v1/hosts/device`, sent with the Device's Host Credential.
 * Every part is optional, so one request can report, set, answer and fetch:
 *
 * - `agents`, when present, is the whole list of Agents this Device runs now;
 * - `edits` are changes made on the Device itself, recorded as wanted exactly
 *   as a change from web or iOS is (`madeAt` for one made while offline);
 * - `results` answer for revisions the Device applied, or couldn't;
 * - `actions` answer for actions the Device was given, once each (protocol 2);
 * - the response carries every setting for the Device, the waiting ones to
 *   apply, and the actions to run now.
 */
export const deviceExchangeRequestSchema = z
  .object({
    protocol: z.number().int().positive().max(1_000),
    prontoVersion: z
      .string()
      .regex(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/u)
      .optional(),
    agents: z.array(deviceAgentReportSchema).max(50).optional(),
    edits: z
      .array(
        z
          .object({
            setting: deviceSettingValueSchema,
            madeAt: z.string().datetime({ offset: true }).optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    results: z
      .array(
        z
          .object({
            target: settingTarget,
            revision: z.number().int().positive(),
            outcome: z.discriminatedUnion("status", [
              z.object({ status: z.literal("applied") }).strict(),
              z.object({ status: z.literal("failed"), reason: reasonCode }).strict(),
            ]),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    actions: z
      .array(
        z
          .object({
            target: actionTarget,
            revision: z.number().int().positive(),
            outcome: z.discriminatedUnion("status", [
              z.object({ status: z.literal("done"), result: deviceActionResultSchema }).strict(),
              z.object({ status: z.literal("failed"), reason: reasonCode }).strict(),
            ]),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    /**
     * The client of the person's sign-in on this machine, when there is one.
     * It is an identifier, never a credential, and naming it records nothing:
     * the response says whether that sign-in is recorded on this Device
     * (`signInRecorded`), and one that isn't records itself with its own token
     * (ADR 0084).
     */
    signInClientId: z.string().min(1).max(200).optional(),
  })
  .strict();
export type DeviceExchangeRequest = z.infer<typeof deviceExchangeRequestSchema>;

const wireSetting = z.object({
  target: settingTarget,
  value: z.unknown(),
  revision: z.number().int().positive(),
  status: z.enum(DEVICE_SETTING_APPLY_STATUSES),
});

/**
 * The response. Objects are not strict, so a newer server can add fields an
 * older helper ignores. `settings` lists every setting; the Device applies the
 * `waiting` ones. `edits` and `results` answer the request's, in order.
 */
export const deviceExchangeResponseSchema = z.object({
  device: z.object({ id: z.string(), name: z.string() }),
  settings: z.array(wireSetting),
  edits: z
    .array(
      z.object({
        outcome: z.enum(["wanted", "unchanged", "superseded", "refused"]),
        revision: z.number().int().positive().optional(),
      }),
    )
    .optional(),
  results: z.array(z.object({ outcome: z.enum(["settled", "stale", "unchanged", "unknown", "refused"]) })).optional(),
  /**
   * Actions to run now. Each is given to the Device once: taking it moves it
   * to `running`, so a second sync never runs it again. Absent from a server
   * from before actions, and for a helper that reported protocol 1.
   */
  actions: z.array(z.object({ target: actionTarget, revision: z.number().int().positive() })).optional(),
  /** Answers the request's `actions`, in order. */
  actionResults: z
    .array(z.object({ outcome: z.enum(["settled", "stale", "unchanged", "unknown", "refused"]) }))
    .optional(),
  /**
   * Answers the request's `signInClientId`: whether that sign-in is recorded
   * on this Device, so that removing the Device ends it (ADR 0084). False:
   * the helper has the sign-in say so itself, with its own token
   * (`POST /api/cli/v1/channel-hosts/<host>/sign-in`). Absent when there is
   * nothing to record: the sign-in isn't the Device's Owner's, or it is over.
   */
  signInRecorded: z.boolean().optional(),
});
export type DeviceExchangeResponse = z.infer<typeof deviceExchangeResponseSchema>;

/**
 * What the host API answers a removed Device with (401, beside `invalid_token`):
 * the Device then removes the local installs of its Agents (ADR 0063, 0065).
 */
export const DEVICE_REMOVED_REASON = "host_removed" as const;

/**
 * What a resource answers (401, beside `invalid_token`) when the access token
 * is genuine but the sign-in it came from is no longer accepted, so a refresh
 * would only bring another token refused the same way. The helper then reports
 * `sign_in_ended` and asks for a new sign-in instead of refreshing (ADR 0084).
 */
export const SIGN_IN_ENDED_REASON = "sign_in_ended" as const;

/**
 * The announcement a Device is sent on a connection it already holds when one
 * of its settings changes: the Channel Host's presence connection, or an
 * Agent's listener on a Mac that runs only Agents. It carries no content; the
 * Device then syncs (ADR 0053: announced once, never retried). An action
 * asked of the Device is announced the same way: the sync fetches it.
 */
export const DEVICE_SETTINGS_ANNOUNCEMENT = "device.settings" as const;

/**
 * Releases of Zo Feed for Mac (pronto-hub ticket 13). A release is published
 * as a version (`0.1.512`); whether a Device is current is that version
 * compared with the newest one published.
 *
 * A release can say it needs the Owner at the Mac: a new macOS permission, or
 * an account to link again. Such an update doesn't install by itself; every
 * client says so in one sentence. The declaration is `since` (the first
 * version that needs it) and `reason`, so a Mac that skips releases still
 * hears about a need introduced in one it skipped. The publisher writes the
 * list into the signed appcast as `<pronto:needsOwner>`, one
 * `<since>:<reason>` per entry, comma separated; the Mac app and the server
 * both read it from there.
 */
export const PRONTO_RELEASE_OWNER_REASONS = ["permission", "relink", "other"] as const;
export type ProntoReleaseOwnerReason = (typeof PRONTO_RELEASE_OWNER_REASONS)[number];

export interface ProntoReleaseOwnerNeed {
  /** The first version that needs it. A Mac on an older version needs its Owner to update past it. */
  readonly since: string;
  readonly reason: ProntoReleaseOwnerReason;
}

/** The newest published Zo Feed for Mac, as the appcast names it. */
export interface ProntoMacRelease {
  readonly version: string;
  readonly needsOwner: readonly ProntoReleaseOwnerNeed[];
}

const RELEASE_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/u;

/** Whether `value` is a version a release is published as. */
export function isProntoReleaseVersion(value: string | null | undefined): value is string {
  return typeof value === "string" && RELEASE_VERSION.test(value);
}

/** Negative when `left` is older than `right`; undefined when either isn't a release version. */
export function compareProntoVersions(
  left: string | null | undefined,
  right: string | null | undefined,
): number | undefined {
  if (!isProntoReleaseVersion(left) || !isProntoReleaseVersion(right)) return undefined;
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index]! < b[index]! ? -1 : 1;
  }
  return 0;
}

/** The appcast's `<pronto:needsOwner>` text. Entries it can't read are dropped; an unknown reason reads as `other`. */
export function parseProntoReleaseOwnerNeeds(text: string | null | undefined): ProntoReleaseOwnerNeed[] {
  return (text ?? "").split(",").flatMap((entry): ProntoReleaseOwnerNeed[] => {
    const [since, reason] = entry.trim().split(":");
    if (!isProntoReleaseVersion(since) || reason === undefined || !/^[a-z_]{1,40}$/u.test(reason)) return [];
    return [
      {
        since,
        reason: (PRONTO_RELEASE_OWNER_REASONS as readonly string[]).includes(reason)
          ? (reason as ProntoReleaseOwnerReason)
          : "other",
      },
    ];
  });
}

export function formatProntoReleaseOwnerNeeds(needs: readonly ProntoReleaseOwnerNeed[]): string {
  return needs.map(({ since, reason }) => `${since}:${reason}`).join(",");
}

/**
 * Why updating from `from` to `to` needs the Owner at the Mac, or undefined
 * when it installs by itself: the newest need introduced after `from`, up to `to`.
 */
export function prontoReleaseOwnerNeed(
  needs: readonly ProntoReleaseOwnerNeed[],
  from: string | null | undefined,
  to: string,
): ProntoReleaseOwnerReason | undefined {
  const applies = needs.filter(
    ({ since }) => (compareProntoVersions(from, since) ?? 0) < 0 && (compareProntoVersions(since, to) ?? 1) <= 0,
  );
  applies.sort((left, right) => compareProntoVersions(right.since, left.since) ?? 0);
  return applies[0]?.reason;
}

/**
 * Why a Device answered `update` with `failed`, beyond the reasons every
 * setting has. The old version keeps running in each case.
 */
export const DEVICE_UPDATE_FAILURES = [
  /** The release needs the Owner at the Mac; it is installed from Zo Feed on that Mac. */
  "update_needs_owner",
  /** Zo Feed for Mac isn't open on it, and only the app installs an update. */
  "update_app_not_running",
  /** A setup is open on the Mac; installing would end it. */
  "update_setup_open",
  "update_download_failed",
  "update_install_failed",
  /** A build with no update feed (a local build). */
  "update_not_supported",
] as const;
export type DeviceUpdateFailure = (typeof DEVICE_UPDATE_FAILURES)[number];
