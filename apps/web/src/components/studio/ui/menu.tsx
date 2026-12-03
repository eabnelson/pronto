"use client";
import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type Glyph } from "../icons";
import s from "../studio-app.module.css";
import { animateMenu, type MenuSnapshot } from "./menu-motion";

export type MenuItem = {
  label: string;
  icon?: Glyph;
  description?: string;
  leading?: ReactNode;
  searchText?: string;
  selected?: boolean;
  disabled?: boolean;
  separator?: boolean;
  /** Something that can't be undone, such as removing a Device: drawn as a warning. */
  destructive?: boolean;
  onSelect?: () => void;
  items?: MenuItem[];
  layout?: "segments";
  keepOpen?: boolean;
  /** One of several independent choices, such as picking people. */
  checkbox?: boolean;
};
/** Anchored menu with viewport clamping, keyboard navigation and focus restoration. */
export function Menu({
  label,
  items,
  children,
  className = "",
  align = "end",
  variant = "default",
  disabled = false,
  searchPlaceholder,
  title,
  context,
  header,
}: {
  label: string;
  items: MenuItem[];
  children?: ReactNode;
  className?: string | undefined;
  align?: "start" | "end";
  variant?: "default" | "settings" | "picker";
  disabled?: boolean;
  searchPlaceholder?: string | undefined;
  title?: string | undefined;
  context?: { target: HTMLElement; x: number; y: number; onClose: () => void };
  /** Shown above the items, such as a row of quick choices. */
  header?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<MenuItem | null>(null);
  const [container, setContainer] = useState<Element | null>(null);
  const trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  const previous = useRef<MenuSnapshot | null>(null);
  const id = useId();
  const showing = open || !!context;
  const portal = context ? (context.target.closest('[role="dialog"], [data-cloud-root]') ?? document.body) : container;
  const activeSection = section && (items.find((item) => item.label === section.label) ?? section);
  const segmented = activeSection?.layout === "segments";
  const backLabel = variant === "settings" ? "Back to settings menu" : `Back to ${title ?? label}`;
  const visibleItems = (activeSection?.items ?? items).filter((item) =>
    `${item.label} ${item.description ?? ""} ${item.searchText ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  const close = (restore = true) => {
    setOpen(false);
    setSection(null);
    if (restore) (context?.target ?? trigger.current)?.focus({ preventScroll: true });
    context?.onClose();
  };
  const show = () => {
    if (disabled) return;
    setSection(null);
    setQuery("");
    setContainer(trigger.current?.closest('[role="dialog"]') ?? trigger.current?.closest("[data-cloud-root]") ?? null);
    setOpen(true);
  };
  useLayoutEffect(() => {
    if (!showing) {
      previous.current = null;
      return;
    }
    const source = context?.target ?? trigger.current;
    if (!menu.current || !source || !content.current) return;
    const anchor = context
      ? { left: context.x, right: context.x, top: context.y, bottom: context.y }
      : source.getBoundingClientRect();
    const panel = menu.current;
    panel.style.maxHeight = `${Math.min(variant === "picker" ? 420 : window.innerHeight - 24, window.innerHeight - 24)}px`;
    const { width, height: preferredHeight } = panel.getBoundingClientRect();
    const below = window.innerHeight - anchor.bottom - 6 - 12;
    const above = anchor.top - 6 - 12;
    const opensBelow = below >= preferredHeight || below >= above;
    panel.style.maxHeight = `${Math.max(0, Math.min(variant === "picker" ? 420 : window.innerHeight - 24, opensBelow ? below : above))}px`;
    const height = panel.getBoundingClientRect().height;
    const top = opensBelow ? anchor.bottom + 6 : anchor.top - height - 6;
    panel.style.top = `${Math.max(12, Math.min(top, window.innerHeight - height - 12))}px`;
    panel.style.left = `${Math.max(12, Math.min(align === "end" ? anchor.right - width : anchor.left, window.innerWidth - width - 12))}px`;
    panel.style.transformOrigin = `${align === "start" ? "left" : "right"} ${opensBelow ? "top" : "bottom"}`;
    const motion = animateMenu(panel, content.current, previous.current, section?.label ?? null);
    previous.current = motion.snapshot;
    return motion.cleanup;
  }, [showing, section, query, align, variant, context]);
  useEffect(() => {
    if (!showing) return;
    (
      content.current?.querySelector<HTMLInputElement>('input[type="search"]') ??
      content.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]:not(:disabled)') ??
      content.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")
    )?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && (context || !trigger.current?.contains(e.target as Node))) {
        setOpen(false);
        context?.onClose();
      }
    };
    const dismiss = (event: Event) => {
      if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) {
        setOpen(false);
        context?.onClose();
      }
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [showing, section, context]);
  return (
    <>
      {!context && (
        <button
          type="button"
          ref={trigger}
          className={className || s.iconButton}
          aria-label={label}
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => (open ? close() : show())}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              show();
            }
          }}
        >
          {children ?? <Icon name="more" size={20} />}
        </button>
      )}
      {showing &&
        portal &&
        createPortal(
          <div
            ref={menu}
            id={id}
            role="menu"
            aria-label={label}
            className={`${s.menuPopover} ${variant === "settings" ? s.settingsPopover : variant === "picker" ? s.pickerPopover : ""} ${segmented ? s.segmentedPopover : ""}`}
            onKeyDown={(e) => {
              if (segmented && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
                const choices = Array.from(
                  content.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)') ?? [],
                );
                const current = choices.indexOf(document.activeElement as HTMLButtonElement);
                if (current >= 0) {
                  e.preventDefault();
                  choices[(current + (e.key === "ArrowRight" ? 1 : -1) + choices.length) % choices.length]?.focus();
                }
                return;
              }
              const buttons = Array.from(
                content.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
              );
              const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (section) setSection(null);
                else close();
              } else if (e.key === "Tab") {
                // Restore the trigger before normal tabbing so focus continues
                // in the form instead of jumping from the end of the portal.
                close();
              } else if (
                ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) &&
                !(e.target instanceof HTMLInputElement && ["Home", "End"].includes(e.key))
              ) {
                e.preventDefault();
                const next =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? buttons.length - 1
                      : current < 0
                        ? e.key === "ArrowDown"
                          ? 0
                          : buttons.length - 1
                        : (current + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
                buttons[next]?.focus();
              }
            }}
          >
            <div ref={content} className={s.menuContent}>
              {searchPlaceholder && !section && (
                <div className={s.pickerSearch}>
                  <Icon name="search" size={16} />
                  <input
                    type="search"
                    aria-label={searchPlaceholder}
                    placeholder={searchPlaceholder}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              )}
              {title && !section && <div className={s.pickerTitle}>{title}</div>}
              {header && !section && <div className={s.menuHeader}>{header}</div>}
              {section &&
                (segmented ? (
                  <div className={s.menuSectionHeader}>
                    <button type="button" role="menuitem" aria-label={backLabel} onClick={() => setSection(null)}>
                      <Icon name="arrow" size={20} />
                    </button>
                    <strong>{section.label}</strong>
                  </div>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    className={s.menuBack}
                    aria-label={backLabel}
                    onClick={() => setSection(null)}
                  >
                    <span aria-hidden="true">‹</span>
                    <strong>{section.label}</strong>
                    <span />
                  </button>
                ))}
              <div
                className={segmented ? s.menuSegments : s.menuItems}
                role={segmented ? "group" : undefined}
                aria-label={segmented ? section?.label : undefined}
              >
                {segmented && (
                  <span
                    aria-hidden="true"
                    className={s.menuSegmentIndicator}
                    style={{
                      width: `${100 / visibleItems.length}%`,
                      transform: `translateX(${
                        Math.max(
                          0,
                          visibleItems.findIndex((item) => item.selected),
                        ) * 100
                      }%)`,
                    }}
                  />
                )}
                {visibleItems.map((item, i) => (
                  <button
                    key={`${item.label}-${i}`}
                    type="button"
                    role={
                      item.selected === undefined ? "menuitem" : item.checkbox ? "menuitemcheckbox" : "menuitemradio"
                    }
                    aria-checked={item.selected}
                    aria-haspopup={item.items ? "menu" : undefined}
                    disabled={item.disabled}
                    aria-label={segmented ? item.label : undefined}
                    title={segmented ? item.label : undefined}
                    className={
                      [item.separator ? s.menuSeparator : "", item.destructive ? s.menuDestructive : ""]
                        .join(" ")
                        .trim() || undefined
                    }
                    onClick={() => {
                      if (item.items) setSection(item);
                      else {
                        if (!item.keepOpen) close();
                        item.onSelect?.();
                      }
                    }}
                  >
                    {segmented ? (
                      item.icon ? (
                        <Icon name={item.icon} size={20} />
                      ) : (
                        <span>{item.label}</span>
                      )
                    ) : (
                      <>
                        {item.leading && (
                          <span className={s.pickerLeading} aria-hidden="true">
                            {item.leading}
                          </span>
                        )}
                        <span className={s.menuItemCopy}>
                          <span>{item.label}</span>
                          {item.description && <small>{item.description}</small>}
                        </span>
                        {item.selected && !segmented ? (
                          <Icon name="check" size={20} />
                        ) : item.icon ? (
                          <Icon name={item.icon} size={20} />
                        ) : null}
                      </>
                    )}
                  </button>
                ))}
              </div>
              {!visibleItems.length && (
                <div className={s.pickerEmpty} role="status">
                  No matches found.
                </div>
              )}
            </div>
          </div>,
          portal,
        )}
    </>
  );
}
