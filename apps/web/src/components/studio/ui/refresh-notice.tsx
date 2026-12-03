"use client";
import s from "../studio-app.module.css";

/**
 * Says the last refresh got no answer while what was already loaded stays on
 * screen. It goes away when a later read succeeds. iOS: RefreshNotice.
 */
export function RefreshNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <p role="status" className={s.loadMoreStatus}>
      {message}{" "}
      <button type="button" className={s.button} onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
