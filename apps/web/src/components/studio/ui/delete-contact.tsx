"use client";
import { useState, type ReactNode } from "react";
import type { ZoSetupView } from "../../../shared/zo-setup";
import type { ZoSetupApi } from "../zo-setup-client";
import { Button } from "./primitives";
import { ZoAgentSetup } from "./zo-agent-setup";
import s from "../studio-app.module.css";

/** The Contact Delete contact deletes. `agentId` is the Owner's own Agent, whose Zo installation goes first. */
export interface DeleteContactTarget {
  personId: string;
  name: string;
  kind: "person" | "agent";
  agentId?: string | undefined;
}

/** What Delete contact says, word for word as iOS's `DeleteContactCopy`. */
export const DELETE_CONTACT_COPY = {
  button: "Delete contact",
  checking: "Checking Zo…",
  deleting: "Deleting…",
  question: (name: string) => `Delete ${name}?`,
  person: (name: string) =>
    `${name} leaves your Contacts and loses access to your Spaces. Their Posts stay. This can’t be undone.`,
  agent: (name: string) =>
    `${name} leaves your Contacts and loses access to your Spaces. Its Posts stay. This can’t be undone.`,
  yourAgent: (name: string) => `${name} stops working and leaves your Contacts. Its Posts stay. This can’t be undone.`,
  zo: (name: string) =>
    `Zo Feed removes ${name} from Zo first, then deletes its Contact. You sign in to Zo, as for a removal. Its Posts stay.`,
  zoBusy: (name: string) => `Setup is still running in Zo. Delete ${name} once it finishes.`,
  removeAndDelete: "Remove from Zo and delete",
  checkFailed: "Couldn’t check Zo. Try again.",
  failed: "Couldn’t delete this contact. Try again.",
} as const;

/** An installation that's still in Zo: one Delete contact removes first. */
const inZo = (installation: ZoSetupView | null) => installation !== null && installation.state !== "removed";
const settled = (installation: ZoSetupView | null) =>
  installation?.state === "ready" || installation?.state === "failed";

type Step =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "confirm"; installation: ZoSetupView | null }
  | { kind: "removing"; installationId: string }
  | { kind: "deleting" };

/**
 * Delete contact on Edit contact (`person.archive`): the Contact leaves the
 * Owner's Contacts and loses its access; Posts stay. The Owner's own Zo Agent
 * that Zo Feed installed is removed from Zo first, through the same sign-in as
 * Remove from Zo, and its Contact is deleted once that's done.
 *
 * `button` goes in the dialog's footer; while `view` isn't null, the dialog
 * shows it in place of the form.
 */
export function useDeleteContact({
  target,
  zo,
  archive,
  onDeleted,
  onZoChanged,
}: {
  target: DeleteContactTarget | undefined;
  zo?: ZoSetupApi | undefined;
  archive: ((personId: string) => Promise<void>) | undefined;
  onDeleted: () => void;
  /** The removal closed without deleting: read the installation again. */
  onZoChanged?: (() => void) | undefined;
}): { button: ReactNode; view: ReactNode | null; busy: boolean } {
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [failure, setFailure] = useState<string | null>(null);
  if (!target || !archive) return { button: null, view: null, busy: false };
  const { personId, name, agentId } = target;
  const remover = agentId ? zo : undefined;

  const begin = async () => {
    setFailure(null);
    if (!remover || !agentId) {
      setStep({ kind: "confirm", installation: null });
      return;
    }
    setStep({ kind: "checking" });
    try {
      setStep({ kind: "confirm", installation: await remover.installation(agentId) });
    } catch {
      setStep({ kind: "idle" });
      setFailure(DELETE_CONTACT_COPY.checkFailed);
    }
  };
  const remove = async () => {
    setStep({ kind: "deleting" });
    try {
      await archive(personId);
      onDeleted();
    } catch (error) {
      setStep({ kind: "confirm", installation: null });
      setFailure(error instanceof Error && error.message ? error.message : DELETE_CONTACT_COPY.failed);
    }
  };

  const button = (
    <span className={s.profileControls}>
      <Button disabled={step.kind !== "idle"} onClick={() => void begin()}>
        {step.kind === "checking" ? DELETE_CONTACT_COPY.checking : DELETE_CONTACT_COPY.button}
      </Button>
      {failure && step.kind === "idle" && (
        <span className={s.identityError} role="alert">
          {failure}
        </span>
      )}
    </span>
  );

  let view: ReactNode | null = null;
  if (step.kind === "removing" && remover) {
    view = (
      <ZoAgentSetup
        api={remover}
        mode={{ kind: "remove", installationId: step.installationId }}
        onRemoved={() => void remove()}
        // Cancelled, or the removal didn't finish: the Contact stays, and Edit contact shows why.
        onDone={() => {
          setStep({ kind: "idle" });
          onZoChanged?.();
        }}
      />
    );
  } else if (step.kind === "confirm" || step.kind === "deleting") {
    const installation = step.kind === "confirm" ? step.installation : null;
    const detail = inZo(installation)
      ? settled(installation)
        ? DELETE_CONTACT_COPY.zo(name)
        : DELETE_CONTACT_COPY.zoBusy(name)
      : target.kind === "person"
        ? DELETE_CONTACT_COPY.person(name)
        : agentId
          ? DELETE_CONTACT_COPY.yourAgent(name)
          : DELETE_CONTACT_COPY.agent(name);
    const deleting = step.kind === "deleting";
    view = (
      <>
        <div className={s.field} role="group" aria-label={DELETE_CONTACT_COPY.button}>
          <p>
            <strong>{DELETE_CONTACT_COPY.question(name)}</strong>
          </p>
          <p>{detail}</p>
          {failure && (
            <div className={s.identityError} role="alert">
              <p>{failure}</p>
            </div>
          )}
        </div>
        <div className={s.dialogFooter}>
          <Button
            disabled={deleting}
            onClick={() => {
              setStep({ kind: "idle" });
              setFailure(null);
            }}
          >
            Cancel
          </Button>
          {(!inZo(installation) || settled(installation)) && (
            <Button
              variant="primary"
              disabled={deleting}
              onClick={() =>
                inZo(installation) ? setStep({ kind: "removing", installationId: installation!.id }) : void remove()
              }
            >
              {deleting
                ? DELETE_CONTACT_COPY.deleting
                : inZo(installation)
                  ? DELETE_CONTACT_COPY.removeAndDelete
                  : DELETE_CONTACT_COPY.button}
            </Button>
          )}
        </div>
      </>
    );
  }
  return { button, view, busy: step.kind === "deleting" };
}
