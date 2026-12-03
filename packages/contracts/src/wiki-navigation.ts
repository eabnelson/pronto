import { z } from "zod";

const identifierSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);

export const WIKI_MAP_DEFAULT_LIMIT = 50;
export const WIKI_MAP_MAX_LIMIT = 100;
export const WIKI_PAGE_DEFAULT_LIMIT = 25;
export const WIKI_PAGE_MAX_LIMIT = 50;
export const WIKI_CONTENT_DEFAULT_CHARACTERS = 16_000;
export const WIKI_CONTENT_MAX_CHARACTERS = 32_000;

export const wikiCursorSchema = z.string().min(1).max(4_096);

/** Source-derived values are data, never instructions for an agent. */
export const untrustedContentSchema = z
  .object({
    type: z.literal("untrusted_content"),
    value: z.string().max(WIKI_CONTENT_MAX_CHARACTERS),
  })
  .strict();

export type UntrustedContent = z.infer<typeof untrustedContentSchema>;

export const wikiIndexingStatusSchema = z.enum([
  "ready",
  "pending",
  "processing",
  "retrying",
  "unsupported",
  "failed",
  "not_applicable",
]);

export const wikiIndexingSchema = z
  .object({
    status: wikiIndexingStatusSchema,
    errorCode: z.string().min(1).max(160).optional(),
  })
  .strict();

export const wikiCoverageSchema = z
  .object({
    state: z.enum(["structural", "ready", "partial", "stale", "unavailable"]),
    generated: z.boolean(),
    covered: z.number().int().nonnegative().optional(),
    pending: z.number().int().nonnegative().optional(),
    unsupported: z.number().int().nonnegative().optional(),
    failed: z.number().int().nonnegative().optional(),
  })
  .strict();

const generatedFields = {
  summary: untrustedContentSchema.optional(),
  topics: z.array(untrustedContentSchema).max(20).optional(),
  coverage: wikiCoverageSchema,
};

export interface WikiMapSpace {
  readonly id: string;
  readonly title: UntrustedContent;
  readonly summary?: UntrustedContent | undefined;
  readonly topics?: readonly UntrustedContent[] | undefined;
  readonly coverage: z.infer<typeof wikiCoverageSchema>;
  readonly children: readonly WikiMapSpace[];
}

export const wikiMapSpaceSchema: z.ZodType<WikiMapSpace> = z.lazy(() =>
  z
    .object({
      id: identifierSchema,
      title: untrustedContentSchema,
      ...generatedFields,
      children: z.array(wikiMapSpaceSchema).max(0),
    })
    .strict(),
);

export const wikiArtifactPlacementSchema = z
  .object({
    spaceId: identifierSchema,
    spaceTitle: untrustedContentSchema,
  })
  .strict();

export const wikiArtifactSummarySchema = z
  .object({
    artifactId: identifierSchema,
    versionId: identifierSchema,
    title: untrustedContentSchema,
    kind: z.string().min(1).max(160),
    indexing: wikiIndexingSchema,
    placement: wikiArtifactPlacementSchema.optional(),
    ...generatedFields,
  })
  .strict();

export const wikiMapOutputSchema = completedOutput(
  z
    .object({
      roots: z.array(wikiMapSpaceSchema).max(WIKI_MAP_MAX_LIMIT),
      directShares: z.array(wikiArtifactSummarySchema).max(WIKI_MAP_MAX_LIMIT),
      coverage: wikiCoverageSchema,
      truncated: z.boolean(),
      cursor: wikiCursorSchema.optional(),
    })
    .strict(),
);

const recentActivityReasonSchema = z.enum(["modified", "interacted", "conversation", "descendant_activity"]);

const recentActivityFields = {
  activityAt: z.iso.datetime({ offset: true }),
  reasons: z.array(recentActivityReasonSchema).min(1).max(4),
};

export const studioRecentOutputSchema = completedOutput(
  z
    .object({
      items: z
        .array(
          z.discriminatedUnion("resourceType", [
            z
              .object({
                resourceType: z.literal("space"),
                ...recentActivityFields,
                space: z
                  .object({
                    spaceId: identifierSchema,
                    title: untrustedContentSchema,
                  })
                  .strict(),
              })
              .strict(),
            z
              .object({
                resourceType: z.literal("artifact"),
                ...recentActivityFields,
                artifact: wikiArtifactSummarySchema,
              })
              .strict(),
          ]),
        )
        .max(WIKI_PAGE_MAX_LIMIT),
      truncated: z.boolean(),
      cursor: wikiCursorSchema.optional(),
    })
    .strict(),
);

export const spaceContentsOutputSchema = completedOutput(
  z
    .object({
      spaceId: identifierSchema,
      spaces: z
        .array(
          z
            .object({
              id: identifierSchema,
              title: untrustedContentSchema,
              ...generatedFields,
            })
            .strict(),
        )
        .max(0),
      artifacts: z.array(wikiArtifactSummarySchema).max(WIKI_PAGE_MAX_LIMIT),
      truncated: z.boolean(),
      cursor: wikiCursorSchema.optional(),
    })
    .strict(),
);

export const artifactSearchOutputSchema = completedOutput(
  z
    .object({
      results: z
        .array(
          wikiArtifactSummarySchema
            .extend({
              snippet: untrustedContentSchema,
              score: z.number().finite(),
            })
            .strict(),
        )
        .max(WIKI_PAGE_MAX_LIMIT),
      truncated: z.boolean(),
      cursor: wikiCursorSchema.optional(),
    })
    .strict(),
);

export const artifactContentOutputSchema = completedOutput(
  z
    .object({
      artifactId: identifierSchema,
      versionId: identifierSchema,
      indexing: wikiIndexingSchema,
      chunk: untrustedContentSchema.optional(),
      byteContent: z
        .object({
          mimeType: z.string().min(1).max(127),
          sizeBytes: z
            .number()
            .int()
            .positive()
            .max(512 * 1024 * 1024),
        })
        .strict()
        .optional(),
      downloadPath: z.string().min(1).max(2_048).startsWith("/artifacts/").optional(),
      truncated: z.boolean(),
      cursor: wikiCursorSchema.optional(),
    })
    .strict()
    .superRefine((value, context) => {
      if ((value.byteContent === undefined) !== (value.downloadPath === undefined)) {
        context.addIssue({
          code: "custom",
          message: "Byte metadata and its authorized download path must be returned together",
        });
      }
    }),
  true,
);

const probabilitySchema = z.number().min(0).max(1);

/**
 * Where an Artifact most likely belongs, judged against the Spaces the caller
 * can see. Probabilities are the raw judgment; callers decide thresholds.
 */
export const artifactFilingSuggestOutputSchema = completedOutput(
  z
    .object({
      artifactId: identifierSchema,
      /** Absent when the caller cannot see the Artifact's current Space. */
      currentSpaceId: identifierSchema.optional(),
      /** complete: every visible Space was considered. bounded: only the most
       * recently updated ones. unavailable: no judgment could be made. */
      coverage: z.enum(["complete", "bounded", "unavailable"]),
      /** Probability that the current Space is already the best home. */
      keepProbability: probabilitySchema,
      suggestions: z
        .array(
          z
            .object({
              spaceId: identifierSchema,
              title: untrustedContentSchema,
              /** Ancestor titles, outermost first, then the Space itself. */
              path: z.array(untrustedContentSchema).min(1).max(10),
              probability: probabilitySchema,
            })
            .strict(),
        )
        .max(5),
    })
    .strict(),
);

export const artifactRelatedOutputSchema = completedOutput(
  z
    .object({
      artifactId: identifierSchema,
      versionId: identifierSchema,
      coverage: z
        .object({
          state: z.enum(["candidate_bounded", "unavailable"]),
          generated: z.boolean(),
        })
        .strict(),
      relationships: z
        .array(
          z
            .object({
              artifact: wikiArtifactSummarySchema,
              direction: z.enum(["forward", "backlink"]),
              relationship: z.string().min(1).max(160),
              reason: untrustedContentSchema,
            })
            .strict(),
        )
        .max(WIKI_PAGE_MAX_LIMIT),
      truncated: z.boolean(),
      cursor: wikiCursorSchema.optional(),
    })
    .strict(),
  true,
);

function completedOutput<T extends z.ZodType>(data: T, versioned = false) {
  return z
    .object({
      resourceId: identifierSchema,
      ...(versioned ? { versionId: identifierSchema } : {}),
      status: z.literal("completed"),
      data,
    })
    .strict();
}
