import {
  ACTIVITY_NOTIFICATIONS,
  isMessageNotification,
  type ActivityNotificationKind,
  type ActivityNotificationTarget,
  type CloudActor,
  type CloudNotification,
} from "@zo-feed/contracts";

/** One visible toast: a notification, several combined, or a short confirmation. */
export interface ToastItem {
  readonly id: string;
  readonly tone: "notification" | "plain" | "error";
  readonly title: string;
  readonly body?: string;
  readonly kind?: ActivityNotificationKind;
  readonly actor?: CloudActor | null;
  readonly visualActor?: CloudActor | null | undefined;
  readonly image?: CloudNotification["image"];
  readonly spaceName?: string | null;
  readonly target?: ActivityNotificationTarget;
  /** Every notification this toast stands for, marked read when it is opened. */
  readonly notificationIds?: readonly string[];
  readonly createdAt?: string;
  /** Set when the notification belongs to another Studio. */
  readonly studioId?: string;
  readonly studioName?: string;
  /** An agent's request waiting for the Person's OK. */
  readonly approval?: CloudNotification["approval"];
  /** One follow-up, such as Undo for a change just made. */
  readonly action?: { readonly label: string; readonly run: () => void };
  /**
   * Part of the title, such as a Space's name, shown highlighted the way a
   * tagged Space shows in Create Post, which opens something when pressed.
   */
  readonly link?: { readonly text: string; readonly label: string; readonly run: () => void };
}

/**
 * What the toast after posting says, around the highlighted Space name: the
 * same words on the web and iOS (`PostedBanner`).
 */
export function postedTitle(
  spaceName: string,
  { reply }: { reply: boolean; home: boolean },
): {
  title: string;
  before: string;
  after: string;
} {
  const before = reply ? "Reply posted in " : "Posted to ";
  const after = "";
  return { title: `${before}${spaceName}${after}`, before, after };
}

export const MAX_VISIBLE_TOASTS = 3;
export const TOAST_DURATION_MS = 5000;

/** What the person is looking at, so notifications about it never toast. */
export interface OnScreen {
  readonly view: string;
  readonly scope: string | null;
  readonly postId: string | null;
  /** The chat open in Messages. */
  readonly chat?: string | null;
  readonly personId: string | null;
}

export function isOnScreen(notification: CloudNotification, screen: OnScreen): boolean {
  if (screen.view === "activity") return !isMessageNotification(notification);
  const target = notification.target;
  switch (target.kind) {
    case "post":
      return (
        (screen.view === "thread" && screen.postId === target.postId) ||
        (screen.view === "profile" && screen.scope !== null && screen.scope === notification.spaceActorId)
      );
    case "conversation":
      return screen.view === "agent" && target.chatId !== undefined && screen.chat === target.chatId;
    case "chat":
      return screen.view === "agent" && screen.chat === target.chatId;
    case "space":
      return screen.view === "profile" && screen.scope === target.actorId;
    case "person":
      return screen.view === "people" && screen.personId === target.personId;
    case "approval":
    case "activity":
      return false;
  }
}

/** A single notification as a toast. */
export function notificationToast(notification: CloudNotification): ToastItem {
  return {
    id: notification.id,
    tone: "notification",
    title: notification.title,
    body: notification.body,
    kind: notification.kind,
    actor: notification.actor,
    visualActor: notification.visualActor,
    image: notification.image,
    spaceName: notification.spaceName,
    target: notification.target,
    notificationIds: [notification.id],
    createdAt: notification.createdAt,
    studioId: notification.studioId,
    studioName: notification.studioName,
    ...(notification.approval ? { approval: notification.approval } : {}),
  };
}

/**
 * Toasts for notifications that arrived since the last refresh. Notifications
 * already known, already read, or about what is on screen never toast.
 * Arrivals that share a group key combine into one toast.
 */
export function arrivedToasts(
  notifications: readonly CloudNotification[],
  known: ReadonlySet<string>,
  screen: OnScreen,
): ToastItem[] {
  const arrived = notifications.filter((n) => !known.has(n.id) && !n.read && !isOnScreen(n, screen));
  // Oldest first, so the newest toast lands on top of the stack.
  const groups: CloudNotification[][] = [];
  const byKey = new Map<string, CloudNotification[]>();
  for (const notification of [...arrived].reverse()) {
    const existing =
      notification.groupKey === null || notification.approval ? undefined : byKey.get(notification.groupKey);
    if (existing) existing.push(notification);
    else {
      const members = [notification];
      groups.push(members);
      if (notification.groupKey !== null) byKey.set(notification.groupKey, members);
    }
  }
  return groups.map((members) => {
    const newest = members[members.length - 1]!;
    if (members.length === 1) return notificationToast(newest);
    const copy = ACTIVITY_NOTIFICATIONS[newest.kind].renderGroup(members.length, {
      actorName: newest.actor?.name ?? null,
      spaceName: newest.spaceName,
    });
    return {
      ...notificationToast(newest),
      id: `group:${members.map((member) => member.id).join(",")}`,
      title: copy.title,
      body: copy.body,
      // Several posts open the Space they share; anything else opens the newest.
      target:
        newest.spaceActorId && newest.target.kind === "post"
          ? { kind: "space", actorId: newest.spaceActorId }
          : newest.target,
      notificationIds: members.map((member) => member.id),
    };
  });
}

/** Newest first, capped; older toasts leave as new ones arrive. */
export function visibleToasts(toasts: readonly ToastItem[]): ToastItem[] {
  return toasts.slice(-MAX_VISIBLE_TOASTS).reverse();
}

/** Another Studio's notification switches Studios on the server, then lands on its target. */
export function openInOtherStudio(notificationId: string): void {
  window.location.assign(`/notifications/${encodeURIComponent(notificationId)}`);
}
