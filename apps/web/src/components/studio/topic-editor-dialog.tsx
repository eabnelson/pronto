"use client";
import { useEffect, useState } from "react";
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

/** A tag Posts carry, and how many of the Posts the person can see carry it. */
type UsedTag = { tag: string; posts: number };

/**
 * Creating a Topic or changing one. A Topic is a name and the tags it gathers:
 * its feed shows every Post carrying any of them. Topics belong to the whole
 * workspace, so anyone can add, change or delete one. The tags already on
 * Posts the person can see are listed to choose from; a tag nobody has used
 * yet can still be typed.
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
  const [text, setText] = useState(topic === "new" ? "" : topic.tags.map((tag) => `#${tag}`).join(" "));
  // Null while they load. A list that could not be read is left out: tags can still be typed.
  const [used, setUsed] = useState<UsedTag[] | null>(null);
  useEffect(() => {
    let current = true;
    actions("studio.topic.tags", {}).then(
      (result) => current && setUsed((result.data as { tags?: UsedTag[] } | undefined)?.tags ?? []),
      () => current && setUsed([]),
    );
    return () => {
      current = false;
    };
  }, [actions]);
  const chosen = topicTagsFromText(text);
  // Tags the Topic holds that no Post carries yet stay in the list, so every choice can be seen and undone.
  const choices = [
    ...(used ?? []),
    ...chosen.filter((tag) => !used?.some((item) => item.tag === tag)).map((tag) => ({ tag, posts: 0 })),
  ];
  const toggle = (tag: string) =>
    setText(
      (chosen.includes(tag) ? chosen.filter((item) => item !== tag) : [...chosen, tag])
        .map((item) => `#${item}`)
        .join(" "),
    );
  return (
    <Dialog title={topic === "new" ? "New Topic" : "Edit Topic"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = String(form.get("name") ?? "").trim();
          const tags = chosen;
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
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <small className={s.muted}>A Post shows in this Topic when it carries any of these tags.</small>
        </label>
        <div className={s.field} role="group" aria-label="Tags used in this workspace">
          <span>Tags used in this workspace</span>
          {used === null ? (
            <small className={s.muted}>Loading tags…</small>
          ) : choices.length ? (
            <div className={s.tagChoices}>
              {choices.map(({ tag, posts }) => (
                <button
                  key={tag}
                  type="button"
                  className={s.tagChoice}
                  aria-pressed={chosen.includes(tag)}
                  aria-label={`#${tag}, ${posts === 1 ? "1 Post" : `${posts} Posts`}`}
                  onClick={() => toggle(tag)}
                >
                  #{tag}
                  <small className={s.muted}>{posts}</small>
                </button>
              ))}
            </div>
          ) : (
            <small className={s.muted}>No Post carries a tag yet. Write #word in a Post to make one.</small>
          )}
        </div>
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
