import type { SelectHTMLAttributes } from "react";
import { Icon } from "../icons";
import s from "../studio-app.module.css";

/**
 * The app's one dropdown (pronto-hub ticket 18): a real `<select>`, so its
 * label, keyboard and the phone's own picker all work as they do anywhere,
 * drawn as the app draws a field, with the shared chevron in place of the
 * browser's arrow. It is as wide as its container and as tall and as round as
 * the text inputs beside it. `compact` is the small size a settings row uses.
 *
 * A surface whose inputs look different (the Widget editor) sets the
 * `--select-*` properties once; nothing else styles a `<select>`.
 */
export function Select({
  compact = false,
  className = "",
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  /** The small size, for a control on a settings row. */
  compact?: boolean;
}) {
  return (
    <span className={`${s.selectField} ${compact ? s.selectFieldCompact : ""} ${className}`.trim()}>
      <select {...props}>{children}</select>
      <Icon name="chevron" size={compact ? 14 : 16} />
    </span>
  );
}
