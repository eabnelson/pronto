/**
 * Activity Notifications: one durable row per recipient, shown as a toast,
 * an Activity row or message alert, and an optional iOS push. Chat messages
 * belong to Messages and never add an Activity row or unread Activity badge. Every kind is
 * declared here so the server, the web client and future native clients
 * render and configure the same notifications.
 */
import type { CloudActor } from "./studio";

export const ACTIVITY_NOTIFICATION_KINDS = [
  "post.mention",
  "work.needs_input",
  "post.reply",
  "message.agent",
  "message.person",
  "message.reaction",
  "work.finished",
  "space.added",
  "person.unnamed",
  "person.verified",
  "person.merged",
  "post.created",
  "custom",
  "approval.requested",
  "agent.added",
  "post.decided",
] as const;
export type ActivityNotificationKind = (typeof ACTIVITY_NOTIFICATION_KINDS)[number];

export function isActivityNotificationKind(value: string): value is ActivityNotificationKind {
  return (ACTIVITY_NOTIFICATION_KINDS as readonly string[]).includes(value);
}

/** A person's choice for one Space. `default` delivers tags and replies. */
export const SPACE_NOTIFICATION_LEVELS = ["all", "default", "off"] as const;
export type SpaceNotificationLevel = (typeof SPACE_NOTIFICATION_LEVELS)[number];

/** Current names resolved when a notification is read; never stored text. */
export interface ActivityNotificationSubject {
  /** A Custom Notification's own name and message. */
  readonly title?: string | null;
  readonly actorName?: string | null;
  readonly spaceName?: string | null;
  readonly excerpt?: string | null;
  readonly personName?: string | null;
}

export interface ActivityNotificationCopy {
  readonly title: string;
  readonly body: string;
}

export type ActivityNotificationTarget =
  | { readonly kind: "post"; readonly postId: string }
  /** An agent's reply in a chat thread; chatId opens its chat (ADR 0029), conversationId the thread. */
  | { readonly kind: "conversation"; readonly conversationId: string; readonly chatId?: string }
  /** A person's message (ADR 0029): the chat it is in. Older iOS builds open it on the web. */
  | { readonly kind: "chat"; readonly chatId: string }
  | { readonly kind: "space"; readonly actorId: string }
  | { readonly kind: "person"; readonly personId: string }
  | { readonly kind: "approval"; readonly approvalId: string }
  | { readonly kind: "activity" };

/**
 * Where an agent's request for the Person's Allow stands (ADR 0022). Only a
 * pending request offers Allow and Don't allow.
 */
export type ApprovalRequestState = "pending" | "allowed" | "denied" | "expired" | "failed";

/** What a decided request's card says, the same on web and iOS. */
export const APPROVAL_REQUEST_OUTCOMES: Readonly<Record<Exclude<ApprovalRequestState, "pending">, string>> = {
  allowed: "Allowed",
  denied: "Not allowed. Nothing changed.",
  expired: "Expired. Nothing changed.",
  failed: "Allowed, but it couldn’t finish. Something changed since your agent asked.",
};

export interface ActivityNotificationDefinition {
  /** Settings label. */
  readonly label: string;
  /** Settings description. */
  readonly description: string;
  /** For one event, each recipient receives only their highest-priority kind. */
  readonly priority: number;
  /** Owner-only kinds are offered only to Studio Owners. */
  readonly audience: "member" | "owner";
  readonly defaults: { readonly inApp: boolean; readonly push: boolean };
  /** The lowest Space level that still delivers this kind; null ignores Space levels. */
  readonly spaceLevel: "all" | "default" | null;
  /** Reserved kinds are not listed as settings rows: future kinds, and Custom Notifications, which have their own list. */
  readonly reserved?: boolean;
  /** Shown only in the app, never copied to a channel: a person's chat message never goes through one (ADR 0029). */
  readonly inAppOnly?: boolean;
  /** Never pushed to a phone, whatever the person's settings. */
  readonly neverPushed?: boolean;
  readonly render: (subject: ActivityNotificationSubject) => ActivityNotificationCopy;
  /** Copy for several notifications that share a group key. */
  readonly renderGroup: (count: number, subject: ActivityNotificationSubject) => ActivityNotificationCopy;
}

const someone = (name?: string | null) => name?.trim() || "Someone";
const space = (name?: string | null) => name?.trim() || "a space";
const excerpt = (text?: string | null) => text?.trim() || "";
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export const ACTIVITY_NOTIFICATIONS: Readonly<Record<ActivityNotificationKind, ActivityNotificationDefinition>> = {
  "post.mention": {
    label: "Tags",
    description: "Someone tags you in a post.",
    priority: 50,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: "default",
    render: (s) => ({ title: `${someone(s.actorName)} tagged you in ${space(s.spaceName)}`, body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({
      title: `${plural(count, "tag", "tags")} in ${space(s.spaceName)}`,
      body: excerpt(s.excerpt),
    }),
  },
  "work.needs_input": {
    label: "Agent questions",
    description: "Your agent needs an answer to keep going.",
    priority: 45,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({ title: `${someone(s.actorName)} needs your answer`, body: excerpt(s.excerpt) }),
    renderGroup: (count) => ({ title: `${plural(count, "question", "questions")} from your agents`, body: "" }),
  },
  "post.reply": {
    label: "Replies",
    description: "Someone replies to you.",
    priority: 40,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: "default",
    render: (s) => ({ title: `${someone(s.actorName)} replied to you`, body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({
      title: `${plural(count, "new reply", "new replies")} in ${space(s.spaceName)}`,
      body: "",
    }),
  },
  "message.agent": {
    label: "Agent messages",
    description: "An agent replies in one of your chats.",
    priority: 35,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({ title: someone(s.actorName), body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({ title: someone(s.actorName), body: plural(count, "new message", "new messages") }),
  },
  "message.person": {
    label: "Messages",
    description: "Someone sends you a message.",
    priority: 35,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    inAppOnly: true,
    render: (s) => ({ title: someone(s.actorName), body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({ title: someone(s.actorName), body: plural(count, "new message", "new messages") }),
  },
  // A reaction to a Message you sent (ADR 0086): seen in the app, never pushed.
  "message.reaction": {
    label: "Reactions",
    description: "Someone reacts to a message you sent.",
    priority: 15,
    audience: "member",
    defaults: { inApp: true, push: false },
    spaceLevel: null,
    inAppOnly: true,
    neverPushed: true,
    render: (s) => ({ title: someone(s.actorName), body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({ title: someone(s.actorName), body: plural(count, "reaction", "reactions") }),
  },
  "work.finished": {
    label: "Finished work",
    description: "Your agent finishes something you asked for.",
    priority: 30,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({
      title: `${someone(s.actorName)} finished work in ${space(s.spaceName)}`,
      body: excerpt(s.excerpt),
    }),
    renderGroup: (count) => ({ title: `${plural(count, "task", "tasks")} finished`, body: "" }),
  },
  "space.added": {
    label: "Added to a space",
    description: "Someone gives you access to a space.",
    priority: 30,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({
      title: s.actorName?.trim()
        ? `${s.actorName.trim()} added you to ${space(s.spaceName)}`
        : `You joined ${space(s.spaceName)}`,
      body: "",
    }),
    renderGroup: (count) => ({ title: `You were added to ${plural(count, "space", "spaces")}`, body: "" }),
  },
  "person.unnamed": {
    label: "New contacts",
    description: "Someone new messages your Studio without a name.",
    priority: 20,
    audience: "owner",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({
      title: "New contact",
      body: `${someone(s.personName)} doesn’t have a name yet. Add one from Contacts.`,
    }),
    renderGroup: (count) => ({
      title: `${plural(count, "new contact", "new contacts")}`,
      body: "Add their names from Contacts.",
    }),
  },
  "person.verified": {
    label: "Verified contacts",
    description: "A contact verifies their account.",
    priority: 20,
    audience: "owner",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({ title: `${someone(s.personName)} is verified`, body: "They confirmed their account." }),
    renderGroup: (count) => ({ title: `${plural(count, "contact", "contacts")} verified`, body: "" }),
  },
  "person.merged": {
    label: "Merged contacts",
    description: "Someone signs in and two of your contacts turn out to be them.",
    priority: 20,
    audience: "owner",
    defaults: { inApp: true, push: false },
    spaceLevel: null,
    render: (s) => ({
      title: `Merged ${someone(s.personName)}’s contacts`,
      body: "They signed in, which showed your contacts for them were the same person. Their contact info and spaces are now on one contact.",
    }),
    renderGroup: (count) => ({
      title: `Merged ${plural(count, "contact", "contacts")}`,
      body: "People signed in who were on more than one of your contacts.",
    }),
  },
  "post.created": {
    label: "New posts",
    description: "Someone posts in a space you set to All new posts.",
    priority: 10,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: "all",
    render: (s) => ({ title: `${someone(s.actorName)} posted in ${space(s.spaceName)}`, body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({
      title: `${plural(count, "new post", "new posts")} in ${space(s.spaceName)}`,
      body: "",
    }),
  },
  custom: {
    label: "Custom notifications",
    description: "Notifications you or your agent set up.",
    priority: 25,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    reserved: true,
    render: (s) => ({ title: s.title?.trim() || "Notification", body: excerpt(s.excerpt) }),
    renderGroup: (count, s) => ({ title: s.title?.trim() || "Notification", body: plural(count, "update", "updates") }),
  },
  // Someone gave your agent access to a Space in their Studio (ADR 0029). It
  // is told in your own Studio, since you may not see that Space yourself.
  "agent.added": {
    label: "Your agents added",
    description: "Someone gives one of your agents access to a space.",
    priority: 30,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    render: (s) => ({
      title: `${someone(s.personName)} added ${s.actorName?.trim() || "your agent"} to ${space(s.spaceName)}`,
      body: excerpt(s.excerpt),
    }),
    renderGroup: (count) => ({ title: `Your agents were added to ${plural(count, "space", "spaces")}`, body: "" }),
  },
  // Always delivered in app: an agent is waiting on this Person's Allow, so it
  // is not a settings row that can be turned off.
  "approval.requested": {
    label: "Approval requests",
    description: "Your agent asks before sharing with someone new or doing something that can’t be undone.",
    priority: 60,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: null,
    reserved: true,
    render: (s) => ({ title: s.title?.trim() || "Your agent is asking for your OK", body: "" }),
    renderGroup: (count) => ({ title: `${plural(count, "request", "requests")} from your agents`, body: "" }),
  },
  "post.decided": {
    label: "Decisions",
    description: "Someone approves or declines what you asked for in a Post.",
    priority: 45,
    audience: "member",
    defaults: { inApp: true, push: true },
    spaceLevel: "default",
    render: (s) => ({
      title: s.title?.trim() || `${someone(s.actorName)} answered your request`,
      body: excerpt(s.excerpt),
    }),
    renderGroup: (count, s) => ({
      title: `${plural(count, "decision", "decisions")} in ${space(s.spaceName)}`,
      body: "",
    }),
  },
};

/** The text a channel (Messages) receives for one notification, before the host's heading. */
export function channelNotificationText(copy: ActivityNotificationCopy, link?: string | null): string {
  return [copy.title, copy.body, link].filter(Boolean).join("\n");
}

/** Whether a Space level lets a kind through. Kinds without a Space level always pass. */
export function spaceLevelAllows(kind: ActivityNotificationKind, level: SpaceNotificationLevel): boolean {
  const required = ACTIVITY_NOTIFICATIONS[kind].spaceLevel;
  if (required === null) return true;
  if (level === "off") return false;
  return required === "default" || level === "all";
}

/** Of several kinds raised by one event, the one a recipient receives. */
export function strongestKind(kinds: readonly ActivityNotificationKind[]): ActivityNotificationKind | undefined {
  let best: ActivityNotificationKind | undefined;
  for (const kind of kinds) {
    if (best === undefined || ACTIVITY_NOTIFICATIONS[kind].priority > ACTIVITY_NOTIFICATIONS[best].priority)
      best = kind;
  }
  return best;
}

/** A notification as the Activity list, toasts and badge receive it. */
export interface CloudNotification {
  id: string;
  /** The Studio it happened in; another Studio's notification opens through /notifications/<id>. */
  studioId: string;
  studioName: string;
  kind: ActivityNotificationKind;
  title: string;
  body: string;
  /** Half-open UTF-8 byte ranges of resolved person and Space names in the plain body. */
  bodyMentions?: [number, number][];
  /** Who caused it; null for system notifications such as new contacts. */
  actor: CloudActor | null;
  /** The subject's badge, such as the Space a post belongs to. */
  visualActor?: CloudActor | null;
  /** First readable photo on the subject Post, resolved for this recipient. */
  image?: import("./studio").CloudAttachment | null;
  spaceName: string | null;
  /** The Space it happened in, so a client can skip toasts for a Space already on screen. */
  spaceActorId: string | null;
  target: ActivityNotificationTarget;
  /** Notifications with the same key combine into one toast. */
  groupKey: string | null;
  /** For an agent's approval request: its id and current state. */
  approval?: {
    id: string;
    state: ApprovalRequestState;
    /** Whether "Always allow" is offered: sharing or publishing, from an agent with a verified identity. */
    canAlwaysAllow?: boolean;
  };
  /** Kept for older clients; the target is authoritative. */
  postId: string | null;
  read: boolean;
  createdAt: string;
}

/** Chat delivery stays available to toasts and push without duplicating Activity. */
export function isMessageNotification(notification: Pick<CloudNotification, "kind" | "target">): boolean {
  return (
    notification.kind === "message.agent" ||
    notification.kind === "message.person" ||
    notification.kind === "message.reaction" ||
    (notification.kind === "work.needs_input" &&
      (notification.target.kind === "conversation" || notification.target.kind === "chat"))
  );
}

/** Somewhere a person can receive notifications besides In app. */
export interface NotificationDestination {
  /** Other primary conversations this verified same-account device can back up. */
  backupFor?: string[];
  /** The channel conversation. */
  id: string;
  label: string;
  /** Personal channels are only this person's; groups take only Custom Notifications. */
  kind: "personal" | "group";
}

export type CustomNotificationTrigger =
  | { kind: "space_post"; spaceActorId: string; contains?: string | undefined }
  | {
      kind: "schedule";
      timing: { kind: "once"; runAt: string } | { kind: "recurring"; expression: string; timezone: string };
    }
  | {
      kind: "app_condition";
      artifactId: string;
      collection: string;
      field: string;
      operator: "eq" | "ne" | "lt" | "lte" | "gt" | "gte" | "contains";
      value: string | number | boolean;
      includeField?: string | undefined;
    };

/** An App whose data a Custom Notification can watch: its collections and their declared fields. */
export interface CustomNotificationApp {
  id: string;
  name: string;
  /** The App's Space, whose people an app_condition notification may reach. */
  spaceActorId: string;
  collections: { name: string; fields: { name: string; type: "string" | "number" | "boolean" }[] }[];
}

/** Who a Custom Notification reaches; `me` unless a Space's owner or editor chose its people. */
export type CustomNotificationAudience =
  | { kind: "me" }
  | { kind: "space"; spaceActorId: string }
  | { kind: "members"; spaceActorId: string; memberIds: string[] };

export interface NotificationRecoveryPolicy {
  /** A hard bound of five minutes to seven days, intersected with the App deadline. */
  maxDelayMinutes: number;
  backupConversationId?: string | undefined;
  deadlineField?: string | undefined;
  supersedeField?: string | undefined;
}

export interface NotificationDeliverySummary {
  pending: number;
  delivered: number;
  skipped: number;
  attention: number;
}

export interface NotificationDeliveryHistoryItem {
  id: string;
  createdAt: string;
  status: "pending" | "delivered" | "skipped" | "needs_attention";
  description: string;
}

export interface CloudCustomNotification {
  deliveryHistory?: NotificationDeliveryHistoryItem[];
  /** Counts delivery outcomes, independently of trigger evaluation. Absent on older servers. */
  deliverySummary?: NotificationDeliverySummary;
  recovery?: NotificationRecoveryPolicy | null;
  id: string;
  name: string;
  trigger: CustomNotificationTrigger;
  message: string;
  inApp: boolean;
  conversationIds: string[];
  /** The watched App's name, for app_condition triggers. */
  appName?: string | null;
  /** Absent from servers before audiences existed; read as `me`. */
  audience?: CustomNotificationAudience;
  status: "pending_approval" | "active" | "paused";
  createdVia: "app" | "agent";
  lastFiredAt: string | null;
  lastError: string | null;
  expiresAt: string;
}

/** A person's notification settings as the Settings page and Space menus show them. */
export interface CloudNotificationSettings {
  pushAvailable?: boolean;
  destinations: NotificationDestination[];
  kinds: { kind: ActivityNotificationKind; enabled: boolean; inApp: boolean; push?: boolean; channels: string[] }[];
  spaces: { actorId: string; level: SpaceNotificationLevel }[];
  custom: CloudCustomNotification[];
}
