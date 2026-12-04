"use client";
import type { CloudTopic } from "@zo-feed/contracts";
import { Dialog } from "./ui/dialog";
import type { StudioActions } from "./use-studio-actions";
import s from "./studio-app.module.css";

/** The tags typed into the field: split on spaces and commas, without the `#`, lower case, each once. */
export function topicTagsFromText(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/u)
        .map((tag) => tag.replace(/^#+/u, "").toLowerCase())
        .filter(Boolean),
    ),
  ];
}

/**
 * Creating a Topic or changing one. A Topic is a name and the tags it gathers:
 * its feed shows every Post carrying any of them. Topics belong to the whole
 * workspace, so anyone can add, change or delete one.
 */
export function TopicEditorDialog({
  topic,
  busy,
  actions,
  run,
  refresh,
  onClose,
  onSaved,
  onDeleted,
}: {
  topic: CloudTopic | "new";
  busy: boolean;
  actions: StudioActions;
  run: (work: () => Promise<void>) => void;
  refresh: () => Promise<void>;
  onClose: () => void;
  /** Opens the saved Topic's feed, by its name. */
  onSaved: (name: string) => void;
  onDeleted: () => void;
}) {
  return (
    <Dialog title={topic === "new" ? "New Topic" : "Edit Topic"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = String(form.get("name") ?? "").trim();
          const tags = topicTagsFromText(String(form.get("tags") ?? ""));
          run(async () => {
            await actions("studio.topic.save", { ...(topic === "new" ? {} : { topicId: topic.id }), name, tags });
            onClose();
            await refresh();
            onSaved(name);
          });
        }}
      >
        <label className={s.field}>
          Name
          <input name="name" required maxLength={40} defaultValue={topic === "new" ? "" : topic.name} autoFocus />
        </label>
        <label className={s.field}>
          Tags
          <input
            name="tags"
            required
            maxLength={400}
            placeholder="#launch #design"
            defaultValue={topic === "new" ? "" : topic.tags.map((tag) => `#${tag}`).join(" ")}
          />
          <small className={s.muted}>A Post shows in this Topic when it carries any of these tags.</small>
        </label>
        <div className={s.dialogFooter}>
          {topic === "new" ? (
            <span className={s.muted}>Everyone in the workspace sees this Topic.</span>
          ) : (
            <button
              type="button"
              className={s.button}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await actions("studio.topic.delete", { topicId: topic.id });
                  onClose();
                  await refresh();
                  onDeleted();
                })
              }
            >
              Delete Topic
            </button>
          )}
          <button className={`${s.button} ${s.primary}`} disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}
