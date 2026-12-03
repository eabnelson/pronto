"use client";
import type { CloudAttachment } from "@zo-feed/contracts";
import { Icon } from "../icons";
import { IdentityBadge } from "./identity-badge";
import { artifactType } from "./artifact-type";
import s from "../studio-app.module.css";

/**
 * A Space's Apps above its tabs, since they are what people come back to.
 * Each opens in the viewer.
 */
export function SpaceApps({ apps, onOpen }: { apps: CloudAttachment[]; onOpen: (app: CloudAttachment) => void }) {
  if (!apps.length) return null;
  return (
    <section className={`${s.spaceApps} ${apps.length === 1 ? s.spaceAppsSingle : ""}`} aria-label="Apps">
      {apps.map((app) => (
        <div key={app.id} className={s.spaceApp}>
          <button type="button" className={s.spaceAppOpen} onClick={() => onOpen(app)}>
            <IdentityBadge
              value={app.avatarUrl}
              name={app.name}
              seed={app.id}
              size={44}
              fallbackIcon={artifactType(app).icon}
            />
            <span className={s.attachmentLabel}>
              {app.name}
              <small className={s.attachmentMeta}>App</small>
            </span>
            <Icon name="arrow" size={18} />
          </button>
        </div>
      ))}
    </section>
  );
}
