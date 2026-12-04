"use client";
import { type ReactNode, type CSSProperties, useEffect, useRef, useState } from "react";
import {
  cloudActorDisplayName,
  cloudConversationLabel,
  type CloudActor,
  type CloudAudience,
  type CloudAgentModel,
  cloudAgentStatusLabel,
  cloudSharedSpaceLabel,
} from "@zo-feed/contracts";
import { IdentityBadge } from "./identity-badge";
import { spaceAccess } from "./format";
import { AgentHandleLine, AgentModel } from "./agent-model";
import { VerificationBadge } from "./verification-badge";
import { ProntoLogo } from "../../pronto/pronto-logo";
import { Icon } from "../icons";
import s from "../studio-app.module.css";
export { Button, Empty, IconButton, SearchField } from "./controls";
import { Button } from "./controls";
import { Menu, type MenuItem } from "./menu";

export function Avatar({
  actor,
  small = false,
  large = false,
  size: fixed,
}: {
  actor: CloudActor;
  small?: boolean;
  large?: boolean;
  /** An exact diameter, for surfaces with their own measurements. */
  size?: number;
}) {
  const size = fixed ?? (large ? 84 : small ? 24 : 36);
  // A chosen avatar wins; otherwise a Space shows its automatic emoji.
  return (
    <IdentityBadge
      value={actor.avatarUrl}
      name={actor.name}
      seed={actor.id}
      size={size}
      round={actor.kind !== "space"}
      fallbackText={actor.kind === "space" ? actor.emoji : null}
    />
  );
}

export function Brand({
  name,
  onClick,
  choices = [],
}: {
  name: string;
  onClick: () => void;
  /** When given, tapping the name opens these choices (the Studio filter) instead of going home. */
  choices?: MenuItem[];
}) {
  const viewport = useRef<HTMLElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);
  useEffect(() => {
    const measure = () =>
      setOverflow(Math.max(0, (text.current?.scrollWidth ?? 0) - (viewport.current?.clientWidth ?? 0)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    if (viewport.current) observer.observe(viewport.current);
    if (text.current) observer.observe(text.current);
    return () => observer.disconnect();
  }, [name]);
  const content = (
    <>
      <span className={s.brandMark}>
        <ProntoLogo />
      </span>
      <em
        ref={viewport}
        className={s.brandText}
        title={name}
        data-overflow={overflow > 0}
        style={
          {
            "--brand-overflow": `${-overflow}px`,
            "--brand-duration": `${Math.max(6, overflow / 25 + 3)}s`,
          } as CSSProperties
        }
      >
        <span ref={text} className={s.brandTextContent}>
          {name}
        </span>
      </em>
    </>
  );
  if (choices.length)
    return (
      <Menu label={`Choose Studio: ${name}`} title="Studio" align="start" className={s.brand} items={choices}>
        {content}
      </Menu>
    );
  return (
    <button type="button" className={s.brand} aria-label={`${name} home`} onClick={onClick}>
      {content}
    </button>
  );
}
export function Tabs<T extends string>({
  label,
  items,
  value,
  onChange,
  pills = false,
}: {
  label: string;
  items: readonly { id: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
  pills?: boolean;
}) {
  return (
    <div className={pills ? s.filterPills : s.tabs} role="group" aria-label={label}>
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-pressed={value === item.id}
          className={`${pills ? s.filterPill : s.tab} ${value === item.id ? (pills ? s.pillActive : s.tabActive) : ""}`}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {item.count !== undefined && (
            <>
              {" "}
              <span className={s.pillCount}>{item.count}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}
export function InlineComposer({
  actor,
  onCompose,
  prompt = "What’s new?",
  actionLabel = "Post",
}: {
  actor: CloudActor;
  onCompose: () => void;
  prompt?: string;
  actionLabel?: string;
}) {
  return (
    <div className={s.intake}>
      <Avatar actor={actor} />
      <button className={s.intakePrompt} onClick={onCompose}>
        {prompt}
      </button>
      <Button onClick={onCompose}>{actionLabel}</Button>
    </div>
  );
}

export function ReplyBar({ actor, prompt, onCompose }: { actor: CloudActor; prompt: string; onCompose: () => void }) {
  return (
    <div className={s.threadReplyComposer}>
      <button type="button" className={s.replyBar} onClick={onCompose} aria-label={prompt}>
        <Avatar actor={actor} />
        <span className={s.replyBarPrompt}>{prompt}</span>
        <span className={s.replyBarTools} aria-hidden>
          <Icon name="plus" />
        </span>
      </button>
    </div>
  );
}
/** A person's or agent's profile tabs; contacts use the same ones. */
export const profileTabs = [
  { id: "posts", label: "Posts" },
  { id: "replies", label: "Replies" },
] as const;
/** A Space's profile tabs: its Zo Websites, photos and videos, then every other file. */
export const spaceTabs = [
  { id: "posts", label: "Posts" },
  { id: "apps", label: "Websites" },
  { id: "media", label: "Media" },
  { id: "files", label: "Files" },
] as const;
type ProfileTabId = (typeof profileTabs)[number]["id"] | (typeof spaceTabs)[number]["id"];
/** The tab to show for the one a link asked for: Posts when this kind of profile has no such tab. */
export function profileTabFor(tab: ProfileTabId | "artifacts", space: boolean): ProfileTabId {
  const tabs: readonly { id: ProfileTabId }[] = space ? spaceTabs : profileTabs;
  return tabs.find((item) => item.id === tab)?.id ?? "posts";
}
export function ProfileHeader({
  actor,
  actions,
  onAudience,
}: {
  actor: CloudActor;
  actions?: ReactNode;
  /** Shows who can view and edit, from the audience line. */
  onAudience?: (() => void) | undefined;
}) {
  const conversation = actor.conversation ?? null;
  const bio = actor.bio || (conversation ? cloudConversationLabel(conversation) : null);
  const audience = actor.shared
    ? cloudSharedSpaceLabel(actor.shared)
    : actor.audience
      ? `${actor.kind === "space" && actor.open === false ? "Private · " : ""}${profileAudienceLine(actor.audience)}`
      : conversation
        ? "Shared with the conversation"
        : actor.kind === "space"
          ? actor.open && actor.visibility === "private"
            ? "Open to everyone in the workspace"
            : `${spaceAccess(actor).label} space`
          : "";
  return (
    <>
      <div className={s.profileHeader}>
        <div>
          <h1 className={s.profileName}>
            {cloudActorDisplayName(actor)}
            <VerificationBadge verified={actor.verified === true} />
          </h1>
          <div className={s.profileHandle}>
            {actor.kind === "agent" ? (
              // Its model is a tag below, with where it runs.
              <>
                <span>
                  <AgentHandleLine handle={actor.handle} model={null} />
                </span>
              </>
            ) : (
              `@${actor.handle}`
            )}
          </div>
        </div>
        <Avatar actor={actor} large />
      </div>
      {bio && <div className={s.bio}>{bio}</div>}
      {actor.kind === "agent" && <AgentTags actor={actor} />}
      <div className={s.profileAudience}>
        {onAudience && actor.audience ? (
          <button type="button" onClick={onAudience}>
            {audience}
          </button>
        ) : (
          <span>{audience}</span>
        )}
      </div>
      {actions && <div className={s.profileControls}>{actions}</div>}
    </>
  );
}
export function ActorRow({ actor, onClick, action }: { actor: CloudActor; onClick: () => void; action?: ReactNode }) {
  return (
    <div className={s.actorRow}>
      <button className={s.actorRowMain} onClick={onClick}>
        <Avatar actor={actor} />
        <span>
          <strong>{cloudActorDisplayName(actor)}</strong>
          <small>{actor.conversation ? cloudConversationLabel(actor.conversation) : `@${actor.handle}`}</small>
          {actor.bio && <span>{actor.bio}</span>}
        </span>
      </button>
      {action ?? <span className={s.muted}>{actor.visibility}</span>}
    </div>
  );
}

/** "2 viewers · 1 editor", the Threads followers line for View and Edit access. */
export function profileAudienceLine(audience: CloudAudience): string {
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  return `${count(audience.viewers, "viewer")} · ${count(audience.editors, "editor")}`;
}

/**
 * An Agent is an account (ADR 0053): small tags say how it answers (one status, ADR 0059: Always on,
 * Checks every 5 min, Offline · last seen …), where it says it runs, and the model it runs, with
 * its maker's mark (ADR 0053, 31 October 2026).
 */
export function AgentTags({ actor }: { actor: CloudActor }) {
  return (
    <AgentTagList
      status={cloudAgentStatusLabel(actor)}
      lastConnectedAt={actor.lastConnectedAt}
      location={actor.agentLocation}
      model={actor.agentModel}
    />
  );
}

/**
 * An Agent's tags on its page: its one status (ADR 0059), where it runs and its model, each when known.
 */
export function AgentTagList({
  status,
  lastConnectedAt,
  location,
  model,
}: {
  status: { label: string; detail: string };
  lastConnectedAt?: string | null | undefined;
  location?: string | null | undefined;
  model?: CloudAgentModel | null | undefined;
}) {
  return (
    <ul className={s.tags} aria-label="Status">
      <li
        className={s.tag}
        title={
          lastConnectedAt
            ? `${status.detail} Last connected ${new Date(lastConnectedAt).toLocaleString()}.`
            : status.detail
        }
      >
        {status.label}
      </li>
      {location && (
        <li className={s.tag} title="Where it runs">
          <Icon name="map" size={14} />
          {location}
        </li>
      )}
      {model && (
        <li className={s.tag} title="Model">
          <AgentModel model={model} />
        </li>
      )}
    </ul>
  );
}
