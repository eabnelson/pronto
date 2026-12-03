"use client";

import { cloudActorDisplayName, type CloudActor } from "@zo-feed/contracts";
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import type { RecentItem } from "../use-recent-items";
import { artifactType } from "./artifact-type";
import { Avatar } from "./primitives";
import s from "../studio-app.module.css";

function previewBounds(panel: HTMLElement) {
  const rect = panel.getBoundingClientRect();
  return new DOMRect(rect.left + panel.clientLeft, rect.top + panel.clientTop, panel.clientWidth, panel.clientHeight);
}

export function RecentItemsSidebar({
  items,
  spaces,
  feedColumn,
  feedHeaderSlot,
  onOpen,
  renderItem,
}: {
  items: RecentItem[];
  spaces: CloudActor[];
  feedColumn: RefObject<HTMLDivElement | null>;
  feedHeaderSlot: RefObject<HTMLDivElement | null>;
  onOpen: (item: RecentItem) => void;
  renderItem: (item: Exclude<RecentItem, { kind: "space" }>) => ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [fullSize, setFullSize] = useState<{ bounds: DOMRect; header: HTMLElement } | null>(null);
  const rail = useRef<HTMLElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const detailId = useId();
  const isFullSize = fullSize !== null && items.some((item) => item.kind !== "space" && item.id === selected);
  const closeFullSize = () => {
    restoreFocus.current = true;
    setFullSize(null);
  };
  useLayoutEffect(() => {
    const column = feedColumn.current;
    const panel = column?.querySelector<HTMLElement>(":scope > [data-cloud-scroll]");
    const sidebar = rail.current;
    if (!isFullSize) {
      if (restoreFocus.current) {
        restoreFocus.current = false;
        expandButton.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (!column || !panel || !sidebar) return;

    const resize = () => {
      const header = feedHeaderSlot.current;
      setFullSize(sidebar.clientWidth && header ? { bounds: previewBounds(panel), header } : null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[aria-modal="true"]')) {
        closeFullSize();
      }
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(column);
    observer?.observe(panel);
    observer?.observe(sidebar);
    const wasInert = panel.inert;
    panel.inert = true;
    closeButton.current?.focus({ preventScroll: true });
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", escape);
    return () => {
      observer?.disconnect();
      panel.inert = wasInert;
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", escape);
    };
  }, [feedColumn, feedHeaderSlot, isFullSize]);

  return (
    <aside ref={rail} className={s.recentItems} aria-label="Recently used">
      <h2>Recently used</h2>
      {items.length === 0 ? (
        <p>Open a Space, widget or artifact to see it here.</p>
      ) : (
        <ul>
          {items.map((item) => {
            const space = item.kind === "space" ? spaces.find((actor) => actor.id === item.id) : undefined;
            const label = item.kind === "space" ? space && cloudActorDisplayName(space) : item.name;
            if (!label) return null;
            const type =
              item.kind === "artifact"
                ? artifactType({ kind: item.artifactKind ?? "file", name: item.name, mimeType: item.mimeType ?? null })
                : null;
            const subtitle = type?.label ?? (item.kind === "space" ? "Space" : "Widget");
            const open = item.kind !== "space" && selected === item.id;
            const preview = open ? fullSize : null;
            const bounds = preview?.bounds;
            return (
              <li key={`${item.kind}:${item.id}`}>
                <button
                  type="button"
                  aria-label={`${label} ${subtitle}`}
                  aria-expanded={item.kind === "space" ? undefined : open}
                  aria-controls={open ? detailId : undefined}
                  onClick={() => {
                    if (item.kind === "space") {
                      onOpen(item);
                      return;
                    }
                    setSelected(open ? null : item.id);
                    setFullSize(null);
                    if (!open) onOpen(item);
                  }}
                >
                  <span className={s.recentItemIcon}>
                    {space ? <Avatar actor={space} small /> : <Icon name={type?.icon ?? "app"} size={18} />}
                  </span>
                  <span className={s.recentItemText}>
                    <strong>{label}</strong>
                    <small>{subtitle}</small>
                  </span>
                  <span className={s.recentItemToggle}>
                    {item.kind === "space" ? (
                      <Icon name="arrow" size={18} />
                    ) : open ? (
                      <Icon name="minimize" size={18} />
                    ) : (
                      <span className={s.widgetExpandIcon}>
                        <Icon name="widgetExpand" size={18} />
                      </span>
                    )}
                  </span>
                </button>
                {open && (
                  <section
                    id={detailId}
                    className={s.recentItemDetail}
                    aria-label={label}
                    data-recent-full-size={bounds ? true : undefined}
                    style={
                      bounds
                        ? { top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height }
                        : undefined
                    }
                  >
                    {preview &&
                      createPortal(
                        <>
                          <strong>{label}</strong>
                          <button
                            ref={closeButton}
                            type="button"
                            aria-label="Close full size"
                            title="Close"
                            className={s.iconButton}
                            onClick={closeFullSize}
                          >
                            <Icon name="close" size={18} />
                          </button>
                        </>,
                        preview.header,
                      )}
                    <div className={s.recentItemToolbar} hidden={Boolean(bounds)}>
                      <button
                        ref={expandButton}
                        type="button"
                        aria-label="Open full size"
                        title="Open full size"
                        className={s.iconButton}
                        onClick={() => {
                          const panel = feedColumn.current?.querySelector<HTMLElement>(":scope > [data-cloud-scroll]");
                          const header = feedHeaderSlot.current;
                          if (panel && header) setFullSize({ bounds: previewBounds(panel), header });
                        }}
                      >
                        <span className={s.widgetExpandIcon}>
                          <Icon name="widgetExpand" size={18} />
                        </span>
                      </button>
                    </div>
                    <div className={s.recentItemBody} data-cloud-scroll>
                      {renderItem(item)}
                    </div>
                  </section>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
