import { z } from "zod";

const opaqueSchema = z.string().min(1).max(512);

/**
 * Pure Apple evidence codec. It deliberately contains no imsg executable or
 * operating-system access and is not consumed by a production path in U2.
 */
export const imessageEvidenceSchema = z
  .object({
    provider: z.literal("imessage"),
    schemaVersion: z.literal(1),
    accountKey: opaqueSchema,
    conversationKey: opaqueSchema,
    eventGuid: opaqueSchema,
    providerRowId: z.number().int().positive(),
    service: z.enum(["imessage", "sms", "rcs"]),
    senderOrigin: z.enum(["participant", "local_user"]),
    exactRoster: z
      .array(
        z
          .object({
            issuer: opaqueSchema,
            subject: opaqueSchema,
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();

export type IMessageEvidence = z.infer<typeof imessageEvidenceSchema>;
