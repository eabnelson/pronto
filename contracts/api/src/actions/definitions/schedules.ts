import {
  scheduleCreateInputSchema,
  scheduleListInputSchema,
  scheduleRunInputSchema,
  scheduleUpdateInputSchema,
} from "../schemas";
import { defineActions } from "./define";

/** Schedules. */
export const SCHEDULE_ACTIONS = defineActions({
  "schedule.list": {
    description: "Use Zo Feed to list an authorized schedule resource.",
    input: scheduleListInputSchema,
    resource: { kind: "schedule", locator: "studio" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "owner",
  },
  "schedule.create": {
    description:
      "Create a one-time or recurring Schedule for a supported canonical Studio action you may perform on its exact resource. Scheduling does not expand authority. Translate natural-language timing into an exact future instant or a five-field recurrence with an IANA timezone, ask when time or timezone is genuinely ambiguous, and confirm the interpreted timing and activation approval. If returned coordination is pending, explain that setup is unresolved and retry with the same idempotency key; do not claim the wakeup is armed.",
    input: scheduleCreateInputSchema,
    resource: { kind: "schedule", locator: "studio" },
    effect: "write",
    approval: "activation",
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "schedule.update": {
    description:
      "Edit a Schedule using the revision returned by schedule.list as baseRevision. A cancellation containing only enabled:false remains available during coordination outages. If coordination is pending, preserve the original idempotency key when resolving or retrying the operation; distinguish canonical cancellation from pending propagation.",
    input: scheduleUpdateInputSchema,
    resource: { kind: "schedule", locator: "studio" },
    effect: "write",
    approval: "activation",
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "schedule.run": {
    description: "Use Zo Feed to run an authorized schedule resource.",
    input: scheduleRunInputSchema,
    resource: { kind: "schedule", locator: "studio" },
    effect: "write",
    approval: "never",
    execution: "durable",
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
});
