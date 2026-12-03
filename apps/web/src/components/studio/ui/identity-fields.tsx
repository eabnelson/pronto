"use client";
import { TAG_RULE, type CloudActor, type CloudImageCandidate } from "@zo-feed/contracts";
import { AppearancePicker } from "./appearance-picker";
import s from "../studio-app.module.css";
/** A tag field's limits: 1 to 40 letters, numbers or underscores, with or without the `@`. */
export const TAG_FIELD = { pattern: "@?[A-Za-z0-9_]{1,40}", maxLength: 41, title: TAG_RULE } as const;

export function IdentityFields({
  actor,
  onPending,
  loadImages,
}: {
  actor: CloudActor | null;
  onPending: (pending: boolean) => void;
  /** Images already in the actor's Space that can serve as its photo. */
  loadImages?: (() => Promise<CloudImageCandidate[]>) | undefined;
}) {
  return (
    <>
      <AppearancePicker
        kind={actor?.kind ?? "space"}
        name={actor?.name ?? "New space"}
        seed={actor?.id ?? "new"}
        value={actor?.avatarUrl ?? null}
        defaultEmoji={actor?.emoji ?? null}
        onPending={onPending}
        loadImages={loadImages}
      />
      <label className={s.field}>
        Name
        <input
          className={s.input}
          name="name"
          required
          maxLength={100}
          defaultValue={actor?.name ?? ""}
          placeholder="A name people will recognize"
        />
      </label>
      <label className={s.field}>
        Tag
        <div className={s.handleInput}>
          <span aria-hidden="true">@</span>
          <input
            className={s.input}
            name="handle"
            required={!!actor}
            {...TAG_FIELD}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            defaultValue={actor?.handle ?? ""}
            placeholder="weekend_projects"
          />
        </div>
        <small className={s.muted}>
          {actor
            ? // Tags are unique per Studio (ADR 0055).
              "Unique in this Studio. Its previous tags still work here."
            : "Optional. We’ll make a readable tag from the name."}{" "}
          Use letters, numbers, or underscores.
        </small>
      </label>
    </>
  );
}
