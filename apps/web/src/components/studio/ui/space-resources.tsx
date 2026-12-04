"use client";
import type { CloudSpaceResource } from "@zo-feed/contracts";
import { Icon } from "../icons";
import s from "../studio-app.module.css";
import { zoResourceKind } from "./zo-resources";

/** Which of a Space's Zo resources each part of its page shows. */
export function spaceResourcesFor(
  resources: readonly CloudSpaceResource[] | undefined,
  part: "profile" | "websites" | "files",
): CloudSpaceResource[] {
  return (resources ?? []).filter((resource) =>
    part === "websites"
      ? resource.resourceType === "website"
      : part === "files"
        ? resource.resourceType === "file" || resource.resourceType === "folder"
        : resource.resourceType !== "website" && resource.resourceType !== "file" && resource.resourceType !== "folder",
  );
}

const host = (href: string | null | undefined) => {
  try {
    return href ? new URL(href).host : null;
  } catch {
    return null;
  }
};

/**
 * The Zo resources a Space's Posts point at, as rows: its Websites, or its
 * files. Each opens where it lives in Zo, for whoever Zo lets in, and leaves
 * the page when the last Post that points at it does.
 */
export function SpaceResourceList({
  resources,
  label,
  onOpen,
}: {
  resources: readonly CloudSpaceResource[];
  label: string;
  onOpen: (resource: CloudSpaceResource) => void;
}) {
  if (!resources.length) return null;
  return (
    <section aria-label={label}>
      {resources.map((resource) => {
        const kind = zoResourceKind(resource.resourceType);
        return (
          <div key={resource.id} className={s.actorRow}>
            <button className={s.actorRowMain} onClick={() => onOpen(resource)}>
              <span className={s.resourceBadge}>
                <Icon name={kind.icon} size={20} />
              </span>
              <span>
                <strong>{resource.label}</strong>
                <small>{[kind.label, host(resource.href), resource.detail].filter(Boolean).join(" · ")}</small>
              </span>
            </button>
          </div>
        );
      })}
    </section>
  );
}

/** The Space's other Zo resources, such as databases and machines, as a row of chips on its profile. */
export function SpaceResourceChips({
  resources,
  onOpen,
}: {
  resources: readonly CloudSpaceResource[];
  onOpen: (resource: CloudSpaceResource) => void;
}) {
  if (!resources.length) return null;
  return (
    <section className={`${s.references} ${s.spaceResources}`} aria-label="From Zo">
      {resources.map((resource) => {
        const kind = zoResourceKind(resource.resourceType);
        return (
          <span key={resource.id} className={s.chip}>
            <button
              type="button"
              className={s.chipMain}
              title={[resource.detail, resource.description].filter(Boolean).join(". ") || undefined}
              onClick={() => onOpen(resource)}
            >
              <Icon name={kind.icon} size={14} /> {resource.label}
              <span className={s.muted}> · {kind.label}</span>
            </button>
          </span>
        );
      })}
    </section>
  );
}
