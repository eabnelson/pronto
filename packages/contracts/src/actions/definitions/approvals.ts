import { approvalDecideInputSchema, approvalReadInputSchema } from "../schemas";
import { defineActions } from "./define";

/** Approvals: a person's decisions on their agents' requests (ADR 0022). */
export const APPROVAL_ACTIONS = defineActions({
  "approval.read": {
    description: "Use Zo Feed to read an authorized approval resource.",
    input: approvalReadInputSchema,
    resource: { kind: "approval", locator: "studio" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "security",
    // Everyone decides their own agent's requests; the handlers only ever return or change the caller's
    // own approvals (ADR 0022).
    role: "viewer",
  },
  "approval.decide": {
    description:
      "The Person allows or declines one of their agent's pending requests from their own Zo Feed app. Never available to an agent.",
    input: approvalDecideInputSchema,
    resource: { kind: "approval", locator: "studio" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "security",
    // Everyone decides their own agent's requests; the handlers only ever return or change the caller's
    // own approvals (ADR 0022).
    role: "viewer",
  },
});
