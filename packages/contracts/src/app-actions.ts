import { z } from "zod";
import { widgetDataMutationSchema } from "@zo-feed/live";

const identifier = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const collection = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u);
export const appActionFieldsSchema = z
  .array(
    z
      .object({
        name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u),
        type: z.enum(["string", "number", "boolean"]),
        required: z.boolean().default(false),
        maxLength: z.number().int().min(1).max(10_000).optional(),
      })
      .strict(),
  )
  .max(50)
  .refine((fields) => new Set(fields.map(({ name }) => name)).size === fields.length, "Field names must be unique");

export const publicJsonSourceReadSchema = z
  .object({
    name: collection,
    provider: z.literal("public_json"),
    url: z
      .url()
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !url.port &&
            !url.hash &&
            /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/iu.test(url.hostname)
          );
        } catch {
          return false;
        }
      }, "Use a public HTTPS domain on port 443 without credentials or a fragment"),
    dateRangeQuery: z
      .object({
        parameter: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/u),
        format: z.enum(["YYYYMMDD", "YYYY-MM-DD"]),
        startOffsetDays: z.number().int().min(-31).max(31),
        endOffsetDays: z.number().int().min(-31).max(31),
        separator: z.enum(["-", ",", "/"]),
      })
      .strict()
      .refine((value) => value.startOffsetDays <= value.endOffsetDays)
      .optional()
      .describe(
        "Optional query parameter computed from the fetch date in UTC. Only dates are interpolated; App data is never sent.",
      ),
    maxAgeSeconds: z.number().int().min(60).max(604_800),
  })
  .strict()
  .describe(
    "Bounded public HTTPS JSON GET with no credentials or redirects. Returns {revision, observedAt, data}; the App Action validates and interprets data. Private and reserved network addresses are denied.",
  );

export const appActionSourceReadSchema = z.discriminatedUnion("provider", [publicJsonSourceReadSchema]);

export const appActionDefinitionSchema = z
  .object({
    name: collection,
    source: z
      .string()
      .min(1)
      .max(65_536)
      .describe(
        "Synchronous pure JavaScript function body receiving input. Return { patches, result }. No imports, host APIs, Date or randomness; use the supplied logicalTimeMs.",
      ),
    readCollections: z
      .array(collection)
      .max(20)
      .describe(
        "Collections supplied as input.collections[name]. Each record has id, value, revision, createdAt and updatedAt. Timestamps are UTC ISO strings; application fields are inside value.",
      ),
    sourceReads: z.array(appActionSourceReadSchema).max(4).default([]),
    writes: z
      .array(
        z
          .object({
            collection,
            operations: z
              .array(z.enum(["insert", "update", "delete"]))
              .min(1)
              .max(3),
          })
          .strict(),
      )
      .max(20),
    inputFields: appActionFieldsSchema.default([]),
    resultFields: appActionFieldsSchema.default([]),
    timeoutMs: z.number().int().min(1_000).max(60_000).default(60_000),
    maxPatches: z.number().int().min(1).max(500).default(500),
    concurrencyKey: collection.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      new Set(value.readCollections).size !== value.readCollections.length ||
      new Set(value.sourceReads.map(({ name }) => name)).size !== value.sourceReads.length ||
      new Set(value.writes.map(({ collection }) => collection)).size !== value.writes.length ||
      value.writes.some(({ operations }) => new Set(operations).size !== operations.length)
    ) {
      context.addIssue({ code: "custom", message: "Collection and operation declarations must be unique" });
    }
  });

export const appActionRegisterInputSchema = z
  .object({
    studioId: identifier,
    resourceId: identifier,
    expectedRevisionId: identifier.optional(),
    payload: appActionDefinitionSchema,
  })
  .strict();

export const appActionConfigureInputSchema = z
  .object({
    studioId: identifier,
    resourceId: identifier,
    payload: z.object({ enabled: z.boolean() }).strict(),
  })
  .strict();

export const appActionReadInputSchema = z
  .object({
    studioId: identifier,
    resourceId: identifier,
    name: collection.optional(),
    revisionId: identifier.optional(),
    runId: identifier.optional(),
  })
  .strict();

export const appDataReadInputSchema = z
  .object({
    studioId: identifier,
    resourceId: identifier,
    payload: z
      .object({
        collection: collection.optional(),
        cursor: z.string().min(1).max(400).optional(),
        limit: z.number().int().min(1).max(100).default(50),
      })
      .strict()
      .refine(
        (payload) => payload.cursor === undefined || payload.collection !== undefined,
        "cursor requires collection",
      )
      .default({ limit: 50 }),
  })
  .strict();

const appDataWritePayload = z.object({ collection });
const appDataWriteValue = z.record(z.string(), z.union([z.string().max(32_768), z.number(), z.boolean()]));
const appDataWriteInput = z.object({ studioId: identifier, resourceId: identifier });
export const appDataWriteInputSchemas = {
  "app.data.append": appDataWriteInput
    .extend({
      payload: appDataWritePayload.extend({ value: appDataWriteValue }).strict(),
    })
    .strict(),
  "app.data.update": appDataWriteInput
    .extend({
      payload: appDataWritePayload.extend({ recordId: identifier, value: appDataWriteValue }).strict(),
    })
    .strict(),
  "app.data.delete": appDataWriteInput
    .extend({
      payload: appDataWritePayload.extend({ recordId: identifier }).strict(),
    })
    .strict(),
};
export const widgetDataMutateInputSchema = z
  .object({
    studioId: identifier,
    resourceId: identifier,
    payload: z.object({ collection, mutation: widgetDataMutationSchema }).strict(),
  })
  .strict();

export const appActionRunInputSchema = z
  .object({
    studioId: identifier,
    resourceId: identifier,
    payload: z
      .object({
        revisionId: identifier,
        dryRun: z.boolean().default(false),
        input: z.record(z.string(), z.union([z.string().max(10_000), z.number(), z.boolean()])).default({}),
      })
      .strict(),
  })
  .strict();

export type AppActionDefinition = z.output<typeof appActionDefinitionSchema>;
