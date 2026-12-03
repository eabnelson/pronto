"use client";
import { useEffect, useState } from "react";
import { postLikesPageSchema, type PostLikesPage } from "@zo-feed/contracts";
import type { StudioActions } from "../use-studio-actions";
import s from "../studio-app.module.css";
import { Dialog } from "./dialog";

export function PostLikesDialog({
  postId,
  actions,
  onClose,
}: {
  postId: string;
  actions: StudioActions;
  onClose: () => void;
}) {
  const [page, setPage] = useState<PostLikesPage | null>(null);
  const [after, setAfter] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void actions("studio.post.likes.read", { postId, ...(after ? { after } : {}) })
      .then((result) => {
        const next = postLikesPageSchema.parse(result.data);
        if (current)
          setPage((previous) => ({ ...next, actors: [...(after && previous ? previous.actors : []), ...next.actors] }));
      })
      .catch(() => {
        if (current) {
          setPage(null);
          setFailed(true);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [actions, postId, after, attempt]);
  return (
    <Dialog title="Likes" onClose={onClose}>
      <div className={s.postLikes}>
        {page?.actors.length ? (
          <ul>
            {page.actors.map((actor) => (
              <li key={actor.key}>{actor.name}</li>
            ))}
          </ul>
        ) : (
          page && <p>No likes yet.</p>
        )}
        {loading && <p role="status">Loading likes…</p>}
        {failed && (
          <>
            <p role="alert">Couldn’t load likes.</p>
            <button
              onClick={() => {
                setFailed(false);
                setLoading(true);
                setAfter(undefined);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          </>
        )}
        {page?.nextCursor && (
          <button
            disabled={loading}
            onClick={() => {
              setLoading(true);
              setAfter(page.nextCursor!);
            }}
          >
            Show more
          </button>
        )}
      </div>
    </Dialog>
  );
}
