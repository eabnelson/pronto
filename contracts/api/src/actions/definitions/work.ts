import { resourceInputSchema, workMutationInputSchema } from "../schemas";
import { defineActions } from "./define";

/** An agent's active-work checkpoints. */
export const WORK_ACTIONS = defineActions({
  "work.read": {
    description: "Read the current user's latest authorized active-work checkpoint for this Studio.",
    input: resourceInputSchema,
    resource: { kind: "work", locator: "resourceId" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "viewer",
  },
  "work.update": {
    description: "Save an attributable active-work checkpoint so another local or hosted agent can resume it.",
    input: workMutationInputSchema,
    resource: { kind: "work", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "collaborator",
  },
  "work.complete": {
    description:
      "Mark an active-work checkpoint complete while retaining its objective, related authorized resources, and provenance.",
    input: workMutationInputSchema,
    resource: { kind: "work", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "collaborator",
  },
});
