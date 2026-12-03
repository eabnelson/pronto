"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import s from "../studio-app.module.css";

/** Keeps the column frame stationary while its contents scroll. */
export function ScrollPanel({
  children,
  scrollKey,
  scrollTop = 0,
  ready = true,
  transitionKey = scrollKey,
  navigationIndex = 0,
}: {
  children: ReactNode;
  scrollKey: string;
  scrollTop?: number;
  ready?: boolean;
  transitionKey?: string;
  navigationIndex?: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const previous = useRef({ transitionKey, navigationIndex, ready });
  useLayoutEffect(() => {
    if (!panel.current) return;
    panel.current.scrollTop = ready ? scrollTop : 0;
  }, [scrollKey, ready, scrollTop]);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { transitionKey, navigationIndex, ready };
    const navigated = before.transitionKey !== transitionKey;
    const revealed = !before.ready && ready;
    if (
      (!navigated && !revealed) ||
      !content.current?.animate ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const offset = navigationIndex < before.navigationIndex ? -12 : 12;
    const animation = content.current.animate(
      [
        { opacity: 0, transform: navigated ? `translateX(${offset}px)` : "translateY(4px)" },
        { opacity: 1, transform: "translate(0, 0)" },
      ],
      { duration: navigated ? 180 : 140, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    return () => animation.cancel();
  }, [transitionKey, navigationIndex, ready]);
  return (
    <div
      ref={panel}
      data-cloud-scroll
      className={`${s.panel} ${s.scrollPanel}`}
      role="region"
      aria-label="Cloud content"
      tabIndex={0}
    >
      <div ref={content} className={s.scrollContent}>
        {children}
      </div>
    </div>
  );
}
