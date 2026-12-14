import { widgetGuestNamesSchema } from "@zo-feed/live";
import { nativeWidgetDefinitionSchema } from "../native-widgets";
import { z } from "zod";
import { spaceCategoriesSchema } from "../space-topics";
import { appArtifactContentSchema, appArtifactUpdateContentSchema } from "@zo-feed/live";

export { appArtifactContentSchema, appArtifactUpdateContentSchema } from "@zo-feed/live";

import {
  channelBindingActivationSchema,
  channelBindingHandleSchema,
  channelBindingTriggerAliasesSchema,
  channelPlatformRolloutSchema,
  type ChannelPlatformRollout,
} from "../channel-bindings";
import { tagInputSchema } from "../tags";
import { studioOwnerOverviewSchema } from "../studio-overview";
import { deviceActionRequestSchema, deviceSettingValueSchema } from "../devices";
import {
  WIKI_CONTENT_DEFAULT_CHARACTERS,
  WIKI_CONTENT_MAX_CHARACTERS,
  WIKI_MAP_DEFAULT_LIMIT,
  WIKI_MAP_MAX_LIMIT,
  WIKI_PAGE_DEFAULT_LIMIT,
  WIKI_PAGE_MAX_LIMIT,
  untrustedContentSchema,
  wikiCursorSchema,
} from "../wiki-navigation";

export const identifierSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);

export const audienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("current-user") }).strict(),
  z.object({ kind: z.literal("public") }).strict(),
  z
    .object({
      kind: z.literal("principals"),
      principalIds: z.array(identifierSchema).min(1).max(100),
    })
    .strict(),
]);

export const profileInputSchema = z.object({}).strict();
// Hosted clients include the Studio they show; these actions still address only the current profile.
export const profileNotificationInputSchema = z
  .object({
    studioId: identifierSchema.optional(),
    notificationId: identifierSchema,
  })
  .strict();

export const profileDeviceInputSchemas = {
  "profile.device.list": z.object({ studioId: identifierSchema.optional() }).strict(),
  "profile.device.register": z
    .object({
      studioId: identifierSchema.optional(),
      payload: z
        .object({
          installationId: z.uuid(),
          token: z.string().regex(/^[a-f0-9]{64,256}$/u),
          environment: z.enum(["sandbox", "production"]),
        })
        .strict(),
    })
    .strict(),
  "profile.device.revoke": z
    .object({ studioId: identifierSchema.optional(), payload: z.object({ installationId: z.uuid() }).strict() })
    .strict(),
} as const;

export const profileMutationInputSchema = z.object({ payload: z.record(z.string(), z.unknown()) }).strict();

export const profilePreferencesInputSchema = z
  .object({
    payload: z
      .object({
        tone: z.string().max(200).optional(),
        detail: z.string().max(200).optional(),
        format: z.string().max(200).optional(),
        locale: z.string().max(50).optional(),
      })
      .strict(),
  })
  .strict();

/**
 * The person's own account profile: name and photo. There is no username:
 * nothing names a person outside a Studio (ADR 0055).
 */
export const accountProfileUpdateInputSchema = z
  .object({
    /** Ignored: the account is the same in every Studio, but the apps send the one they show. */
    studioId: identifierSchema.optional(),
    payload: z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        /** A square photo as a PNG, JPEG or WebP data URL (256 px is plenty); null removes it. */
        image: z
          .string()
          .max(350_000)
          .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/)
          .nullable()
          .optional(),
      })
      .strict(),
  })
  .strict();

export const studioInputSchema = z.object({ studioId: identifierSchema }).strict();

export const studioMutationInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

export const studioCreateInputSchema = z
  .object({
    payload: z.object({ name: z.string().trim().min(1).max(120) }).strict(),
  })
  .strict();

const personIdentifierInputSchema = z
  .object({
    issuer: z.string().trim().min(1).max(120),
    kind: z.enum(["phone", "email", "opaque"]),
    value: z.string().trim().min(1).max(500),
  })
  .strict()
  .superRefine(validatePersonIdentifierInput);

function validatePersonIdentifierInput(
  value: { readonly kind: "phone" | "email" | "opaque"; readonly value: string },
  context: z.RefinementCtx,
) {
  if (value.kind === "phone" && !/^\+[1-9][0-9]{6,14}$/u.test(value.value)) {
    context.addIssue({
      code: "custom",
      path: ["value"],
      message: "Phone identifiers must already be E.164; no locale is inferred",
    });
  }
}

export const personListInputSchema = studioInputSchema.extend({
  includeRelationships: z.boolean().optional(),
  /** Agent Contacts too (ADR 0029); clients that know they can be people's Contacts ask for them. */
  includeAgents: z.boolean().optional(),
});

export const personReadInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z.object({ personId: identifierSchema }).strict(),
  })
  .strict();

export const personPhotoSchema = z
  .string()
  .max(350_000)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/);

export const personCreateInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        displayName: z.string().trim().min(1).max(200),
        /** Your photo for them as a PNG, JPEG or WebP data URL (256 px is plenty), shown before their own. */
        photo: personPhotoSchema.optional(),
        identifiers: z.array(personIdentifierInputSchema).max(20).optional(),
      })
      .strict(),
  })
  .strict();

export const personUpdateInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        personId: identifierSchema,
        /** Your name for them, shown in your Studio before their own. */
        displayName: z.string().trim().min(1).max(200).optional(),
        /** Your photo for them as a PNG, JPEG or WebP data URL (256 px is plenty), shown before their own; null removes it. */
        photo: personPhotoSchema.nullable().optional(),
        /** Their tag in your Studio, unique in it (ADR 0055); their earlier tag keeps working there. */
        tag: tagInputSchema.optional(),
      })
      .strict()
      .refine(
        (payload) => payload.displayName !== undefined || payload.photo !== undefined || payload.tag !== undefined,
        {
          message: "Give a name, a photo or a tag.",
        },
      ),
  })
  .strict();

export const personClaimInviteInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        personId: identifierSchema,
        identifierId: identifierSchema.optional(),
      })
      .strict(),
  })
  .strict();

export const personIdentifierAssignInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: personIdentifierInputSchema.safeExtend({ personId: identifierSchema }),
  })
  .strict();

export const personIdentifierRemoveInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z.object({ personId: identifierSchema, identifierId: identifierSchema }).strict(),
  })
  .strict();

export const personIdentifierReassignInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        identifierId: identifierSchema,
        fromPersonId: identifierSchema,
        toPersonId: identifierSchema,
      })
      .strict(),
  })
  .strict();

export const personMergeInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z.object({ sourcePersonId: identifierSchema, targetPersonId: identifierSchema }).strict(),
  })
  .strict();

/**
 * Links a Contact to someone's Zo Feed account, named by the email or
 * phone number they sign in with. The link shows as made by the owner, not
 * verified, and gives the account the Contact's Space access.
 */
export const personLinkInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        personId: identifierSchema,
        email: z.string().trim().toLowerCase().email().max(320).optional(),
        /** In international format, such as +12125550148. */
        phone: z
          .string()
          .trim()
          .regex(/^\+[1-9][0-9]{6,14}$/, "Use the international format, such as +12125550148.")
          .optional(),
      })
      .strict()
      .refine((payload) => (payload.email === undefined) !== (payload.phone === undefined), {
        message: "Pass either email or phone.",
      }),
  })
  .strict();

export const personArchiveInputSchema = personReadInputSchema;

export const personAccessSetInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        personId: identifierSchema,
        rootSpaceId: identifierSchema,
        role: z.enum(["collaborator", "viewer"]),
      })
      .strict(),
  })
  .strict();

export const personAccessRevokeInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z.object({ personId: identifierSchema, rootSpaceId: identifierSchema }).strict(),
  })
  .strict();

export const studioUpdateInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        onboardingAction: z.enum(["skip", "abandon"]).optional(),
      })
      .strict(),
  })
  .strict();

export const studioAgentUpdateInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        shared: z.string().trim().min(1).max(20_000).optional(),
        owner: z.string().trim().min(1).max(20_000).optional(),
        collaborator: z.string().trim().min(1).max(20_000).optional(),
        viewer: z.string().trim().min(1).max(20_000).optional(),
      })
      .strict(),
  })
  .strict();

export const channelSettingsReadInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        connectionId: identifierSchema.optional(),
        view: z.enum(["settings", "devices", "hosts"]).default("settings"),
      })
      .strict()
      .optional(),
  })
  .strict();

export const channelBindingRolloutSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("legacy") }).strict(),
  z.object({ mode: z.literal("shadow") }).strict(),
  z
    .object({
      mode: z.literal("canary"),
      canaryPercent: z.number().int().min(1).max(99),
    })
    .strict(),
  z.object({ mode: z.literal("live") }).strict(),
  z.object({ mode: z.literal("feature_off") }).strict(),
]);

export type ChannelBindingRollout = z.infer<typeof channelBindingRolloutSchema>;

export const channelBindingPlatformRolloutSchema = channelPlatformRolloutSchema;
export type ChannelBindingPlatformRollout = ChannelPlatformRollout;

export const channelSettingsUpdateInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z.discriminatedUnion("scope", [
      z
        .object({
          scope: z.literal("studio_binding"),
          connectionId: identifierSchema,
          guestGroupPolicy: z
            .enum(["owner_present", "any_group"])
            .optional()
            .describe(
              "Required to enable a channel for the first time; a channel the Studio already has keeps its own when omitted.",
            ),
          entryPolicy: z.enum(["closed", "public_profile"]).optional(),
          status: z.enum(["active", "disabled"]).optional(),
          accountMode: z.enum(["personal", "dedicated"]).optional(),
          activation: channelBindingActivationSchema.optional(),
          handle: channelBindingHandleSchema.optional(),
          triggerAliases: channelBindingTriggerAliasesSchema.optional(),
          acknowledgeGroupDisclosure: z
            .boolean()
            .optional()
            .describe(
              "Legacy compatibility input. Group sharing is the system default and requires no acknowledgment.",
            ),
          acknowledgeAnyGroupRisk: z.boolean().optional(),
          rollout: channelBindingRolloutSchema.optional(),
          platformRollout: channelBindingPlatformRolloutSchema.optional(),
        })
        .strict(),
      z
        .object({
          scope: z.literal("imessage_device"),
          connectionId: identifierSchema,
          expectedRevision: z.number().int().positive(),
          changes: z
            .object({
              name: z.string().trim().min(1).max(160).optional(),
              role: z.enum(["personal", "dedicated"]).optional(),
              status: z.enum(["active", "retired"]).optional(),
              activation: channelBindingActivationSchema.optional(),
              aliases: z
                .array(
                  z
                    .object({
                      aliasId: identifierSchema,
                      purpose: z.enum(["owner_alias", "studio_endpoint"]),
                    })
                    .strict(),
                )
                .max(32)
                .optional(),
            })
            .strict()
            .refine((changes) => Object.values(changes).some((value) => value !== undefined), "device_update_required"),
        })
        .strict(),
      z
        .object({
          /**
           * One of the owner's Devices (a Channel Host, ADR 0063 and 0065). `status: "removed"`
           * removes it: its channels stop until the Mac is set up again, and the Device removes the
           * local installs of its Agents when it is told. Their Contacts stay unless
           * `deleteAgentContacts` is true. `name` renames it instead.
           */
          scope: z.literal("channel_host"),
          hostId: identifierSchema,
          status: z.literal("removed").optional(),
          deleteAgentContacts: z
            .boolean()
            .optional()
            .describe(
              "With status removed: also revoke the credentials of the Agents this Device runs and delete their Contacts. Default false: the Contacts stay.",
            ),
          name: z.string().trim().min(1).max(160).optional().describe("Rename the Device. Not with status."),
        })
        .strict()
        .refine(
          (value) =>
            (value.status === undefined) !== (value.name === undefined) &&
            (value.deleteAgentContacts === undefined || value.status !== undefined),
          "Give either status removed (optionally with deleteAgentContacts) or name.",
        ),
      z
        .object({
          /**
           * What the Owner wants one of their Devices, a Channel on it or an Agent on it to be
           * (ADR 0065). The Device is told at once, applies it and reports back; read
           * `channel.settings.read` with view hosts for each setting's apply status.
           */
          scope: z.literal("device_setting"),
          hostId: identifierSchema,
          setting: deviceSettingValueSchema,
        })
        .strict(),
      z
        .object({
          /**
           * Ask one of the Owner's Devices to do something once (ADR 0065): restart a Channel or
           * an Agent on it (the turn or run in progress finishes first), or check its health. The
           * Device is told once and answers once; read `channel.settings.read` with view hosts for
           * how it went. A repeat while one is under way is refused with `conflict`.
           */
          scope: z.literal("device_action"),
          hostId: identifierSchema,
          action: deviceActionRequestSchema,
        })
        .strict(),
      z
        .object({
          scope: z.literal("imessage_device_repair"),
          connectionId: identifierSchema,
          expectedLifecycleRevision: z.number().int().positive(),
          operation: z.literal("repair"),
        })
        .strict(),
      z
        .object({
          scope: z.literal("direct_conversation"),
          connectionId: identifierSchema,
          providerConversationId: z.string().trim().min(1).max(500),
          access: z.literal("revoke_owner_sponsorship"),
        })
        .strict(),
      z
        .object({
          scope: z.literal("provider_qualification"),
          connectionId: identifierSchema,
          qualificationId: identifierSchema,
          decision: z.enum(["approve", "reject"]),
        })
        .strict(),
      z
        .object({
          scope: z.literal("agent_route"),
          connectionId: identifierSchema,
          /** One of the connection's trigger aliases (like `@zo`): `tagged` then applies only to messages tagging that alias, and `untagged` isn't allowed. */
          tag: z
            .string()
            .regex(/^@[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/u)
            .optional(),
          /** The Owner's Agents for messages that tag this connection's handle, in order: the first answers, the rest take over only on failure. */
          tagged: z.array(identifierSchema).max(4).optional(),
          /** The connection's own Agents, for conversations that need no tag. */
          untagged: z.array(identifierSchema).max(4).optional(),
        })
        .strict()
        .refine((route) => route.tagged !== undefined || route.untagged !== undefined, "agent_route_required")
        .refine(
          (route) => route.tag === undefined || (route.tagged !== undefined && route.untagged === undefined),
          "agent_route_tag_tagged_only",
        ),
    ]),
  })
  .strict();

export const resourceInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
  })
  .strict();

export const searchInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        query: z.string().trim().min(1).max(500),
        spaceId: identifierSchema.optional(),
        cursor: wikiCursorSchema.optional(),
        limit: z.number().int().min(1).max(WIKI_PAGE_MAX_LIMIT).default(WIKI_PAGE_DEFAULT_LIMIT),
      })
      .strict(),
  })
  .strict();

export const studioMapInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        cursor: wikiCursorSchema.optional(),
        limit: z.number().int().min(1).max(WIKI_MAP_MAX_LIMIT).default(WIKI_MAP_DEFAULT_LIMIT),
      })
      .strict()
      .default({ limit: WIKI_MAP_DEFAULT_LIMIT }),
  })
  .strict();

export const studioRecentInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        cursor: wikiCursorSchema.optional(),
        limit: z.number().int().min(1).max(WIKI_PAGE_MAX_LIMIT).default(WIKI_PAGE_DEFAULT_LIMIT),
      })
      .strict()
      .default({ limit: WIKI_PAGE_DEFAULT_LIMIT }),
  })
  .strict();

export const spaceContentsInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        cursor: wikiCursorSchema.optional(),
        limit: z.number().int().min(1).max(WIKI_PAGE_MAX_LIMIT).default(WIKI_PAGE_DEFAULT_LIMIT),
      })
      .strict()
      .default({ limit: WIKI_PAGE_DEFAULT_LIMIT }),
  })
  .strict();

export const artifactContentReadInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        versionId: identifierSchema,
        cursor: wikiCursorSchema.optional(),
        maxCharacters: z
          .number()
          .int()
          .min(1)
          .max(WIKI_CONTENT_MAX_CHARACTERS)
          .default(WIKI_CONTENT_DEFAULT_CHARACTERS),
      })
      .strict(),
  })
  .strict();

export const artifactRelatedListInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        direction: z.enum(["forward", "backlinks", "both"]).default("both"),
        cursor: wikiCursorSchema.optional(),
        limit: z.number().int().min(1).max(WIKI_PAGE_MAX_LIMIT).default(WIKI_PAGE_DEFAULT_LIMIT),
      })
      .strict()
      .default({ direction: "both", limit: WIKI_PAGE_DEFAULT_LIMIT }),
  })
  .strict();

export const FILING_SUGGESTION_MAX_LIMIT = 5;
export const FILING_SUGGESTION_DEFAULT_LIMIT = 3;

export const artifactFilingSuggestInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        limit: z.number().int().min(1).max(FILING_SUGGESTION_MAX_LIMIT).default(FILING_SUGGESTION_DEFAULT_LIMIT),
      })
      .strict()
      .default({ limit: FILING_SUGGESTION_DEFAULT_LIMIT }),
  })
  .strict();

export const mutationInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z.record(z.string(), z.unknown()).default({}),
    baseVersionId: identifierSchema.optional(),
  })
  .strict();

export const versionedMutationInputSchema = mutationInputSchema.extend({
  baseVersionId: identifierSchema,
});

const resourceMutationBase = {
  studioId: identifierSchema,
  resourceId: identifierSchema,
};

export const ARTIFACT_PREVIEWABLE_MIME_TYPES = [
  "text/plain",
  "text/markdown",
  "application/json",
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

/**
 * Video containers delivered inline for playback, only after their first bytes
 * match the container's signature. Not previewable: they are never read whole
 * or text-extracted.
 */
export const ARTIFACT_PLAYABLE_MIME_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;

export const artifactUploadMimeTypeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(127)
  .regex(/^[a-z0-9!#$%&'*+.^_`|~-]+\/[a-z0-9!#$%&'*+.^_`|~-]+$/u);

export type ArtifactUploadMimeType = z.infer<typeof artifactUploadMimeTypeSchema>;

/** Single-request Artifact imports are streamed directly to object storage. */
export const UPLOAD_INTENT_TTL_SECONDS = 15 * 60;
export const MAX_ARTIFACT_UPLOAD_BYTES = 512 * 1024 * 1024;

const emojiGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * True for exactly one emoji grapheme shown as an emoji: a character with
 * emoji presentation, a text symbol carrying the emoji variation selector, a
 * flag, a keycap, or a joined sequence. Bare text symbols such as © or ™ are
 * not emoji and are rejected.
 */
export function isSingleEmoji(value: string): boolean {
  if (value.length === 0 || value.length > 32) return false;
  if ([...emojiGraphemes.segment(value)].length !== 1) return false;
  return /\p{Emoji_Presentation}|\p{Regional_Indicator}|\uFE0F|\u20E3|\u200D/u.test(value);
}

/** A person's explicit visual identifier for a Space. */
export const spaceEmojiSchema = z.string().trim().refine(isSingleEmoji, { message: "Expected a single emoji" });

export const spaceCreateInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z
      .object({
        name: z.string().trim().min(1).max(120),
        categories: spaceCategoriesSchema.optional(),
        /** Omit to let Zo Feed choose one from the Space's name. */
        emoji: spaceEmojiSchema.optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();

export const spaceUpdateInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        categories: spaceCategoriesSchema.optional(),
        /** A single emoji pins the choice; null returns to automatic selection. */
        emoji: spaceEmojiSchema.nullable().optional(),
      })
      .strict()
      .refine(
        (payload) => payload.name !== undefined || payload.emoji !== undefined || payload.categories !== undefined,
        { message: "Expected a name, an emoji or categories" },
      ),
  })
  .strict();

export const spaceMoveInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z.object({ destinationSpaceId: identifierSchema }).strict(),
  })
  .strict();

const artifactChangeSummarySchema = z.string().trim().min(1).max(2_000).optional();

const structuredTextArtifact = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: z.literal("structured_text"),
    content: z.string(),
    changeSummary: artifactChangeSummarySchema,
  })
  .strict();
const structuredJsonArtifact = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: z.literal("structured_json"),
    content: z.json(),
    changeSummary: artifactChangeSummarySchema,
  })
  .strict();
const bookmarkArtifact = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: z.literal("bookmark"),
    content: z
      .object({
        url: z.url().refine((url) => new URL(url).protocol === "https:"),
        title: z.string().max(500).optional(),
      })
      .strict(),
    changeSummary: artifactChangeSummarySchema,
  })
  .strict();
const appArtifact = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: z.literal("app"),
    content: appArtifactContentSchema,
    // Where the App starts is decided by its Space (public in a public or
    // conversation Space); "authenticated" keeps a new App private.
    access: z.enum(["public", "authenticated"]).optional(),
    searchIndexed: z.boolean().default(false),
    changeSummary: artifactChangeSummarySchema,
  })
  .strict();
const uploadedArtifact = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: z.enum(["uploaded_file", "uploaded_document"]),
    uploadIntentId: identifierSchema,
  })
  .strict();

export const artifactCreateInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z.discriminatedUnion("kind", [
      structuredTextArtifact,
      structuredJsonArtifact,
      bookmarkArtifact,
      appArtifact,
      z
        .object({
          name: z.string().trim().min(1).max(200),
          kind: z.literal("native_widget"),
          content: nativeWidgetDefinitionSchema,
          access: z.enum(["public", "authenticated"]).optional(),
          guestNames: widgetGuestNamesSchema.optional(),
          changeSummary: artifactChangeSummarySchema,
        })
        .strict(),
      uploadedArtifact,
    ]),
  })
  .strict();

export const artifactUploadPrepareInputSchema = z.union([
  z
    .object({
      ...resourceMutationBase,
      payload: z
        .object({
          operation: z.literal("create").optional(),
          sha256: z.string().regex(/^[a-f0-9]{64}$/u),
          size: z.number().int().min(1).max(MAX_ARTIFACT_UPLOAD_BYTES),
          mimeType: artifactUploadMimeTypeSchema,
          // The file is uploaded to send in one Chat Message: unsending that Message deletes it.
          forMessage: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...resourceMutationBase,
      baseVersionId: identifierSchema,
      payload: z
        .object({
          operation: z.literal("replace"),
          sha256: z.string().regex(/^[a-f0-9]{64}$/u),
          size: z.number().int().min(1).max(MAX_ARTIFACT_UPLOAD_BYTES),
          mimeType: artifactUploadMimeTypeSchema,
        })
        .strict(),
    })
    .strict(),
]);

export const artifactUploadCompleteInputSchema = z.union([
  z
    .object({
      ...resourceMutationBase,
      payload: z
        .object({
          operation: z.literal("create").optional(),
          uploadIntentId: identifierSchema,
          name: z.string().trim().min(1).max(200),
          kind: z.enum(["uploaded_file", "uploaded_document"]),
          changeSummary: artifactChangeSummarySchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...resourceMutationBase,
      baseVersionId: identifierSchema,
      payload: z
        .object({
          operation: z.literal("replace"),
          uploadIntentId: identifierSchema,
          changeSummary: artifactChangeSummarySchema,
        })
        .strict(),
    })
    .strict(),
]);

const artifactUpdateMetadataSchema = z.record(z.string(), z.unknown()).optional();
const forbiddenJsonMergePatchKeys = new Set(["__proto__", "constructor", "prototype"]);
const MAX_JSON_MERGE_PATCH_DEPTH = 64;

const jsonMergePatchValueSchema = z.unknown().superRefine((value, context) => {
  if (!z.json().safeParse(value).success) {
    context.addIssue({ code: "custom", message: "JSON Merge Patch must contain JSON data" });
    return;
  }
  validateJsonMergePatchValue(value, context);
});

function validateJsonMergePatchValue(value: unknown, context: z.RefinementCtx, depth = 0): void {
  if (depth > MAX_JSON_MERGE_PATCH_DEPTH) {
    context.addIssue({ code: "custom", message: "JSON Merge Patch exceeds maximum depth" });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) validateJsonMergePatchValue(item, context, depth + 1);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, nested] of Object.entries(value)) {
    if (forbiddenJsonMergePatchKeys.has(key)) {
      context.addIssue({ code: "custom", message: "JSON Merge Patch contains a reserved key" });
      continue;
    }
    validateJsonMergePatchValue(nested, context, depth + 1);
  }
}

export const artifactUpdateInputSchema = z
  .object({
    ...resourceMutationBase,
    baseVersionId: identifierSchema,
    payload: z.union([
      z
        .object({
          content: z.unknown(),
          metadata: artifactUpdateMetadataSchema,
          changeSummary: artifactChangeSummarySchema,
        })
        .strict(),
      z
        .object({
          patch: z
            .object({
              kind: z.literal("replace_text"),
              search: z.string().min(1).max(1_000_000),
              replacement: z.string().max(1_000_000),
            })
            .strict(),
          metadata: artifactUpdateMetadataSchema,
          changeSummary: artifactChangeSummarySchema,
        })
        .strict(),
      z
        .object({
          patch: z
            .object({
              kind: z.literal("json_merge"),
              value: jsonMergePatchValueSchema,
            })
            .strict(),
          metadata: artifactUpdateMetadataSchema,
          changeSummary: artifactChangeSummarySchema,
        })
        .strict(),
    ]),
  })
  .strict();

export const artifactHistoryInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        cursor: z
          .string()
          .min(1)
          .max(500)
          .regex(/^[A-Za-z0-9_-]+$/u)
          .optional(),
        limit: z.number().int().min(1).max(100).default(50),
      })
      .strict()
      .optional(),
  })
  .strict();

export const artifactRenameInputSchema = z
  .object({
    ...resourceMutationBase,
    baseVersionId: identifierSchema,
    payload: z
      .object({
        name: z.string().trim().min(1).max(200),
        changeSummary: artifactChangeSummarySchema,
      })
      .strict(),
  })
  .strict();

export const artifactMoveInputSchema = z
  .object({
    ...resourceMutationBase,
    baseVersionId: identifierSchema,
    payload: z
      .object({
        destinationSpaceId: identifierSchema,
        changeSummary: artifactChangeSummarySchema,
      })
      .strict(),
  })
  .strict();

export const artifactVersionRestoreInputSchema = z
  .object({
    ...resourceMutationBase,
    baseVersionId: identifierSchema,
    payload: z
      .object({
        versionId: identifierSchema,
        changeSummary: artifactChangeSummarySchema,
      })
      .strict(),
  })
  .strict();

export const artifactAccessUpdateInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z.object({ access: z.enum(["public", "private"]) }).strict(),
  })
  .strict();

export const artifactLinkCreateInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z
      .object({
        audience: z.literal("public"),
        access: z.enum(["public", "authenticated"]).default("public"),
        searchIndexed: z.boolean().default(false),
      })
      .strict(),
  })
  .strict();

export const artifactLinkRevokeInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z.object({ shareId: identifierSchema }).strict(),
  })
  .strict();

export const grantCreateInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z
      .object({
        email: z.string().trim().email().max(320),
        role: z.enum(["collaborator", "viewer"]),
        canShare: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

export const grantRevokeInputSchema = z
  .object({
    ...resourceMutationBase,
    payload: z.object({ grantId: identifierSchema }).strict(),
  })
  .strict();

export const workMutationInputSchema = z
  .object({
    ...resourceMutationBase,
    baseVersionId: identifierSchema.optional(),
    payload: z
      .object({
        checkpointId: identifierSchema.optional(),
        objective: z.string().trim().min(1).max(2_000),
        status: z.enum(["active", "blocked", "completed"]).optional(),
        relatedResourceIds: z.array(identifierSchema).max(100).optional(),
        lastCompletedStep: z.string().max(2_000).optional(),
        nextStep: z.string().max(2_000).optional(),
      })
      .strict(),
  })
  .strict();

export const SCHEDULED_ACTION_IDS = [
  "app.action.run",
  "space.create",
  "space.update",
  "space.move",
  "artifact.create",
  "artifact.update",
  "artifact.delete",
  "work.update",
  "work.complete",
] as const;

// The MCP surface projects action ids into snake_case tool names, so agents
// copying an id out of MCP guidance may submit e.g. "artifact_update".
// Canonicalize that spelling back to the dotted id before the enum check. Only
// a schedulable action's tool name can pass the enum, so only those are
// mapped; any other value passes through unchanged and the enum reports it as
// invalid. (This file is what the action definitions are built from, so it
// cannot import the catalog's own tool-name map.)
const SCHEDULED_ACTION_TOOL_NAMES: ReadonlyMap<string, string> = new Map(
  SCHEDULED_ACTION_IDS.map((id) => [id.replaceAll(".", "_"), id]),
);
const scheduledActionSchema = z.preprocess((value) => {
  if (typeof value !== "string" || (SCHEDULED_ACTION_IDS as readonly string[]).includes(value)) {
    return value;
  }
  return SCHEDULED_ACTION_TOOL_NAMES.get(value) ?? value;
}, z.enum(SCHEDULED_ACTION_IDS));

const scheduleTimingSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("once"),
      runAt: z.iso.datetime(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("recurring"),
      expression: z.string().trim().min(1).max(120),
      timezone: z.string().trim().min(1).max(100),
    })
    .strict(),
]);

export const scheduleCreateInputSchema = z
  .object({
    studioId: identifierSchema,
    payload: z
      .object({
        name: z.string().trim().min(1).max(120),
        timing: scheduleTimingSchema.optional(),
        expression: z.string().trim().min(1).max(120).optional(),
        timezone: z.string().trim().min(1).max(100).optional(),
        actionId: scheduledActionSchema,
        actionVersion: z.number().int().positive().default(1),
        actionInput: z.record(z.string(), z.unknown()),
        pinnedInputVersions: z.record(z.string(), identifierSchema).default({}),
        servicePrincipalId: identifierSchema.optional(),
        enabled: z.boolean().default(false),
        nextDueAt: z.iso.datetime().optional(),
        failurePolicy: z
          .object({ maxAttempts: z.number().int().min(1).max(10).default(3) })
          .strict()
          .default({ maxAttempts: 3 }),
      })
      .strict()
      .superRefine((payload, context) => {
        const legacy = payload.expression !== undefined || payload.timezone !== undefined;
        if (payload.timing === undefined && (payload.expression === undefined || payload.timezone === undefined)) {
          context.addIssue({
            code: "custom",
            path: ["timing"],
            message: "Provide timing or both legacy expression and timezone.",
          });
        }
        if (payload.timing !== undefined && legacy) {
          context.addIssue({
            code: "custom",
            path: ["timing"],
            message: "Do not combine timing with legacy expression or timezone.",
          });
        }
      }),
  })
  .strict();

export const scheduleUpdateInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    baseRevision: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/u)
      .optional(),
    payload: z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        timing: scheduleTimingSchema.optional(),
        expression: z.string().trim().min(1).max(120).optional(),
        timezone: z.string().trim().min(1).max(100).optional(),
        enabled: z.boolean().optional(),
        lifecycle: z.enum(["pause", "resume", "cancel"]).optional(),
        actionInput: z.record(z.string(), z.unknown()).optional(),
        nextDueAt: z.iso.datetime().optional(),
        failurePolicy: z
          .object({ maxAttempts: z.number().int().min(1).max(10) })
          .strict()
          .optional(),
      })
      .strict()
      .superRefine((payload, context) => {
        if (payload.lifecycle !== undefined && payload.enabled !== undefined) {
          context.addIssue({ code: "custom", message: "Use lifecycle or enabled, not both." });
        }
        if (payload.timing !== undefined && (payload.expression !== undefined || payload.timezone !== undefined)) {
          context.addIssue({
            code: "custom",
            path: ["timing"],
            message: "Do not combine timing with legacy expression or timezone.",
          });
        }
      }),
  })
  .strict();

export const scheduleRunInputSchema = z
  .object({ studioId: identifierSchema, resourceId: identifierSchema, dryRun: z.boolean().optional() })
  .strict();
export const scheduleListInputSchema = studioInputSchema
  .extend({ targetResourceId: identifierSchema.optional() })
  .strict();

export const reminderListInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
  })
  .strict();

export const reminderCreateInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        message: z.string().trim().min(1).max(4_000),
        timing: scheduleTimingSchema.optional(),
        expression: z.string().trim().min(1).max(120).optional(),
        timezone: z.string().trim().min(1).max(100).optional(),
        fallback: z.enum(["verified_email", "none"]).default("verified_email"),
      })
      .strict()
      .superRefine((payload, context) => {
        const hasLegacy = payload.expression !== undefined || payload.timezone !== undefined;
        if (payload.timing === undefined) {
          if (payload.expression === undefined || payload.timezone === undefined) {
            context.addIssue({
              code: "custom",
              path: ["timing"],
              message: "Provide timing or both legacy expression and timezone.",
            });
          }
        } else if (hasLegacy) {
          context.addIssue({
            code: "custom",
            path: ["timing"],
            message: "Do not combine timing with legacy expression or timezone.",
          });
        }
      }),
  })
  .strict();

export const reminderUpdateInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    baseRevision: z
      .string()
      .regex(/^[1-9][0-9]*$/u)
      .optional(),
    payload: z
      .object({
        reminderId: identifierSchema,
        message: z.string().trim().min(1).max(4_000).optional(),
        timing: scheduleTimingSchema.optional(),
        expression: z.string().trim().min(1).max(120).optional(),
        timezone: z.string().trim().min(1).max(100).optional(),
        enabled: z.boolean().optional(),
      })
      .strict()
      .superRefine((payload, context) => {
        if (payload.timing !== undefined && (payload.expression !== undefined || payload.timezone !== undefined)) {
          context.addIssue({
            code: "custom",
            path: ["timing"],
            message: "Do not combine timing with legacy expression or timezone.",
          });
        }
      })
      .refine((payload) => Object.keys(payload).some((key) => key !== "reminderId"), {
        message: "At least one reminder field must change.",
      }),
  })
  .strict();

export const reminderCancelInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z.object({ reminderId: identifierSchema }).strict(),
  })
  .strict();

export const reminderDeliverInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z.object({ reminderId: identifierSchema }).strict(),
  })
  .strict();

/** Internal: one due occurrence of a Custom Notification at a time. */
export const customNotificationDeliverInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z.object({ customNotificationId: identifierSchema }).strict(),
  })
  .strict();

const reminderStatusSchema = z.enum(["active", "paused", "completed", "cancelled"]);
const reminderFallbackPolicySchema = z.enum(["verified_email", "none"]);
const reminderDeliveryRouteSchema = z.enum(["origin", "verified_email"]);
const reminderDeliveryStatusSchema = z.enum([
  "queued",
  "leased",
  "submitted",
  "confirmed",
  "accepted_without_provider_id",
  "rejected",
  "ambiguous",
  "expired_unclaimed",
  "sent",
  "failed",
  "cancelled",
]);

const reminderScheduleConfirmationSchema = z
  .object({
    enabled: z.boolean(),
    revision: z
      .string()
      .regex(/^[1-9][0-9]*$/u)
      .optional(),
    status: reminderStatusSchema,
    timing: scheduleTimingSchema,
    expression: z.string().min(1).max(120).nullable(),
    timezone: z.string().min(1).max(100).nullable(),
    nextDueAt: z.iso.datetime().nullable(),
    originRoute: z.literal("this_conversation"),
    fallbackPolicy: reminderFallbackPolicySchema,
    fallbackAvailable: z.boolean(),
  })
  .strict();

export const reminderCreateOutputSchema = completedActionOutput(reminderScheduleConfirmationSchema);

export const reminderUpdateOutputSchema = completedActionOutput(
  reminderScheduleConfirmationSchema
    .extend({
      appliesTo: z.literal("future_occurrences"),
    })
    .strict(),
);

export const reminderCancelOutputSchema = completedActionOutput(z.object({ cancelled: z.literal(true) }).strict());

export const reminderListOutputSchema = completedActionOutput(
  z
    .object({
      reminders: z
        .array(
          z
            .object({
              reminderId: identifierSchema,
              revision: z
                .string()
                .regex(/^[1-9][0-9]*$/u)
                .optional(),
              message: z.string().min(1).max(4_000),
              fallbackPolicy: reminderFallbackPolicySchema,
              status: reminderStatusSchema,
              timing: scheduleTimingSchema,
              expression: z.string().min(1).max(120).nullable(),
              timezone: z.string().min(1).max(100).nullable(),
              enabled: z.boolean(),
              nextDueAt: z.iso.datetime().nullable(),
              originRoute: z.literal("this_conversation"),
              latestDelivery: z
                .object({
                  route: reminderDeliveryRouteSchema,
                  status: reminderDeliveryStatusSchema,
                  errorCode: z.string().min(1).max(160).nullable(),
                  updatedAt: z.iso.datetime(),
                })
                .strict()
                .nullable(),
            })
            .strict(),
        )
        .max(100),
    })
    .strict(),
);

export const approvalReadInputSchema = z.object({ studioId: identifierSchema, resourceId: identifierSchema }).strict();

export const approvalDecideInputSchema = z
  .object({
    studioId: identifierSchema,
    resourceId: identifierSchema,
    payload: z
      .object({
        decision: z.enum(["approved", "denied"]),
        /** "Always allow": let this agent share or publish without asking next time. */
        always: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

function completedActionOutput<T extends z.ZodType>(data: T) {
  return z
    .object({
      resourceId: identifierSchema,
      status: z.literal("completed"),
      data,
    })
    .strict();
}

export const artifactHistoryOutputSchema = completedActionOutput(
  z
    .object({
      versions: z
        .array(
          z
            .object({
              versionId: identifierSchema,
              parentVersionId: identifierSchema.nullable(),
              actor: z.object({ principalId: identifierSchema }).strict(),
              createdAt: z.iso.datetime(),
              changeSummary: untrustedContentSchema.nullable(),
              execution: z
                .object({
                  actionAttemptId: identifierSchema,
                  surface: z.enum(["mcp", "cli", "hosted", "channel", "schedule"]),
                  actionId: z.string().min(1).max(160),
                  channelConnectionId: identifierSchema.optional(),
                  channelEventId: identifierSchema.optional(),
                  channelSessionId: identifierSchema.optional(),
                  retryOfActionAttemptId: identifierSchema.optional(),
                })
                .strict()
                .nullable(),
            })
            .strict(),
        )
        .max(100),
      nextCursor: z.string().max(500).optional(),
      truncated: z.boolean(),
    })
    .strict(),
);

export const profileOutputSchema = completedActionOutput(
  z
    .object({
      principalId: identifierSchema,
      name: z.string(),
      email: z.string().email().max(320),
      emailVerified: z.boolean(),
      image: z.string().nullable(),
      preferences: z.record(z.string(), z.unknown()),
      verifiedIdentities: z.array(
        z
          .object({
            kind: z.string(),
            issuer: z.string(),
            subject: z.string(),
            verifiedAt: z.string(),
            metadata: z.record(z.string(), z.unknown()),
          })
          .strict(),
      ),
    })
    .strict(),
);

export const accountProfileSchema = z
  .object({
    name: z.string(),
    /** Whether the account has a photo; it shows as the person's badge. */
    hasPhoto: z.boolean(),
  })
  .strict();

export const accountProfileOutputSchema = completedActionOutput(accountProfileSchema);

export const actionOutputSchema = z
  .object({
    resourceId: identifierSchema,
    versionId: identifierSchema.optional(),
    status: z.enum(["completed", "queued", "unchanged"]),
    data: z.unknown().optional(),
  })
  .strict();

export const studioOverviewOutputSchema = completedActionOutput(studioOwnerOverviewSchema);

const actionErrorSchema = z
  .object({
    code: z.enum([
      "not_found",
      "invalid_input",
      "conflict",
      "awaiting_approval",
      "user_action_required",
      "idempotency_required",
      "location_not_removed",
      "execution_failed",
    ]),
    message: z.string(),
    approvalId: identifierSchema.optional(),
    approvalPath: z.string().max(300).optional(),
    approvalUrl: z.string().max(600).optional(),
    currentVersionId: identifierSchema.optional(),
    retryableAfterReconcile: z.literal(true).optional(),
    remediation: z.string().max(500).optional(),
    existingPersonId: identifierSchema.optional(),
    coordination: z
      .object({
        operationId: identifierSchema.optional(),
        state: z.enum(["armed", "pending", "not_required"]),
        outcome: z.enum(["committed", "unapplied", "unknown", "aborted"]),
        retryWithSameIdempotencyKey: z.literal(true),
      })
      .strict()
      .optional(),
    issues: z
      .array(
        z
          .object({
            path: z.string().max(400),
            problem: z.enum(["missing", "invalid", "unexpected"]),
            expected: z.string().max(400).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export function actionResultSchemaFor(outputSchema: z.ZodType) {
  return z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), value: outputSchema, postId: identifierSchema.optional() }).strict(),
    z.object({ ok: z.literal(false), error: actionErrorSchema }).strict(),
  ]);
}

export const actionResultSchema = actionResultSchemaFor(actionOutputSchema);

export const betaInviteListInputSchema = z.object({ studioId: identifierSchema.optional() }).strict();
export const betaInviteCreateInputSchema = z
  .object({
    studioId: identifierSchema.optional(),
    payload: z
      .object({ label: z.string().trim().min(1).max(80).optional(), maxUses: z.number().int().min(1).max(10000) })
      .strict(),
  })
  .strict();
export const betaInviteRevokeInputSchema = z
  .object({ studioId: identifierSchema.optional(), payload: z.object({ inviteId: identifierSchema }).strict() })
  .strict();
