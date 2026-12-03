"use client";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { WIDGET_CONTROL_STYLE, WIDGET_RSVP_CHOICES } from "@zo-feed/live";
import type { NativeMutation, NativeWidgetSnapshot } from "@zo-feed/contracts";
import { nativeWidgetClosed, nativeTimeOffset, nativeWidgetDefinitionSchema } from "@zo-feed/contracts";
import { NativeDefinitionEditor } from "./native-widget-editor";
import type { NativeWidgetDefinition } from "@zo-feed/contracts";
import { useNativeWidgetCoordinator } from "./native-widget-coordinator";
import { useNativeWidgetResponse } from "./native-widget-response";
import { useStudioActions, type StudioActions } from "../use-studio-actions";
import { RecentItemContext, RecentItemSpaceContext } from "../use-recent-items";
import { Dialog } from "./dialog";
import { Menu } from "./menu";
import { MentionActors } from "./mention-actors";
import { IdentityBadge } from "./identity-badge";
import s from "../studio-app.module.css";

type Person = { principalId: string; name: string; avatarUrl?: string | null };
type Option = { id: string; label: string; selected: boolean; count: number; people: Person[] };
const widgetControlStyle = {
  "--widget-control-height": `${WIDGET_CONTROL_STYLE.minHeight}px`,
  "--widget-control-radius": `${WIDGET_CONTROL_STYLE.cornerRadius}px`,
  "--widget-control-selection": `color-mix(in srgb,${WIDGET_CONTROL_STYLE.selectedColor} ${WIDGET_CONTROL_STYLE.selectedOpacity},var(--canvas))`,
} as CSSProperties;

function NativeOptions({
  rows,
  total,
  checklist,
  disabled,
  onSelect,
}: {
  rows: Option[];
  total: number;
  checklist: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const actors = [...useContext(MentionActors).values()];
  const list = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, label: 0 });
  const labels = rows.map((row) => row.label).join("\n");
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      const label = Math.max(
        0,
        ...Array.from(element.querySelectorAll<HTMLElement>("[data-native-measure]")).map(
          (node) => node.getBoundingClientRect().width,
        ),
      );
      setSize((old) => (old.width === width && old.label === label ? old : { width, label }));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [labels]);
  const base = Math.min(size.width, Math.max(120, size.label + 24 + 32));
  return (
    <div ref={list} className={s.nativeOptions}>
      <div className={s.nativeMeasure} aria-hidden="true">
        {rows.map((row) => (
          <span key={row.id} data-native-measure>
            {row.label}
          </span>
        ))}
      </div>
      {rows.map((row) => {
        const visible = row.people.slice(-4);
        const remaining = Math.max(0, row.count - visible.length);
        const avatarWidth = (visible.length + (remaining > 0 ? 1 : 0)) * 18 + 6;
        const width = Math.min(
          size.width,
          Math.max(
            size.label + 24 + (avatarWidth > 6 ? avatarWidth + 8 : 0),
            base + (size.width - base) * (checklist || !total ? 0 : row.count / total),
          ),
        );
        return (
          <button
            key={row.id}
            className={s.nativeChoice}
            role={checklist ? "checkbox" : undefined}
            aria-label={row.label}
            aria-checked={checklist ? row.selected : undefined}
            aria-pressed={checklist ? undefined : row.selected}
            disabled={disabled}
            onClick={() => onSelect(row.id)}
          >
            <span
              className={`${s.nativePill} ${row.selected ? s.nativeSelected : ""}`}
              style={{ width: size.width ? width : "80%" }}
            >
              <span className={s.nativeChoiceLabel}>{row.label}</span>
              <span className={s.nativeAvatars} aria-hidden="true">
                {remaining > 0 && <span className={s.nativeAvatar}>+{remaining}</span>}
                {visible.map((person) => {
                  const actor = actors.find((actor) => actor.kind === "person" && actor.ownerId === person.principalId);
                  return (
                    <span key={person.principalId} className={s.nativeAvatar} title={person.name}>
                      <IdentityBadge
                        value={actor ? actor.avatarUrl : person.avatarUrl}
                        name={person.name}
                        seed={actor?.id ?? person.principalId}
                        size={20}
                        round
                      />
                    </span>
                  );
                })}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function NativeWidget({
  snapshot,
  expanded: full = false,
  preview = false,
  shareActions,
  guestPicker = false,
}: {
  snapshot: NativeWidgetSnapshot;
  expanded?: boolean;
  preview?: boolean;
  shareActions?: StudioActions;
  guestPicker?: boolean;
}) {
  const coordinator = useNativeWidgetCoordinator(),
    container = useRef<HTMLElement>(null);
  const studioActions = useStudioActions(snapshot.studioId);
  const actions = shareActions ?? studioActions;
  const response = useNativeWidgetResponse(snapshot, actions, coordinator?.publish);
  const { merge } = response;
  const current = response.snapshot;
  const [unavailable, setUnavailable] = useState(false);
  const editFormId = useId();
  const [editing, setEditing] = useState<NativeWidgetDefinition | null>(null),
    [showAll, setShowAll] = useState(false),
    [editingBusy, setBusy] = useState(false),
    [editError, setError] = useState("");
  const busy = editingBusy || response.saving;
  const error = editError || response.error;
  const editCheck = editing ? nativeWidgetDefinitionSchema.safeParse(editing) : null;
  const editIssue = editCheck && !editCheck.success ? editCheck.error.issues[0] : null;
  const editProblem = editIssue
    ? ({
        title: "Enter a title of up to 200 characters.",
        choices: "Give every choice a name of up to 200 characters.",
        items: "Give every item a name of up to 200 characters.",
        timeZone: "Choose a valid time zone.",
        startsAt: "Choose a valid start date and time.",
        endsAt: "Choose a valid end date and time.",
        closesAt: "Choose a valid closing date and time.",
        link: "Use a complete https:// link.",
        description: "Keep the description under 2,000 characters.",
        location: "Keep the location under 500 characters.",
      }[String(editIssue.path[0])] ?? editIssue.message)
    : "";
  const participationDisabled = preview || editingBusy || (response.canRetry && !!response.error);
  const recordRecentItem = useContext(RecentItemContext);
  const spaceId = useContext(RecentItemSpaceContext);
  const save = (mutation: NativeMutation) => {
    response.save(mutation);
    recordRecentItem({ kind: "widget", id: current.artifactId, name: current.definition.title, spaceId });
  };
  useEffect(
    () =>
      !preview && container.current && coordinator
        ? coordinator.observe(snapshot, container.current, (next) => {
            setUnavailable(!next);
            if (next) merge(next);
          })
        : undefined,
    [coordinator, snapshot, preview, merge],
  );
  const d = current.definition,
    closed = nativeWidgetClosed(d);
  const title = d.title || (d.type === "poll" ? "Poll" : "Checklist");
  const items = d.type === "checklist" ? d.items.filter((item) => !item.archived) : [];
  const eventDate = d.type === "event" ? new Date(d.startsAt) : null;
  const total = Object.values(current.counts ?? {}).reduce((sum, count) => sum + count, 0);
  const peopleFor = (id: string): Person[] => {
    const people =
      d.type === "checklist"
        ? current.completed[id] && current.completedBy?.[id]
          ? [current.completedBy[id]!]
          : []
        : (d.type === "poll" && current.counts === null ? [] : (current.participants ?? [])).filter(
            (person) => person.response === id && person.principalId !== current.viewerPrincipalId,
          );
    if (
      current.viewerPrincipalId &&
      (d.type === "checklist"
        ? current.completed[id] && (!people.length || people[0]!.principalId === current.viewerPrincipalId)
        : current.ownResponse === id)
    )
      return [
        ...people.filter((person) => person.principalId !== current.viewerPrincipalId),
        {
          principalId: current.viewerPrincipalId,
          name:
            current.viewerName ??
            (current.participants ?? []).find((person) => person.principalId === current.viewerPrincipalId)?.name ??
            current.completedBy?.[id]?.name ??
            "You",
          avatarUrl: current.viewerAvatarUrl ?? null,
        },
      ];
    return people;
  };
  const eventGuests = d.type === "event" && d.guestList === "named" ? peopleFor("going") : [];
  const menu = !preview && current.canEdit && (
    <Menu
      label={`${title} options`}
      items={[
        {
          label: "Edit Widget",
          icon: "compose",
          disabled: busy,
          onSelect: () => setEditing(structuredClone(current.definition)),
        },
      ]}
    />
  );
  const update = async () => {
    if (!editing || busy || !nativeWidgetDefinitionSchema.safeParse(editing).success) return;
    setBusy(true);
    setError("");
    try {
      await actions("artifact.update", {
        resourceId: current.artifactId,
        baseVersionId: current.versionId,
        payload: { content: editing },
      });
      const result = await actions("studio.widget.read", {
        artifactIds: [current.artifactId],
      });
      const next = (result.data as NativeWidgetSnapshot[])[0];
      if (next) {
        response.merge(next);
        coordinator?.publish(next);
      }
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update.");
    } finally {
      setBusy(false);
    }
  };
  const controls = (all: boolean) => (
    <div className={s.nativeControls} aria-busy={!preview && busy}>
      {d.type === "poll" && (
        <>
          <NativeOptions
            rows={d.choices.map((choice) => ({
              ...choice,
              selected: current.ownResponse === choice.id,
              count: current.counts?.[choice.id] ?? 0,
              people: peopleFor(choice.id),
            }))}
            total={total}
            checklist={false}
            disabled={participationDisabled || closed || !current.canParticipate}
            onSelect={(choiceId) =>
              void save({ operation: "vote", choiceId: current.ownResponse === choiceId ? null : choiceId })
            }
          />
        </>
      )}
      {d.type === "checklist" && (
        <>
          <NativeOptions
            rows={items.slice(0, all ? 100 : 6).map((item) => ({
              ...item,
              selected: current.completed[item.id] ?? false,
              count: current.completed[item.id] ? 1 : 0,
              people: peopleFor(item.id),
            }))}
            total={0}
            checklist
            disabled={participationDisabled || !current.canParticipate}
            onSelect={(itemId) => void save({ operation: "check", itemId, completed: !current.completed[itemId] })}
          />
          {!full && !preview && d.items.filter((i) => !i.archived).length > 6 && (
            <button className={s.showMore} onClick={() => setShowAll((value) => !value)}>
              {all ? "Show fewer items" : `Show all ${d.items.filter((i) => !i.archived).length} items`}
            </button>
          )}
        </>
      )}
      {d.type === "event" && (
        <>
          {d.endsAt && (
            <p>
              Until{" "}
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: d.timeZone,
              }).format(new Date(d.endsAt))}
            </p>
          )}
          {d.location && <p>{d.location}</p>}
          {d.description && <p className={all ? undefined : s.nativeDescription}>{d.description}</p>}
          {d.link && (
            <a href={d.link} target="_blank" rel="noreferrer">
              Event link
            </a>
          )}
          <small className={s.srOnly}>
            {d.guestList === "named"
              ? "Your response and name are shared with this Space."
              : "This Space sees attendance totals."}
          </small>
          <div className={s.nativeEventAttendance}>
            <p aria-live="polite">{current.counts?.going ?? 0} going</p>
            {eventGuests.length > 0 && (
              <ul className={s.nativeEventGuests}>
                {eventGuests.map((person) => (
                  <li key={person.principalId}>
                    <IdentityBadge
                      value={person.avatarUrl}
                      name={person.name}
                      seed={person.principalId}
                      size={22}
                      round
                    />
                    <span>{person.name}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className={s.nativeEventResponses} role="group" aria-label="Your RSVP">
            {WIDGET_RSVP_CHOICES.map(([id, label]) => (
              <button
                type="button"
                key={id}
                aria-pressed={current.ownResponse === id}
                disabled={participationDisabled || closed || !current.canParticipate}
                onClick={() => void save({ operation: "rsvp", response: current.ownResponse === id ? null : id })}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {!preview && (closed || (!current.canParticipate && !guestPicker)) && (
        <small role="status">
          {closed
            ? d.type === "event" && d.canceled
              ? "Canceled"
              : "Responses closed"
            : "Sign in with Space access to participate."}
        </small>
      )}
      {error && (
        <div role="alert">
          <p>{error}</p>
          {response.canRetry && (
            <button className={s.smallButton} disabled={response.saving} onClick={response.retry}>
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
  if (unavailable)
    return (
      <section className={s.nativeWidget}>
        <p className={s.nativeControls}>This Widget is unavailable. Check your Space access.</p>
      </section>
    );
  return (
    <>
      {editing && (
        <Dialog
          title="Edit Widget"
          composer
          className={s.nativeEditDialog}
          onClose={() => {
            if (!busy) {
              setEditing(null);
              setError("");
            }
          }}
          headerAction={
            <button
              type="submit"
              form={editFormId}
              className={`${s.button} ${s.primary}`}
              aria-label="Save changes"
              disabled={busy || editCheck?.success !== true}
            >
              Save
            </button>
          }
        >
          <form
            id={editFormId}
            className={s.nativeEditForm}
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault();
              void update();
            }}
          >
            <fieldset disabled={busy} className={s.nativeEditFields}>
              <NativeDefinitionEditor value={editing} onChange={setEditing} />
            </fieldset>
            {editProblem && <p role="alert">{editProblem}</p>}
            {editError && <p role="alert">{editError}</p>}
          </form>
        </Dialog>
      )}
      <section
        ref={container}
        className={s.nativeWidget}
        aria-label={title}
        style={widgetControlStyle}
        data-native-shape={
          (d.type === "poll" ? d.choices.length : d.type === "checklist" ? items.length : 3) <= 3
            ? "landscape"
            : (d.type === "poll" ? d.choices.length : items.length) <= 5
              ? "square"
              : (d.type === "poll" ? d.choices.length : items.length) <= 7
                ? "portrait"
                : "tall"
        }
      >
        {d.type === "event" && eventDate && (
          <header className={s.nativeHeader}>
            <div className={s.nativeEventHeading}>
              <div className={s.nativeEventDate} aria-hidden="true">
                <small>
                  {new Intl.DateTimeFormat(undefined, { month: "short", timeZone: d.timeZone }).format(eventDate)}
                </small>
                <strong>
                  {new Intl.DateTimeFormat(undefined, { day: "numeric", timeZone: d.timeZone }).format(eventDate)}
                </strong>
              </div>
              <div>
                <strong>{d.title}</strong>
                <time dateTime={d.startsAt}>
                  {new Intl.DateTimeFormat(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: d.timeZone,
                  }).format(eventDate)}
                  {" · "}
                  {d.timeZone} · {nativeTimeOffset(d.startsAt, d.timeZone)}
                </time>
              </div>
            </div>
            {menu}
          </header>
        )}
        {controls(full || showAll || d.type !== "checklist")}
        {d.type !== "event" && (
          <footer className={s.nativeFooter}>
            <small className={s.muted}>
              {d.type === "checklist"
                ? `${items.filter((item) => current.completed[item.id]).length}/${items.length} done`
                : current.counts
                  ? `${total} ${total === 1 ? "vote" : "votes"}`
                  : ""}
            </small>
            {menu}
          </footer>
        )}
      </section>
    </>
  );
}
