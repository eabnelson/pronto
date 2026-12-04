"use client";
import { useEffect, useState } from "react";
import type { CloudTopic, CloudWorkspaceTag } from "@zo-feed/contracts";
import { Dialog } from "./ui/dialog";
import type { StudioActions } from "./use-studio-actions";
import s from "./studio-app.module.css";

/**
 * Creating a Topic or changing one. A Topic is a name and a set of the
 * workspace's tags: its feed shows every Post you can see that carries any of
 * them, in its text or on something it points at. The tags are Zo's own, so
 * they are chosen from the workspace's list and a new one is made in Zo.
 * Topics belong to the whole workspace: anyone can add, change or delete one.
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
  /** The chosen tags, by Zo's id for each. */
  const [chosen, setChosen] = useState<string[]>(topic === "new" ? [] : topic.tagIds);
  const [find, setFind] = useState("");
  // Null while they load; "failed" when Zo did not list them.
  const [listed, setListed] = useState<CloudWorkspaceTag[] | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    actions("studio.tag.list", {}).then(
      (result) => current && setListed((result.data as { tags?: CloudWorkspaceTag[] } | undefined)?.tags ?? []),
      () => current && setListed("failed"),
    );
    return () => {
      current = false;
    };
  }, [actions, attempt]);
  const known = Array.isArray(listed) ? listed : [];
  // A tag the Topic holds that Zo no longer lists stays on show under the name it was saved with, so it can be let go.
  const held =
    topic === "new"
      ? []
      : topic.tagIds
          .map((id, index) => ({ id, name: topic.tags[index] ?? id, token: "", posts: 0 }))
          .filter((tag) => !known.some((one) => one.id === tag.id));
  const typed = find.trim().replace(/^#/u, "").toLowerCase();
  const choices = [...held, ...known].filter(
    (tag) => chosen.includes(tag.id) || !typed || tag.name.toLowerCase().includes(typed) || tag.token.includes(typed),
  );
  // What is chosen comes first, so it is seen without scrolling.
  choices.sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)));
  const toggle = (id: string) =>
    setChosen((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]));
  return (
    <Dialog title={topic === "new" ? "New Topic" : "Edit Topic"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = String(form.get("name") ?? "").trim();
          run(async () => {
            await actions("studio.topic.save", {
              ...(topic === "new" ? {} : { topicId: topic.id }),
              name,
              tags: chosen,
            });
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
        <div className={s.field} role="group" aria-label="Tags">
          <span>Tags</span>
          {listed === null ? (
            <small className={s.muted}>Loading the workspace’s tags…</small>
          ) : listed === "failed" && !held.length ? (
            <small role="status">
              Couldn’t load the workspace’s tags.{" "}
              <button
                type="button"
                onClick={() => {
                  setListed(null);
                  setAttempt((value) => value + 1);
                }}
              >
                Try again
              </button>
            </small>
          ) : known.length + held.length === 0 ? (
            <small className={s.muted}>
              This workspace has no tags yet. A tag is made in Zo, by tagging a file, a Website or anything else with
              it.
            </small>
          ) : (
            <>
              {known.length + held.length > 12 && (
                <input
                  type="search"
                  aria-label="Find a tag"
                  placeholder="Find a tag"
                  maxLength={64}
                  value={find}
                  onChange={(event) => setFind(event.target.value)}
                />
              )}
              <div className={s.tagChoices}>
                {choices.map(({ id, name, posts }) => (
                  <button
                    key={id}
                    type="button"
                    className={s.tagChoice}
                    aria-pressed={chosen.includes(id)}
                    aria-label={`${name}, ${posts === 1 ? "1 Post" : `${posts} Posts`}`}
                    onClick={() => toggle(id)}
                  >
                    {name}
                    <small className={s.muted}>{posts}</small>
                  </button>
                ))}
              </div>
              {!choices.length && <small className={s.muted}>No tag matches.</small>}
            </>
          )}
          <small className={s.muted}>
            A Post shows in this Topic when it carries any of these tags, in a Space you can see. These are the
            workspace’s tags in Zo.
          </small>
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
          <button className={`${s.button} ${s.primary}`} disabled={busy || !chosen.length}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}
