import { Icon } from "../icons";
import s from "../studio-app.module.css";

/** Verification is backed by an account or registered agent identity, never by a display name. */
export function VerificationBadge({ verified }: { verified: boolean }) {
  if (!verified) return null;
  return (
    <span className={s.verificationBadge} role="img" aria-label="Verified identity" title="Verified identity">
      <Icon name="verified" size={18} />
    </span>
  );
}
