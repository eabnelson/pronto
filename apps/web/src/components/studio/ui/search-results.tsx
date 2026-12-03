"use client";
import type { CloudActor, CloudResolvedReference, StudioMessageSearchResult } from "@zo-feed/contracts";
import { ReferenceBadge, referenceKindLabel } from "./add-picker";
import { CloudImage } from "./cloud-image";
import { Avatar } from "./primitives";
import { Icon } from "../icons";
import s from "../studio-app.module.css";

export function SearchResults({
  results,
  onOpen,
}: {
  results: readonly CloudResolvedReference[];
  onOpen: (result: CloudResolvedReference) => void;
}) {
  return (
    <>
      {results
        .filter((result) => result.available)
        .map((result) => {
          const detail =
            result.kind === "profile"
              ? result.handle
                ? `@${result.handle}`
                : null
              : `${referenceKindLabel(result)}${result.handle ? ` · @${result.handle}` : ""}`;
          return (
            <button key={result.kind + result.id} className={s.referenceResult} onClick={() => onOpen(result)}>
              <ReferenceBadge reference={result} />
              <span className={s.referenceText}>
                {result.label}
                {detail && <small className={s.muted}>{detail}</small>}
                {!!result.images?.length && (
                  <span className={s.searchImages}>
                    {result.images.map((photo) => (
                      <CloudImage
                        key={photo.id}
                        src={photo.url}
                        image={photo.image}
                        sizes="80px"
                        maxWidth={256}
                        alt={photo.name}
                        loading="lazy"
                      />
                    ))}
                  </span>
                )}
              </span>
              <Icon name="arrow" size={18} />
            </button>
          );
        })}
    </>
  );
}

/** Messages found in the reader's own Chats: who each Chat is with, and the text that matched. */
export function MessageSearchResults({
  results,
  actorFor,
  onOpen,
}: {
  results: readonly StudioMessageSearchResult[];
  /** How a Chat's Contact looks, when the Studio knows them; else their initials. */
  actorFor?: ((chatId: string) => CloudActor | undefined) | undefined;
  onOpen: (result: StudioMessageSearchResult) => void;
}) {
  if (!results.length) return null;
  return (
    <section aria-label="Messages">
      <h2 className={s.searchSection}>Messages</h2>
      {results.map((result) => {
        const { chatId, mine, createdAt } = result.message;
        const actor = actorFor?.(chatId) ?? {
          id: chatId,
          kind: chatId.startsWith("agent:") ? ("agent" as const) : ("person" as const),
          name: result.title,
          handle: "",
          bio: "",
          visibility: "private" as const,
          spaceId: null,
          ownerId: "",
          avatarUrl: null,
        };
        const sent = new Date(createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
        return (
          <button key={result.id} className={s.referenceResult} onClick={() => onOpen(result)}>
            <Avatar actor={actor} />
            <span className={s.referenceText}>
              {result.title}
              <small className={s.muted}>
                {mine ? "You: " : ""}
                {result.snippet.replace(/\s+/gu, " ")} · {sent}
              </small>
            </span>
            <Icon name="arrow" size={18} />
          </button>
        );
      })}
    </section>
  );
}
