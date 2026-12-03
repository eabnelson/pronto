import {
  CUSTOM_NOTIFICATION_OPERATOR_LABELS,
  CUSTOM_NOTIFICATION_WEEKDAYS,
  describeCustomNotificationAudience,
  describeCustomNotificationDestinations,
  describeCustomNotificationTrigger,
  type CloudCustomNotification,
  type CustomNotificationApp,
  type CustomNotificationAudience,
  type CustomNotificationTrigger,
} from "@zo-feed/contracts";

type AppCondition = Extract<CustomNotificationTrigger, { kind: "app_condition" }>;
export type AppOperator = AppCondition["operator"];

/** Each comparison as the dialog offers it, and which field types it suits. */
export const APP_OPERATORS: readonly {
  value: AppOperator;
  label: string;
  types: readonly ("string" | "number" | "boolean")[];
}[] = [
  { value: "eq", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.eq, types: ["string", "number", "boolean"] },
  { value: "ne", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.ne, types: ["string", "number", "boolean"] },
  { value: "contains", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.contains, types: ["string"] },
  { value: "gt", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.gt, types: ["number"] },
  { value: "gte", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.gte, types: ["number"] },
  { value: "lt", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.lt, types: ["number"] },
  { value: "lte", label: CUSTOM_NOTIFICATION_OPERATOR_LABELS.lte, types: ["number"] },
];

export type Repeat = "once" | "daily" | "weekdays" | "weekly";
export const WEEKDAYS = CUSTOM_NOTIFICATION_WEEKDAYS;

/** Everything the New/Edit dialog holds, before it becomes a trigger. */
export interface CustomNotificationForm {
  backupConversationId: string;
  maxDelayMinutes: number;
  deadlineField: string;
  supersedeField: string;
  name: string;
  when: "space_post" | "schedule" | "app_condition";
  spaceActorId: string;
  contains: string;
  repeat: Repeat;
  /** yyyy-mm-dd for Once. */
  date: string;
  /** hh:mm, 24-hour, in the browser's timezone. */
  time: string;
  days: number[];
  message: string;
  inApp: boolean;
  conversationIds: string[];
  /** The watched App, one of its collections and a declared field. */
  appId: string;
  /** The watched App's Space, whose people may hear it. */
  appSpaceActorId: string;
  collection: string;
  field: string;
  operator: AppOperator;
  /** As typed; true/false for a yes-or-no field. */
  value: string;
  /** A text field of the matching entry to add to the message; "" for none. */
  includeField: string;
  /** Who else hears it: nobody, everyone in the Space, or chosen people in it. */
  audience: CustomNotificationAudience["kind"];
  /** For a scheduled notification, the Space whose people hear it; posts use their own Space. */
  audienceSpaceActorId: string;
  /** Chosen people, by their person actor's ownerId. */
  memberIds: string[];
}

export function emptyForm(spaceActorId = "", now = new Date()): CustomNotificationForm {
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    backupConversationId: "",
    maxDelayMinutes: 5,
    deadlineField: "",
    supersedeField: "",
    name: "",
    when: "space_post",
    spaceActorId,
    contains: "",
    repeat: "weekly",
    date: `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`,
    time: "09:00",
    days: [5],
    message: "",
    inApp: true,
    conversationIds: [],
    audience: "me",
    audienceSpaceActorId: spaceActorId,
    memberIds: [],
    appId: "",
    appSpaceActorId: "",
    collection: "",
    field: "",
    operator: "eq",
    value: "",
    includeField: "",
  };
}

/** The declared type of the form's chosen field, once the App's data is known. */
export function fieldType(form: CustomNotificationForm, apps: readonly CustomNotificationApp[]) {
  return apps
    .find((app) => app.id === form.appId)
    ?.collections.find((collection) => collection.name === form.collection)
    ?.fields.find((field) => field.name === form.field)?.type;
}

/** Point the form at an App, its first collection and first field, keeping what still fits. */
export function chooseApp(
  form: CustomNotificationForm,
  apps: readonly CustomNotificationApp[],
  appId: string,
  collection?: string,
  field?: string,
): CustomNotificationForm {
  const app = apps.find((candidate) => candidate.id === appId);
  const chosen = app?.collections.find((candidate) => candidate.name === collection) ?? app?.collections[0];
  const declared = chosen?.fields.find((candidate) => candidate.name === field) ?? chosen?.fields[0];
  const type = declared?.type;
  const operator = APP_OPERATORS.find((candidate) => candidate.value === form.operator)?.types.includes(
    type ?? "string",
  )
    ? form.operator
    : "eq";
  const includeField = chosen?.fields.some(
    (candidate) => candidate.name === form.includeField && candidate.type === "string",
  )
    ? form.includeField
    : "";
  return {
    ...form,
    deadlineField: chosen?.fields.some((item) => item.name === form.deadlineField && item.type === "string")
      ? form.deadlineField
      : "",
    supersedeField: chosen?.fields.some((item) => item.name === form.supersedeField && item.type !== "boolean")
      ? form.supersedeField
      : "",
    appId,
    appSpaceActorId: app?.spaceActorId ?? "",
    collection: chosen?.name ?? "",
    field: declared?.name ?? "",
    operator,
    value: type === "boolean" && form.value !== "true" && form.value !== "false" ? "true" : form.value,
    includeField,
    memberIds: app?.spaceActorId === form.appSpaceActorId ? form.memberIds : [],
  };
}

/**
 * The hint under an App-condition message: which {{field}} placeholders the
 * chosen data offers, filled from the matching entry. Null without fields.
 */
export function placeholderHint(fields: readonly { name: string }[] | undefined): string | null {
  if (fields === undefined || fields.length === 0) return null;
  return `Add ${fields.map(({ name }) => `{{${name}}}`).join(", ")} to fill in the entry's values.`;
}

/** Whether the App condition is complete enough to save. */
export function appConditionReady(form: CustomNotificationForm, apps: readonly CustomNotificationApp[]): boolean {
  const type = fieldType(form, apps);
  if (type === undefined) return false;
  if (type === "number") return form.value.trim() !== "" && Number.isFinite(Number(form.value));
  return form.value.trim() !== "";
}

/** The dialog's choices as a trigger the server accepts. */
export function triggerFromForm(
  form: CustomNotificationForm,
  timezone: string,
  apps: readonly CustomNotificationApp[] = [],
): CustomNotificationTrigger {
  if (form.when === "app_condition") {
    const type = fieldType(form, apps);
    const value =
      type === "number" ? Number(form.value) : type === "boolean" ? form.value === "true" : form.value.trim();
    return {
      kind: "app_condition",
      artifactId: form.appId,
      collection: form.collection,
      field: form.field,
      operator: form.operator,
      value,
      ...(form.includeField ? { includeField: form.includeField } : {}),
    };
  }
  if (form.when === "space_post") {
    const contains = form.contains.trim();
    return { kind: "space_post", spaceActorId: form.spaceActorId, ...(contains ? { contains } : {}) };
  }
  const [hour, minute] = form.time.split(":").map(Number) as [number, number];
  if (form.repeat === "once") {
    const [year, month, day] = form.date.split("-").map(Number) as [number, number, number];
    return {
      kind: "schedule",
      timing: { kind: "once", runAt: new Date(year, month - 1, day, hour, minute).toISOString() },
    };
  }
  const days =
    form.repeat === "daily"
      ? "*"
      : form.repeat === "weekdays"
        ? "1-5"
        : [...new Set(form.days)].sort((a, b) => a - b).join(",") || "*";
  return { kind: "schedule", timing: { kind: "recurring", expression: `${minute} ${hour} * * ${days}`, timezone } };
}

/** The Space a form's audience comes from: the posts' own Space, the App's Space, or the one chosen for a schedule. */
export function audienceSpace(form: CustomNotificationForm): string {
  return form.when === "space_post"
    ? form.spaceActorId
    : form.when === "app_condition"
      ? form.appSpaceActorId
      : form.audienceSpaceActorId;
}

/** The dialog's audience as the server takes it. */
export function audienceFromForm(form: CustomNotificationForm): CustomNotificationAudience {
  const spaceActorId = audienceSpace(form);
  if (form.audience === "space") return { kind: "space", spaceActorId };
  if (form.audience === "members") return { kind: "members", spaceActorId, memberIds: [...new Set(form.memberIds)] };
  return { kind: "me" };
}

/** An existing notification back into the dialog, for editing. */
export function formFromNotification(notification: CloudCustomNotification): CustomNotificationForm {
  const audience = notification.audience ?? { kind: "me" };
  const form = {
    ...emptyForm(),
    backupConversationId: notification.recovery?.backupConversationId ?? "",
    maxDelayMinutes: notification.recovery?.maxDelayMinutes ?? 5,
    deadlineField: notification.recovery?.deadlineField ?? "",
    supersedeField: notification.recovery?.supersedeField ?? "",
    name: notification.name,
    message: notification.message,
    inApp: notification.inApp,
    conversationIds: [...notification.conversationIds],
    audience: audience.kind,
    audienceSpaceActorId: audience.kind === "me" ? "" : audience.spaceActorId,
    memberIds: audience.kind === "members" ? [...audience.memberIds] : [],
  };
  const trigger = notification.trigger;
  if (trigger.kind === "space_post")
    return { ...form, when: "space_post", spaceActorId: trigger.spaceActorId, contains: trigger.contains ?? "" };
  if (trigger.kind === "app_condition") {
    return {
      ...form,
      when: "app_condition",
      appId: trigger.artifactId,
      appSpaceActorId: form.audienceSpaceActorId,
      collection: trigger.collection,
      field: trigger.field,
      operator: trigger.operator,
      value: String(trigger.value),
      includeField: trigger.includeField ?? "",
    };
  }
  if (trigger.timing.kind === "once") {
    const at = new Date(trigger.timing.runAt);
    const pad = (value: number) => String(value).padStart(2, "0");
    return {
      ...form,
      when: "schedule",
      repeat: "once",
      date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
      time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
    };
  }
  const [minute = "0", hour = "9", , , days = "*"] = trigger.timing.expression.split(/\s+/u);
  const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  if (days === "*") return { ...form, when: "schedule", repeat: "daily", time };
  if (days === "1-5") return { ...form, when: "schedule", repeat: "weekdays", time };
  return {
    ...form,
    when: "schedule",
    repeat: "weekly",
    time,
    days: days.split(",").map(Number).filter(Number.isInteger),
  };
}

/** "When someone posts in Cabot containing “venue”" / "Every Friday at 9am" / "When a recaps entry in Pickem has ready is true". */
export function describeTrigger(
  trigger: CustomNotificationTrigger,
  spaceName: (actorId: string) => string | undefined,
  appName?: string | null,
): string {
  return describeCustomNotificationTrigger(trigger, spaceName, appName);
}

/** "Everyone in Trip" / "2 people in Trip"; null when only its maker hears it. */
export const describeAudience = describeCustomNotificationAudience;

/** "In app · Messages · Cabot crew · Everyone in Cabot". */
export const describeDestinations = describeCustomNotificationDestinations;
