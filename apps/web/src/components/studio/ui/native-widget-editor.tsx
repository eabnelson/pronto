"use client";
import { Select } from "./select";
import { nativeWidgetDefinitionSchema, type NativeWidgetDefinition } from "@zo-feed/contracts";
import { Icon } from "../icons";
import { NativeEventTime } from "./native-event-time";
import e from "./native-widget-editor.module.css";

export function defaultNative(type: NativeWidgetDefinition["type"]): NativeWidgetDefinition {
  const title = "";
  if (type === "poll")
    return {
      type,
      title,
      choices: [
        { id: crypto.randomUUID(), label: "" },
        { id: crypto.randomUUID(), label: "" },
      ],
      closed: false,
      closesAt: null,
      multiple: false,
      results: "always",
      voters: "named",
    };
  if (type === "checklist")
    return {
      type,
      title,
      items: [{ id: crypto.randomUUID(), label: "", archived: false }],
      mode: "shared",
      adding: "author",
    };
  if (type === "approval") return { type, title, details: "", closesAt: null, closed: false };
  if (type === "schedule") {
    // Two times to start from: tomorrow and the day after, on the hour.
    const at = (days: number) => {
      const date = new Date(Date.now() + days * 86400000);
      date.setMinutes(0, 0, 0);
      return date.toISOString();
    };
    return {
      type,
      title,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      slots: [
        { id: crypto.randomUUID(), startsAt: at(1), endsAt: null },
        { id: crypto.randomUUID(), startsAt: at(2), endsAt: null },
      ],
      chosen: null,
      closesAt: null,
      closed: false,
      voters: "named",
    };
  }
  if (type === "form")
    return {
      type,
      title,
      fields: [{ id: crypto.randomUUID(), label: "", kind: "short", required: false }],
      answers: "everyone",
      closesAt: null,
      closed: false,
    };
  return {
    type,
    title,
    description: "",
    startsAt: new Date(Date.now() + 86400000).toISOString(),
    endsAt: null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    location: "",
    link: null,
    closed: false,
    canceled: false,
    guestList: "named",
  };
}

/**
 * A widget as it is posted: blank choices and items left out, so a person
 * need not remove the empty row they did not fill in.
 */
export function tidyNative(d: NativeWidgetDefinition): NativeWidgetDefinition {
  if (d.type === "poll") {
    const filled = d.choices.filter((choice) => choice.label.trim());
    return { ...d, title: d.title.trim(), choices: filled.length >= 2 ? filled : d.choices };
  }
  if (d.type === "checklist")
    return { ...d, title: d.title.trim(), items: d.items.filter((item) => item.archived || item.label.trim()) };
  if (d.type === "form") {
    const filled = d.fields.filter((field) => field.label.trim());
    return { ...d, title: d.title.trim(), fields: filled.length ? filled : d.fields };
  }
  return { ...d, title: d.title.trim() };
}

/** What to fix before a widget can be posted, in words; empty when it is ready. */
export function nativeProblem(d: NativeWidgetDefinition): string {
  const check = nativeWidgetDefinitionSchema.safeParse(d);
  if (check.success) return "";
  const issue = check.error.issues[0]!;
  const field = String(issue.path[0]);
  if (field === "title")
    return d.type === "event"
      ? "Give the event a name."
      : d.type === "approval"
        ? "Say what needs a yes or no."
        : "Keep the name under 200 characters.";
  if (field === "choices")
    return d.type === "poll" && d.choices.filter((c) => c.label.trim()).length < 2
      ? "Give the poll at least two choices."
      : "Give every choice a name of up to 200 characters.";
  if (field === "slots")
    return d.type === "schedule" && d.slots.length < 2
      ? "Offer at least two times."
      : "Make each time end after it starts.";
  if (field === "fields") return "Give every question a few words, up to 200 characters.";
  return (
    {
      chosen: "Pick one of the times.",
      items: "Give every item a name of up to 200 characters.",
      timeZone: "Choose a valid time zone.",
      startsAt: "Choose a valid start date and time.",
      endsAt: "Choose an end after the start.",
      closesAt: "Choose a valid closing date and time.",
      link: "Use a complete https:// link.",
      description: "Keep the description under 2,000 characters.",
      details: "Keep the details under 2,000 characters.",
      location: "Keep the location under 500 characters.",
    }[field] ?? issue.message
  );
}

/** An optional time after which no answers are taken. */
function ClosingTime({ value, onChange }: { value: string | null; onChange: (closesAt: string | null) => void }) {
  return (
    <>
      <label className={e.toggle}>
        <span>Set closing time</span>
        <input
          type="checkbox"
          role="switch"
          checked={value !== null}
          onChange={(event) => onChange(event.target.checked ? new Date(Date.now() + 86400000).toISOString() : null)}
        />
      </label>
      {value !== null && (
        <NativeEventTime
          label="Closes"
          value={value}
          timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
          onChange={onChange}
        />
      )}
    </>
  );
}

/** A widget that has been posted can be closed by hand. */
function CloseToggle({ checked, onChange }: { checked: boolean; onChange: (closed: boolean) => void }) {
  return (
    <label className={e.toggle}>
      <span>Close responses</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

export function NativeDefinitionEditor({
  value: d,
  onChange,
  creating = false,
}: {
  value: NativeWidgetDefinition;
  onChange: (d: NativeWidgetDefinition) => void;
  /** A widget not posted yet has nothing to close or cancel. */
  creating?: boolean;
}) {
  return (
    <div className={e.editor}>
      <label>
        <span>
          {d.type === "poll" || d.type === "schedule"
            ? "Question"
            : d.type === "approval"
              ? "What needs a yes or no"
              : "Title"}
        </span>
        <input
          placeholder={
            d.type === "event"
              ? "Give it a name"
              : d.type === "approval"
                ? "Ship the new pricing page"
                : d.type === "poll"
                  ? "Ask a question (optional)"
                  : d.type === "schedule"
                    ? "When works for the review? (optional)"
                    : d.type === "form"
                      ? "Name the questions (optional)"
                      : "Name the list (optional)"
          }
          value={d.title}
          maxLength={200}
          required={d.type === "event" || d.type === "approval"}
          onChange={(event) => onChange({ ...d, title: event.target.value })}
        />
      </label>
      {d.type === "approval" && (
        <>
          <label>
            <span>Details</span>
            <textarea
              aria-label="Approval details"
              placeholder="What they should know before deciding"
              rows={3}
              maxLength={2000}
              value={d.details}
              onChange={(event) => onChange({ ...d, details: event.target.value })}
            />
          </label>
          <p className={e.hint}>Whoever you tag in the Post decides. If you tag no one, any Editor of the Space can.</p>
          <fieldset>
            <legend>Responses</legend>
            <ClosingTime value={d.closesAt} onChange={(closesAt) => onChange({ ...d, closesAt })} />
          </fieldset>
        </>
      )}
      {d.type === "schedule" && (
        <>
          <fieldset>
            <legend>Times</legend>
            {d.slots.map((slot, i) => (
              <div key={slot.id} className={e.slot}>
                <NativeEventTime
                  label={"Time " + (i + 1)}
                  value={slot.startsAt}
                  timeZone={d.timeZone}
                  onChange={(startsAt) =>
                    onChange({
                      ...d,
                      slots: d.slots.map((old) =>
                        old.id === slot.id
                          ? {
                              ...old,
                              startsAt,
                              // An end moves with its start, so the length stays the same.
                              endsAt:
                                old.endsAt && Number.isFinite(Date.parse(startsAt))
                                  ? new Date(
                                      Date.parse(startsAt) + (Date.parse(old.endsAt) - Date.parse(old.startsAt)),
                                    ).toISOString()
                                  : old.endsAt,
                            }
                          : old,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className={e.remove}
                  aria-label={"Remove time " + (i + 1)}
                  disabled={d.slots.length <= 2}
                  onClick={() => onChange({ ...d, slots: d.slots.filter((old) => old.id !== slot.id) })}
                >
                  <Icon name="close" size={18} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={e.add}
              disabled={d.slots.length >= 20}
              onClick={() => {
                const last = d.slots.at(-1);
                const next = new Date((last ? Date.parse(last.startsAt) : Date.now()) + 86400000).toISOString();
                onChange({ ...d, slots: [...d.slots, { id: crypto.randomUUID(), startsAt: next, endsAt: null }] });
              }}
            >
              Add time
            </button>
            <label>
              <span>Time zone</span>
              <input
                aria-label="Time zone for the times"
                value={d.timeZone}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(event) => onChange({ ...d, timeZone: event.target.value })}
              />
            </label>
          </fieldset>
          <fieldset>
            <legend>Responses</legend>
            <label>
              <span>Who picked what</span>
              <Select
                value={d.voters}
                onChange={(event) => onChange({ ...d, voters: event.target.value as typeof d.voters })}
              >
                <option value="named">Names shared with this Space</option>
                <option value="totals">Totals only</option>
              </Select>
            </label>
            <ClosingTime value={d.closesAt} onChange={(closesAt) => onChange({ ...d, closesAt })} />
            {!creating && <CloseToggle checked={d.closed} onChange={(closed) => onChange({ ...d, closed })} />}
          </fieldset>
        </>
      )}
      {d.type === "form" && (
        <>
          <fieldset>
            <legend>Questions</legend>
            {d.fields.map((field, i) => (
              <div key={field.id} className={e.field}>
                <div className={e.item}>
                  <input
                    aria-label={"Question " + (i + 1)}
                    placeholder={"Question " + (i + 1)}
                    value={field.label}
                    required
                    maxLength={200}
                    onChange={(event) =>
                      onChange({
                        ...d,
                        fields: d.fields.map((old) =>
                          old.id === field.id ? { ...old, label: event.target.value } : old,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className={e.remove}
                    aria-label={"Remove question " + (i + 1)}
                    disabled={d.fields.length <= 1}
                    onClick={() => onChange({ ...d, fields: d.fields.filter((old) => old.id !== field.id) })}
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>
                <div className={e.fieldOptions}>
                  <Select
                    aria-label={"Answer length for question " + (i + 1)}
                    value={field.kind}
                    onChange={(event) =>
                      onChange({
                        ...d,
                        fields: d.fields.map((old) =>
                          old.id === field.id ? { ...old, kind: event.target.value as typeof field.kind } : old,
                        ),
                      })
                    }
                  >
                    <option value="short">Short answer</option>
                    <option value="long">Paragraph</option>
                  </Select>
                  <label className={e.toggle}>
                    <span>Required</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={field.required}
                      onChange={(event) =>
                        onChange({
                          ...d,
                          fields: d.fields.map((old) =>
                            old.id === field.id ? { ...old, required: event.target.checked } : old,
                          ),
                        })
                      }
                    />
                  </label>
                </div>
              </div>
            ))}
            <button
              type="button"
              className={e.add}
              disabled={d.fields.length >= 10}
              onClick={() =>
                onChange({
                  ...d,
                  fields: [...d.fields, { id: crypto.randomUUID(), label: "", kind: "short", required: false }],
                })
              }
            >
              Add question
            </button>
          </fieldset>
          <fieldset>
            <legend>Responses</legend>
            <label>
              <span>Who reads the answers</span>
              <Select
                value={d.answers}
                onChange={(event) => onChange({ ...d, answers: event.target.value as typeof d.answers })}
              >
                <option value="everyone">Everyone in this Space</option>
                <option value="author">Only you</option>
              </Select>
            </label>
            <ClosingTime value={d.closesAt} onChange={(closesAt) => onChange({ ...d, closesAt })} />
            {!creating && <CloseToggle checked={d.closed} onChange={(closed) => onChange({ ...d, closed })} />}
          </fieldset>
        </>
      )}
      {d.type === "poll" && (
        <>
          <fieldset>
            <legend>Choices</legend>
            {d.choices.map((choice, i) => (
              <div key={choice.id} className={e.item}>
                <input
                  aria-label={"Choice " + (i + 1)}
                  placeholder={"Choice " + (i + 1)}
                  value={choice.label}
                  required
                  maxLength={200}
                  onChange={(event) =>
                    onChange({
                      ...d,
                      choices: d.choices.map((old) =>
                        old.id === choice.id ? { ...old, label: event.target.value } : old,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className={e.remove}
                  aria-label={"Remove choice " + (i + 1)}
                  disabled={d.choices.length <= 2}
                  onClick={() =>
                    onChange({
                      ...d,
                      choices: d.choices.filter((old) => old.id !== choice.id),
                    })
                  }
                >
                  <Icon name="close" size={18} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={e.add}
              disabled={d.choices.length >= 8}
              onClick={() =>
                onChange({
                  ...d,
                  choices: [...d.choices, { id: crypto.randomUUID(), label: "" }],
                })
              }
            >
              Add choice
            </button>
          </fieldset>
          <fieldset>
            <legend>Responses</legend>
            <label>
              <span>Voters</span>
              <Select
                value={d.voters ?? "totals"}
                onChange={(event) =>
                  onChange({
                    ...d,
                    voters: event.target.value as "totals" | "named",
                  })
                }
              >
                <option value="totals">Totals only</option>
                <option value="named">Names shared with this Space</option>
              </Select>
            </label>
            <label>
              <span>Results</span>
              <Select
                value={d.results}
                onChange={(event) =>
                  onChange({
                    ...d,
                    results: event.target.value as typeof d.results,
                  })
                }
              >
                <option value="after_voting">After voting</option>
                <option value="always">Always visible</option>
              </Select>
            </label>
            <label className={e.toggle}>
              <span>Let people pick more than one</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.multiple}
                onChange={(event) => onChange({ ...d, multiple: event.target.checked })}
              />
            </label>
            <ClosingTime value={d.closesAt} onChange={(closesAt) => onChange({ ...d, closesAt })} />
            {!creating && (
              <label className={e.toggle}>
                <span>Close responses</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={d.closed}
                  onChange={(event) => onChange({ ...d, closed: event.target.checked })}
                />
              </label>
            )}
          </fieldset>
        </>
      )}
      {d.type === "checklist" && (
        <>
          <fieldset>
            <legend>Items</legend>
            {d.items
              .filter((item) => !item.archived)
              .map((item, i) => (
                <div key={item.id} className={e.item}>
                  <input
                    aria-label={"Item " + (i + 1)}
                    placeholder={"Item " + (i + 1)}
                    value={item.label}
                    required
                    maxLength={200}
                    onChange={(event) =>
                      onChange({
                        ...d,
                        items: d.items.map((old) => (old.id === item.id ? { ...old, label: event.target.value } : old)),
                      })
                    }
                  />
                  <button
                    type="button"
                    className={e.remove}
                    aria-label={"Remove item " + (i + 1)}
                    onClick={() =>
                      onChange({
                        ...d,
                        items: d.items
                          .filter((old) => old.id !== item.id || old.label.trim())
                          .map((old) => (old.id === item.id ? { ...old, archived: true } : old)),
                      })
                    }
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>
              ))}
            <button
              type="button"
              className={e.add}
              disabled={d.items.length >= 200 || d.items.filter((item) => !item.archived).length >= 100}
              onClick={() =>
                onChange({
                  ...d,
                  items: [...d.items, { id: crypto.randomUUID(), label: "", archived: false }],
                })
              }
            >
              Add item
            </button>
          </fieldset>
          <fieldset>
            <legend>Completion</legend>
            <label>
              <span>Completed by</span>
              <Select
                value={d.mode}
                onChange={(event) => onChange({ ...d, mode: event.target.value as typeof d.mode })}
              >
                <option value="shared">Everyone together</option>
                <option value="personal">Each person privately</option>
              </Select>
            </label>
            <label className={e.toggle}>
              <span>Anyone can add items</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.adding === "anyone"}
                onChange={(event) => onChange({ ...d, adding: event.target.checked ? "anyone" : "author" })}
              />
            </label>
          </fieldset>
        </>
      )}
      {d.type === "event" && (
        <>
          <fieldset>
            <legend>When</legend>
            <NativeEventTime
              label="Start"
              value={d.startsAt}
              timeZone={d.timeZone}
              onChange={(startsAt) => onChange({ ...d, startsAt })}
            />
            <label className={e.toggle}>
              <span>Set end time</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.endsAt !== null}
                onChange={(event) =>
                  onChange({
                    ...d,
                    endsAt: event.target.checked ? d.startsAt : null,
                  })
                }
              />
            </label>
            {d.endsAt !== null && (
              <NativeEventTime
                label="End"
                value={d.endsAt}
                timeZone={d.timeZone}
                onChange={(endsAt) => onChange({ ...d, endsAt })}
              />
            )}
            <label>
              <span>Time zone</span>
              <input
                aria-label="Display time zone"
                value={d.timeZone}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(event) => onChange({ ...d, timeZone: event.target.value })}
              />
            </label>
          </fieldset>
          <fieldset>
            <legend>Details</legend>
            <label>
              <span>Location</span>
              <input
                placeholder="Add a location"
                value={d.location}
                onChange={(event) => onChange({ ...d, location: event.target.value })}
              />
            </label>
            <label>
              <span>Description</span>
              <textarea
                aria-label="Event description"
                placeholder="Add details"
                rows={3}
                value={d.description}
                onChange={(event) => onChange({ ...d, description: event.target.value })}
              />
            </label>
            <label>
              <span>Link</span>
              <input
                type="url"
                aria-label="Event link"
                placeholder="https://…"
                value={d.link ?? ""}
                onChange={(event) => onChange({ ...d, link: event.target.value || null })}
              />
            </label>
          </fieldset>
          <fieldset>
            <legend>Responses</legend>
            <label>
              <span>Attendance</span>
              <Select
                value={d.guestList}
                onChange={(event) =>
                  onChange({
                    ...d,
                    guestList: event.target.value as typeof d.guestList,
                  })
                }
              >
                <option value="totals">Totals only</option>
                <option value="named">Names shared with this Space</option>
              </Select>
            </label>
            {!creating && (
              <label className={e.toggle}>
                <span>Close responses</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={d.closed}
                  onChange={(event) => onChange({ ...d, closed: event.target.checked })}
                />
              </label>
            )}
            {!creating && (
              <label className={e.toggle}>
                <span>Canceled</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={d.canceled}
                  onChange={(event) => onChange({ ...d, canceled: event.target.checked })}
                />
              </label>
            )}
          </fieldset>
        </>
      )}
    </div>
  );
}
