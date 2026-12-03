import { appArtifactContentSchema } from "./hosting";
import { WIDGET_RSVP_CHOICES } from "./app-style";
import { WIDGET_EXAMPLE_CLIENT } from "./widget-client";
import type { MediaShape } from "./media";

export const WIDGET_EXAMPLE_KINDS = ["rsvp", "poll", "checklist", "itinerary"] as const;
export type WidgetExampleKind = (typeof WIDGET_EXAMPLE_KINDS)[number];
export interface WidgetExampleOptions {
  name?: string;
  description?: string;
  metadata?: string[];
  target?: string;
  choices?: [string, string][];
  dayLabels?: [string, string, string];
  timezone?: string;
  customStyle?: { baseStyle: "studio" | "none"; css: string };
}
const escapeHTML = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const strings = (names: string[], required = true) =>
  names.map((name) => ({ name, type: "string" as const, required }));
const participation = (name: string) => ({
  name,
  description: "One current response per verified person and target; group-visible.",
  audience: "space" as const,
  operations: ["read", "append", "update", "delete"] as const,
  writePolicy: {
    kind: "participant" as const,
    principalField: "participant",
    nameField: "name",
    targetFields: ["target"],
  },
  fields: strings(["participant", "name", "target", "choice"]),
});
const commonCSS = `
:root[data-s4-presentation=inline] .title h1{display:none}
[hidden]{display:none!important}main{display:flex;flex-direction:column;gap:16px}h1,h2,p{margin:0}h1{font-size:20px;line-height:26px}h2{font-size:15px;line-height:21px}
header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.title{display:flex;flex-direction:column;gap:6px}.meta{display:flex;gap:8px;flex-wrap:wrap;color:var(--s4-muted);font-size:13px;line-height:18px}
.s4-content{min-height:0;flex:1;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}.s4-actions{flex-shrink:0}.choices{display:flex;gap:8px;flex-wrap:wrap}.choice{flex:1;max-width:100%;white-space:normal;overflow-wrap:break-word;padding:8px 12px}.count{opacity:.65;font-size:13px;font-weight:400}
.event-heading{align-items:center;justify-content:flex-start}.event-date{display:grid;justify-items:center;min-width:48px;padding:5px 6px 7px;border-radius:10px;background:var(--s4-raised)}.event-date strong{font-size:21px;line-height:1.1}.event-choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.event-choices .choice{padding:8px 4px}.event-attendance{border-top:1px solid var(--s4-line);padding-top:10px}.event-attendance .people{margin-top:7px}
@media(max-width:380px){.poll-choices{flex-direction:column}.poll-choices .choice{display:flex;justify-content:space-between;text-align:left;gap:12px}}
.people{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.person{display:flex;align-items:center;gap:6px;font-size:13px}.initial{display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--s4-line);border-radius:50%;background:var(--s4-raised);font-size:12px}
#status{font-size:13px;line-height:18px;color:var(--s4-muted);min-height:18px}.summary{font-size:13px;color:var(--s4-muted)}.list>li{gap:12px}.item-label{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px;overflow-wrap:anywhere}.item-label strong{font-weight:500}.packed-label{display:flex;align-items:center;justify-content:center;width:44px;min-height:44px;margin:0;flex-shrink:0}.list>li>button{flex-shrink:0;font-size:13px;padding:0 12px}
form{display:flex;gap:8px;align-items:center}form input{min-width:0}form button{flex-shrink:0}.day-strip{display:flex;overflow-x:auto;gap:6px;flex:none}.day-strip button{white-space:nowrap;flex-shrink:0}.day-strip button[aria-pressed=true]{background:var(--s4-text);color:var(--s4-canvas)}
#stops>li{align-items:center;flex-direction:row}.stop-actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.stop-menu summary{min-height:44px;display:flex;align-items:center;padding:0 12px;border:1px solid var(--s4-line);border-radius:10px;cursor:pointer;font-size:13px}.menu-actions{display:flex;flex-direction:column;gap:6px;margin-top:6px}.stop-menu[open]{align-self:flex-start}.stop-actions button{font-size:12px;padding:0 12px}.stop-fields{display:grid;grid-template-columns:minmax(0,1fr) 124px;gap:8px}.stop-fields{align-items:end}.stop-fields label{display:flex;flex-direction:column;gap:4px;margin:0;min-width:0;font-size:12px;color:var(--s4-muted)}.stop-fields input:first-child{grid-column:1/-1}.stop-fields input{min-width:0;max-width:100%;min-inline-size:0}.stop-fields input[type=time]{appearance:none;padding:10px 6px}.stop-fields input::-webkit-date-and-time-value{min-width:0;text-align:left}#add-stop{display:block}#add-stop>button{margin-top:8px}.private{border-top:1px solid var(--s4-line);padding-top:12px;margin-top:12px}.private summary{min-height:44px;cursor:pointer;display:flex;align-items:center;font-weight:500}.private textarea{margin-bottom:8px;min-height:68px}.private-actions{display:flex;gap:8px;flex-wrap:wrap}.private-actions button{font-size:13px}
@media(min-width:600px){#stops>li{flex-direction:row}.stop-actions{max-width:55%}.stop-fields{grid-template-columns:1fr 1fr 100px}.stop-fields input:first-child{grid-column:auto}}
@media(max-height:330px){.people{margin-top:8px}.meta{font-size:12px}.choice{font-size:13px}main{gap:10px}.s4-content>p{margin-bottom:8px}}
@media(max-width:260px){#items>li{display:grid;grid-template-columns:44px minmax(0,1fr)}#items>li>button{grid-column:1/-1;max-width:100%;white-space:normal}#add-item{flex-direction:column;align-items:stretch}#add-item>button{align-self:flex-start}#stops>li{flex-direction:column;align-items:stretch}.stop-actions{max-width:none;min-width:0}.stop-actions>*{max-width:100%}.stop-fields{grid-template-columns:minmax(0,1fr)}}
`;
const status =
  '<div><p id="status" role="status" aria-live="polite"></p><button id="retry-change" hidden>Retry save</button></div>';
const title = (name: string, metadata: string) =>
  `<header><div class="title"><h1>${name}</h1><div class="meta">${metadata}</div></div></header>`;

/** Maintained source templates. Create/publish using canonical Artifact APIs; seed through app.data.mutate. */
export function createWidgetExample(
  kind: WidgetExampleKind,
  shape: MediaShape = "square",
  options: WidgetExampleOptions = {},
) {
  const choice = kind === "rsvp" || kind === "poll";
  const collections = choice
    ? [participation("responses")]
    : kind === "checklist"
      ? [
          {
            name: "items",
            description: "Things to bring. A verified person atomically claims or releases each item.",
            audience: "space" as const,
            operations: ["read", "append", "update", "delete"] as const,
            writePolicy: { kind: "shared" as const, claimField: "holder", claimNameField: "holderName" },
            fields: [
              ...strings(["title"]),
              ...strings(["holder", "holderName"], false),
              { name: "packed", type: "boolean" as const, required: false },
            ],
          },
        ]
      : [
          {
            name: "days",
            description:
              "A day contains an ordered JSON list of stops with id, title, time and place. Conditional day revisions prevent lost edits.",
            audience: "space" as const,
            operations: ["read", "append", "update", "delete"] as const,
            writePolicy: { kind: "shared" as const },
            fields: strings(["day", "stops"]),
          },
          participation("attendance"),
          {
            name: "personal",
            description:
              "Only the caller's draft suggestion and saved stop IDs; never shared with Space members or their Agents.",
            audience: "personal" as const,
            operations: ["read", "append", "update"] as const,
            writePolicy: { kind: "participant" as const, principalField: "participant", targetFields: [] },
            fields: strings(["participant", "draft", "bookmarks"]),
          },
        ];
  const names = {
    rsvp: "Birthday dinner",
    poll: "Where to this weekend?",
    checklist: "Cabin weekend, packed",
    itinerary: "Three days in Lisbon",
  };
  const descriptions = {
    rsvp: "Good food, everyone around one table",
    poll: "One group, three good possibilities",
    checklist: "Claim what you can bring, then mark it packed",
    itinerary: "Plan the stops, keep your own little list",
  };
  const name = options.name ?? names[kind];
  const metadata = options.metadata?.map((item) => `<span>${escapeHTML(item)}</span>`).join("");
  let html = "";
  if (kind === "poll")
    html =
      title(escapeHTML(name), metadata ?? "<span>A little escape with friends</span>") +
      '<div id="choices" class="choices s4-actions poll-choices" aria-label="Your response"></div><div class="s4-content"><p id="summary" class="summary"></p><div id="people" class="people" aria-label="Participants"></div></div>' +
      status;
  if (kind === "rsvp") {
    const dateTile = metadata
      ? ""
      : '<div class="event-date" aria-hidden="true"><small>Oct</small><strong>24</strong></div>';
    const eventDetails = metadata ?? "<span>Sat, 24 Oct · 7:00 PM Eastern</span><span>Maple Community Kitchen</span>";
    html =
      `<header class="event-heading">${dateTile}<div class="title"><h1>${escapeHTML(name)}</h1><div class="meta">${eventDetails}</div></div></header><div class="s4-content event-attendance"><p id="summary" class="summary" aria-live="polite"></p><div id="people" class="people" aria-label="Going"></div></div><div id="choices" class="choices event-choices s4-actions" aria-label="Your RSVP"></div>` +
      status;
  }
  if (kind === "checklist")
    html =
      title(escapeHTML(name), '<span id="summary" class="summary"></span>') +
      '<div class="s4-content"><ul id="items" class="list"></ul></div><form id="add-item" class="s4-actions"><input id="item-title" aria-label="Something to bring" placeholder="Add something to bring" maxlength="160" required><button type="submit" data-write>Add</button></form>' +
      status;
  if (kind === "itinerary")
    html =
      title(escapeHTML(name), '<span id="summary"></span>') +
      '<nav class="day-strip" aria-label="Trip day"><button data-day="1" aria-pressed="true">Day 1 · Fri</button><button data-day="2" aria-pressed="false">Day 2 · Sat</button><button data-day="3" aria-pressed="false">Day 3 · Sun</button></nav><div class="s4-content"><ol id="stops" class="list"></ol><form id="add-stop"><div class="stop-fields"><input id="stop-title" placeholder="Add a stop" aria-label="Stop title" maxlength="160" required><input id="stop-place" placeholder="Place" aria-label="Place" maxlength="160"><label>Time<input id="stop-time" type="time" aria-label="Lisbon time"></label></div><button type="submit" data-write>Save stop</button></form><details class="private"><summary>Only you · ideas & saved stops</summary><label for="draft">Private suggestion</label><textarea id="draft" maxlength="2000" placeholder="Something you’d love to do…"></textarea><div class="private-actions"><button id="save-draft" data-write>Save privately</button><button id="publish-draft" data-write>Add to shared day</button></div><small id="draft-status">Only you</small></details></div>' +
      status;
  const timezone = options.timezone ?? "Europe/Lisbon";
  const timezoneLabel = (timezone.split("/").at(-1) ?? timezone).replaceAll("_", " ") + " time";
  const config = {
    kind,
    timezone,
    timezoneLabel,
    collections: collections.map((c) => c.name),
    target: options.target ?? (kind === "rsvp" ? "dinner-oct24" : "dinner-night"),
    choices:
      options.choices ??
      (kind === "rsvp"
        ? WIDGET_RSVP_CHOICES
        : [
            ["cannon-beach", "Cannon Beach"],
            ["mount-hood", "Mount Hood"],
            ["san-juans", "San Juans"],
          ]),
  };
  if (kind === "itinerary" && options.dayLabels)
    ["Day 1 · Fri", "Day 2 · Sat", "Day 3 · Sun"].forEach((label, i) => {
      html = html.replace(label, escapeHTML(options.dayLabels![i]!));
    });
  if (kind === "itinerary") html = html.replace("Lisbon time", escapeHTML(timezoneLabel));
  return {
    name,
    content: appArtifactContentSchema.parse({
      description: options.description ?? descriptions[kind],
      icon: { rsvp: "🍽️", poll: "🗓️", checklist: "🧺", itinerary: "🧳" }[kind],
      html: `<main>${html}</main>`,
      css: commonCSS + (options.customStyle?.css ?? ""),
      javascript: `const CONFIG=${JSON.stringify(config).replaceAll("<", "\\u003c")};\n${WIDGET_EXAMPLE_CLIENT}`,
      baseStyle: options.customStyle?.baseStyle ?? "studio",
      presentation: { version: 1, shape },
      data: { collections },
    }),
  };
}

export const WIDGET_EXAMPLE_SEEDS = {
  checklist: ["Coffee & filters", "A big skillet", "A deck of cards"].map((title, index) => ({
    collection: "items",
    mutation: {
      operation: "append",
      recordId: `item-${index + 1}`,
      expectedRevision: 0,
      value: { title, packed: false },
    },
  })),
  itinerary: [
    {
      collection: "days",
      mutation: {
        operation: "append",
        recordId: "day-1",
        expectedRevision: 0,
        value: {
          day: "1",
          stops: JSON.stringify([
            { id: "alfama", title: "Get lost in Alfama", time: "10:00", place: "Largo das Portas do Sol" },
            { id: "lunch", title: "A long lunch", time: "13:00", place: "Time Out Market" },
            { id: "sunset", title: "Meet for sunset", time: "18:00", place: "Miradouro da Graça" },
          ]),
        },
      },
    },
  ],
};
