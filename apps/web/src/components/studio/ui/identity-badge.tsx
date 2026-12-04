import {
  cloudAvatarImageUrl,
  cloudDefaultColor,
  cloudNameInitial,
  isSingleEmoji,
  parseCloudIconAvatar,
  parseCloudTextAvatar,
} from "@zo-feed/contracts";
import { Icon, type Glyph } from "../icons";
import { avatarColors } from "./avatar-options";
import s from "../studio-app.module.css";

export function IdentityBadge({
  value,
  name,
  seed,
  size = 36,
  round = false,
  fallbackIcon,
  fallbackText,
}: {
  value?: string | null | undefined;
  name: string;
  seed: string;
  size?: number;
  round?: boolean;
  /** Shown instead of a letter when nothing is chosen, such as an Artifact's type. */
  fallbackIcon?: Glyph | undefined;
  /** Shown instead of a letter when nothing is chosen, such as a Space's automatic emoji. */
  fallbackText?: string | null | undefined;
}) {
  const chosen = parseCloudIconAvatar(value),
    text = parseCloudTextAvatar(value);
  const image = cloudAvatarImageUrl(value, seed);
  const palette = avatarColors[text?.color ?? chosen?.color ?? cloudDefaultColor()];
  const glyph = chosen?.icon ?? (text === null && !image ? fallbackIcon : undefined);
  const label =
    text?.text ??
    (glyph === undefined
      ? fallbackText && isSingleEmoji(fallbackText)
        ? fallbackText
        : cloudNameInitial(name)
      : null);
  const displayLabel = label && size < 40 && [...label].length > 2 ? [...label].slice(0, 2).join("") : label;
  return (
    <span
      className={s.identityBadge}
      title={label ?? name}
      style={{
        width: size,
        height: size,
        borderRadius: round ? "50%" : Math.max(6, size * 0.25),
        backgroundColor: image ? undefined : palette.background,
        color: image ? undefined : palette.ink,
        boxSizing: "border-box",
        border: image ? undefined : palette.border,
        fontSize:
          displayLabel && isSingleEmoji(displayLabel)
            ? size * 0.55
            : displayLabel && displayLabel.length > 2
              ? Math.max(7, Math.min(size * 0.27, (size * 1.25) / displayLabel.length))
              : size * 0.43,
      }}
    >
      {image ? (
        // A Zo profile photo is often hosted elsewhere; some hosts refuse a request that names the page it came from.
        <img src={image} alt="" referrerPolicy="no-referrer" />
      ) : label ? (
        <span>{displayLabel}</span>
      ) : (
        <Icon name={glyph!} size={Math.round(size * 0.58)} />
      )}
    </span>
  );
}
