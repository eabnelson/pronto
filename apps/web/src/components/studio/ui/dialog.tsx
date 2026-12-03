"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "../icons";
import s from "../studio-app.module.css";
const dialogs: HTMLElement[] = [];
const backgroundInert = new Map<HTMLElement, boolean>();
let bodyOverflow = "";

// Opening order governs both the visual layer and which dialog can receive input.
function syncDialogStack() {
  backgroundInert.forEach((inert, element) => {
    element.inert = inert;
  });
  const top = dialogs.at(-1);
  dialogs.forEach((dialog, index) => {
    const overlay = dialog.parentElement!;
    overlay.style.zIndex = String(50 + index);
    for (const sibling of Array.from(overlay.parentElement?.children ?? [])) {
      if (!(sibling instanceof HTMLElement)) continue;
      if (!backgroundInert.has(sibling)) backgroundInert.set(sibling, sibling.inert ?? false);
      sibling.inert = !sibling.contains(top!);
    }
  });
  if (!top) {
    backgroundInert.clear();
    document.body.style.overflow = bodyOverflow;
  }
}
export function Dialog({
  title,
  onClose,
  children,
  headerAction,
  composer = false,
  closable = true,
  closeDisabled = false,
  className = "",
}: {
  /** Extra class for the dialog, such as the artifact viewer's phone layout. */
  className?: string | undefined;
  title: string;
  onClose: () => void;
  children: ReactNode;
  headerAction?: ReactNode;
  composer?: boolean;
  /** False for a step that must be finished, such as naming a new account: no close button. */
  closable?: boolean;
  /** True while it can't close yet, such as a post on its way: Close is disabled and Escape waits. */
  closeDisabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const held = useRef(closeDisabled);
  useEffect(() => {
    close.current = onClose;
    held.current = closeDisabled;
  }, [onClose, closeDisabled]);
  useLayoutEffect(() => {
    const element = ref.current!;
    if (!dialogs.length) bodyOverflow = document.body.style.overflow;
    dialogs.push(element);
    const previous = document.activeElement as HTMLElement | null;
    const previousWasKeyboardFocused = previous?.matches(":focus-visible") ?? false;
    syncDialogStack();
    const focusable = () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),textarea,select,[tabindex="0"]',
        ) ?? [],
      );
    const autofocus = ref.current?.querySelector<HTMLElement>("[data-autofocus], [autofocus]");
    (autofocus ?? focusable()[0])?.focus();
    const key = (e: KeyboardEvent) => {
      if (
        dialogs.at(-1) !== element ||
        (e.target instanceof Element && e.target.closest('[role="menu"]')) ||
        // An open autocomplete list (such as @ tagging) handles its own Escape and Tab.
        (e.target instanceof Element &&
          e.target.matches('[data-autocomplete-open="true"], [aria-autocomplete][aria-expanded="true"]') &&
          (e.key === "Escape" || e.key === "Tab"))
      )
        return;
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        if (!held.current) close.current();
      }
      if (e.key === "Tab") {
        const items = focusable();
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && index <= 0) {
          e.preventDefault();
          items.at(-1)?.focus();
        } else if (!e.shiftKey && index === items.length - 1) {
          e.preventDefault();
          items[0]?.focus();
        }
      }
    };
    document.addEventListener("keydown", key, true);
    document.body.style.overflow = "hidden";
    return () => {
      const wasTop = dialogs.at(-1) === element;
      dialogs.splice(dialogs.indexOf(element), 1);
      syncDialogStack();
      document.removeEventListener("keydown", key, true);
      if (wasTop && previous?.isConnected && !previous.closest("[inert]")) {
        // Restoring a pointer-opened dialog must not turn its trigger into a
        // keyboard-focused control after the composer used Command+Enter.
        const options = { preventScroll: true, focusVisible: previousWasKeyboardFocused };
        previous.focus(options);
      }
    };
  }, []);
  return (
    <div
      className={s.overlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && dialogs.at(-1) === ref.current && !closeDisabled) onClose();
      }}
    >
      <div
        ref={ref}
        className={`${s.dialog} ${composer ? s.composerDialog : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className={s.dialogHeader}>
          {closable ? (
            <button
              className={composer ? s.cancelButton : s.iconButton}
              aria-label={composer ? "Cancel" : "Close dialog"}
              disabled={closeDisabled}
              onClick={onClose}
            >
              {composer ? "Cancel" : <Icon name="close" />}
            </button>
          ) : (
            <span />
          )}
          <strong>{title}</strong>
          <span className={s.dialogHeaderAction}>{headerAction}</span>
        </header>
        {children}
      </div>
    </div>
  );
}
