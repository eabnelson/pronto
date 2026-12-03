"use client";
import { useState } from "react";
import type { CloudActor, CloudImageCandidate } from "@zo-feed/contracts";
import { AgentAccount, type AgentContactActions } from "./ui/agent-contact-fields";
import { Dialog } from "./ui/dialog";
import { useZoInstallationSection } from "./ui/zo-agent-setup";
import { useDeleteContact } from "./ui/delete-contact";
import { IdentityFields } from "./ui/identity-fields";
import type { StudioActions } from "./use-studio-actions";
import s from "./studio-app.module.css";

/** Editing a profile's name, handle, photo and bio; for the Owner's Agent, also its Agent controls. */
export function ProfileEditorDialog({
  actor,
  busy,
  avatarPending,
  onPending,
  loadImages,
  actions,
  run,
  refresh,
  onClose,
  agent,
}: {
  actor: CloudActor;
  busy: boolean;
  avatarPending: boolean;
  onPending: (pending: boolean) => void;
  loadImages: () => Promise<CloudImageCandidate[]>;
  actions: StudioActions;
  run: (work: () => Promise<void>) => void;
  refresh: () => Promise<void>;
  onClose: () => void;
  /** The Owner's own Agent: its status, Update now, Refresh access and Remove access (ADR 0053, 31 October 2026), or a Zo Agent's Repair and Remove. */
  agent?:
    | {
        actions: AgentContactActions;
        onChanged: () => void;
        onToast: (title: string, tone?: "error") => void;
        /** After Delete contact: the Agent and its page are gone. */
        onDeleted?: (() => void) | undefined;
      }
    | undefined;
}) {
  const controls = agent?.actions;
  // A Zo Agent's Repair and Remove, as on Contacts' Edit contact.
  const [zoReads, setZoReads] = useState(0);
  const zoInstallation = useZoInstallationSection({
    api: controls?.zo,
    agentId: controls ? actor.id : undefined,
    runtime: actor.agentRuntime,
    onChanged: agent?.onChanged,
    reads: zoReads,
  });
  // Delete contact, as on Contacts' Edit contact: its Contact is the one you have for it.
  const contactId = actor.viewerContactId ?? actor.contactId;
  const deletion = useDeleteContact({
    target:
      agent?.onDeleted && contactId
        ? { personId: contactId, name: actor.name, kind: "agent", agentId: actor.id }
        : undefined,
    zo: controls?.zo,
    archive: async (personId) => {
      await actions("person.archive", { payload: { personId } });
    },
    onDeleted: () => agent?.onDeleted?.(),
    onZoChanged: () => {
      setZoReads((n) => n + 1);
      agent?.onChanged();
    },
  });
  return (
    <Dialog
      title={deletion.view ? "Delete contact" : actor.kind === "agent" ? "Edit contact" : "Edit profile"}
      onClose={() => {
        if (!deletion.busy) onClose();
      }}
    >
      {deletion.view ?? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            run(async () => {
              await actions("studio.profile.update", {
                actorId: actor.id,
                name: form.get("name") ?? actor.name,
                handle: form.get("handle"),
                ...(form.has("avatarUrl") ? { avatarUrl: form.get("avatarUrl") || null } : {}),
                bio: form.get("bio"),
              });
              onClose();
              await refresh();
            });
          }}
        >
          <IdentityFields actor={actor} onPending={onPending} loadImages={loadImages} />
          <label className={s.field}>
            Bio
            <textarea className={s.textarea} name="bio" defaultValue={actor.bio} />
          </label>
          {controls?.setup && (
            <AgentAccount
              key={actor.credential ? "set-up" : "not-set-up"}
              name={actor.name}
              runtime={actor.agentRuntime}
              credential={actor.credential}
              lastConnectedAt={actor.lastConnectedAt}
              connectedNow={actor.connectedNow}
              setupLink={actor.setupLink}
              setup={() => controls.setup!(actor.id)}
              cancel={controls.cancel && (() => controls.cancel!(actor.id))}
              update={controls.update && (() => controls.update!(actor.id))}
              revoke={controls.revoke && (() => controls.revoke!(actor.id))}
              setupInstead={zoInstallation}
              onChanged={agent!.onChanged}
              onToast={agent!.onToast}
            />
          )}
          <div className={s.dialogFooter}>
            {deletion.button ?? <span />}
            <button className={`${s.button} ${s.primary}`} disabled={busy || avatarPending}>
              Save
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
