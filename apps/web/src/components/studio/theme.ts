import { useEffect, useSyncExternalStore } from "react";

/** The cloud's appearance choice, shared by the app and the signed-out landing. */
export type ThemePreference = "light" | "dark" | "auto";

const THEME_KEY = "studiofour-theme";
const SYSTEM_LIGHT = "(prefers-color-scheme: light)";

function subscribe(cb: () => void) {
  const system = window.matchMedia?.(SYSTEM_LIGHT);
  window.addEventListener(THEME_KEY, cb);
  window.addEventListener("storage", cb);
  system?.addEventListener("change", cb);
  return () => {
    window.removeEventListener(THEME_KEY, cb);
    window.removeEventListener("storage", cb);
    system?.removeEventListener("change", cb);
  };
}

function readPreference(): ThemePreference {
  // Follow the system when there is no saved appearance choice.
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : "auto";
  } catch {
    return "auto";
  }
}

function systemIsLight() {
  return window.matchMedia?.(SYSTEM_LIGHT).matches ?? false;
}

export function writeTheme(preference: ThemePreference) {
  try {
    localStorage.setItem(THEME_KEY, preference);
  } catch {
    // The choice still applies for this page through the theme event below.
  }
  window.dispatchEvent(new Event(THEME_KEY));
}

/** The stored choice, and whether the page should currently render light. */
export function useTheme({ syncDocument = true }: { syncDocument?: boolean } = {}) {
  const preference = useSyncExternalStore(subscribe, readPreference, (): ThemePreference => "auto");
  const light = useSyncExternalStore(
    subscribe,
    () => {
      const current = readPreference();
      return current === "auto" ? systemIsLight() : current === "light";
    },
    () => false,
  );
  // Overscroll past the page edge shows the document, so it follows the theme too.
  useEffect(() => {
    if (!syncDocument) return;
    const root = document.documentElement;
    root.dataset.cloudTheme = light ? "light" : "dark";
    return () => {
      delete root.dataset.cloudTheme;
    };
  }, [light, syncDocument]);
  return { preference, light };
}
