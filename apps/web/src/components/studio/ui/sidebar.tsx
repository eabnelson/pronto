"use client";
import type { ReactNode } from "react";
import { cloudActorDisplayName, type CloudActor } from "@zo-feed/contracts";
import { Icon, type Glyph } from "../icons";
import { Avatar, Brand } from "./primitives";
import type { MenuItem } from "./menu";
import s from "../studio-app.module.css";
export type CloudView =
  | "thread"
  /** The Feed (Latest and Topics). Home, the first Space, opens as a profile. */
  | "home"
  | "agent"
  | "activity"
  | "profile"
  | "people"
  | "spaces"
  | "search"
  | "liked"
  | "connections"
  | "settings";
export const primaryNavigation: {
  id: CloudView;
  label: string;
  icon: Glyph;
}[] = [
  { id: "home", label: "Feed", icon: "home" },
  { id: "agent", label: "Messages", icon: "messages" },
  { id: "search", label: "Search", icon: "search" },
  { id: "activity", label: "Activity", icon: "bell" },
  { id: "profile", label: "Profile", icon: "profile" },
];
export function Sidebar({
  name,
  studios = [],
  view,
  actorId,
  unread,
  messageBadge,
  agents = [],
  apps = [],
  recentSpaces = [],
  contactId,
  settings,
  onNavigate,
  onCompose,
  onFeed,
  onUpdate,
}: {
  name: string;
  /** The Studio filter's choices (ADR 0054); tapping the Studio name offers them when there are any. */
  studios?: MenuItem[];
  view: CloudView;
  actorId: string;
  unread: number;
  messageBadge?: ReactNode;
  /** Every agent, each with its own Mac and presence. */
  agents?: CloudActor[];
  apps?: CloudActor[];
  recentSpaces?: CloudActor[];
  contactId?: string | null;
  settings: ReactNode;
  onNavigate: (view: CloudView, actorId?: string) => void;
  onCompose: () => void;
  onFeed: (mode: "for-you" | "latest") => void;
  /** Set for an owner when the workspace runs an older Zo Feed server than this app carries. */
  onUpdate?: (() => void) | undefined;
}) {
  const nav = (id: CloudView, label: string, icon: Glyph, callback?: () => void) => (
    <button
      key={id}
      type="button"
      className={`${s.navButton} ${view === id ? s.selected : ""}`}
      aria-current={view === id ? "page" : undefined}
      aria-label={label}
      onClick={callback ?? (() => onNavigate(id))}
    >
      <span className={s.navIcon}>
        <Icon name={icon} filled={view === id && ["home", "profile", "activity", "agent"].includes(id)} />
        {id === "activity" && unread > 0 && (
          <span className={s.navBadge} aria-label={`${unread} new`}>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
        {id === "agent" && messageBadge}
      </span>
      <span className={s.navBridge} aria-hidden />
      <span className={s.navLabel}>{label}</span>
    </button>
  );
  return (
    <aside className={s.sidebar} aria-label="Cloud navigation">
      <div className={s.brandRow}>
        <Brand name={name} onClick={() => onNavigate("home")} choices={studios} />
        <div className={s.sidebarSettings}>{settings}</div>
      </div>
      {nav("home", "Feed", "home", () => onFeed("latest"))}
      <button className={s.navButton} aria-label="New post" onClick={onCompose}>
        <span className={s.navIcon}>
          <Icon name="plus" />
        </span>
        <span className={s.navBridge} aria-hidden />
        <span className={s.navLabel}>New post</span>
      </button>
      {nav("search", "Search", "search")}
      {nav("activity", "Activity", "bell")}
      {onUpdate && (
        <button className={s.navButton} aria-label="Update Zo Feed" onClick={onUpdate}>
          <span className={s.navIcon}>
            <Icon name="update" />
            <span className={s.navDot} aria-hidden />
          </span>
          <span className={s.navBridge} aria-hidden />
          <span className={s.navLabel}>Update Zo Feed</span>
        </button>
      )}
      <div className={s.navGroup}>
        {/* Messages and Connections have nothing behind them in a Zo workspace yet. */}
        {nav("profile", "Profile", "profile")}
        {nav("spaces", "Spaces", "square")}
        {nav("people", "Contacts", "at")}
      </div>
      {[
        { label: "Recent Spaces", actors: recentSpaces },
        { label: "Your agents", actors: agents },
        { label: "Your apps", actors: apps },
      ]
        .filter((group) => group.actors.length > 0)
        .map((group) => (
          <div className={s.sidebarSpaces} key={group.label}>
            <div className={s.sectionLabel}>{group.label}</div>
            {group.actors.map((a) => (
              <button
                className={`${s.navButton} ${s.sidebarSpace} ${(view === "profile" && actorId === a.id) || (view === "people" && !!contactId && contactId === (a.viewerContactId ?? a.contactId)) ? s.selected : ""}`}
                key={a.id}
                aria-label={cloudActorDisplayName(a)}
                aria-current={
                  (view === "profile" && actorId === a.id) ||
                  (view === "people" && !!contactId && contactId === (a.viewerContactId ?? a.contactId))
                    ? "page"
                    : undefined
                }
                onClick={() => onNavigate("profile", a.id)}
              >
                <span className={s.navIcon}>
                  <Avatar actor={a} small />
                </span>
                <span className={s.navBridge} aria-hidden />
                <span className={s.navLabel}>{cloudActorDisplayName(a)}</span>
              </button>
            ))}
          </div>
        ))}
    </aside>
  );
}
