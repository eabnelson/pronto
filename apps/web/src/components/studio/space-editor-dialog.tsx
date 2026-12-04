"use client";
import { useState } from "react";
import type { CloudActor, CloudImageCandidate } from "@zo-feed/contracts";
import { SPACE_LINK_LIMIT } from "@zo-feed/contracts";
import { Dialog } from "./ui/dialog";
import { IdentityFields } from "./ui/identity-fields";
import { useDeleteSpace } from "./ui/delete-space";
import type { StudioActions } from "./use-studio-actions";
import s from "./studio-app.module.css";

/**
 * Creating a Space, or editing one's name, handle, photo and description.
 * A Space is open to everyone in the workspace, or kept to the people it is shared with (its two Zo
 * groups; they are chosen with Share on the Space's page). Every Space but Home can be archived here, and
 * its Owner can delete one of their own (not a channel's setup Space).
 */
export function SpaceEditorDialog({
  space,
  homeId,
  isOwner,
  busy,
  avatarPending,
  onPending,
  loadImages,
  actions,
  run,
  refresh,
  onClose,
  onSaved,
  onDeleted,
}: {
  space: CloudActor | "new";
  homeId: string;
  isOwner: boolean;
  busy: boolean;
  avatarPending: boolean;
  onPending: (pending: boolean) => void;
  loadImages: (() => Promise<CloudImageCandidate[]>) | undefined;
  actions: StudioActions;
  run: (work: () => Promise<void>) => void;
  refresh: () => Promise<void>;
  onClose: () => void;
  /** Opens the saved Space. */
  onSaved: (actorId: string) => void;
  /** After Delete Space: the editor closes and the Space's page goes. */
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(space === "new" ? true : space.open !== false);
  const closable = space === "new" || space.id !== homeId;
  const deletable = isOwner && space !== "new" && space.id !== homeId && !space.shared && !space.infrastructure;
  const deletion = useDeleteSpace({
    name: space === "new" ? "" : space.name,
    remove: deletable
      ? async () => {
          await actions("studio.space.delete", { actorId: space.id });
        }
      : undefined,
    onDeleted,
  });
  return (
    <Dialog
      title={deletion.view ? "Delete Space" : space === "new" ? "Create space" : "Edit space"}
      onClose={() => {
        if (!deletion.busy) onClose();
      }}
    >
      {deletion.view ?? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              run(async () => {
                const result = await actions(space === "new" ? "studio.space.create" : "studio.space.update", {
                  ...(space !== "new" ? { actorId: space.id } : {}),
                  name: form.get("name"),
                  ...(String(form.get("handle") ?? "").trim() ? { handle: form.get("handle") } : {}),
                  ...(form.has("avatarUrl") ? { avatarUrl: form.get("avatarUrl") || null } : {}),
                  description: form.get("description"),
                  links: spaceLinksFromText(String(form.get("links") ?? "")),
                  ...(space !== "new" ? { archived: form.get("archived") === "on" } : {}),
                  ...(closable ? { open } : {}),
                });
                onClose();
                await refresh();
                onSaved((result.data as { id: string }).id);
              });
            }}
          >
            <IdentityFields actor={space === "new" ? null : space} onPending={onPending} loadImages={loadImages} />
            <label className={s.field}>
              Description
              <textarea
                className={s.textarea}
                name="description"
                maxLength={1000}
                defaultValue={space === "new" ? "" : space.bio}
              />
            </label>
            <label className={s.field}>
              Links
              <textarea
                className={s.textarea}
                name="links"
                rows={3}
                placeholder="https://example.com"
                defaultValue={space === "new" ? "" : (space.links ?? []).join("\n")}
              />
              <small className={s.muted}>
                One per line, up to {SPACE_LINK_LIMIT}. They show as previews on the profile.
              </small>
            </label>
            {closable && (
              <label className={s.field}>
                <span>
                  <input type="checkbox" checked={open} onChange={(event) => setOpen(event.target.checked)} /> Open to
                  everyone in the workspace
                </span>
                <span className={s.muted}>
                  {open
                    ? "Everyone in the workspace can see this Space and post in it."
                    : "Only you, workspace owners and the people you share it with can see it. Choose them with Share on the Space’s page."}
                </span>
              </label>
            )}
            {space !== "new" && space.id !== homeId && (
              <label className={s.field}>
                <span>
                  <input type="checkbox" name="archived" defaultChecked={space.archived} /> Archive space
                </span>
                <span className={s.muted}>
                  Hide from the active directory. History, links and access stay available.
                </span>
              </label>
            )}
            {deletion.button && <div className={s.field}>{deletion.button}</div>}
            <div className={s.dialogFooter}>
              <span className={s.muted} />
              <button className={`${s.button} ${s.primary}`} disabled={busy || avatarPending}>
                Save
              </button>
            </div>
          </form>
        </>
      )}
    </Dialog>
  );
}

/** The links typed one per line, in order; a bare address gets https://. */
export function spaceLinksFromText(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/\s+/u)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => (/^https?:\/\//iu.test(line) ? line : `https://${line}`)),
    ),
  ].slice(0, SPACE_LINK_LIMIT);
}
