import type {
  CloudCustomNotification,
  CustomNotificationAudience,
  CustomNotificationTrigger,
  NotificationDestination,
  NotificationRecoveryPolicy,
} from "./activity-notifications";

// How a Custom Notification reads to a person: the Settings row on web, and
// the Allow prompt an agent app shows when an agent drafts one (ADR 0020).

export const CUSTOM_NOTIFICATION_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

type AppOperator = Extract<CustomNotificationTrigger, { kind: "app_condition" }>["operator"];

export const CUSTOM_NOTIFICATION_OPERATOR_LABELS: Readonly<Record<AppOperator, string>> = {
  eq: "is",
  ne: "is not",
  contains: "contains",
  gt: "is more than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
};

/**
 * "When someone posts in Cabot containing “venue”" / "Every Friday at 9am" /
 * "When a recaps entry in Pickem has ready is true". A one-time trigger reads
 * in the reader's own time zone, or in `timeZone` (named) when one is given,
 * as on the server, which doesn't know the reader's.
 */
export function describeCustomNotificationTrigger(
  trigger: CustomNotificationTrigger,
  spaceName: (actorId: string) => string | undefined,
  appName?: string | null,
  timeZone?: string,
): string {
  if (trigger.kind === "app_condition") {
    const operator = CUSTOM_NOTIFICATION_OPERATOR_LABELS[trigger.operator] ?? trigger.operator;
    const value = typeof trigger.value === "string" ? `“${trigger.value}”` : String(trigger.value);
    return `When a ${trigger.collection} entry in ${appName ?? "an App"} has ${trigger.field} ${operator} ${value}`;
  }
  if (trigger.kind === "space_post") {
    const space = spaceName(trigger.spaceActorId) ?? "a space";
    return trigger.contains
      ? `When someone posts in ${space} mentioning “${trigger.contains}”`
      : `When someone posts in ${space}`;
  }
  if (trigger.timing.kind === "once") {
    const at = new Date(trigger.timing.runAt);
    const day = at.toLocaleDateString(timeZone === undefined ? undefined : "en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      ...(timeZone === undefined ? {} : { timeZone }),
    });
    if (timeZone === undefined) return `Once, ${day} at ${clock(at.getHours(), at.getMinutes())}`;
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
      timeZone,
    }).formatToParts(at);
    const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
    return `Once, ${day} at ${clock(part("hour"), part("minute"))} ${timeZone}`;
  }
  const [minute = "0", hour = "0", , , days = "*"] = trigger.timing.expression.split(/\s+/u);
  const time = clock(Number(hour), Number(minute));
  if (days === "*") return `Every day at ${time}`;
  if (days === "1-5") return `Weekdays at ${time}`;
  const names = days
    .split(",")
    .map((day) => CUSTOM_NOTIFICATION_WEEKDAYS[Number(day)])
    .filter(Boolean);
  return `Every ${names.join(", ")} at ${time}`;
}

/** "Everyone in Trip" / "2 people in Trip"; null when only its maker hears it. */
export function describeCustomNotificationAudience(
  audience: CustomNotificationAudience | undefined,
  spaceName: (actorId: string) => string | undefined,
): string | null {
  if (audience === undefined || audience.kind === "me") return null;
  const space = spaceName(audience.spaceActorId) ?? "the space";
  if (audience.kind === "space") return `Everyone in ${space}`;
  const count = audience.memberIds.length;
  return `${count} ${count === 1 ? "person" : "people"} in ${space}`;
}

/** "In app · Messages · Cabot crew · Everyone in Cabot". */
export function describeCustomNotificationDestinations(
  notification: Pick<CloudCustomNotification, "inApp" | "conversationIds" | "audience">,
  destinations: readonly NotificationDestination[],
  spaceName: (actorId: string) => string | undefined = () => undefined,
): string {
  return [
    notification.inApp ? "In app" : null,
    ...notification.conversationIds.map(
      (id) => destinations.find((destination) => destination.id === id)?.label ?? "A channel",
    ),
    describeCustomNotificationAudience(notification.audience, spaceName),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The sentence a person reads before allowing a Custom Notification an agent
 * drafted, in the words of its Settings row: "Claude Code wants to turn on the
 * notification “Standup”: Every day at 9am, In app."
 */
export function describeCustomNotificationRequest(input: {
  readonly agentName?: string | undefined;
  readonly name: string;
  readonly when: string;
  readonly destinations: string;
  readonly recovery?: NotificationRecoveryPolicy | null | undefined;
  readonly backupLabel?: string | undefined;
}): string {
  const agent = input.agentName ?? "Your agent";
  const where = input.destinations === "" ? "" : `, ${input.destinations}`;
  const policy = input.recovery;
  const recovery = policy
    ? ` Keep trying for ${policy.maxDelayMinutes} minutes${policy.deadlineField ? `, until the App’s ${policy.deadlineField}` : ""}.` +
      (policy.supersedeField ? ` New updates with the same ${policy.supersedeField} replace unsent older ones.` : "") +
      (policy.backupConversationId
        ? ` Backup device: ${input.backupLabel ?? "an approved device for the same account and conversation"}.`
        : "")
    : "";
  return `${agent} wants to turn on the notification “${input.name}”: ${input.when}${where}.${recovery}`;
}

function clock(hour: number, minute: number): string {
  const suffix = hour < 12 ? "am" : "pm";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0 ? `${twelve}${suffix}` : `${twelve}:${String(minute).padStart(2, "0")}${suffix}`;
}
