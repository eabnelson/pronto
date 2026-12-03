import { spaceContentsOutputSchema } from "../../wiki-navigation";
import {
  resourceInputSchema,
  spaceContentsInputSchema,
  spaceCreateInputSchema,
  spaceMoveInputSchema,
  spaceUpdateInputSchema,
} from "../schemas";
import { defineActions } from "./define";

/** Spaces. */
export const SPACE_ACTIONS = defineActions({
  "space.list": {
    description: "List up to 100 authorized standalone Spaces in the Studio.",
    input: resourceInputSchema,
    resource: { kind: "space", locator: "resourceId" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "viewer",
  },
  "space.read": {
    description: "Use Zo Feed to read an authorized space resource.",
    input: resourceInputSchema,
    resource: { kind: "space", locator: "resourceId" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "viewer",
    publicSpace: true,
  },
  "space.contents": {
    description:
      "List a Space's source Artifacts with indexing and optional generated-navigation status. Spaces contain no other Spaces.",
    input: spaceContentsInputSchema,
    output: spaceContentsOutputSchema,
    resource: { kind: "space", locator: "resourceId" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "viewer",
    publicSpace: true,
  },
  "space.create": {
    description:
      "Create a standalone Space in the authorized Studio. Set resourceId to the Studio ID. Spaces cannot contain other Spaces. Omit emoji to have one selected automatically from the Space's name; pass a single emoji only when the person asked for a specific one.",
    input: spaceCreateInputSchema,
    resource: { kind: "studio", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "collaborator",
    ownerOnlyInSpace: true,
  },
  "space.update": {
    description:
      "Rename a Space, set its emoji, or both. A supplied emoji stays until changed; emoji null returns the Space to automatic selection. Renaming reselects an automatic emoji but never replaces one a person chose.",
    input: spaceUpdateInputSchema,
    resource: { kind: "space", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "collaborator",
  },
  "space.move": {
    description: "Retired action. Spaces are standalone and cannot be moved into another Space.",
    input: spaceMoveInputSchema,
    resource: { kind: "space", locator: "resourceId" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "none",
  },
});
