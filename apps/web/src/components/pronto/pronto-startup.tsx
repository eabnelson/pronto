"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTheme } from "../studio/theme";
import { LoadingPlaceholder } from "../studio/ui/loading-placeholder";
import { PRONTO_DRAW_DURATION_MS, PRONTO_EXIT_DURATION_MS, PRONTO_REDUCED_EXIT_DURATION_MS } from "@/src/shared/pronto-motion";
import { ProntoLoader } from "./pronto-loader";
import s from "./pronto-startup.module.css";

const subscribeHydration = () => () => {};
const SPLASH_HANDOFF_KEY = "pronto:splash-started";

/** One launch animation, independent of page and feed requests. */
export function ProntoStartup({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const [visible, setVisible] = useState(true);
  const covered = enabled && visible;
  return (
    <>
      <noscript>
        <style>{`.${s.splash} { display: none; }`}</style>
      </noscript>
      <div className={s.content} inert={hydrated && covered} aria-hidden={(hydrated && covered) || undefined}>
        <Suspense fallback={<PendingPage />}>{children}</Suspense>
      </div>
      {covered && <ProntoSplash onExited={() => setVisible(false)} />}
    </>
  );
}

function PendingPage() {
  const { light } = useTheme({ syncDocument: false });
  return (
    <main className={s.pending} data-theme={light ? "light" : "dark"}>
      <div className={s.pendingFeed}>
        <LoadingPlaceholder label="Loading page…" />
      </div>
    </main>
  );
}

export function ProntoSplash({ onExited }: { onExited?: () => void }) {
  const { light } = useTheme({ syncDocument: false });
  const mark = useRef<HTMLDivElement>(null);
  const [exiting, setExiting] = useState(false);
  const completed = useRef(onExited);
  useLayoutEffect(() => {
    completed.current = onExited;
  }, [onExited]);
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // CSS may already have drawn during server streaming, before hydration.
    const animations = mark.current?.querySelector("svg")?.getAnimations({ subtree: true }) ?? [];
    const elapsed = Math.max(0, ...animations.map((animation) => Number(animation.currentTime ?? 0)));
    try {
      sessionStorage.setItem(SPLASH_HANDOFF_KEY, String(Math.round(Date.now() - elapsed)));
    } catch {}
    const remaining = reduced ? 0 : Math.max(0, PRONTO_DRAW_DURATION_MS - elapsed);
    let finished: ReturnType<typeof setTimeout>;
    const start = setTimeout(() => {
      setExiting(true);
      finished = setTimeout(
        () => {
          try {
            sessionStorage.removeItem(SPLASH_HANDOFF_KEY);
          } catch {}
          completed.current?.();
        },
        reduced ? PRONTO_REDUCED_EXIT_DURATION_MS : PRONTO_EXIT_DURATION_MS,
      );
    }, remaining);
    return () => {
      clearTimeout(start);
      clearTimeout(finished);
    };
  }, []);

  return (
    <div
      className={s.splash}
      data-theme={light ? "light" : "dark"}
      data-exiting={exiting || undefined}
      role="status"
      aria-label="Loading Pronto"
    >
      <div ref={mark} className={s.mark}>
        <ProntoLoader />
      </div>
    </div>
  );
}
