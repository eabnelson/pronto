"use client";
import { useRef, type ReactNode } from "react";
import { Icon } from "../icons";
import { IconButton } from "./primitives";
import { Menu, type MenuItem } from "./menu";
import s from "../studio-app.module.css";

/**
 * On phones the artifact viewer works like an in-app browser, as on iOS: the
 * item fills the screen, its controls sit along the bottom (close, its name
 * with what you can do with it, reload), and the post it came from sits in a
 * drawer under them that swipes away to leave the item full screen.
 */
export function ArtifactSheetControls({
  name,
  url,
  shareUrl = url,
  onClose,
  onReload,
  onCopied,
  drawerOpen,
  onDrawer,
  actions = [],
}: {
  /** What the item's own footer offers on wider screens, such as Edit appearance. */
  actions?: MenuItem[];
  name: string;
  /** Absolute link to the item. */
  url: string;
  /** A page with social metadata; the original URL still opens the content. */
  shareUrl?: string;
  onClose: () => void;
  onReload: () => void;
  onCopied: () => void;
  drawerOpen?: boolean | undefined;
  /** Present when there's a post to show. */
  onDrawer?: ((open: boolean) => void) | undefined;
}) {
  const copy = () => void navigator.clipboard?.writeText(shareUrl).then(onCopied, () => {});
  return (
    <div className={s.sheetControls}>
      <IconButton icon="close" label="Close" className={s.sheetRound} onClick={onClose} />
      <Menu
        label={`${name}, more`}
        className={s.sheetTitle}
        align="start"
        items={[
          {
            label: "Share",
            icon: "share",
            onSelect: () => {
              if (navigator.share) void navigator.share({ title: name, url: shareUrl }).catch(() => {});
              else copy();
            },
          },
          { label: "Open in browser", icon: "globe", onSelect: () => window.open(url, "_blank", "noopener") },
          { label: "Copy link", icon: "link", onSelect: copy },
          ...actions.map((item, index) => (index === 0 ? { ...item, separator: true } : item)),
          ...(onDrawer
            ? [
                {
                  label: drawerOpen ? "Hide post" : "Show post",
                  icon: "reply" as const,
                  separator: true,
                  onSelect: () => onDrawer(!drawerOpen),
                },
              ]
            : []),
        ]}
      >
        <span>{name}</span>
        <Icon name="more" size={18} />
      </Menu>
      <IconButton icon="refresh" label="Reload" className={s.sheetRound} onClick={onReload} />
    </div>
  );
}

/** The post an item came from; swipe down to close it and up to open it again. */
export function ArtifactPostDrawer({
  open,
  onOpen,
  children,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  const start = useRef<number | null>(null);
  return (
    <div
      className={s.sheetDrawer}
      onPointerDown={(e) => {
        start.current = e.clientY;
      }}
      onPointerUp={(e) => {
        const dy = start.current === null ? 0 : e.clientY - start.current;
        start.current = null;
        if (dy > 40) onOpen(false);
        else if (dy < -40) onOpen(true);
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
    >
      <button
        type="button"
        className={s.sheetHandle}
        aria-label={open ? "Hide post" : "Show post"}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      />
      {open && <div className={s.sheetPost}>{children}</div>}
    </div>
  );
}
