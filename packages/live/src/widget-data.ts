import { z } from "zod";

const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u);
export const widgetWritePolicySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("participant"),
      principalField: field,
      nameField: field.optional(),
      targetFields: z.array(field).max(3).default([]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("shared"),
      principalField: field.optional(),
      nameField: field.optional(),
      claimField: field.optional(),
      claimNameField: field.optional(),
    })
    .strict(),
]);
export type WidgetWritePolicy = z.infer<typeof widgetWritePolicySchema>;
export const widgetDataMutationSchema = z
  .object({
    operation: z.enum(["upsert", "append", "update", "delete", "claim", "release"]),
    recordId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,160}$/u)
      .optional(),
    expectedRevision: z.number().int().nonnegative(),
    value: z.record(z.string(), z.union([z.string().max(10_000), z.number().finite(), z.boolean()])).default({}),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.operation !== "upsert" && input.recordId === undefined)
      ctx.addIssue({ code: "custom", message: "A stable recordId is required" });
    if (input.operation === "append" && input.expectedRevision !== 0)
      ctx.addIssue({ code: "custom", message: "Append requires create-if-absent revision 0" });
  });
export type WidgetDataMutation = z.infer<typeof widgetDataMutationSchema>;

export interface WidgetDataDeclaration {
  name: string;
  audience?: "space" | "public" | "personal" | undefined;
  operations: readonly string[];
  maxRecords: number;
  fields: readonly {
    name: string;
    type: "string" | "number" | "boolean";
    required: boolean;
    maxLength?: number | undefined;
  }[];
  writePolicy?: WidgetWritePolicy | undefined;
}

export interface WidgetDataMutationRequest {
  studioId: string;
  artifactId: string;
  principalId: string;
  principalName: string;
  guest?: true;
  versionId: string;
  collection: WidgetDataDeclaration;
  mutation: WidgetDataMutation;
  idempotencyKey: string;
  clientHash: string;
}
