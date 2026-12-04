"use client";
import { useState } from "react";
import type { CloudActor } from "@zo-feed/contracts";
import {
  cloudActorDisplayName,
  cloudConversationLabel,
  cloudSharedSpaceLabel,
  spaceCategories,
} from "@zo-feed/contracts";
import { Avatar, Tabs, profileAudienceLine } from "./primitives";
import { spaceAccess } from "./format";
import s from "../studio-app.module.css";

/**
 * Spaces are plain Spaces by default. Conversation and archived Spaces get
 * their own filters, and topics (Health, Finance, …) appear only for the
 * topics this person's Spaces actually cover. Organization is presentation;
 * each Space keeps its own audience.
 */
export function SpaceDirectory({
  spaces,
  onOpen,
  query = "",
}: {
  spaces: CloudActor[];
  onOpen: (id: string) => void;
  /** From the search in the page header. Matches names, descriptions, and topics. */
  query?: string;
}) {
  const [filter, setFilter] = useState("all");
  const needle = query.trim().toLowerCase();
  const found = spaces.filter(
    (space) =>
      !space.infrastructure &&
      `${cloudActorDisplayName(space)} ${space.bio} ${spaceCategories(space).join(" ")}`.toLowerCase().includes(needle),
  );
  const active = found.filter((space) => !space.archived);
  const archived = found.filter((space) => space.archived);
  const conversations = active.filter((space) => space.conversation);
  const regular = active.filter((space) => !space.conversation);

  const topics = new Map<string, CloudActor[]>();
  for (const space of regular) {
    for (const topic of spaceCategories(space)) topics.set(topic, [...(topics.get(topic) ?? []), space]);
  }
  const topicList = [...topics].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));

  const filters = [
    { id: "all", label: "Spaces", count: regular.length },
    ...topicList.map(([topic, list]) => ({ id: `topic:${topic}`, label: topic, count: list.length })),
    { id: "conversations", label: "Conversations", count: conversations.length },
    { id: "archived", label: "Archived", count: archived.length },
  ].filter((item) => item.id === "all" || item.id === filter || item.count > 0);

  const shown =
    filter === "all"
      ? regular
      : filter === "conversations"
        ? conversations
        : filter === "archived"
          ? archived
          : (topics.get(filter.slice("topic:".length)) ?? []);

  return (
    <>
      <Tabs pills label="Show spaces" items={filters} value={filter} onChange={setFilter} />
      <div>
        {shown.map((space) => (
          <SpaceRow key={space.id} space={space} onOpen={() => onOpen(space.id)} />
        ))}
      </div>
      {!shown.length && (
        <p className={s.directoryEmpty}>
          {needle
            ? "No spaces match your search."
            : filter === "archived"
              ? "No archived spaces."
              : filter === "conversations"
                ? "No conversations yet."
                : "No spaces yet."}
        </p>
      )}
    </>
  );
}

export function SpaceRow({
  space,
  onOpen,
  showAudience = false,
}: {
  space: CloudActor;
  onOpen: () => void;
  /** Adds the "4 viewers · 2 editors" line; the landing preview uses it. */
  showAudience?: boolean;
}) {
  return (
    <button type="button" className={s.directoryRow} onClick={onOpen}>
      <Avatar actor={space} size={44} />
      <span>
        <strong>{cloudActorDisplayName(space)}</strong>
        <small>
          <span>@{space.handle}</span>
          <span className={`${s.badge} ${space.visibility === "public" ? s.badgePublic : ""}`}>
            {spaceAccess(space).label}
          </span>
        </small>
        {space.conversation ? (
          <span className={s.directoryRowDetail}>{cloudConversationLabel(space.conversation)}</span>
        ) : (
          space.bio && <span className={s.directoryRowDetail}>{space.bio}</span>
        )}
        {space.shared && <span className={s.directoryRowDetail}>{cloudSharedSpaceLabel(space.shared)}</span>}
        {showAudience && space.audience && (
          <span className={s.directoryRowDetail}>{profileAudienceLine(space.audience)}</span>
        )}
      </span>
    </button>
  );
}
