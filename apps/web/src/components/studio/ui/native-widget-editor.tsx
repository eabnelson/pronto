"use client";
import { Select } from "./select";
import type { NativeWidgetDefinition } from "@zo-feed/contracts";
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
      results: "always",
      voters: "named",
    };
  if (type === "checklist")
    return {
      type,
      title,
      items: [{ id: crypto.randomUUID(), label: "", archived: false }],
      mode: "shared",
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

export function NativeDefinitionEditor({
  value: d,
  onChange,
}: {
  value: NativeWidgetDefinition;
  onChange: (d: NativeWidgetDefinition) => void;
}) {
  return (
    <div className={e.editor}>
      <label>
        <span>{d.type === "poll" ? "Question" : "Title"}</span>
        <input
          placeholder={d.type === "event" ? "Give it a name" : "Optional name"}
          value={d.title}
          maxLength={200}
          required={d.type === "event"}
          onChange={(event) => onChange({ ...d, title: event.target.value })}
        />
      </label>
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
              <span>Set closing time</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.closesAt !== null}
                onChange={(event) =>
                  onChange({
                    ...d,
                    closesAt: event.target.checked ? new Date(Date.now() + 86400000).toISOString() : null,
                  })
                }
              />
            </label>
            {d.closesAt !== null && (
              <NativeEventTime
                label="Closes"
                value={d.closesAt}
                timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
                onChange={(closesAt) => onChange({ ...d, closesAt })}
              />
            )}
            <label className={e.toggle}>
              <span>Close responses</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.closed}
                onChange={(event) => onChange({ ...d, closed: event.target.checked })}
              />
            </label>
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
            <label className={e.toggle}>
              <span>Close responses</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.closed}
                onChange={(event) => onChange({ ...d, closed: event.target.checked })}
              />
            </label>
            <label className={e.toggle}>
              <span>Canceled</span>
              <input
                type="checkbox"
                role="switch"
                checked={d.canceled}
                onChange={(event) => onChange({ ...d, canceled: event.target.checked })}
              />
            </label>
          </fieldset>
        </>
      )}
    </div>
  );
}
