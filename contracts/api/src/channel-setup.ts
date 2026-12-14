import { z } from "zod";

import { channelSetupStateSchema } from "./channel-device-lifecycle";
import { channelOpaqueCoordinateSchema } from "./channel-primitives";

const coordinateSchema = channelOpaqueCoordinateSchema;

export const channelSetupLifecycleOperationSchema = z.enum(["connect", "read", "update", "repair", "resume"]);

export const channelSetupPhaseSchema = z.enum([
  "discover",
  "classify",
  "apply",
  "verify",
  "health",
  "repair",
  "update",
  "resume",
]);

export const channelSetupCapabilityStatusSchema = z.enum(["ready", "degraded", "unavailable", "action_required"]);

const setupCapabilityListSchema = z
  .array(coordinateSchema)
  .max(64)
  .refine((values) => new Set(values).size === values.length, "duplicate_setup_capability");

export const channelSetupLifecycleSchema = z
  .object({
    operation: channelSetupLifecycleOperationSchema,
    phase: channelSetupPhaseSchema,
    executionLocation: z.enum(["local", "remote", "managed"]),
    requiredCapabilities: setupCapabilityListSchema,
    optionalCapabilities: setupCapabilityListSchema,
    capabilityReadiness: z.record(coordinateSchema, channelSetupCapabilityStatusSchema),
  })
  .strict()
  .superRefine((value, context) => {
    const required = new Set(value.requiredCapabilities);
    for (const capability of value.optionalCapabilities) {
      if (required.has(capability)) {
        context.addIssue({
          code: "custom",
          message: "setup_capability_requirement_conflict",
          path: ["optionalCapabilities"],
        });
      }
    }
    const declared = new Set([...value.requiredCapabilities, ...value.optionalCapabilities]);
    for (const capability of declared) {
      if (!Object.hasOwn(value.capabilityReadiness, capability)) {
        context.addIssue({
          code: "custom",
          message: "missing_setup_capability_readiness",
          path: ["capabilityReadiness", capability],
        });
      }
    }
    for (const capability of Object.keys(value.capabilityReadiness)) {
      if (!declared.has(capability)) {
        context.addIssue({
          code: "custom",
          message: "undeclared_setup_capability",
          path: ["capabilityReadiness", capability],
        });
      }
    }
  });

export const channelSetupProjectionSchema = z
  .object({
    operationId: coordinateSchema,
    studioId: coordinateSchema,
    connectionId: coordinateSchema.optional(),
    adapterId: coordinateSchema,
    executionLocation: z.enum(["local", "remote", "managed"]),
    state: channelSetupStateSchema,
    revision: z.number().int().positive(),
    requiredAction: z
      .object({
        code: z.string().min(1).max(120),
        actor: z.enum(["owner", "delegated_setup_agent"]),
        private: z.literal(true),
      })
      .strict()
      .optional(),
  })
  .strict();

export const channelHealthProjectionSchema = z
  .object({
    adapter: z.enum(["ready", "degraded", "unavailable"]),
    policy: z.enum(["ready", "stale", "unavailable"]),
    runtime: z.enum(["ready", "degraded", "unavailable"]),
    settlement: z.enum(["ready", "degraded", "unavailable"]),
    codes: z.array(z.string().min(1).max(120)).max(32),
  })
  .strict();

export const channelOperationalHealthSchema = z
  .object({
    state: z.enum(["starting", "ready", "recovering", "degraded", "action_required", "stopped"]),
    reason: z
      .string()
      .regex(/^[a-z0-9_-]{1,160}$/u)
      .optional(),
    overflowCount: z.number().int().nonnegative(),
    catchUpRows: z.number().int().nonnegative(),
    boundExceededCount: z.number().int().nonnegative(),
    cursorLag: z.number().int().nonnegative(),
    recoveryRows: z.number().int().nonnegative(),
    rpcRestartCount: z.number().int().nonnegative(),
    recoveryAttempt: z.number().int().nonnegative(),
    nextRetryAt: z.iso.datetime({ offset: true }).optional(),
    databaseGenerationDigest: z
      .string()
      .regex(/^[a-f0-9]{16}$/u)
      .optional(),
    lastCheckpointAt: z.iso.datetime({ offset: true }).optional(),
    /** Configured local answering capability, per channel; absent on older hosts. */
    channelRuntimes: z
      .array(
        z
          .object({
            connectionId: z.string().min(1).max(200),
            hasLocalRuntime: z.boolean(),
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();

export type ChannelSetupProjection = z.infer<typeof channelSetupProjectionSchema>;
export type ChannelHealthProjection = z.infer<typeof channelHealthProjectionSchema>;
export type ChannelOperationalHealth = z.infer<typeof channelOperationalHealthSchema>;
export type ChannelSetupLifecycle = z.infer<typeof channelSetupLifecycleSchema>;
export type ChannelSetupLifecycleOperation = z.infer<typeof channelSetupLifecycleOperationSchema>;
export type ChannelSetupPhase = z.infer<typeof channelSetupPhaseSchema>;
export type ChannelSetupCapabilityStatus = z.infer<typeof channelSetupCapabilityStatusSchema>;
