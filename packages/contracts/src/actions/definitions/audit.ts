import { studioInputSchema } from "../schemas";
import { defineActions } from "./define";

/** The audit trail. */
export const AUDIT_ACTIONS = defineActions({
  "audit.read": {
    description: "Inspect the latest permission-scoped Studio action history.",
    input: studioInputSchema,
    resource: { kind: "studio", locator: "studio" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "viewer",
  },
});
