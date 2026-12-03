"use client";
import { useEffect, useId, useState } from "react";
import {
  ACTIVITY_NOTIFICATIONS,
  cloudActorDisplayName,
  type ActivityNotificationKind,
  type CloudActor,
  type CloudCustomNotification,
  type CloudNotificationSettings,
  type CustomNotificationApp,
  type CustomNotificationAudience,
  type CustomNotificationTrigger,
  type NotificationRecoveryPolicy,
} from "@zo-feed/contracts";

import {
  APP_OPERATORS,
  appConditionReady,
  audienceFromForm,
  audienceSpace,
  chooseApp,
  fieldType,
  describeDestinations,
  describeTrigger,
  emptyForm,
  formFromNotification,
  placeholderHint,
  triggerFromForm,
  WEEKDAYS,
  type CustomNotificationForm,
} from "../custom-notification-form";
import { Dialog } from "./dialog";
import { NotificationVisual } from "./notifications";
import { Select } from "./select";
import s from "../studio-app.module.css";
import n from "./notifications.module.css";

export type NotificationSettingChange = { kind: ActivityNotificationKind; enabled: boolean };

/**
 * A built-in switch controls in-app activity and registered iPhone alerts together.
 */
export function NotificationSettingsSection({
  settings,
  busy,
  onChange,
}: {
  settings: CloudNotificationSettings;
  busy: boolean;
  onChange: (change: NotificationSettingChange) => void;
}) {
  return (
    <section className={s.settingsSection} aria-labelledby="settings-notifications">
      <h2 id="settings-notifications">Notifications</h2>
      <p className={s.muted}>
        {settings.pushAvailable
          ? "Choose what you hear about in the app and on your iPhone. Each switch controls both. Allow notifications in the iPhone app to receive alerts."
          : "Choose what you hear about in the app."}{" "}
        Custom notifications someone sets up for a space you’re in arrive in the app too, unless you turn that space’s
        notifications off.
      </p>
      {settings.kinds.map(({ kind, enabled }) => {
        const definition = ACTIVITY_NOTIFICATIONS[kind];
        const labelId = `notification-${kind.replace(".", "-")}`;
        return (
          <div className={`${s.settingsRow} ${n.settingRow}`} key={kind} data-off={!enabled || undefined}>
            <NotificationVisual kind={kind} size={32} />
            <div>
              <strong id={labelId}>{definition.label}</strong>
              <span className={s.muted}>{definition.description}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-labelledby={labelId}
              className={`${s.switch} ${enabled ? s.switchOn : ""} ${n.smallSwitch}`}
              disabled={busy}
              onClick={() => onChange({ kind, enabled: !enabled })}
            >
              <span />
            </button>
          </div>
        );
      })}
    </section>
  );
}

export interface CustomNotificationDraft {
  recovery?: NotificationRecoveryPolicy | null;
  name: string;
  trigger: CustomNotificationTrigger;
  message: string;
  inApp: boolean;
  conversationIds: string[];
  audience: CustomNotificationAudience;
}

/** Notifications a person (or their agent) made: a list, and a dialog to make or edit one. */
export function CustomNotificationsSection({
  settings,
  spaces,
  busy,
  loadPeople,
  loadApps,
  onSave,
  onLifecycle,
}: {
  settings: CloudNotificationSettings;
  /** Spaces the person can read, for "when someone posts in…". */
  spaces: readonly CloudActor[];
  busy: boolean;
  /** The people who can read a Space, for choosing whom it notifies. */
  loadPeople?: ((spaceActorId: string) => Promise<CloudActor[]>) | undefined;
  /** The Apps whose data the person can watch, for "when App data…". */
  loadApps?: (() => Promise<CustomNotificationApp[]>) | undefined;
  /** Resolves true once saved; otherwise the editor stays open with what was typed. */
  onSave: (draft: CustomNotificationDraft, id?: string) => Promise<boolean>;
  onLifecycle: (id: string, lifecycle: "pause" | "resume" | "approve" | "delete") => void;
}) {
  const [editing, setEditing] = useState<{ id?: string; form: CustomNotificationForm } | null>(null);
  const spaceName = (actorId: string) => spaces.find((space) => space.id === actorId)?.name;
  return (
    <section className={s.settingsSection} aria-labelledby="settings-custom">
      <div className={n.sectionHeading}>
        <h2 id="settings-custom">Custom notifications</h2>
        <button
          type="button"
          className={s.smallButton}
          disabled={busy}
          onClick={() => setEditing({ form: emptyForm(spaces[0]?.id ?? "") })}
        >
          New
        </button>
      </div>
      <p className={s.muted}>
        Make your own: hear when someone posts in a space or an App’s data matches, or send a message at a time you
        choose. Your agent can set these up too, and you approve them here.
      </p>
      {settings.custom.map((custom) => (
        <CustomNotificationRow
          key={custom.id}
          custom={custom}
          summary={describeTrigger(custom.trigger, spaceName, custom.appName)}
          destinations={describeDestinations(custom, settings.destinations, spaceName)}
          busy={busy}
          onEdit={() => setEditing({ id: custom.id, form: formFromNotification(custom) })}
          onLifecycle={(lifecycle) => onLifecycle(custom.id, lifecycle)}
        />
      ))}
      {settings.custom.length === 0 && <p className={`${s.muted} ${n.emptyCustom}`}>None yet.</p>}
      {editing && (
        <CustomNotificationDialog
          initial={editing.form}
          editing={editing.id !== undefined}
          settings={settings}
          spaces={spaces}
          busy={busy}
          loadPeople={loadPeople}
          loadApps={loadApps}
          onClose={() => setEditing(null)}
          onSave={(draft) => {
            const saving = editing;
            void onSave({ ...draft, ...(saving.id && !draft.recovery ? { recovery: null } : {}) }, saving.id).then(
              (saved) => {
                // Closes only the editor that saved, and only once it did.
                if (saved) setEditing((current) => (current === saving ? null : current));
              },
            );
          }}
        />
      )}
    </section>
  );
}

function CustomNotificationRow({
  custom,
  summary,
  destinations,
  busy,
  onEdit,
  onLifecycle,
}: {
  custom: CloudCustomNotification;
  summary: string;
  destinations: string;
  busy: boolean;
  onEdit: () => void;
  onLifecycle: (lifecycle: "pause" | "resume" | "approve" | "delete") => void;
}) {
  return (
    <div className={`${s.settingsRow} ${n.settingRow}`} data-off={custom.status === "paused" || undefined}>
      <NotificationVisual kind="custom" size={32} />
      <div>
        <strong>
          {custom.name}
          {custom.status === "pending_approval" && (
            <span className={`${s.badge} ${n.statusBadge}`}>Needs your approval</span>
          )}
          {custom.status === "paused" && <span className={`${s.badge} ${n.statusBadge}`}>Paused</span>}
        </strong>
        <span className={s.muted}>{summary}</span>
        <span className={s.muted}>
          {destinations}
          {custom.createdVia === "agent" ? " · Set up by your agent" : ""}
        </span>
        {custom.deliverySummary && Object.values(custom.deliverySummary).some((count) => count > 0) && (
          <span className={s.muted} aria-label="Delivery status">
            {[
              custom.deliverySummary.pending > 0 && `${custom.deliverySummary.pending} pending`,
              custom.deliverySummary.delivered > 0 && `${custom.deliverySummary.delivered} delivered`,
              custom.deliverySummary.skipped > 0 && `${custom.deliverySummary.skipped} skipped`,
              custom.deliverySummary.attention > 0 && `${custom.deliverySummary.attention} need attention`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {!!custom.deliveryHistory?.length && (
          <details>
            <summary>Delivery history</summary>
            <ul>
              {custom.deliveryHistory.map((item) => (
                <li key={item.id}>
                  <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
                  {" · "}
                  {item.description}
                </li>
              ))}
            </ul>
          </details>
        )}
        {custom.recovery && (
          <span className={s.muted}>
            Keep trying for {custom.recovery.maxDelayMinutes} minutes
            {custom.recovery.deadlineField ? `, until the App’s ${custom.recovery.deadlineField}` : ""}.
            {custom.recovery.backupConversationId ? " An approved backup device may deliver after one minute." : ""}
          </span>
        )}
        {custom.lastError && <span className={n.warning}>{custom.lastError}</span>}
      </div>
      <span className={n.rowActions}>
        {custom.status === "pending_approval" && (
          <button
            type="button"
            className={`${s.button} ${s.primary}`}
            disabled={busy}
            onClick={() => onLifecycle("approve")}
          >
            Approve
          </button>
        )}
        {custom.status === "active" && (
          <button type="button" className={s.smallButton} disabled={busy} onClick={() => onLifecycle("pause")}>
            Pause
          </button>
        )}
        {custom.status === "paused" && (
          <button type="button" className={s.smallButton} disabled={busy} onClick={() => onLifecycle("resume")}>
            Resume
          </button>
        )}
        <button type="button" className={s.smallButton} disabled={busy} onClick={onEdit}>
          Edit
        </button>
        <button type="button" className={s.smallButton} disabled={busy} onClick={() => onLifecycle("delete")}>
          Delete
        </button>
      </span>
    </div>
  );
}

export function CustomNotificationDialog({
  initial,
  editing,
  settings,
  spaces,
  busy,
  loadPeople,
  loadApps,
  initialApps,
  onClose,
  onSave,
}: {
  initial: CustomNotificationForm;
  editing: boolean;
  settings: CloudNotificationSettings;
  spaces: readonly CloudActor[];
  busy: boolean;
  loadPeople?: ((spaceActorId: string) => Promise<CloudActor[]>) | undefined;
  loadApps?: (() => Promise<CustomNotificationApp[]>) | undefined;
  /** Apps already known, so a gallery or test needn't load them. */
  initialApps?: CustomNotificationApp[] | undefined;
  onClose: () => void;
  onSave: (draft: CustomNotificationDraft) => void;
}) {
  const [form, setForm] = useState(() => pointAtApp(initial, initialApps ?? null));
  const ids = useId();
  const set = <K extends keyof CustomNotificationForm>(key: K, value: CustomNotificationForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // Only a Space's owner and editors may notify its people.
  const editable = spaces.filter((space) => space.canPost && !space.shared);
  const [apps, setApps] = useState<CustomNotificationApp[] | null>(initialApps ?? null);
  const watching = form.when === "app_condition";
  useEffect(() => {
    if (!watching || apps !== null) return;
    let current = true;
    const loaded = (list: CustomNotificationApp[]) => {
      if (!current) return;
      setApps(list);
      setForm((f) => pointAtApp(f, list));
    };
    void (loadApps?.() ?? Promise.resolve([])).then(loaded, () => loaded([]));
    return () => {
      current = false;
    };
  }, [watching, apps, loadApps]);
  const app = apps?.find((candidate) => candidate.id === form.appId);
  const collection = app?.collections.find((candidate) => candidate.name === form.collection);
  const type = fieldType(form, apps ?? []);
  const placeholders = form.when === "app_condition" ? placeholderHint(collection?.fields) : null;
  const audienceSpaceId = audienceSpace(form);
  const canNotifyPeople =
    form.when === "schedule" ? editable.length > 0 : editable.some((space) => space.id === audienceSpaceId);
  const audience = canNotifyPeople ? form.audience : "me";
  const [people, setPeople] = useState<{ spaceActorId: string; people: CloudActor[] } | null>(null);
  useEffect(() => {
    if (audience !== "members" || !audienceSpaceId || !loadPeople) return;
    let current = true;
    void loadPeople(audienceSpaceId).then((loaded) => {
      if (current) setPeople({ spaceActorId: audienceSpaceId, people: loaded });
    });
    return () => {
      current = false;
    };
  }, [audience, audienceSpaceId, loadPeople]);
  const members = people?.spaceActorId === audienceSpaceId ? people.people : null;
  const ready =
    form.name.trim() &&
    form.message.trim() &&
    (form.inApp || form.conversationIds.length > 0 || audience !== "me") &&
    (form.when !== "space_post" || form.spaceActorId) &&
    (form.when !== "schedule" || form.repeat !== "weekly" || form.days.length > 0) &&
    (form.when !== "app_condition" || appConditionReady(form, apps ?? [])) &&
    (audience === "me" || audienceSpaceId) &&
    (audience !== "members" || form.memberIds.length > 0);
  return (
    <Dialog title={editing ? "Edit notification" : "New notification"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          onSave({
            name: form.name.trim(),
            trigger: triggerFromForm(form, timezone, apps ?? []),
            message: form.message.trim(),
            inApp: form.inApp,
            conversationIds: form.conversationIds,
            audience: audienceFromForm({ ...form, audience }),
            ...(form.maxDelayMinutes === 5 && !form.deadlineField && !form.supersedeField && !form.backupConversationId
              ? {}
              : {
                  recovery: {
                    maxDelayMinutes: form.maxDelayMinutes,
                    ...(form.conversationIds.length === 1 && form.backupConversationId
                      ? { backupConversationId: form.backupConversationId }
                      : {}),
                    ...(watching && form.deadlineField ? { deadlineField: form.deadlineField } : {}),
                    ...(watching && form.supersedeField ? { supersedeField: form.supersedeField } : {}),
                  },
                }),
          });
        }}
      >
        <label className={s.field}>
          Name
          <input
            className={s.input}
            value={form.name}
            maxLength={80}
            placeholder="Venue updates"
            onChange={(event) => set("name", event.target.value)}
          />
        </label>
        <fieldset className={`${s.field} ${n.fieldset}`}>
          <legend>When</legend>
          <span className={n.segmented} role="radiogroup" aria-label="When">
            {(
              [
                ["space_post", "Someone posts"],
                ["schedule", "At a time"],
                ["app_condition", "App data"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className={n.segment} data-selected={form.when === value || undefined}>
                <input
                  type="radio"
                  name={`${ids}-when`}
                  checked={form.when === value}
                  onChange={() => setForm((f) => pointAtApp({ ...f, when: value }, apps))}
                />
                {label}
              </label>
            ))}
          </span>
          {form.when === "app_condition" ? (
            apps === null ? (
              <span className={s.muted}>Loading Apps…</span>
            ) : apps.length === 0 ? (
              <span className={s.muted}>No Apps with data you can read yet.</span>
            ) : (
              <>
                <label className={n.inline}>
                  App
                  <Select
                    value={form.appId}
                    onChange={(event) => setForm((f) => chooseApp(f, apps, event.target.value))}
                  >
                    {apps.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </option>
                    ))}
                  </Select>
                </label>
                {(app?.collections.length ?? 0) > 1 && (
                  <label className={n.inline}>
                    Data
                    <Select
                      value={form.collection}
                      onChange={(event) => setForm((f) => chooseApp(f, apps, f.appId, event.target.value))}
                    >
                      {app?.collections.map((candidate) => (
                        <option key={candidate.name} value={candidate.name}>
                          {candidate.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <label className={n.inline}>
                  If
                  <Select
                    value={form.field}
                    aria-label="Field"
                    onChange={(event) => setForm((f) => chooseApp(f, apps, f.appId, f.collection, event.target.value))}
                  >
                    {collection?.fields.map((field) => (
                      <option key={field.name} value={field.name}>
                        {field.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={form.operator}
                    aria-label="Comparison"
                    onChange={(event) => set("operator", event.target.value as CustomNotificationForm["operator"])}
                  >
                    {APP_OPERATORS.filter((operator) => operator.types.includes(type ?? "string")).map((operator) => (
                      <option key={operator.value} value={operator.value}>
                        {operator.label}
                      </option>
                    ))}
                  </Select>
                  {type === "boolean" ? (
                    <Select
                      value={form.value}
                      aria-label="Value"
                      onChange={(event) => set("value", event.target.value)}
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </Select>
                  ) : (
                    <input
                      className={s.input}
                      value={form.value}
                      aria-label="Value"
                      maxLength={200}
                      type={type === "number" ? "number" : "text"}
                      placeholder={type === "number" ? "0" : "Value"}
                      onChange={(event) => set("value", event.target.value)}
                    />
                  )}
                </label>
                {collection?.fields.some((field) => field.type === "string") && (
                  <label className={n.inline}>
                    Add to message
                    <Select value={form.includeField} onChange={(event) => set("includeField", event.target.value)}>
                      <option value="">Nothing</option>
                      {collection.fields
                        .filter((field) => field.type === "string")
                        .map((field) => (
                          <option key={field.name} value={field.name}>
                            {field.name}
                          </option>
                        ))}
                    </Select>
                  </label>
                )}
              </>
            )
          ) : form.when === "space_post" ? (
            <>
              <label className={n.inline}>
                In
                <Select
                  value={form.spaceActorId}
                  onChange={(event) => setForm((f) => ({ ...f, spaceActorId: event.target.value, memberIds: [] }))}
                >
                  {spaces.map((space) => (
                    <option key={space.id} value={space.id}>
                      {space.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className={n.inline}>
                Mentioning
                <input
                  className={s.input}
                  value={form.contains}
                  maxLength={80}
                  placeholder="Any post (optional words)"
                  onChange={(event) => set("contains", event.target.value)}
                />
              </label>
            </>
          ) : (
            <>
              <label className={n.inline}>
                Repeat
                <Select
                  value={form.repeat}
                  onChange={(event) => set("repeat", event.target.value as CustomNotificationForm["repeat"])}
                >
                  <option value="once">Once</option>
                  <option value="daily">Every day</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekly">Weekly</option>
                </Select>
              </label>
              {form.repeat === "once" && (
                <label className={n.inline}>
                  On
                  <input
                    className={s.input}
                    type="date"
                    value={form.date}
                    onChange={(event) => set("date", event.target.value)}
                  />
                </label>
              )}
              {form.repeat === "weekly" && (
                <span className={n.days} role="group" aria-label="Days">
                  {WEEKDAYS.map((day, index) => (
                    <label key={day} className={n.segment} data-selected={form.days.includes(index) || undefined}>
                      <input
                        type="checkbox"
                        checked={form.days.includes(index)}
                        onChange={(event) =>
                          set(
                            "days",
                            event.target.checked ? [...form.days, index] : form.days.filter((d) => d !== index),
                          )
                        }
                      />
                      {day}
                    </label>
                  ))}
                </span>
              )}
              <label className={n.inline}>
                At
                <input
                  className={s.input}
                  type="time"
                  value={form.time}
                  onChange={(event) => set("time", event.target.value)}
                />
              </label>
            </>
          )}
        </fieldset>
        <label className={s.field}>
          Message
          <textarea
            className={`${s.input} ${n.messageField}`}
            value={form.message}
            maxLength={500}
            placeholder={
              form.when === "schedule"
                ? "Picks are due tonight"
                : form.when === "app_condition"
                  ? "The recap is ready"
                  : "Something new about the venue"
            }
            onChange={(event) => set("message", event.target.value)}
          />
        </label>
        {placeholders !== null && <p className={s.muted}>{placeholders}</p>}
        {canNotifyPeople && (
          <fieldset className={`${s.field} ${n.fieldset}`}>
            <legend>Notify</legend>
            <span className={n.segmented} role="radiogroup" aria-label="Notify">
              {(
                [
                  ["me", "Just me"],
                  ["space", "Everyone in the space"],
                  ["members", "Chosen people"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={n.segment} data-selected={audience === value || undefined}>
                  <input
                    type="radio"
                    name={`${ids}-audience`}
                    checked={audience === value}
                    onChange={() =>
                      setForm((f) => ({
                        ...f,
                        audience: value,
                        // A scheduled notification needs a Space whose people hear it.
                        audienceSpaceActorId: editable.some((space) => space.id === f.audienceSpaceActorId)
                          ? f.audienceSpaceActorId
                          : (editable[0]?.id ?? ""),
                      }))
                    }
                  />
                  {label}
                </label>
              ))}
            </span>
            {audience !== "me" && form.when === "schedule" && (
              <label className={n.inline}>
                In
                <Select
                  value={form.audienceSpaceActorId}
                  onChange={(event) =>
                    setForm((f) => ({ ...f, audienceSpaceActorId: event.target.value, memberIds: [] }))
                  }
                >
                  {editable.map((space) => (
                    <option key={space.id} value={space.id}>
                      {space.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {audience === "members" &&
              (members === null ? (
                <span className={s.muted}>Loading people…</span>
              ) : members.length === 0 ? (
                <span className={s.muted}>No one else can see this space yet.</span>
              ) : (
                members.map((person) => (
                  <label className={n.destination} key={person.ownerId}>
                    <input
                      type="checkbox"
                      checked={form.memberIds.includes(person.ownerId)}
                      onChange={(event) =>
                        set(
                          "memberIds",
                          event.target.checked
                            ? [...form.memberIds, person.ownerId]
                            : form.memberIds.filter((id) => id !== person.ownerId),
                        )
                      }
                    />
                    {cloudActorDisplayName(person)}
                  </label>
                ))
              ))}
            {audience !== "me" && (
              <span className={s.muted}>
                They get it in the app, unless they turned this space’s notifications off.
              </span>
            )}
          </fieldset>
        )}
        <fieldset className={`${s.field} ${n.fieldset}`}>
          <legend>If a device is offline</legend>
          <label className={s.field}>
            Keep trying for
            <Select
              value={form.maxDelayMinutes}
              onChange={(event) => set("maxDelayMinutes", Number(event.target.value))}
            >
              <option value={5}>5 minutes</option>
              <option value={60}>1 hour</option>
              <option value={1440}>1 day</option>
              <option value={10080}>1 week</option>
              {![5, 60, 1440, 10080].includes(form.maxDelayMinutes) && (
                <option value={form.maxDelayMinutes}>{form.maxDelayMinutes} minutes</option>
              )}
            </Select>
          </label>
          {watching && (
            <>
              <label className={s.field}>
                Stop at App deadline
                <Select value={form.deadlineField} onChange={(event) => set("deadlineField", event.target.value)}>
                  <option value="">No App deadline</option>
                  {collection?.fields
                    .filter((field) => field.type === "string")
                    .map((field) => (
                      <option key={field.name}>{field.name}</option>
                    ))}
                </Select>
              </label>
              <label className={s.field}>
                Replace older updates with the same
                <Select value={form.supersedeField} onChange={(event) => set("supersedeField", event.target.value)}>
                  <option value="">Keep each update</option>
                  {collection?.fields
                    .filter((field) => field.type !== "boolean")
                    .map((field) => (
                      <option key={field.name}>{field.name}</option>
                    ))}
                </Select>
              </label>
            </>
          )}
          <label className={s.field}>
            Backup device
            <Select
              value={form.backupConversationId}
              onChange={(event) => set("backupConversationId", event.target.value)}
            >
              <option value="">Wait for the primary device</option>
              {settings.destinations
                .filter(
                  (destination) =>
                    form.conversationIds.length === 1 && destination.backupFor?.includes(form.conversationIds[0]!),
                )
                .map((destination) => (
                  <option key={destination.id} value={destination.id}>
                    {destination.label}
                  </option>
                ))}
            </Select>
          </label>
          <p className={s.muted}>
            An approved backup for the same account and conversation may deliver after one minute if the message is
            still unsent.
          </p>
          <p className={s.muted}>
            Missed messages arrive while useful. Expired updates are skipped. An App deadline must contain a timestamp
            with a timezone.
          </p>
        </fieldset>
        <fieldset className={`${s.field} ${n.fieldset}`}>
          <legend>Deliver to</legend>
          <label className={n.destination}>
            <input type="checkbox" checked={form.inApp} onChange={(event) => set("inApp", event.target.checked)} />
            In app
          </label>
          {settings.destinations.map((destination) => (
            <label className={n.destination} key={destination.id}>
              <input
                type="checkbox"
                checked={form.conversationIds.includes(destination.id)}
                onChange={(event) =>
                  set(
                    "conversationIds",
                    event.target.checked
                      ? [...form.conversationIds, destination.id]
                      : form.conversationIds.filter((id) => id !== destination.id),
                  )
                }
              />
              {destination.label}
              {destination.kind === "group" && <span className={s.muted}> · group chat</span>}
            </label>
          ))}
        </fieldset>
        <div className={s.dialogFooter}>
          <span className={s.muted}>
            {form.when === "schedule"
              ? `Times are in ${timezone}.`
              : form.when === "app_condition"
                ? "Only entries that start matching notify, each once."
                : "You won’t be notified about your own posts."}
          </span>
          <button className={`${s.button} ${s.primary}`} disabled={busy || !ready}>
            {editing ? "Save" : "Create"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Once the Apps are known, an App-condition form points at a real App, collection and field. */
function pointAtApp(
  form: CustomNotificationForm,
  apps: readonly CustomNotificationApp[] | null,
): CustomNotificationForm {
  if (form.when !== "app_condition" || apps === null || apps.length === 0) return form;
  return chooseApp(
    form,
    apps,
    apps.some((app) => app.id === form.appId) ? form.appId : apps[0]!.id,
    form.collection,
    form.field,
  );
}
