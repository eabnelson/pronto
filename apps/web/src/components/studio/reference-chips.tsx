"use client";
import type { CloudResolvedReference } from "@zo-feed/contracts";
import { ReferenceBadge } from "./ui/add-picker";
import s from "./studio-app.module.css";

/** Context chosen for a post or message; a chip opens it, or removes it while composing. */
export function ReferenceChips({
  refs,
  onRemove,
  onOpen,
}: {
  refs: CloudResolvedReference[];
  onRemove?: ((id: string) => void) | undefined;
  onOpen: (reference: CloudResolvedReference) => void;
}) {
  return (
    <div className={s.references}>
      {refs.map((r) => (
        <button
          key={r.kind + r.id}
          type="button"
          className={s.chip}
          onClick={() => (onRemove ? onRemove(r.id) : onOpen(r))}
        >
          <ReferenceBadge reference={r} size={20} /> {r.label}
          {onRemove ? " ×" : ""}
        </button>
      ))}
    </div>
  );
}
