import { z } from "zod";
import { mediaShapeSchema } from "./media";
import { appArtifactUpdateContentSchema } from "./hosting";

/** A reviewed migration is bound to both the source version and a dry-run digest. */
export const widgetMigrationSchema = z
  .object({
    studioId: z.string().min(1).max(160),
    artifactId: z.string().min(1).max(160),
    mode: z.enum(["preview", "apply", "rollback"]).default("preview"),
    migrationId: z.string().uuid(),
    baseVersionId: z.string().min(1).max(160),
    planHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    shape: mediaShapeSchema.optional(),
    content: appArtifactUpdateContentSchema.optional(),
    restyle: z.boolean().default(false),
    identities: z
      .array(
        z
          .object({
            recordId: z.string().min(1).max(160),
            principalId: z.string().min(1).max(160).optional(),
            claimPrincipalId: z.string().min(1).max(160).optional(),
          })
          .strict()
          .refine((mapping) => mapping.principalId !== undefined || mapping.claimPrincipalId !== undefined, {
            message: "Map a participant, claim holder, or both",
          }),
      )
      .max(10_000)
      .default([]),
  })
  .strict();
export type WidgetMigration = z.output<typeof widgetMigrationSchema>;
