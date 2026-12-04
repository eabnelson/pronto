"use client";
import type { CloudActor, CloudImageCandidate } from "@zo-feed/contracts";
import { AppearancePicker } from "./appearance-picker";
import s from "../studio-app.module.css";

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
    </>
  );
}
