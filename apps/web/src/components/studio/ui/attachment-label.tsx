import type { CloudAttachment } from "@zo-feed/contracts";
import { Icon } from "../icons";
import { IdentityBadge } from "./identity-badge";
import { artifactType } from "./artifact-type";
import s from "../studio-app.module.css";

/** The same compact App/file label in an attachment or a collapsed Custom Widget. */
export function AttachmentLabel({ artifact }: { artifact: CloudAttachment }) {
  const type = artifactType(artifact);
  return (
    <>
      <IdentityBadge value={artifact.avatarUrl} name={artifact.name} seed={artifact.id} fallbackIcon={type.icon} />
      <span className={s.attachmentLabel}>
        {artifact.name}
        <small className={s.attachmentMeta}>
          <span className={s.badge}>{type.label}</span>
        </small>
      </span>
      <Icon name="arrow" size={18} />
    </>
  );
}
