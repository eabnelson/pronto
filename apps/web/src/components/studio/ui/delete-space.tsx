"use client";
import { useState, type ReactNode } from "react";
import { Button } from "./primitives";
import s from "../studio-app.module.css";

/**
 * What Delete Space says, word for word as iOS's `DeleteSpaceCopy`. Spaces
 * are standalone (ADR 0038), so none has Spaces inside it to move up a level
 * and the confirmation never needs to say so.
 */
export const DELETE_SPACE_COPY = {
  button: "Delete Space",
  cancel: "Cancel",
  deleting: "Deleting…",
  question: (name: string) => `Delete ${name}?`,
  detail: "This deletes its Posts, Apps and files for everyone who can see it, and can’t be undone.",
  failed: "Couldn’t delete this Space. Try again.",
} as const;

/** The Delete Space flow, the same states as iOS's `DeleteSpaceSection` (ADR 0060). */
type Step = { kind: "idle" } | { kind: "confirm"; failure: string | null } | { kind: "deleting" };

/**
 * Delete Space on the Space editor (`cloud.space.delete`, the Owner's alone):
 * after asking, the Space and everything in it go for everyone.
 *
 * `button` goes beside Archive; while `view` isn't null, the dialog shows it
 * in place of the form.
 */
export function useDeleteSpace({
  name,
  remove,
  onDeleted,
}: {
  name: string;
  /** Undefined when this Space can't be deleted here. */
  remove: (() => Promise<void>) | undefined;
  onDeleted: () => void;
}): { button: ReactNode; view: ReactNode | null; busy: boolean } {
  const [step, setStep] = useState<Step>({ kind: "idle" });
  if (!remove) return { button: null, view: null, busy: false };

  const confirm = async () => {
    setStep({ kind: "deleting" });
    try {
      await remove();
      onDeleted();
    } catch (error) {
      setStep({
        kind: "confirm",
        failure: error instanceof Error && error.message ? error.message : DELETE_SPACE_COPY.failed,
      });
    }
  };

  const button = (
    <Button disabled={step.kind !== "idle"} onClick={() => setStep({ kind: "confirm", failure: null })}>
      {DELETE_SPACE_COPY.button}
    </Button>
  );
  const view =
    step.kind === "idle" ? null : (
      <>
        <div className={s.field} role="group" aria-label={DELETE_SPACE_COPY.button}>
          <p>
            <strong>{DELETE_SPACE_COPY.question(name)}</strong>
          </p>
          <p>{DELETE_SPACE_COPY.detail}</p>
          {step.kind === "confirm" && step.failure && (
            <div className={s.identityError} role="alert">
              <p>{step.failure}</p>
            </div>
          )}
        </div>
        <div className={s.dialogFooter}>
          <Button disabled={step.kind === "deleting"} onClick={() => setStep({ kind: "idle" })}>
            {DELETE_SPACE_COPY.cancel}
          </Button>
          <Button variant="primary" disabled={step.kind === "deleting"} onClick={() => void confirm()}>
            {step.kind === "deleting" ? DELETE_SPACE_COPY.deleting : DELETE_SPACE_COPY.button}
          </Button>
        </div>
      </>
    );
  return { button, view, busy: step.kind === "deleting" };
}
