"use client";
import type { SpaceNotificationLevel } from "@zo-feed/contracts";
import { Icon } from "./icons";
import { Menu } from "./ui/menu";
import s from "./studio-app.module.css";

/** What a Space notifies you about: all new posts, tags and replies, or nothing. A bell in the page header. */
export function SpaceNotificationMenu({
  level,
  onChoose,
}: {
  level: SpaceNotificationLevel;
  onChoose: (level: SpaceNotificationLevel) => void;
}) {
  return (
    <Menu
      label={`Space notifications: ${{ all: "all new posts", default: "tags and replies", off: "off" }[level]}`}
      title="Notify me about"
      align="end"
      className={s.iconButton}
      items={[
        {
          label: "All new posts",
          description: "Every post, plus tags and replies",
          selected: level === "all",
          onSelect: () => onChoose("all"),
        },
        {
          label: "Tags and replies",
          description: "Only posts that tag or reply to you",
          selected: level === "default",
          onSelect: () => onChoose("default"),
        },
        {
          label: "Off",
          description: "Nothing from this space",
          selected: level === "off",
          onSelect: () => onChoose("off"),
        },
      ]}
    >
      <Icon name={level === "off" ? "bellOff" : "bell"} size={20} />
    </Menu>
  );
}
