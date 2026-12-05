"use client";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { WIDGET_CONTROL_STYLE, WIDGET_RSVP_CHOICES } from "@zo-feed/live";
import type { NativeMutation, NativeWidgetSnapshot } from "@zo-feed/contracts";
import { nativeWidgetClosed, nativeWidgetDefinitionSchema } from "@zo-feed/contracts";

const DEFAULT_TITLES = {
  poll: "Poll",
  checklist: "List",
  event: "Event",
  approval: "Approval",
  schedule: "Find a time",
  form: "Questions",
} as const;
import { NativeDefinitionEditor, nativeProblem } from "./native-widget-editor";
import type { NativeWidgetDefinition } from "@zo-feed/contracts";
import { useNativeWidgetCoordinator } from "./native-widget-coordinator";
import { useNativeWidgetResponse } from "./native-widget-response";
import { useStudioActions, type StudioActions } from "../use-studio-actions";
import { RecentItemContext, RecentItemSpaceContext } from "../use-recent-items";
import { Dialog } from "./dialog";
import { Menu } from "./menu";
import { Select } from "./select";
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
  several = false,
  disabled,
  onSelect,
}: {
  rows: Option[];
  total: number;
  checklist: boolean;
  /** Each person may pick several rows, so each is a checkbox. */
  several?: boolean;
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
            role={checklist || several ? "checkbox" : undefined}
            aria-label={row.label}
            aria-checked={checklist || several ? row.selected : undefined}
            data-done={(checklist && row.selected) || undefined}
            aria-pressed={checklist || several ? undefined : row.selected}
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
    [adding, setAdding] = useState(""),
    [note, setNote] = useState(""),
    [draft, setDraft] = useState<Record<string, string> | null>(null),
    [pick, setPick] = useState(""),
    [showAll, setShowAll] = useState(false),
    [editingBusy, setBusy] = useState(false),
    [editError, setError] = useState("");
  const busy = editingBusy || response.saving;
  const error = editError || response.error;
  const editCheck = editing ? nativeWidgetDefinitionSchema.safeParse(editing) : null;
  const editProblem = editing && !editCheck?.success ? nativeProblem(editing) : "";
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
  const title = d.title || DEFAULT_TITLES[d.type];
  /** A poll that takes several choices, or "find a time": what the reader picked. */
  const picked = new Set(current.ownResponses ?? (current.ownResponse ? [current.ownResponse] : []));
  const several = (d.type === "poll" && d.multiple) || d.type === "schedule";
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    save({ operation: "choose", choiceIds: [...next] });
  };
  const approvers = current.approvers ?? [];
  const decision = current.decision ?? null;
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
        : several
          ? picked.has(id)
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
  const rowCount =
    d.type === "poll"
      ? d.choices.length
      : d.type === "checklist"
        ? items.length
        : d.type === "schedule"
          ? d.slots.length
          : d.type === "form"
            ? d.fields.length + 1
            : 3;
  const closable = d.type !== "checklist" && !closed;
  const menu = !preview && current.canEdit && (
    <Menu
      label={`${title} options`}
      items={[
        {
          label: "Edit",
          icon: "compose",
          disabled: busy,
          onSelect: () => setEditing(structuredClone(current.definition)),
        },
        ...(closable
          ? [
              {
                label: d.type === "approval" ? "Close request" : "Close responses",
                icon: "close" as const,
                disabled: busy,
                onSelect: () => void update({ ...current.definition, closed: true } as NativeWidgetDefinition),
              },
            ]
          : []),
      ]}
    />
  );
  const update = async (definition = editing) => {
    if (!definition || busy || !nativeWidgetDefinitionSchema.safeParse(definition).success) return;
    setBusy(true);
    setError("");
    try {
      const result = await actions("studio.widget.update", {
        artifactId: current.artifactId,
        baseVersionId: current.versionId,
        definition,
      });
      const next = result.data as NativeWidgetSnapshot | undefined;
      if (next?.artifactId) {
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
  const addItem = () => {
    const label = adding.trim();
    if (!label) return;
    save({ operation: "add", itemId: crypto.randomUUID(), label });
    setAdding("");
  };
  const controls = (all: boolean) => (
    <div className={s.nativeControls} aria-busy={!preview && busy}>
      {d.type === "poll" && (
        <>
          <NativeOptions
            rows={d.choices.map((choice) => ({
              ...choice,
              selected: several ? picked.has(choice.id) : current.ownResponse === choice.id,
              count: current.counts?.[choice.id] ?? 0,
              people: peopleFor(choice.id),
            }))}
            total={total}
            checklist={false}
            several={several}
            disabled={participationDisabled || closed || !current.canParticipate}
            onSelect={(choiceId) =>
              several
                ? toggle(choiceId)
                : void save({ operation: "vote", choiceId: current.ownResponse === choiceId ? null : choiceId })
            }
          />
          {several && !closed && <small className={s.muted}>Pick as many as you like.</small>}
        </>
      )}
      {d.type === "schedule" && (
        <>
          {d.chosen && (
            <div className={s.nativeDecision} data-decision="approved" aria-live="polite">
              <span>
                <strong>Picked</strong>{" "}
                {(() => {
                  const slot = d.slots.find((candidate) => candidate.id === d.chosen);
                  return slot
                    ? eventWhen(new Date(slot.startsAt), slot.endsAt ? new Date(slot.endsAt) : null, d.timeZone)
                    : "";
                })()}
              </span>
            </div>
          )}
          <NativeOptions
            rows={d.slots.map((slot) => ({
              id: slot.id,
              label: eventWhen(new Date(slot.startsAt), slot.endsAt ? new Date(slot.endsAt) : null, d.timeZone),
              selected: picked.has(slot.id),
              count: current.counts?.[slot.id] ?? 0,
              people: peopleFor(slot.id),
            }))}
            total={Math.max(1, current.responseCount ?? 0)}
            checklist={false}
            several
            disabled={participationDisabled || closed || !current.canParticipate}
            onSelect={toggle}
          />
          {!closed && <small className={s.muted}>Pick every time that works for you.</small>}
          {!preview && current.canEdit && !closed && (current.responseCount ?? 0) > 0 && (
            <div className={s.nativeAdd}>
              <Select
                aria-label="The time to settle on"
                value={pick || bestSlot(d.slots, current.counts)}
                onChange={(event) => setPick(event.target.value)}
              >
                {d.slots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {eventWhen(new Date(slot.startsAt), slot.endsAt ? new Date(slot.endsAt) : null, d.timeZone)} ·{" "}
                    {current.counts?.[slot.id] ?? 0}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                className={s.smallButton}
                disabled={busy}
                onClick={() => void update({ ...d, chosen: pick || bestSlot(d.slots, current.counts) })}
              >
                Pick this time
              </button>
            </div>
          )}
        </>
      )}
      {d.type === "form" && (
        <>
          {!preview && current.canParticipate && !closed ? (
            <form
              className={s.nativeForm}
              onSubmit={(event) => {
                event.preventDefault();
                save({ operation: "submit", answers: draft ?? current.ownAnswers ?? {} });
                setDraft(null);
              }}
            >
              {d.fields.map((field) => {
                const value = (draft ?? current.ownAnswers ?? {})[field.id] ?? "";
                const change = (next: string) => setDraft({ ...(draft ?? current.ownAnswers ?? {}), [field.id]: next });
                return (
                  <label key={field.id}>
                    <span>
                      {field.label}
                      {field.required ? " *" : ""}
                    </span>
                    {field.kind === "long" ? (
                      <textarea
                        rows={3}
                        maxLength={2000}
                        value={value}
                        disabled={participationDisabled}
                        onChange={(event) => change(event.target.value)}
                      />
                    ) : (
                      <input
                        maxLength={200}
                        value={value}
                        disabled={participationDisabled}
                        onChange={(event) => change(event.target.value)}
                      />
                    )}
                  </label>
                );
              })}
              <div className={s.nativeFormActions}>
                <button
                  type="submit"
                  className={`${s.button} ${s.primary}`}
                  disabled={
                    participationDisabled ||
                    draft === null ||
                    d.fields.some((field) => field.required && !(draft[field.id] ?? "").trim())
                  }
                >
                  {Object.keys(current.ownAnswers ?? {}).length ? "Update answers" : "Send answers"}
                </button>
                {Object.keys(current.ownAnswers ?? {}).length > 0 && draft === null && (
                  <button
                    type="button"
                    className={s.smallButton}
                    disabled={participationDisabled}
                    onClick={() => save({ operation: "submit", answers: {} })}
                  >
                    Take back
                  </button>
                )}
              </div>
            </form>
          ) : (
            Object.keys(current.ownAnswers ?? {}).length > 0 && (
              <dl className={s.nativeAnswers}>
                {d.fields.map((field) => (
                  <div key={field.id}>
                    <dt>{field.label}</dt>
                    <dd>{current.ownAnswers?.[field.id] || "—"}</dd>
                  </div>
                ))}
              </dl>
            )
          )}
          {current.responses && current.responses.length > 0 && (
            <details className={s.nativeResponses} open={all}>
              <summary>Answers</summary>
              <ul>
                {current.responses.map((person) => (
                  <li key={person.principalId}>
                    <IdentityBadge
                      value={person.avatarUrl ?? null}
                      name={person.name}
                      seed={person.principalId}
                      size={22}
                      round
                    />
                    <div>
                      <strong>{person.principalId === current.viewerPrincipalId ? "You" : person.name}</strong>
                      {d.fields.map((field) =>
                        person.answers[field.id] ? (
                          <p key={field.id}>
                            <span className={s.muted}>
                              {field.label}
                              {/[?:.!]$/.test(field.label) ? " " : ": "}
                            </span>
                            {person.answers[field.id]}
                          </p>
                        ) : null,
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!current.responses && d.answers === "author" && (
            <small className={s.muted}>Only whoever asked reads the answers.</small>
          )}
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
          {!preview && current.canAdd && (
            <form
              className={s.nativeAdd}
              onSubmit={(event) => {
                event.preventDefault();
                addItem();
              }}
            >
              <input
                aria-label={`Add an item to ${title}`}
                placeholder="Add an item"
                value={adding}
                maxLength={200}
                disabled={participationDisabled}
                onChange={(event) => setAdding(event.target.value)}
              />
              <button type="submit" className={s.smallButton} disabled={participationDisabled || !adding.trim()}>
                Add
              </button>
            </form>
          )}
        </>
      )}
      {d.type === "approval" && (
        <>
          {d.details && (
            <p className={all ? s.nativeDetails : `${s.nativeDetails} ${s.nativeDescription}`}>{d.details}</p>
          )}
          <div className={s.nativeDecision} data-decision={decision?.value ?? "waiting"} aria-live="polite">
            {decision ? (
              <>
                <IdentityBadge
                  value={decision.by.avatarUrl ?? null}
                  name={decision.by.name}
                  seed={decision.by.principalId}
                  size={22}
                  round
                />
                <span>
                  <strong>{decision.value === "approved" ? "Approved" : "Declined"}</strong> by{" "}
                  {decision.by.principalId === current.viewerPrincipalId ? "you" : decision.by.name}
                </span>
              </>
            ) : (
              <span>
                Waiting for{" "}
                {approvers.length
                  ? approvers
                      .map((person) => (person.principalId === current.viewerPrincipalId ? "you" : person.name))
                      .join(approvers.length === 2 ? " or " : ", ")
                  : "an Editor of this Space"}
              </span>
            )}
          </div>
          {decision?.note && <p className={s.nativeNote}>“{decision.note}”</p>}
          {!preview && current.canDecide && !decision && (
            <div className={s.nativeDecide}>
              <input
                aria-label="Note with your decision"
                placeholder="Add a note (optional)"
                value={note}
                maxLength={500}
                disabled={participationDisabled}
                onChange={(event) => setNote(event.target.value)}
              />
              <div role="group" aria-label="Your decision">
                <button
                  type="button"
                  className={`${s.button} ${s.primary}`}
                  disabled={participationDisabled}
                  onClick={() => {
                    save({ operation: "decide", decision: "approved", note: note.trim() });
                    setNote("");
                  }}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={s.button}
                  disabled={participationDisabled}
                  onClick={() => {
                    save({ operation: "decide", decision: "declined", note: note.trim() });
                    setNote("");
                  }}
                >
                  Decline
                </button>
              </div>
            </div>
          )}
          {!preview && !closed && decision && decision.by.principalId === current.viewerPrincipalId && (
            <button
              type="button"
              className={`${s.smallButton} ${s.nativeUndo}`}
              disabled={participationDisabled}
              onClick={() => save({ operation: "decide", decision: null, note: "" })}
            >
              Take back
            </button>
          )}
        </>
      )}
      {d.type === "event" && (
        <>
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
      {!closed && "closesAt" in d && d.closesAt && (
        <small className={s.muted}>
          Closes{" "}
          {new Date(d.closesAt).toLocaleString(undefined, {
            weekday: "short",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </small>
      )}
      {!preview && (closed || (!current.canParticipate && !guestPicker)) && (
        <small role="status">
          {closed
            ? d.type === "event" && d.canceled
              ? "Canceled"
              : d.type === "approval"
                ? "Closed"
                : d.type === "schedule" && d.chosen
                  ? "Time picked"
                  : "Responses closed"
            : "You can't answer here: you're not in this Space."}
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
          title={`Edit ${title}`}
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
              void update(editing);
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
        data-native-shape={rowCount <= 3 ? "landscape" : rowCount <= 5 ? "square" : rowCount <= 7 ? "portrait" : "tall"}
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
                  {eventWhen(eventDate, d.endsAt ? new Date(d.endsAt) : null, d.timeZone)}
                </time>
              </div>
            </div>
            {menu}
          </header>
        )}
        {d.type !== "event" && d.title && (
          <header className={s.nativeHeader}>
            <strong className={s.nativeTitle}>{d.title}</strong>
            {d.type === "approval" && menu}
          </header>
        )}
        {controls(full || showAll || d.type !== "checklist")}
        {d.type === "approval" && <div className={s.nativeEnd} />}
        {d.type !== "event" && d.type !== "approval" && (
          <footer className={s.nativeFooter}>
            <small className={s.muted}>
              {d.type === "checklist"
                ? `${items.filter((item) => current.completed[item.id]).length}/${items.length} done`
                : d.type === "schedule" || d.type === "form" || several
                  ? `${current.responseCount ?? 0} answered`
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

/** When an event runs, briefly: "Fri, Dec 11, 6:00 – 7:00 PM EST", with the year only when it isn't this one. */
function eventWhen(start: Date, end: Date | null, timeZone: string): string {
  const year = (date: Date) => new Intl.DateTimeFormat("en", { year: "numeric", timeZone }).format(date);
  const format = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(year(start) === year(new Date()) ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });
  return end && end > start ? format.formatRange(start, end) : format.format(start);
}

/** The time most people can make, the earliest of any tie. */
function bestSlot(slots: { id: string }[], counts: Record<string, number> | null): string {
  let best = slots[0]?.id ?? "";
  for (const slot of slots) if ((counts?.[slot.id] ?? 0) > (counts?.[best] ?? 0)) best = slot.id;
  return best;
}
