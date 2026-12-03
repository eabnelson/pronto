"use client";
import { postProgressLabel, type PostProgress } from "../upload-progress";
import s from "../studio-app.module.css";

/** In the composer's footer once Post is pressed: how far the files are, then "Posting…". */
export function PostProgressBar({ progress }: { progress: PostProgress }) {
  const label = postProgressLabel(progress);
  const percent = progress.phase === "uploading" ? Math.floor(progress.fraction * 100) : undefined;
  return (
    <span className={s.postProgress} role="status" aria-live="polite">
      <span className={s.muted}>{label}</span>
      <span
        className={s.postProgressTrack}
        role="progressbar"
        aria-label={progress.phase === "uploading" ? "Upload progress" : "Posting"}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === undefined ? {} : { "aria-valuenow": percent })}
      >
        <span
          className={s.postProgressFill}
          data-indeterminate={percent === undefined || undefined}
          style={percent === undefined ? undefined : { width: `${percent}%` }}
        />
      </span>
    </span>
  );
}
