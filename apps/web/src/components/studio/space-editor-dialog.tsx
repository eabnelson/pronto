"use client";
import type { CloudActor, CloudImageCandidate } from "@zo-feed/contracts";
import { SPACE_LINK_LIMIT, spaceCategories } from "@zo-feed/contracts";
import { Dialog } from "./ui/dialog";
import { IdentityFields } from "./ui/identity-fields";
import { SelectMenu } from "./ui/select-menu";
import { useDeleteSpace } from "./ui/delete-space";
import type { StudioActions } from "./use-studio-actions";
import s from "./studio-app.module.css";

/**
 * Creating a Space, or editing one's name, handle, photo, description,
 * and visibility. Every Space but Home can be archived here, and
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
                  categories: String(form.get("categories") ?? "")
                    .split(",")
                    .map((name) => name.trim())
                    .filter(Boolean),
                  visibility: form.get("visibility"),
                  ...(space !== "new" ? { archived: form.get("archived") === "on" } : {}),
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
            <label className={s.field}>
              Categories
              <input
                name="categories"
                placeholder="Travel, Wedding"
                maxLength={970}
                defaultValue={space === "new" ? "" : spaceCategories(space).join(", ")}
              />
              <small className={s.muted}>Separate names with commas. New names become categories.</small>
            </label>
            <div className={s.field}>
              <span>Who can see this space?</span>
              <SelectMenu
                label="Who can see this space?"
                name="visibility"
                defaultValue={space === "new" ? "private" : space.visibility}
                options={[
                  {
                    value: "private",
                    label: "Private",
                    description: "Only people given View or Edit access",
                  },
                  {
                    value: "public",
                    label: "Public",
                    description: "Anyone with the link",
                  },
                ]}
              />
            </div>
            <div className={s.dialogFooter}>
              <span className={s.muted}>Artifacts inherit this privacy. Apps have their own Public setting.</span>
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
