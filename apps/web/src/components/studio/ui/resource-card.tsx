"use client";
import { useEffect, useRef, useState } from "react";
import type { CloudResolvedReference } from "@zo-feed/contracts";
import type { LinkPreviewMetadata } from "../../../shared/link-preview";
import { Icon } from "../icons";
import { useStudioClient } from "../studio-client";
import s from "../studio-app.module.css";
import { zoResourceKind } from "./zo-resources";
import { KnowledgePreview } from "./knowledge-preview";

const hostOf = (href: string | null | undefined) => {
  try {
    return href ? new URL(href).host.replace(/^www\./u, "") : null;
  } catch {
    return null;
  }
};

/**
 * A Zo resource a Post points at, shown under the Post the way a link is:
 * what kind of thing it is, its name, what Zo says it is for, and a line
 * about it as it is now, with its state where it has one. A Website with a
 * public page shows that page's picture, a folder its first few items, and a
 * Knowledge file what it holds. Opens the resource where it lives.
 */
function ResourceCard({
  resource,
  onOpen,
}: {
  resource: CloudResolvedReference;
  onOpen: (resource: CloudResolvedReference) => void;
}) {
  const { request } = useStudioClient();
  const element = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<LinkPreviewMetadata | null>(null);
  const [broken, setBroken] = useState(false);
  const kind = zoResourceKind(resource.resourceType);
  const address = resource.resourceType === "website" ? (resource.href ?? null) : null;
  // The Website's own page is asked for only once the card is near the screen.
  useEffect(() => {
    if (!address) return;
    const abort = new AbortController();
    const load = () =>
      void request("/api/studio/link-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: address }),
        signal: abort.signal,
      })
        .then(async (response) => {
          if (!response.ok) return;
          const found = (await response.json()) as LinkPreviewMetadata;
          if (!found.unavailable) setPage(found);
        })
        .catch(() => undefined);
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => abort.abort();
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: "200px" },
    );
    if (element.current) observer.observe(element.current);
    return () => {
      observer.disconnect();
      abort.abort();
    };
  }, [address, request]);
  const host = hostOf(resource.href);
  const description = resource.description ?? page?.description;
  return (
    <div ref={element} className={`${s.linkPreview} ${s.resourceCard}`} data-resource={resource.resourceType}>
      <button type="button" onClick={() => onOpen(resource)} aria-label={`${kind.label}: ${resource.label}`}>
        {page?.image && !broken ? (
          <div className={s.linkPreviewMedia}>
            <img
              className={s.linkPreviewImage}
              src={page.image}
              alt=""
              loading="lazy"
              onError={() => setBroken(true)}
            />
          </div>
        ) : (
          <div className={s.resourceCover}>
            <Icon name={kind.icon} size={26} />
          </div>
        )}
        <div className={s.linkPreviewBody}>
          <small className={s.linkPreviewSource}>
            <Icon name={kind.icon} size={12} />
            <span>{kind.label}</span>
            {resource.status && (
              <span className={s.resourceStatus} data-tone={resource.status.tone}>
                {resource.status.label}
              </span>
            )}
          </small>
          <strong>{resource.label}</strong>
          {description && <p>{description}</p>}
          {resource.items?.length ? (
            <ul className={s.resourceItems}>
              {resource.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          <span className={s.linkPreviewAction}>
            {[resource.detail, host ?? (resource.detail ? null : "In Zo")].filter(Boolean).join(" · ")}
          </span>
        </div>
      </button>
      {resource.resourceType === "file" && (
        <KnowledgePreview fileId={resource.id} name={resource.label} mimeType={resource.mimeType} />
      )}
    </div>
  );
}

/** The Zo resources a Post points at that its reader can see, one card each. */
export function ResourceCards({
  resources,
  onOpen,
}: {
  resources: readonly CloudResolvedReference[];
  onOpen: (resource: CloudResolvedReference) => void;
}) {
  // One the reader cannot see in Zo is left out: they are shown nothing of it.
  const shown = resources.filter((resource) => resource.kind === "resource" && resource.available !== false);
  if (!shown.length) return null;
  return (
    <div className={s.attachments}>
      {shown.map((resource) => (
        <ResourceCard key={resource.id} resource={resource} onOpen={onOpen} />
      ))}
    </div>
  );
}
