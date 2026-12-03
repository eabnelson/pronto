"use client";
import { LinkPreview, type LinkPreviewFixture } from "./link-preview";
import s from "../studio-app.module.css";

/**
 * The links a Space's profile features, as previews under its description:
 * one fills the row, several scroll across it from the profile's own inset.
 */
export function ProfileLinks({
  links,
  fixtures,
}: {
  links: readonly string[] | null | undefined;
  fixtures?: Record<string, LinkPreviewFixture> | undefined;
}) {
  if (!links?.length) return null;
  return (
    <section className={`${s.profileLinks} ${links.length === 1 ? s.profileLinksSingle : ""}`} aria-label="Links">
      {links.map((url) => (
        <div key={url} className={s.profileLink}>
          <LinkPreview url={url} fixture={fixtures?.[url]} />
        </div>
      ))}
    </section>
  );
}
