"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  APPROVAL_REQUEST_OUTCOMES,
  type ActivityNotificationKind,
  type ApprovalRequestState,
  type CloudActor,
  type CloudNotification,
} from "@zo-feed/contracts";

import { Icon, type Glyph } from "../icons";
import { TOAST_DURATION_MS, visibleToasts, type ToastItem } from "../notification-toasts";
import { age } from "./format";
import { Avatar } from "./primitives";
import { CloudImage } from "./cloud-image";
import n from "./notifications.module.css";

const GLYPHS: Record<ActivityNotificationKind, Glyph> = {
  "post.mention": "at",
  "post.reply": "reply",
  "post.created": "compose",
  "work.needs_input": "clock",
  "work.finished": "check",
  "message.agent": "messages",
  "message.person": "messages",
  "message.reaction": "heart",
  "space.added": "square",
  "person.unnamed": "personAdd",
  "person.verified": "verified",
  "person.merged": "people",
  custom: "bell",
  "approval.requested": "shield",
  "agent.added": "agent",
  "post.decided": "check",
};

/** Allows or declines an agent's request; resolves once the decision is saved or has failed and said why. */
export type ApprovalDecide = (
  approvalId: string,
  studioId: string,
  decision: "approved" | "denied",
  always?: boolean,
) => Promise<unknown>;

/**
 * An agent's request for the Person's OK (ADR 0022): Allow and Don't allow
 * while it waits, then what happened.
 */
export function ApprovalDecision({
  approval,
  studioId,
  onDecide,
}: {
  approval: NonNullable<CloudNotification["approval"]>;
  studioId: string;
  onDecide?: ApprovalDecide | undefined;
}) {
  const [deciding, setDeciding] = useState<"approved" | "always" | "denied" | null>(null);
  if (approval.state !== "pending") {
    return (
      <span className={n.outcome} data-state={approval.state}>
        {APPROVAL_REQUEST_OUTCOMES[approval.state]}
      </span>
    );
  }
  const decide = (decision: "approved" | "denied", always = false) => {
    if (!onDecide || deciding) return;
    setDeciding(always ? "always" : decision);
    void onDecide(approval.id, studioId, decision, always).finally(() => setDeciding(null));
  };
  return (
    <span className={n.decision}>
      <button type="button" className={n.allow} disabled={deciding !== null} onClick={() => decide("approved")}>
        {deciding === "approved" ? "Allowing…" : "Allow"}
      </button>
      {approval.canAlwaysAllow && (
        <button
          type="button"
          className={n.decline}
          disabled={deciding !== null}
          title="Let this agent do this kind of thing without asking. You can stop it in Settings."
          onClick={() => decide("approved", true)}
        >
          {deciding === "always" ? "Allowing…" : "Always allow"}
        </button>
      )}
      <button type="button" className={n.decline} disabled={deciding !== null} onClick={() => decide("denied")}>
        Don’t allow
      </button>
    </span>
  );
}

/** Where and when, without repeating a Space the title already names. */
function metaLine(
  title: string,
  spaceName: string | null | undefined,
  createdAt: string | undefined,
  studio?: string | null,
): string {
  const place = spaceName && !title.includes(spaceName) ? spaceName : null;
  return [studio, place, createdAt ? age(createdAt) : null].filter(Boolean).join(" · ");
}

/** The actor's avatar with a small badge saying what happened, or the badge alone. */
export function NotificationVisual({
  kind,
  actor,
  image,
  size = 36,
}: {
  actor?: CloudActor | null | undefined;
  image?: CloudNotification["image"];
  kind?: ActivityNotificationKind | undefined;
  size?: number;
}) {
  if (image)
    return (
      <span className={n.preview} style={{ width: size, height: size }} aria-hidden="true">
        <CloudImage src={image.url} image={image.image} alt="" sizes={`${size}px`} maxWidth={256} />
      </span>
    );
  const glyph = kind ? GLYPHS[kind] : undefined;
  if (!actor) {
    return (
      <span className={n.symbol} style={{ width: size, height: size }} aria-hidden="true">
        <Icon name={glyph ?? "heart"} size={Math.round(size * 0.5)} />
      </span>
    );
  }
  return (
    <span className={n.visual} data-round={actor.kind !== "space" || undefined} aria-hidden="true">
      <Avatar actor={actor} size={size} />
    </span>
  );
}

export function Toast({
  item,
  paused = false,
  currentStudioId,
  onOpen,
  onDismiss,
  onDecide,
}: {
  item: ToastItem;
  paused?: boolean;
  /** Notifications from other Studios name their Studio. */
  currentStudioId?: string | undefined;
  onOpen?: ((item: ToastItem) => void) | undefined;
  onDismiss: (id: string) => void;
  onDecide?: ApprovalDecide | undefined;
}) {
  // Each toast keeps its own remaining time so hovering the stack pauses all of them.
  const remaining = useRef(
    item.tone === "error" || item.approval || item.action || item.link ? TOAST_DURATION_MS * 2 : TOAST_DURATION_MS,
  );
  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = setTimeout(() => onDismiss(item.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [paused, item.id, onDismiss]);
  // A sideways or upward swipe dismisses, like a phone's own banners.
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const swiped = useRef(false);
  // An approval toast holds its own buttons, so the toast itself doesn't open.
  const openable = item.tone === "notification" && item.target !== undefined && onOpen !== undefined && !item.approval;
  const content = (
    <>
      {item.tone === "notification" && (
        <NotificationVisual kind={item.kind} actor={item.visualActor ?? item.actor} image={item.image} />
      )}
      <span className={n.text}>
        <strong className={n.title}>
          {item.link ? (
            <TitleWithLink item={item} onDismiss={onDismiss} />
          ) : (
            <NotificationTitle title={item.title} subject={item.spaceName} actorName={item.actor?.name} />
          )}
        </strong>
        {item.body ? <span className={n.body}>{item.body}</span> : null}
        {item.tone === "notification" && (item.spaceName || item.createdAt || item.studioName) ? (
          <span className={n.meta}>
            {metaLine(
              item.title,
              item.spaceName,
              item.createdAt,
              currentStudioId && item.studioId !== currentStudioId ? item.studioName : null,
            )}
          </span>
        ) : null}
        {item.approval && item.studioId ? (
          <ApprovalDecision approval={item.approval} studioId={item.studioId} onDecide={onDecide} />
        ) : null}
        {item.action ? (
          <span className={n.decision}>
            <button
              type="button"
              className={n.decline}
              onClick={() => {
                item.action?.run();
                onDismiss(item.id);
              }}
            >
              {item.action.label}
            </button>
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <div
      className={n.toast}
      data-tone={item.tone}
      role={item.tone === "error" ? "alert" : undefined}
      style={
        offset.x || offset.y
          ? {
              transform: `translate(${offset.x}px, ${Math.min(0, offset.y)}px)`,
              opacity: Math.max(0.2, 1 - (Math.abs(offset.x) + Math.abs(Math.min(0, offset.y))) / 240),
              transition: "none",
            }
          : undefined
      }
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return;
        swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        swiped.current = false;
      }}
      onPointerMove={(e) => {
        if (swipe.current?.id !== e.pointerId) return;
        setOffset({ x: e.clientX - swipe.current.x, y: e.clientY - swipe.current.y });
      }}
      onPointerUp={() => {
        if (!swipe.current) return;
        swipe.current = null;
        if (Math.abs(offset.x) > 80 || offset.y < -40) {
          swiped.current = true;
          onDismiss(item.id);
        } else setOffset({ x: 0, y: 0 });
      }}
      onPointerCancel={() => {
        swipe.current = null;
        setOffset({ x: 0, y: 0 });
      }}
    >
      {openable ? (
        <button
          type="button"
          className={n.open}
          onClick={() => {
            if (!swiped.current) onOpen(item);
          }}
        >
          {content}
        </button>
      ) : (
        <div className={n.open}>{content}</div>
      )}
      <button type="button" className={n.dismiss} aria-label="Dismiss" onClick={() => onDismiss(item.id)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/** A title with part of it, such as the Space a post went to, highlighted as a button. */
function NotificationTitle({
  title,
  subject,
  actorName,
}: {
  title: string;
  subject?: string | null | undefined;
  actorName?: string | undefined;
}) {
  const names = [...new Set([subject, actorName].filter((name): name is string => Boolean(name)))].sort(
    (a, b) => b.length - a.length,
  );
  if (!names.length) return <>{title}</>;
  const pattern = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of title.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`, "gu"))) {
    parts.push(
      title.slice(end, match.index),
      <span className={n.titleLink} key={match.index}>
        {match[0]}
      </span>,
    );
    end = match.index + match[0].length;
  }
  return (
    <>
      {parts}
      {title.slice(end)}
    </>
  );
}

function TitleWithLink({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const link = item.link!;
  const at = item.title.indexOf(link.text);
  if (at < 0) return <>{item.title}</>;
  return (
    <>
      {item.title.slice(0, at)}
      <button
        type="button"
        className={n.titleLink}
        aria-label={link.label}
        onClick={() => {
          link.run();
          onDismiss(item.id);
        }}
      >
        {link.text}
      </button>
      {item.title.slice(at + link.text.length)}
    </>
  );
}

/** The app's toasts, newest on top. Announced politely; never takes focus. */
export function ToastStack({
  toasts,
  onOpen,
  onDismiss,
  onDecide,
  currentStudioId,
  inline = false,
}: {
  toasts: readonly ToastItem[];
  currentStudioId?: string;
  onOpen?: (item: ToastItem) => void;
  onDismiss: (id: string) => void;
  onDecide?: ApprovalDecide;
  /** Render in place rather than fixed to the viewport, for previews. */
  inline?: boolean;
}) {
  const [paused, setPaused] = useState(false);
  return (
    <section
      className={n.stack}
      data-inline={inline || undefined}
      aria-live="polite"
      aria-label="Notifications"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {visibleToasts(toasts).map((item) => (
        <Toast
          key={item.id}
          item={item}
          paused={paused}
          currentStudioId={currentStudioId}
          onOpen={onOpen}
          onDismiss={onDismiss}
          onDecide={onDecide}
        />
      ))}
    </section>
  );
}

/** One row in Activity. */
export function ActivityRow({
  notification,
  currentStudioId,
  onOpen,
  onDecide,
}: {
  notification: CloudNotification;
  /** Notifications from other Studios name their Studio. */
  currentStudioId?: string;
  onOpen: (notification: CloudNotification) => void;
  onDecide?: ApprovalDecide | undefined;
}) {
  const content = (
    <>
      <NotificationVisual
        kind={notification.kind}
        actor={notification.visualActor ?? notification.actor}
        image={notification.image}
      />
      <span className={n.text}>
        <strong className={n.title}>
          <NotificationTitle
            title={notification.title}
            subject={notification.spaceName}
            actorName={notification.actor?.name}
          />
        </strong>
        {notification.body ? <span className={n.body}>{notification.body}</span> : null}
        <span className={n.meta}>
          {metaLine(
            notification.title,
            notification.spaceName,
            notification.createdAt,
            currentStudioId && notification.studioId !== currentStudioId ? notification.studioName : null,
          )}
        </span>
        {notification.approval ? (
          <ApprovalDecision approval={notification.approval} studioId={notification.studioId} onDecide={onDecide} />
        ) : null}
      </span>
      {!notification.read && <span className={n.unreadDot} aria-label="Unread" />}
    </>
  );
  // An approval row holds its own buttons, so it is not itself a button.
  if (notification.approval) {
    return (
      <div className={n.row} data-static data-unread={!notification.read || undefined}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={n.row}
      data-unread={!notification.read || undefined}
      onClick={() => onOpen(notification)}
    >
      {content}
    </button>
  );
}
