import { appConnectionInputSchemas } from "../../app-connections";
import {
  accountProfileOutputSchema,
  accountProfileUpdateInputSchema,
  betaInviteCreateInputSchema,
  betaInviteListInputSchema,
  betaInviteRevokeInputSchema,
  profileDeviceInputSchemas,
  profileInputSchema,
  profileNotificationInputSchema,
  profileOutputSchema,
  profilePreferencesInputSchema,
} from "../schemas";
import { defineActions } from "./define";

/** A person's own account: profile, devices, App Contacts and beta invites. */
export const PROFILE_ACTIONS = defineActions({
  "profile.app.list": {
    description:
      "List the owner's App Contacts, connection status and available Spaces in this Studio. Credentials and setup secrets are never returned.",
    input: appConnectionInputSchemas["profile.app.list"],
    resource: { kind: "profile", locator: "profile" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "security",
    role: "owner",
  },
  "profile.app.create": {
    description:
      "Create a separate App Contact and preauthorize Create Posts only in payload.spaceIds. Generate 32 random bytes as unpadded base64url prefixed appsetup_, hash the complete code with SHA-256 and pass payload.tokenHash with payload.name and optional raster photo payload.avatarUrl. Privately hand /apps/setup/<code> to the app's coding agent; expires after 24 hours. Owner's direct action only.",
    input: appConnectionInputSchemas["profile.app.create"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    // A setup code is a credential that lets an outside app post in the chosen Spaces.
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "profile.app.update": {
    description:
      "Replace payload.appId's permitted posting Spaces with payload.spaceIds. Empty pauses posting; no read authority is granted. Owner's direct action only.",
    input: appConnectionInputSchemas["profile.app.update"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    // Only when it adds a Space the App couldn't post in.
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "profile.app.setup": {
    description:
      "Replace the App's setup code using payload.appId and payload.tokenHash generated as for profile.app.create. Immediately invalidates its existing runtime credential; preserves identity and permissions. Owner's direct action only.",
    input: appConnectionInputSchemas["profile.app.setup"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    // A setup code is a credential that lets an outside app post in the chosen Spaces.
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "profile.app.revoke": {
    description:
      "Revoke payload.appId's enrollment and posting authority, preserving Contact and historical Posts. Owner's direct action only.",
    input: appConnectionInputSchemas["profile.app.revoke"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    // A revoked App can't be restored.
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "profile.app.restore": {
    description:
      "Restore the archived Contact for payload.appId with the same Contact ID, permissions and credential. A revoked App can't be restored. Owner's direct action only.",
    input: appConnectionInputSchemas["profile.app.restore"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "profile.get": {
    description: "Use Zo Feed to get an authorized profile resource.",
    input: profileInputSchema,
    output: profileOutputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "owner",
  },
  "profile.device.list": {
    description:
      "List your iOS notification installations and whether native push is configured. Device tokens are never returned.",
    input: profileDeviceInputSchemas["profile.device.list"],
    resource: { kind: "profile", locator: "profile" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "owner",
  },
  "profile.device.register": {
    description:
      "Register this installation's APNs token for your native notifications. Does not grant Studio or Space access.",
    input: profileDeviceInputSchemas["profile.device.register"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    // Another device would receive the Person's notifications.
    idempotency: "required",
    audit: "standard",
    role: "owner",
  },
  "profile.device.revoke": {
    description: "Revoke your installation's native notification registration.",
    input: profileDeviceInputSchemas["profile.device.revoke"],
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "owner",
  },
  "profile.notification.get": {
    description:
      "Resolve one of your notifications, including a phone-only notification, using your current access. Returns null if the target is unavailable. Does not mark it read.",
    input: profileNotificationInputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "owner",
  },
  "profile.preferences.update": {
    description: "Use Zo Feed to update an authorized profile preferences resource.",
    input: profilePreferencesInputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "owner",
  },
  "account.profile.update": {
    description:
      "Change the Person's own account profile, shown on their Posts in every Studio: payload.name and payload.image (a square PNG, JPEG or WebP data URL; null removes it). Left-out fields stay as they are. There is no username: their @tag in each Studio is set by that Studio's Owner, and tags are unique per Studio.",
    input: accountProfileUpdateInputSchema,
    output: accountProfileOutputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    role: "owner",
  },
  "profile.beta_invite.list": {
    description:
      "List beta invite codes, use limits, usage, and expiration. Available only to the Zo Feed beta administrator.",
    input: betaInviteListInputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "security",
    role: "owner",
  },
  "profile.beta_invite.create": {
    description:
      "Create a named beta invite code with payload.maxUses (1 to 10,000) and optional payload.label. Expires in 30 days. Available only to the beta administrator.",
    input: betaInviteCreateInputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
  "profile.beta_invite.revoke": {
    description:
      "Revoke a beta invite code by payload.inviteId. Already admitted accounts keep access. Available only to the beta administrator.",
    input: betaInviteRevokeInputSchema,
    resource: { kind: "profile", locator: "profile" },
    effect: "destructive",
    approval: "never",
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
});
