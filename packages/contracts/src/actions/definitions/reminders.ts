import {
  reminderCancelInputSchema,
  reminderCancelOutputSchema,
  reminderCreateInputSchema,
  reminderCreateOutputSchema,
  reminderDeliverInputSchema,
  reminderListInputSchema,
  reminderListOutputSchema,
  reminderUpdateInputSchema,
  reminderUpdateOutputSchema,
} from "../schemas";
import { defineActions } from "./define";

/** Reminders. */
export const REMINDER_ACTIONS = defineActions({
  "reminder.list": {
    description:
      "List one-time or recurring reminders created by the current person for this authorized conversation, including safe next-run and latest-delivery status. Use this for natural-language requests to show or inspect reminders.",
    input: reminderListInputSchema,
    output: reminderListOutputSchema,
    resource: { kind: "schedule", locator: "resourceId" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "viewer",
  },
  "reminder.create": {
    description:
      "Create a fixed-text one-time or recurring reminder bound by the server to this authorized channel conversation. Translate an unambiguous natural-language recurrence or one-time request into an exact future instant or a five-field recurrence with an IANA timezone; ask when time or timezone is genuinely ambiguous. After success, confirm the interpreted timing, this-conversation route, and fallback availability from the result.",
    input: reminderCreateInputSchema,
    output: reminderCreateOutputSchema,
    resource: { kind: "schedule", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "security",
    role: "viewer",
  },
  "reminder.update": {
    description:
      "Edit, pause, resume, or reschedule a one-time or recurring reminder created by the current person without changing its origin route. A message-only edit preserves the next due time; timing changes and resumes recompute it. Confirm the returned future-occurrence schedule.",
    input: reminderUpdateInputSchema,
    output: reminderUpdateOutputSchema,
    resource: { kind: "schedule", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "security",
    role: "viewer",
  },
  "reminder.cancel": {
    description:
      "Cancel one pending or recurring reminder created by the current person and stop its future occurrences.",
    input: reminderCancelInputSchema,
    output: reminderCancelOutputSchema,
    resource: { kind: "schedule", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "security",
    role: "viewer",
  },
  "reminder.deliver": {
    description: "Queue one due reminder occurrence for delivery through its server-captured origin route.",
    input: reminderDeliverInputSchema,
    resource: { kind: "schedule", locator: "resourceId" },
    effect: "write",
    approval: "never",
    execution: "durable",
    idempotency: "required",
    audit: "security",
    role: "none",
  },
});
