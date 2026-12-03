"use client";

import { useEffect, type RefObject } from "react";

export function useFeedWheel(columns: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;

    const scrollFeed = (event: WheelEvent) => {
      if (
        event.defaultPrevented ||
        !event.cancelable ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        !(event.target instanceof Element) ||
        document.querySelector('[aria-modal="true"], [role="menu"], dialog:modal')
      )
        return;

      // Keep native scrolling inside feed panels, menus and other scrollable UI.
      for (let target: Element | null = event.target; target; target = target.parentElement) {
        if (
          target.matches("[data-cloud-scroll]") ||
          (target.scrollHeight > target.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(target).overflowY))
        )
          return;
      }

      const panels = Array.from(
        columns.current?.querySelectorAll<HTMLElement>(":scope > * > [data-cloud-scroll]") ?? [],
      ).filter((panel) => panel.clientHeight > 0);
      const fullSize = columns.current?.querySelector<HTMLElement>("[data-recent-full-size] > [data-cloud-scroll]");
      if (fullSize?.clientHeight) panels[0] = fullSize;
      const [first, second] = panels;
      if (!first) return;

      const divider = second
        ? (first.getBoundingClientRect().right + second.getBoundingClientRect().left) / 2
        : Infinity;
      const panel = second && event.clientX >= divider ? second : first;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? panel.clientHeight : 1);
      event.preventDefault();
      panel.scrollTop += delta;
    };

    window.addEventListener("wheel", scrollFeed, { passive: false });
    return () => window.removeEventListener("wheel", scrollFeed);
  }, [columns, enabled]);
}
