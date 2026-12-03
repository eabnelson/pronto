"use client";
import { useEffect, useRef, useState } from "react";
import {
  cloudArtifactImageAvatar,
  cloudAvatarColors,
  cloudAvatarIcons,
  cloudAvatarImageUrl,
  cloudDefaultColor,
  cloudIconAvatar,
  cloudNameInitial,
  cloudTextAvatar,
  isSingleEmoji,
  parseCloudActorBadge,
  parseCloudArtifactImageAvatar,
  parseCloudIconAvatar,
  parseCloudTextAvatar,
  type CloudActor,
  type CloudAvatarColor,
  type CloudImageCandidate,
} from "@zo-feed/contracts";
import { Icon, type Glyph } from "../icons";
import { IdentityBadge } from "./identity-badge";
import { avatarColors, avatarIconLabels } from "./avatar-options";
import { acceptsPhoto, PHOTO_OPEN_ERROR, PHOTO_TYPE_ERROR, squarePhoto } from "./square-photo";
import { CloudImage } from "./cloud-image";
import s from "../studio-app.module.css";

type Kind = CloudActor["kind"] | "artifact";
type Mode = "text" | "icon" | "photo";

function modesFor(kind: Kind): readonly Mode[] {
  if (kind === "artifact") return ["icon", "text", "photo"];
  return ["text", "photo"];
}

const MODE_LABELS: Record<Mode, string> = {
  text: "Text",
  icon: "Icon",
  photo: "Photo",
};

/**
 * Badge editor for people, agents, Spaces, and Artifacts. Everyone can use
 * text on a color or a photo, and Artifacts add an icon. Text is the first
 * letter of the name; a Space may type an emoji instead. The default is a
 * Space's automatic emoji, or the letter.
 */
export function AppearancePicker({
  kind,
  name,
  seed,
  value,
  defaultEmoji = null,
  defaultIcon,
  onPending,
  loadImages,
}: {
  kind: Kind;
  name: string;
  seed: string;
  value: string | null;
  /** The Space's automatic emoji, shown while no badge is chosen. */
  defaultEmoji?: string | null;
  /** An Artifact's type icon, shown while no badge is chosen. */
  defaultIcon?: Glyph | undefined;
  onPending: (pending: boolean) => void;
  /** Images already in the Space, offered as photos. */
  loadImages?: (() => Promise<CloudImageCandidate[]>) | undefined;
}) {
  const modes = modesFor(kind);
  const [avatar, setAvatar] = useState(value);
  const [mode, setMode] = useState<Mode>(() => {
    if (cloudAvatarImageUrl(value)) return "photo";
    if (parseCloudIconAvatar(value)) return "icon";
    return value === null ? modes[0]! : "text";
  });
  const initialBadge = parseCloudTextAvatar(value);
  const [emojiText, setEmojiText] = useState(initialBadge && isSingleEmoji(initialBadge.text) ? initialBadge.text : "");
  const [query, setQuery] = useState("");
  const [images, setImages] = useState<CloudImageCandidate[] | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const upload = useRef<HTMLInputElement>(null);

  const letter = cloudNameInitial(name);
  const badge = parseCloudActorBadge(avatar) ?? parseCloudTextAvatar(avatar);
  const icon = parseCloudIconAvatar(avatar);
  const color = badge?.color ?? icon?.color ?? cloudDefaultColor();
  const chosenEmoji = badge && isSingleEmoji(badge.text) ? badge.text : null;
  const chosenImage = parseCloudArtifactImageAvatar(avatar);

  // The loader's identity changes with parent renders; the request should not.
  const loader = useRef(loadImages);
  useEffect(() => {
    loader.current = loadImages;
  }, [loadImages]);
  useEffect(() => {
    if (mode !== "photo" || images !== null || loader.current === undefined) return;
    let cancelled = false;
    loader
      .current()
      .then((found) => {
        if (!cancelled) setImages(found);
      })
      .catch(() => {
        if (!cancelled) setImages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, images]);

  function choose(next: string | null) {
    setAvatar(next);
    setChanged(true);
    setError("");
  }
  function recolor(next: CloudAvatarColor) {
    if (mode === "icon" && icon) choose(cloudIconAvatar(icon.icon, next));
    else choose(cloudTextAvatar(chosenEmoji ?? letter, next));
  }
  function switchMode(next: Mode) {
    setMode(next);
    setError("");
    if (next === "text") choose(cloudTextAvatar(chosenEmoji ?? letter, color));
  }
  async function readImage(file: File) {
    setError("");
    if (!acceptsPhoto(file)) {
      setError(PHOTO_TYPE_ERROR);
      return;
    }
    setPending(true);
    onPending(true);
    try {
      choose(await squarePhoto(file));
    } catch {
      setError(PHOTO_OPEN_ERROR);
    } finally {
      setPending(false);
      onPending(false);
    }
  }

  const needle = query.trim().toLowerCase();
  const visibleIcons =
    needle === ""
      ? cloudAvatarIcons
      : cloudAvatarIcons.filter((name) => `${name} ${avatarIconLabels[name]}`.toLowerCase().includes(needle));

  return (
    <>
      <div className={s.identityAvatar}>
        <IdentityBadge
          value={avatar}
          name={name}
          seed={seed}
          size={72}
          round={kind === "person" || kind === "agent"}
          fallbackIcon={defaultIcon}
          fallbackText={kind === "space" ? defaultEmoji : null}
        />
        <div>
          <button type="button" className={s.button} disabled={pending} onClick={() => choose(null)}>
            {kind === "space" ? "Use automatic emoji" : "Use default"}
          </button>
          <p className={s.muted}>
            {kind === "space"
              ? "The first letter of the name or an emoji on a color, or a photo."
              : kind === "artifact"
                ? "An icon or the first letter of the name on a color, or a photo."
                : "The first letter of the name on a color, or a photo."}
          </p>
        </div>
        {changed && <input type="hidden" name="avatarUrl" value={avatar ?? ""} />}
      </div>
      <div className={s.avatarPicker}>
        <div className={s.badgeModes} role="group" aria-label="Badge style">
          {modes.map((option) => (
            <button
              key={option}
              type="button"
              className={s.button}
              aria-pressed={mode === option}
              disabled={pending}
              onClick={() => switchMode(option)}
            >
              {MODE_LABELS[option]}
            </button>
          ))}
        </div>

        {mode === "icon" && (
          <label className={s.avatarSearch}>
            <Icon name="search" size={18} />
            <input
              type="search"
              aria-label="Search icons"
              placeholder="Search icons"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        )}

        {mode === "text" && (
          <div className={s.field}>
            <span>{kind === "space" ? "Letter or emoji" : "Letter"}</span>
            <p className={s.muted}>
              {kind === "space"
                ? `Shows ${letter}, the first letter of the name, unless you add an emoji.`
                : `Shows ${letter}, the first letter of the name.`}
            </p>
            {kind === "space" && (
              <input
                className={s.input}
                aria-label="Emoji"
                value={emojiText}
                maxLength={16}
                placeholder="Add an emoji (optional)"
                onChange={(e) => {
                  const next = e.target.value.trim();
                  setEmojiText(next);
                  if (next === "") {
                    choose(cloudTextAvatar(letter, color));
                    return;
                  }
                  if (!isSingleEmoji(next)) {
                    setError("Enter a single emoji.");
                    return;
                  }
                  choose(cloudTextAvatar(next, color));
                }}
              />
            )}
          </div>
        )}

        {mode === "icon" && (
          <>
            <div className={s.avatarChoices} role="group" aria-label="Choose an icon">
              {visibleIcons.map((name) => (
                <button
                  type="button"
                  key={name}
                  className={s.iconButton}
                  aria-label={`${avatarIconLabels[name]} icon`}
                  title={avatarIconLabels[name]}
                  aria-pressed={icon?.icon === name}
                  onClick={() => choose(cloudIconAvatar(name, color))}
                >
                  <Icon name={name} />
                </button>
              ))}
            </div>
            {!visibleIcons.length && (
              <p className={s.muted} role="status">
                No icons found. Try another search.
              </p>
            )}
          </>
        )}

        {mode === "photo" && (
          <>
            <button type="button" className={s.button} disabled={pending} onClick={() => upload.current?.click()}>
              {pending ? "Preparing image…" : "Upload image"}
            </button>
            <input
              ref={upload}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif"
              aria-label="Upload image"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readImage(file);
                e.target.value = "";
              }}
            />
            {loadImages !== undefined &&
              (images === null ? (
                <p className={s.muted} role="status">
                  Looking for images in this Space…
                </p>
              ) : images.length === 0 ? (
                <p className={s.muted}>No images in this Space yet. Upload one, or add images to the Space first.</p>
              ) : (
                <>
                  <p className={s.muted}>Or use an image already in this Space:</p>
                  <div className={s.imageChoices} role="group" aria-label="Images in this Space">
                    {images.map((image) => (
                      <button
                        type="button"
                        key={image.id}
                        className={s.imageChoice}
                        aria-label={image.name}
                        title={image.name}
                        aria-pressed={chosenImage === image.id}
                        onClick={() => choose(cloudArtifactImageAvatar(image.id))}
                      >
                        <CloudImage
                          src={image.url}
                          image={image.image}
                          sizes="56px"
                          maxWidth={480}
                          alt=""
                          loading="lazy"
                        />
                      </button>
                    ))}
                  </div>
                </>
              ))}
          </>
        )}

        {mode !== "photo" && (
          <fieldset className={s.avatarPalette} disabled={mode === "icon" && icon === null}>
            <legend>
              {mode === "icon" && icon === null ? "Background color (choose an icon first)" : "Background color"}
            </legend>
            <div>
              {cloudAvatarColors.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  className={s.avatarSwatch}
                  style={{
                    backgroundColor: avatarColors[swatch].background,
                    color: avatarColors[swatch].ink,
                    border: avatarColors[swatch].border,
                  }}
                  aria-label={`${avatarColors[swatch].label} background`}
                  title={avatarColors[swatch].label}
                  aria-pressed={color === swatch}
                  disabled={pending}
                  onClick={() => recolor(swatch)}
                >
                  {color === swatch && <Icon name="check" size={18} />}
                </button>
              ))}
            </div>
          </fieldset>
        )}
      </div>
      {error && (
        <p className={s.identityError} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
