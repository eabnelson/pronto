import { z } from "zod";

export const studioSearchKindSchema = z.enum([
  "artifact",
  "post",
  "space",
  "contact",
  "conversation",
  "app_data",
  "message",
]);
export const studioSearchInputSchema = z
  .object({
    studioId: z.string().min(1).max(160),
    query: z.string().trim().min(1).max(500),
    kinds: z.array(studioSearchKindSchema).min(1).max(7).optional(),
    spaceId: z.string().min(1).max(160).optional(),
    conversationId: z.string().min(1).max(160).optional(),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.number().int().min(1).max(50).default(10),
  })
  .strict();

export const studioSearchOutputSchema = z
  .object({
    version: z.literal(1),
    order: z.literal("kind_then_id"),
    scope: z
      .object({ studioId: z.string(), spaceId: z.string().nullable(), conversationId: z.string().nullable() })
      .strict(),
    results: z
      .array(
        z
          .object({
            id: z.string(),
            kind: studioSearchKindSchema,
            title: z.string(),
            snippet: z.string(),
            url: z.string(),
            spaceId: z.string().nullable(),
            read: z.object({ action: z.string(), input: z.record(z.string(), z.unknown()) }).strict(),
            /**
             * On a `message` result: its Chat as the reader's chat.read names it, and who sent it when.
             * The result's `id` is the Message's id in that Chat's transcript, and `title` names the Chat.
             */
            message: z
              .object({
                chatId: z.string(),
                author: z.string(),
                mine: z.boolean(),
                createdAt: z.string(),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(50),
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    supportedKinds: z.array(studioSearchKindSchema),
    unsupportedKinds: z.array(studioSearchKindSchema),
  })
  .strict();

export type StudioSearchInput = z.infer<typeof studioSearchInputSchema>;
export type StudioSearchResult = z.infer<typeof studioSearchOutputSchema>;

/** A found Message, with the Chat it opens in. */
export type StudioMessageSearchResult = StudioSearchResult["results"][number] & {
  kind: "message";
  message: NonNullable<StudioSearchResult["results"][number]["message"]>;
};

/** The Messages among a search's results. */
export function studioMessageSearchResults(result: Pick<StudioSearchResult, "results">): StudioMessageSearchResult[] {
  return result.results.filter(
    (item): item is StudioMessageSearchResult => item.kind === "message" && item.message !== undefined,
  );
}
