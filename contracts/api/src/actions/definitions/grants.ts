import { grantCreateInputSchema, grantRevokeInputSchema, resourceInputSchema } from "../schemas";
import { defineActions } from "./define";

/** Direct grants on a Space. */
export const GRANT_ACTIONS = defineActions({
  "grant.list": {
    description:
      "List direct grants on an authorized Space. Use person.list with includeRelationships for all effective Person memberships, including channel access and Contacts without an account.",
    input: resourceInputSchema,
    resource: { kind: "resource", locator: "resourceId" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audience: "principal-bound",
    audit: "security",
    role: "owner",
    share: true,
    ownerOnlyInSpace: true,
  },
  "grant.create": {
    description:
      "Give a person collaborator or viewer access to a Space by email; someone without an account becomes a Contact with that email, and the access is theirs once they sign up with it. An agent asks the Person first, since this shares with someone new.",
    input: grantCreateInputSchema,
    resource: { kind: "resource", locator: "resourceId" },
    effect: "write",
    approval: "ask",
    agentTrust: "share",
    idempotency: "required",
    audience: "principal-bound",
    audit: "security",
    role: "owner",
    share: true,
    ownerOnlyInSpace: true,
  },
  "grant.revoke": {
    description: "Revoke one active grant; subsequent access changes immediately.",
    input: grantRevokeInputSchema,
    resource: { kind: "resource", locator: "resourceId" },
    effect: "destructive",
    approval: "never",
    idempotency: "required",
    audience: "principal-bound",
    audit: "security",
    role: "owner",
    share: true,
    ownerOnlyInSpace: true,
  },
});
