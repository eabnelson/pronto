import { z } from "zod";
import { hostPresenceObservationSchema, type HostPresenceObservation } from "@zo-feed/coordination";

import {
  CHANNEL_HOST_LIFECYCLE_STATES,
  CHANNEL_SETUP_STATES,
  type ChannelHostLifecycleState,
  type ChannelSetupState,
} from "./channel-device-lifecycle";
import {
  DEVICE_ACTION_STATUSES,
  DEVICE_AGENT_ACCESS,
  DEVICE_SETTING_APPLY_STATUSES,
  PRONTO_RELEASE_OWNER_REASONS,
  deviceActionResultSchema,
  type DeviceActionResult,
  type DeviceActionStatus,
  type DeviceAgentAccess,
  type DeviceSettingApplyStatus,
  type ProntoReleaseOwnerReason,
} from "./devices";

/**
 * Owner-only Studio overview aggregate shared by the web page and the
 * `studio.overview.get` action.
 *
 * Identity rules: person identifiers carry only masked values (derived from
 * studio_person_identifier.masked_value). The only intentional raw identity
 * fields are the owner login email, the browser-composed signed-in identity
 * and each channel's verifiedIdentity — all
 * owner-only surfaces.
 */

export interface OverviewPersonAccess {
  readonly role: "Owner" | "collaborator" | "viewer";
  readonly spaceName: string;
}

export interface OverviewPerson {
  readonly id: string;
  /** Canonical studio_person id for person-management actions, when one exists. */
  readonly managementId: string | null;
  readonly displayName: string;
  readonly status: "active" | "archived" | "merged";
  readonly linked: boolean;
  readonly origin: "owner_managed" | "provider_observed";
  readonly presence: "current" | "departed" | "not_observed";
  readonly identifiers: readonly {
    readonly kind: "phone" | "email" | "opaque";
    readonly maskedValue: string;
    readonly source: "owner_managed" | "provider_observed" | "verified_account";
  }[];
  readonly access: readonly OverviewPersonAccess[];
}

export interface OverviewArtifact {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
}

export interface OverviewSpace {
  readonly id: string;
  readonly name: string;
  /** The Space's visual identifier; absent until one is chosen or selected. */
  readonly emoji?: string | undefined;
  readonly artifacts: readonly OverviewArtifact[];
  /** True when the bounded-collection limit truncated the artifact listing. */
  readonly artifactsTruncated: boolean;
  readonly people: readonly {
    readonly displayName: string;
    readonly role: "Owner" | "collaborator" | "viewer";
  }[];
  readonly children: readonly OverviewSpace[];
}

export interface OverviewChannel {
  readonly connectionId: string;
  /** Configured on this channel's Mac; absent until a current host reports it. */
  readonly hasLocalRuntime?: boolean | undefined;
  readonly name: string;
  readonly provider: string;
  readonly location: string;
  readonly status: "active" | "disabled" | "attention";
  readonly accountMode: "personal" | "dedicated";
  readonly activationMode: "always_on" | "mention_only";
  readonly accessLabel: string;
  readonly directAccessLabel: string;
  readonly verifiedIdentity: string | null;
  /** Extra @tags that also wake the agent, besides `handle`. */
  readonly triggerAliases?: readonly string[] | undefined;
  /**
   * The Owner's always-on Agents this channel maps to (ticket 23), in order:
   * the first answers and the rest take over only when one fails. `tagged` is
   * for messages that tag the handle; `untagged` is the connection's own, for
   * conversations that need no tag. Empty means the Channel Host's own
   * runtimes, which answer last either way when the host has any (ADR 0068).
   */
  readonly agentRoute?:
    | {
        readonly tagged: readonly { readonly id: string; readonly name: string }[];
        readonly untagged: readonly { readonly id: string; readonly name: string }[];
        /** Trigger aliases with their own Agents, in place of `tagged`, for messages that tag that alias. */
        readonly aliases?:
          | readonly {
              readonly tag: string;
              readonly agents: readonly { readonly id: string; readonly name: string }[];
            }[]
          | undefined;
      }
    | undefined;
  readonly aliases?:
    | readonly {
        readonly kind: "phone" | "email" | "opaque";
        readonly maskedValue: string;
        readonly purpose: "owner_alias" | "studio_endpoint";
        readonly status: "active" | "quarantined" | "invalidated";
        readonly routingEligibility: "none" | "inbound" | "outbound" | "bidirectional";
      }[]
    | undefined;
  readonly lifecycle?:
    | {
        readonly status: ChannelHostLifecycleState;
        readonly installedVersion: string | null;
        readonly lastHeartbeatAt: string | null;
      }
    | undefined;
  readonly device?:
    | {
        readonly id: string;
        readonly name: string;
        readonly role: "personal" | "dedicated";
        readonly revision: number;
        readonly routeOwner: {
          readonly hostId: string;
          readonly connectionId: string;
          readonly claimedRoutes: number;
          readonly fencingRevision: number | null;
        };
        readonly setupState: ChannelSetupState | "not_started";
        readonly maintenanceState: ChannelHostLifecycleState | "not_reported";
        readonly presence?: HostPresenceObservation | undefined;
        readonly installedVersion: string | null;
        readonly pendingActions: readonly string[];
        readonly conversations: readonly {
          readonly id: string;
          readonly spaceId: string | null;
          readonly name: string;
          readonly kind: "direct" | "group";
          readonly status: "active" | "disabled" | "pending";
        }[];
      }
    | undefined;
  readonly handle: string | null;
  readonly handleReview: "pending" | "confirmed" | "unconfigured";
  /** Compatibility field; always true because group sharing is the default policy. */
  readonly groupDisclosureAcknowledged: boolean;
  readonly anyGroupRiskAcknowledged: boolean;
  readonly suspended: boolean;
  readonly servingModel: string | null;
  readonly qualification: string | null;
  readonly budgets: string;
  readonly rollout: string;
  readonly groups: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: "active" | "disabled" | "pending";
    readonly currentPeople: number;
    readonly departedPeople: number;
    readonly memory: { readonly status: "active" | "disabled"; readonly version: number } | null;
  }[];
}

/**
 * Availability marker per overview section: a failed section computation
 * renders an unavailable state without hiding the rest of the overview.
 */
export type OverviewSectionStatus = "ok" | "unavailable";

export interface OverviewSections {
  readonly people: OverviewSectionStatus;
  readonly spaces: OverviewSectionStatus;
  readonly channels: OverviewSectionStatus;
  /** Absent from older servers, which send no `hosts`. */
  readonly hosts?: OverviewSectionStatus | undefined;
  /** Absent from older servers, which send no `devices`. */
  readonly devices?: OverviewSectionStatus | undefined;
}

/**
 * One of the owner's Macs that runs channels (a Channel Host), as Connections
 * lists it so the owner can remove one they no longer use (ADR 0063). Removed
 * hosts are not listed.
 */
export interface OverviewHost {
  readonly id: string;
  readonly name: string;
  /** `disabled`: every channel on it is retired. */
  readonly status: "active" | "disabled";
  readonly lastSeenAt: string | null;
  /** The channels it runs now, in any of the owner's Studios. */
  readonly channels: readonly {
    readonly connectionId: string;
    readonly provider: string;
    readonly name: string;
  }[];
}

/**
 * One setting the Owner wants on a Device, and whether the Device has applied
 * it (ADR 0065). `waiting` is also what a setting reads while its Device is
 * offline; `failed` carries the Device's reason, or `timed_out` when the
 * Device fetched the change and never answered.
 */
export interface OverviewDeviceSetting<T> {
  readonly wanted: T;
  readonly revision: number;
  /** The last revision the Device reported applied; null before the first. */
  readonly appliedRevision: number | null;
  readonly status: DeviceSettingApplyStatus;
  readonly failureCode?: string | undefined;
}

/**
 * The last time the Owner asked a Device to do something once (a restart, a
 * health check) and how it went (pronto-hub ticket 12). `requested`: the
 * Device hasn't taken it yet. `running`: it has. `done` carries the Device's
 * `result`; `failed` its reason, `device_offline` when it never took it, or
 * `timed_out` when it took it and never answered.
 */
export interface OverviewDeviceAction {
  readonly revision: number;
  readonly status: DeviceActionStatus;
  readonly requestedAt: string;
  readonly settledAt: string | null;
  readonly failureCode?: string | undefined;
  readonly result?: DeviceActionResult | undefined;
}

/** How a Device's Zo Feed compares with the newest published release (pronto-hub ticket 13). */
export interface OverviewDeviceRelease {
  readonly latestVersion: string;
  /** Whether it runs the newest release. False: an update is waiting for it. */
  readonly current: boolean;
  /** Why the update needs the Owner at the Mac; absent when it installs by itself or on **Update**. */
  readonly needsOwner?: ProntoReleaseOwnerReason | undefined;
}

/**
 * A machine signed in to Zo Feed that runs Channels or Agents (ADR 0065). A
 * Channel Host is a Device that runs Channels; `hostId` is its Host Identity.
 * A machine without Zo Feed for Mac appears from what its Agent reports, with
 * no Host Identity: it is shown, never managed, and takes no settings.
 */

export interface OverviewDevice {
  /** Stable in a listing: the host id, or `unmanaged:<digest>` for a view-only Device. */
  readonly id: string;
  /** The Host Identity; null for a view-only Device. */
  readonly hostId: string | null;
  readonly name: string;
  /** `mac`: runs Zo Feed for Mac. `machine`: known only from what its Agents report. */
  readonly kind: "mac" | "machine";
  /**
   * `managed`: its helper applies settings. `view_only`: it takes none, either
   * because it has no Zo Feed for Mac or because its Zo Feed is from before
   * Devices (update it to manage it).
   */
  readonly management: "managed" | "view_only";
  /** `disabled`: every channel on it is retired. Null for a view-only Device. */
  readonly status: "active" | "disabled" | null;
  /** The Zo Feed for Mac version it last reported. */
  readonly prontoVersion: string | null;
  /**
   * Whether a sign-in that still works is recorded on this machine (ADR 0084).
   * Removing the Device ends that sign-in, and the confirmation says so only
   * then: a machine whose sign-in isn't recorded stays signed in.
   */
  readonly signInRecorded: boolean;
  /** Host Presence: null `connected` means it couldn't be observed. */
  readonly presence: { readonly connected: boolean | null; readonly lastSeenAt: string | null };
  /** The Owner asked it to install its waiting update now. */
  readonly update?: OverviewDeviceSetting<true> | undefined;
  /**
   * How its Zo Feed compares with the newest published release (pronto-hub
   * ticket 13). Absent when the server doesn't know the newest release, or
   * this Device's version isn't one a release is published as: then the
   * version is shown without a claim.
   */
  readonly release?: OverviewDeviceRelease | undefined;
  /** The last health check asked of it; absent until the first. */
  readonly healthCheck?: OverviewDeviceAction | undefined;
  readonly channels: readonly {
    readonly connectionId: string;
    readonly provider: string;
    readonly name: string;
    /** Absent until the Owner pauses or starts it from a client. */
    readonly running?: OverviewDeviceSetting<boolean> | undefined;
    /** The last restart asked of it; absent until the first. */
    readonly restart?: OverviewDeviceAction | undefined;
  }[];
  readonly agents: readonly {
    /** The Agent's id (`cloud_actor.id`), as the Channel Agent Mapping uses it. */
    readonly id: string;
    readonly name: string;
    readonly studioId: string;
    /**
     * `managed`: Zo Feed runs it on this Device, which takes its settings.
     * `view_only`: it runs on this machine by itself and only says so (it was
     * never added in Zo Feed for Mac), so it is shown and takes no settings.
     * Absent from older servers, where every Agent follows its Device.
     */
    readonly management?: "managed" | "view_only" | undefined;
    /** Whether its listener is connected now. */
    readonly connected: boolean;
    /** As the Device last reported them; null from a view-only Device that didn't say. */
    readonly runtime: string | null;
    readonly model: string | null;
    readonly access: DeviceAgentAccess | null;
    /** Its lifecycle state on the Device (`running`, `stopped`, `revoked`, …); null when unreported. */
    readonly state: string | null;
    readonly reason: string | null;
    /** What the Owner wants; each is absent until it is first set from a client or the Mac. */
    readonly settings: {
      readonly running?: OverviewDeviceSetting<boolean> | undefined;
      readonly model?: OverviewDeviceSetting<string | null> | undefined;
      readonly access?: OverviewDeviceSetting<DeviceAgentAccess> | undefined;
    };
    /** The last restart asked of it; absent until the first. */
    readonly restart?: OverviewDeviceAction | undefined;
  }[];
}

export interface OverviewActivityEvent {
  readonly id: string;
  readonly kind:
    "space.created" | "artifact.created" | "person.added" | "channel.connected" | "artifact.updated" | "space.updated";
  readonly name: string;
  readonly resourceId: string;
  readonly occurredAt: string;
  readonly spaceName: string | null;
  /** Number of lifecycle events for this resource on the same UTC date. */
  readonly eventCount?: number | undefined;
  readonly artifactKind?: string | undefined;
  /** Current published URL for an App; absent when unpublished. */
  readonly liveUrl?: string | undefined;
}

export interface OverviewActivity {
  readonly status: OverviewSectionStatus;
  readonly events: readonly OverviewActivityEvent[];
  readonly hasMore: boolean;
}

export interface OverviewSummary {
  readonly status: OverviewSectionStatus;
  readonly spaces: number;
  readonly artifacts: number;
  readonly channelPeople: number;
}

export interface StudioOwnerOverview {
  readonly studio: { readonly id: string; readonly name: string };
  readonly owner: { readonly displayName: string; readonly email: string };
  /** Browser-composed view identity; absent on the action wire payload. */
  readonly signedIn: { readonly email: string; readonly role: "Owner" };
  readonly sections: OverviewSections;
  /** Whether Zo Feed for Mac has a release to download (`PRONTO_MAC_AVAILABLE`); absent from older servers. */
  readonly prontoMacAvailable?: boolean | undefined;
  readonly summary?: OverviewSummary | undefined;
  readonly activity?: OverviewActivity | undefined;
  readonly people: readonly OverviewPerson[];
  readonly spaces: readonly OverviewSpace[];
  readonly channels: readonly OverviewChannel[];
  /** The owner's Macs that run channels; absent from older servers. */
  readonly hosts?: readonly OverviewHost[] | undefined;
  /** The owner's Devices (ADR 0065); absent from older servers. `hosts` stays for released clients. */
  readonly devices?: readonly OverviewDevice[] | undefined;
}

const overviewPersonAccessSchema = z
  .object({
    role: z.enum(["Owner", "collaborator", "viewer"]),
    spaceName: z.string(),
  })
  .strict();

// Masked identifiers only: strict parsing rejects any raw identifier field.
const overviewPersonIdentifierSchema = z
  .object({
    kind: z.enum(["phone", "email", "opaque"]),
    maskedValue: z.string(),
    source: z.enum(["owner_managed", "provider_observed", "verified_account"]),
  })
  .strict();

export const overviewPersonSchema: z.ZodType<OverviewPerson> = z
  .object({
    id: z.string(),
    managementId: z.string().nullable(),
    displayName: z.string(),
    status: z.enum(["active", "archived", "merged"]),
    linked: z.boolean(),
    origin: z.enum(["owner_managed", "provider_observed"]),
    presence: z.enum(["current", "departed", "not_observed"]),
    identifiers: z.array(overviewPersonIdentifierSchema),
    access: z.array(overviewPersonAccessSchema),
  })
  .strict();

export const overviewArtifactSchema: z.ZodType<OverviewArtifact> = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: z.string(),
  })
  .strict();

// z.strictObject keeps the recursive `children` getter lazy; a post-hoc
// .strict() clone would evaluate it before this const initializes.
export const overviewSpaceSchema: z.ZodType<OverviewSpace> = z.strictObject({
  id: z.string(),
  name: z.string(),
  emoji: z.string().optional(),
  artifacts: z.array(overviewArtifactSchema),
  artifactsTruncated: z.boolean(),
  people: z.array(
    z
      .object({
        displayName: z.string(),
        role: z.enum(["Owner", "collaborator", "viewer"]),
      })
      .strict(),
  ),
  get children(): z.ZodType<readonly OverviewSpace[]> {
    return z.array(overviewSpaceSchema).max(0);
  },
});

const overviewAgentRefSchema = z.object({ id: z.string(), name: z.string() }).strict();

export const overviewChannelSchema: z.ZodType<OverviewChannel> = z
  .object({
    connectionId: z.string(),
    hasLocalRuntime: z.boolean().optional(),
    name: z.string(),
    provider: z.string(),
    location: z.string(),
    status: z.enum(["active", "disabled", "attention"]),
    accountMode: z.enum(["personal", "dedicated"]),
    activationMode: z.enum(["always_on", "mention_only"]),
    accessLabel: z.string(),
    directAccessLabel: z.string(),
    verifiedIdentity: z.string().nullable(),
    triggerAliases: z.array(z.string()).optional(),
    agentRoute: z
      .object({
        tagged: z.array(overviewAgentRefSchema),
        untagged: z.array(overviewAgentRefSchema),
        aliases: z.array(z.object({ tag: z.string(), agents: z.array(overviewAgentRefSchema) }).strict()).optional(),
      })
      .strict()
      .optional(),
    aliases: z
      .array(
        z
          .object({
            kind: z.enum(["phone", "email", "opaque"]),
            maskedValue: z.string(),
            purpose: z.enum(["owner_alias", "studio_endpoint"]),
            status: z.enum(["active", "quarantined", "invalidated"]),
            routingEligibility: z.enum(["none", "inbound", "outbound", "bidirectional"]),
          })
          .strict(),
      )
      .optional(),
    lifecycle: z
      .object({
        status: z.enum(CHANNEL_HOST_LIFECYCLE_STATES),
        installedVersion: z.string().nullable(),
        lastHeartbeatAt: z.string().datetime({ offset: true }).nullable(),
      })
      .strict()
      .optional(),
    device: z
      .object({
        id: z.string(),
        name: z.string(),
        role: z.enum(["personal", "dedicated"]),
        revision: z.number().int().positive(),
        routeOwner: z
          .object({
            hostId: z.string(),
            connectionId: z.string(),
            claimedRoutes: z.number().int().nonnegative(),
            fencingRevision: z.number().int().positive().nullable(),
          })
          .strict(),
        setupState: z.enum([...CHANNEL_SETUP_STATES, "not_started"]),
        maintenanceState: z.enum([...CHANNEL_HOST_LIFECYCLE_STATES, "not_reported"]),
        presence: hostPresenceObservationSchema.optional(),
        installedVersion: z.string().nullable(),
        pendingActions: z.array(z.string()),
        conversations: z.array(
          z
            .object({
              id: z.string(),
              spaceId: z.string().nullable(),
              name: z.string(),
              kind: z.enum(["direct", "group"]),
              status: z.enum(["active", "disabled", "pending"]),
            })
            .strict(),
        ),
      })
      .strict()
      .optional(),
    handle: z.string().nullable(),
    handleReview: z.enum(["pending", "confirmed", "unconfigured"]),
    groupDisclosureAcknowledged: z.boolean(),
    anyGroupRiskAcknowledged: z.boolean(),
    suspended: z.boolean(),
    servingModel: z.string().nullable(),
    qualification: z.string().nullable(),
    budgets: z.string(),
    rollout: z.string(),
    groups: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          status: z.enum(["active", "disabled", "pending"]),
          currentPeople: z.number(),
          departedPeople: z.number(),
          memory: z
            .object({
              status: z.enum(["active", "disabled"]),
              version: z.number(),
            })
            .strict()
            .nullable(),
        })
        .strict(),
    ),
  })
  .strict();

const overviewSectionStatusSchema = z.enum(["ok", "unavailable"]);

export const overviewSectionsSchema: z.ZodType<OverviewSections> = z
  .object({
    people: overviewSectionStatusSchema,
    spaces: overviewSectionStatusSchema,
    channels: overviewSectionStatusSchema,
    hosts: overviewSectionStatusSchema.optional(),
    devices: overviewSectionStatusSchema.optional(),
  })
  .strict();

export const overviewHostSchema: z.ZodType<OverviewHost> = z
  .object({
    id: z.string(),
    name: z.string(),
    status: z.enum(["active", "disabled"]),
    lastSeenAt: z.string().datetime({ offset: true }).nullable(),
    channels: z.array(
      z
        .object({
          connectionId: z.string(),
          provider: z.string(),
          name: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

const overviewDeviceActionSchema = z
  .object({
    revision: z.number().int().positive(),
    status: z.enum(DEVICE_ACTION_STATUSES),
    requestedAt: z.string().datetime({ offset: true }),
    settledAt: z.string().datetime({ offset: true }).nullable(),
    failureCode: z.string().optional(),
    result: deviceActionResultSchema.optional(),
  })
  .strict();

function overviewDeviceSettingSchema<T extends z.ZodType>(wanted: T) {
  return z
    .object({
      wanted,
      revision: z.number().int().positive(),
      appliedRevision: z.number().int().positive().nullable(),
      status: z.enum(DEVICE_SETTING_APPLY_STATUSES),
      failureCode: z.string().optional(),
    })
    .strict();
}

export const overviewDeviceSchema: z.ZodType<OverviewDevice> = z
  .object({
    id: z.string(),
    hostId: z.string().nullable(),
    name: z.string(),
    kind: z.enum(["mac", "machine"]),
    management: z.enum(["managed", "view_only"]),
    status: z.enum(["active", "disabled"]).nullable(),
    prontoVersion: z.string().nullable(),
    signInRecorded: z.boolean(),
    presence: z
      .object({
        connected: z.boolean().nullable(),
        lastSeenAt: z.string().datetime({ offset: true }).nullable(),
      })
      .strict(),
    update: overviewDeviceSettingSchema(z.literal(true)).optional(),
    release: z
      .object({
        latestVersion: z.string(),
        current: z.boolean(),
        needsOwner: z.enum(PRONTO_RELEASE_OWNER_REASONS).optional(),
      })
      .strict()
      .optional(),
    healthCheck: overviewDeviceActionSchema.optional(),
    channels: z.array(
      z
        .object({
          connectionId: z.string(),
          provider: z.string(),
          name: z.string(),
          running: overviewDeviceSettingSchema(z.boolean()).optional(),
          restart: overviewDeviceActionSchema.optional(),
        })
        .strict(),
    ),
    agents: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          studioId: z.string(),
          management: z.enum(["managed", "view_only"]).optional(),
          connected: z.boolean(),
          runtime: z.string().nullable(),
          model: z.string().nullable(),
          access: z.enum(DEVICE_AGENT_ACCESS).nullable(),
          state: z.string().nullable(),
          reason: z.string().nullable(),
          settings: z
            .object({
              running: overviewDeviceSettingSchema(z.boolean()).optional(),
              model: overviewDeviceSettingSchema(z.string().nullable()).optional(),
              access: overviewDeviceSettingSchema(z.enum(DEVICE_AGENT_ACCESS)).optional(),
            })
            .strict(),
          restart: overviewDeviceActionSchema.optional(),
        })
        .strict(),
    ),
  })
  .strict();

/**
 * Wire payload for `studio.overview.get`: identical to StudioOwnerOverview
 * except `signedIn`, which the browser page composes on top of the shared
 * projection and therefore never crosses the action wire. The schema keeps
 * it optional so the dispatcher validates the projection's output as-is
 * while the composed browser payload still parses.
 */
export type StudioOwnerOverviewPayload = Omit<StudioOwnerOverview, "signedIn"> & {
  readonly signedIn?: StudioOwnerOverview["signedIn"] | undefined;
};

export const studioOwnerOverviewSchema: z.ZodType<StudioOwnerOverviewPayload> = z
  .object({
    studio: z.object({ id: z.string(), name: z.string() }).strict(),
    owner: z.object({ displayName: z.string(), email: z.string() }).strict(),
    signedIn: z
      .object({ email: z.string(), role: z.literal("Owner") })
      .strict()
      .optional(),
    sections: overviewSectionsSchema,
    prontoMacAvailable: z.boolean().optional(),
    summary: z
      .object({
        status: overviewSectionStatusSchema,
        spaces: z.number().int().nonnegative(),
        artifacts: z.number().int().nonnegative(),
        channelPeople: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    activity: z
      .object({
        status: overviewSectionStatusSchema,
        events: z
          .array(
            z
              .object({
                id: z.string(),
                kind: z.enum([
                  "space.created",
                  "artifact.created",
                  "person.added",
                  "channel.connected",
                  "artifact.updated",
                  "space.updated",
                ]),
                name: z.string(),
                resourceId: z.string(),
                occurredAt: z.string().datetime(),
                spaceName: z.string().nullable(),
                eventCount: z.number().int().positive().optional(),
                artifactKind: z.string().optional(),
                liveUrl: z.url({ protocol: /^https?$/ }).optional(),
              })
              .strict(),
          )
          .max(50),
        hasMore: z.boolean(),
      })
      .strict()
      .optional(),
    people: z.array(overviewPersonSchema),
    spaces: z.array(overviewSpaceSchema),
    channels: z.array(overviewChannelSchema),
    hosts: z.array(overviewHostSchema).optional(),
    devices: z.array(overviewDeviceSchema).optional(),
  })
  .strict();
