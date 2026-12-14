import { z } from "zod";

const recovery = z.object({
  firstFailedAt: z.number(),
  failures: z.number(),
  kind: z.enum(["transient", "quota", "permanent"]),
  nextProbeAt: z.number(),
  longProbes: z.number(),
  probingUntil: z.number().optional(),
  earlyProbeKey: z.string().max(250).optional(),
});

export const coordinationHealthSchema = z.object({
  mode: z.enum(["off", "shadow", "active"]),
  status: z.enum(["healthy", "degraded", "unknown"]),
  nextDueAt: z.number().nullable(),
  pendingCount: z.number().int().nonnegative(),
  pendingHostEpochs: z.number().int().nonnegative(),
  pendingHostWork: z.number().int().nonnegative(),
  oldestPendingAt: z.number().nullable(),
  hostEpochRetryAt: z.number().nullable(),
  hostWorkRetryAt: z.number().nullable(),
  dependency: z.enum(["control-plane", "host-epoch", "host-work", "maintenance"]).nullable(),
  retry: recovery.nullable(),
  maintenanceRetry: recovery.nullable(),
  hostEpochRetry: recovery.nullable().optional(),
  hostWorkRetry: recovery.nullable().optional(),
  lastReconciledAt: z.number().nullable(),
  lastRepairWindow: z.number().nullable(),
  lastDailyWindow: z.number().nullable(),
  checkedAt: z.number(),
});
export type CoordinationHealth = z.infer<typeof coordinationHealthSchema>;
