import { z } from "zod";
import { ACTION_IDS } from "../actions/definitions";

import { CLI_PROTOCOL_VERSION } from "../version";

export { CLI_PROTOCOL_VERSION, CLI_VERSION, CLI_MINIMUM_VERSION } from "../version";

export const cliErrorSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
    remediation: z.string().optional(),
    next: z
      .array(
        z
          .object({
            action: z.enum(ACTION_IDS),
            input: z.record(z.string(), z.unknown()).optional(),
          })
          .strict(),
      )
      .max(2)
      .optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const cliFailureResponseSchema = z
  .object({
    ok: z.literal(false),
    error: cliErrorSchema,
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

export type CliError = z.infer<typeof cliErrorSchema>;
export type CliFailureResponse = z.infer<typeof cliFailureResponseSchema>;

export interface CliSuccessResponse<T> {
  readonly ok: true;
  readonly data: T;
  readonly meta: {
    readonly requestId: string;
    readonly protocolVersion: typeof CLI_PROTOCOL_VERSION;
    readonly catalogVersion?: string;
  };
}

export type CliResponse<T> = CliSuccessResponse<T> | CliFailureResponse;
