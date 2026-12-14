import { customNotificationDeliverInputSchema } from "../schemas";
import { defineActions } from "./define";

/** Delivery of Custom Notifications. */
export const NOTIFICATION_ACTIONS = defineActions({
  "notification.custom.deliver": {
    description: "Internal: deliver one due occurrence of a Custom Notification to its current destinations.",
    input: customNotificationDeliverInputSchema,
    resource: { kind: "studio", locator: "resourceId" },
    effect: "write",
    approval: "never",
    execution: "durable",
    idempotency: "required",
    audit: "security",
    role: "none",
  },
});
