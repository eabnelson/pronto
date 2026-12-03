"use client";
import { useRef, useState } from "react";
import { cloudAccountProfileMissing, type CloudAccountProfile, type CloudActor } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { IdentityBadge } from "./identity-badge";
import { acceptsPhoto, PHOTO_OPEN_ERROR, PHOTO_TYPE_ERROR, squarePhoto } from "./square-photo";
import s from "../studio-app.module.css";

/** What `account.profile.update` takes; left-out fields stay as they are. */
export interface AccountProfileChanges {
  name: string;
  image?: string | null;
}

/** Your tag and bio in this Studio, edited with your name and photo from your own profile. */
export interface StudioProfileDetails {
  handle: string;
  bio: string;
}

/** Where the prompt was skipped this session, so it asks again next visit. */
export const ACCOUNT_PROMPT_SKIPPED_KEY = "studiofour:account-prompt-skipped";

/**
 * The person's own name and photo, asked for on first sign-in and editable
 * from Settings and their profile. A name is required; a photo can wait, and
 * the prompt asks again until it is set. There is no username: a person's tag
 * belongs to each Studio (ADR 0055). Opened from your own profile, the same
 * dialog also edits that tag and your bio here.
 */
export function AccountProfileDialog({
  account,
  me,
  prompt,
  details,
  busy,
  onSave,
  onClose,
}: {
  account: CloudAccountProfile;
  /** Their profile here, whose badge shows the current photo. */
  me: CloudActor;
  /** Asked on arrival rather than opened from Settings. */
  prompt: boolean;
  /** Your tag and bio in this Studio, shown when editing from your profile. */
  details?: StudioProfileDetails | undefined;
  busy: boolean;
  onSave: (changes: AccountProfileChanges, details?: StudioProfileDetails) => Promise<void>;
  /** Skip or cancel; never offered while the name is missing. */
  onClose: () => void;
}) {
  const missing = cloudAccountProfileMissing(account);
  const [name, setName] = useState(account.name);
  const [handle, setHandle] = useState(details?.handle ?? "");
  const [bio, setBio] = useState(details?.bio ?? "");
  // A photo picked here, or null once removed; undefined keeps the saved one.
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const upload = useRef<HTMLInputElement>(null);
  const hasPhoto = photo === undefined ? account.hasPhoto : photo !== null;
  const shownPhoto = photo === undefined ? (account.hasPhoto ? me.avatarUrl : null) : photo;

  async function choose(file: File) {
    setError("");
    if (!acceptsPhoto(file)) {
      setError(PHOTO_TYPE_ERROR);
      return;
    }
    setPreparing(true);
    try {
      setPhoto(await squarePhoto(file));
    } catch {
      setError(PHOTO_OPEN_ERROR);
    } finally {
      setPreparing(false);
    }
  }

  return (
    <Dialog
      title={prompt ? "Set up your profile" : "Your profile"}
      closable={!missing.name}
      onClose={() => {
        if (!missing.name) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const changes = { name: name.trim(), ...(photo !== undefined ? { image: photo } : {}) };
          const edited = details && (handle.trim() !== details.handle || bio !== details.bio);
          void onSave(changes, edited ? { handle: handle.trim(), bio } : undefined);
        }}
      >
        {prompt && (
          <p className={s.muted}>
            {missing.name
              ? "Add your name so people know who posted. A photo is optional; you can add it later."
              : "Add a photo so people recognize you. You can skip this for now."}
          </p>
        )}
        <div className={s.identityAvatar}>
          <IdentityBadge value={shownPhoto} name={name || "?"} seed={me.id} size={72} round />
          <div>
            <button type="button" className={s.button} disabled={preparing} onClick={() => upload.current?.click()}>
              {preparing ? "Preparing photo…" : hasPhoto ? "Change photo" : "Add photo"}
            </button>
            {hasPhoto && (
              <button type="button" className={s.button} disabled={preparing} onClick={() => setPhoto(null)}>
                Remove photo
              </button>
            )}
            <p className={s.muted}>Shown on your posts in every Studio.</p>
          </div>
          <input
            ref={upload}
            type="file"
            hidden
            accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif"
            aria-label="Upload photo"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void choose(file);
              event.target.value = "";
            }}
          />
        </div>
        {error && (
          <p className={s.identityError} role="alert">
            {error}
          </p>
        )}
        <label className={s.field}>
          Name
          <input
            className={s.input}
            name="name"
            required
            maxLength={100}
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="The name people know you by"
            data-autofocus=""
          />
        </label>
        {details && (
          <>
            <label className={s.field}>
              Tag
              <input
                className={s.input}
                name="handle"
                required
                value={handle}
                onChange={(event) => setHandle(event.target.value)}
              />
              <span className={s.muted}>Unique in this Studio. Its previous tags still work here.</span>
            </label>
            <label className={s.field}>
              Bio
              <textarea
                className={s.textarea}
                name="bio"
                value={bio}
                onChange={(event) => setBio(event.target.value)}
              />
            </label>
          </>
        )}
        <div className={s.dialogFooter}>
          {missing.name ? (
            <span />
          ) : (
            <button type="button" className={s.button} onClick={onClose}>
              {prompt ? "Skip for now" : "Cancel"}
            </button>
          )}
          <button
            className={`${s.button} ${s.primary}`}
            disabled={busy || preparing || name.trim() === "" || (details !== undefined && handle.trim() === "")}
          >
            {prompt && missing.name ? "Continue" : "Save"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Settings > Account: the same name and photo, with Edit. */
export function AccountSettings({
  account,
  me,
  onEdit,
}: {
  account: CloudAccountProfile;
  me: CloudActor;
  onEdit: () => void;
}) {
  return (
    <section className={s.settingsSection} aria-labelledby="settings-account">
      <h2 id="settings-account">Account</h2>
      <p className={s.muted}>Your name and photo, shown on your posts in every Studio.</p>
      <div className={s.settingsRow}>
        <IdentityBadge
          value={account.hasPhoto ? me.avatarUrl : null}
          name={account.name || "?"}
          seed={me.id}
          size={48}
          round
        />
        <div>
          <strong>{account.name || "No name yet"}</strong>
          {!account.hasPhoto && <span className={s.muted}>No photo yet</span>}
        </div>
      </div>
      <div className={s.settingsActions}>
        <button type="button" className={s.button} onClick={onEdit}>
          Edit
        </button>
      </div>
    </section>
  );
}
