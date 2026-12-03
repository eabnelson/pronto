import s from "../studio-app.module.css";

/** Loading geometry stays close to the content that will replace it. */
export function LoadingPlaceholder({
  label = "Loading posts…",
  profile = false,
  count = 3,
  announce = true,
}: {
  label?: string;
  profile?: boolean;
  count?: number;
  /** False when the caller keeps its own live region, so the change is announced once. */
  announce?: boolean;
}) {
  return (
    <div
      role={announce ? "status" : undefined}
      aria-label={announce ? label : undefined}
      aria-hidden={announce ? undefined : true}
      className={s.loadingPlaceholder}
    >
      <div aria-hidden="true">
        {profile && (
          <div className={s.skeletonProfile}>
            <div className={s.skeletonCopy}>
              <span className={s.skeletonName} />
              <span className={s.skeletonLine} />
              <span className={s.skeletonLine} />
            </div>
            <span className={s.skeletonAvatar} />
          </div>
        )}
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className={s.skeletonPost}>
            <span className={s.skeletonAvatar} />
            <div className={s.skeletonCopy}>
              <span className={s.skeletonName} />
              <span className={s.skeletonLine} />
              <span className={s.skeletonLine} />
              <span className={s.skeletonActions} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Rows of people, access, or settings while they load. `rowClassName` is the
 * real row's class, so the placeholder takes the same padding and dividers.
 */
export function ListPlaceholder({
  label,
  rowClassName,
  count = 4,
  avatar = 36,
  trailing = false,
  listClassName,
}: {
  label: string;
  rowClassName: string | undefined;
  count?: number;
  /** Avatar diameter; 0 for rows without one. */
  avatar?: number;
  /** A control at the end of each row, such as a role picker or status badge. */
  trailing?: boolean;
  /** The real list's class, for lists that space their rows with a gap. */
  listClassName?: string | undefined;
}) {
  return (
    <div role="status" aria-label={label} className={s.loadingPlaceholder}>
      <div aria-hidden="true" className={listClassName}>
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className={rowClassName}>
            {avatar > 0 && <span className={s.skeletonAvatar} style={{ width: avatar, height: avatar }} />}
            <div className={s.skeletonRowCopy}>
              <span style={{ width: `${[46, 34, 52, 40][index % 4]}%` }} />
              <span style={{ width: `${[28, 38, 24, 32][index % 4]}%` }} />
            </div>
            {trailing && <span className={s.skeletonChip} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A preview-shaped block, for artifacts whose kind is not known until they load. */
export function BlockPlaceholder({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className={`${s.loadingPlaceholder} ${s.skeletonBlockWrap}`}>
      <span aria-hidden="true" className={s.skeletonBlock} />
    </div>
  );
}
