import { WIDGET_RSVP_CHOICES } from "@zo-feed/live";

export const NATIVE_WIDGET_GUIDANCE_VERSION = 3;
export const POST_AUTHORING_PROFILE = {
  version: NATIVE_WIDGET_GUIDANCE_VERSION,
  bodyVersion: 1,
  partTypes: ["text", "image", "video", "link", "file", "native_widget", "custom_widget", "widget_group"],
  limits: {
    parts: 20,
    artifacts: 20,
    textCharacters: 30000,
    groupMinimum: 2,
    groupMaximum: 6,
  },
  nativeTypes: ["poll", "checklist", "event"],
  nativeSizing: "component-owned, content-driven; no aspect ratio",
  actions: {
    read: "cloud.widget.read",
    mutate: "cloud.widget.mutate",
    convert: "cloud.widget.convert",
    create: "artifact.create",
    publish: "cloud.post.create",
  },
  principles: [
    "Use ordinary content when enough; native polls/checklists/events for standard interactions; Custom Widgets for unsupported behavior.",
    "Compose ordered Post Parts. Use an explicit Widget Group for 2–6 peer native cards; do not group adjacent cards automatically.",
    "Native Widgets use Zo Feed web/SwiftUI controls. Supply semantic configuration, not HTML/CSS, ratio selectors or a dashboard theme.",
    "Keep one Post social action row. Native polls and checklists have no visible title or expand control; put the question or introduction in Post text. Their optional name remains useful for accessibility and resource management. Events keep their title and details.",
    "Native choices use rounded gray backgrounds, pale blue selection and avatar stacks inside. Poll bars share a text-fitting base width and grow by vote share; the footer shows only total votes. Checklists strike completed items and show completed/total done. RSVP choices are Maybe, Can’t go, Going. Native content hugs its height and grows with the item count; never pad to a media ratio or show scrollbars.",
    `Events show a date tile, event details, the going count, the named guest list when enabled, and an RSVP row ordered ${WIDGET_RSVP_CHOICES.map(([, label]) => label).join(", ")}.`,
    "For new social polls use voters:named and results:always to show per-choice avatars and current votes. Voters:totals or an absent voters setting keeps identities private. After-voting results hide both counts and names until the viewer votes. Never change totals-only participation to named after responses exist. Events use guestList:named only when names are intended to be shared.",
    "Create new native definitions inside the Post body atomically; reuse an Artifact ID to share existing results, duplicate explicitly for fresh results.",
    "Native votes and RSVPs use the verified signed-in Person or a Widget-scoped guest identity. Use guestNames for explicitly approved names and offer Other name through the Zo Feed picker. Personal checklist progress stays caller-bound.",
    "Read current permitted results and cite the Post/resource and state revision for recaps. Never publish personal progress or treat a preview as live totals.",
    "Native state uses one batched feed refresh path. Custom timeline previews activate on tap; Live URLs open immediately. Preserve original retry intent.",
    "Preview real narrow/desktop web and iOS layouts and exercise the primary task before reporting success.",
    "Existing Apps remain Custom Widgets. Convert only an explicit supported mapping after reviewed preview/digest; unsupported behavior stays custom.",
  ],
} as const;
export const NATIVE_POST_EXAMPLES = {
  dinner: {
    version: 1,
    parts: [
      { id: "intro", kind: "text", text: "Let’s pick dinner for Friday." },
      {
        id: "poll",
        kind: "native_widget",
        widget: {
          definition: {
            type: "poll",
            title: "What sounds good?",
            voters: "named",
            results: "always",
            choices: [
              { id: "pizza", label: "Pizza" },
              { id: "sushi", label: "Sushi" },
            ],
          },
        },
      },
    ],
  },
  packing: {
    version: 1,
    parts: [
      {
        id: "list",
        kind: "native_widget",
        widget: {
          definition: {
            type: "checklist",
            title: "Trip packing",
            mode: "shared",
            items: [
              { id: "snacks", label: "Snacks" },
              { id: "charger", label: "Shared charger" },
            ],
          },
        },
      },
    ],
  },
  personal: {
    version: 1,
    parts: [
      {
        id: "list",
        kind: "native_widget",
        widget: {
          definition: {
            type: "checklist",
            title: "My travel essentials",
            mode: "personal",
            items: [
              { id: "passport", label: "Passport" },
              { id: "tickets", label: "Tickets" },
            ],
          },
        },
      },
    ],
  },
  picnic: {
    version: 1,
    parts: [
      {
        id: "event",
        kind: "native_widget",
        widget: {
          definition: {
            type: "event",
            title: "Park picnic",
            startsAt: "2026-11-14T17:00:00Z",
            timeZone: "America/New_York",
            location: "Meet by the lake",
            guestList: "totals",
          },
        },
      },
    ],
  },
  travel: {
    version: 1,
    parts: [
      {
        id: "intro",
        kind: "text",
        text: "## Our trip\nPick the plan, pack together and RSVP.",
      },
      {
        id: "decisions",
        kind: "widget_group",
        widgets: [
          {
            definition: {
              type: "poll",
              title: "First stop?",
              voters: "named",
              results: "always",
              choices: [
                { id: "beach", label: "Beach" },
                { id: "market", label: "Market" },
              ],
            },
          },
          {
            definition: {
              type: "checklist",
              title: "Bring along",
              mode: "shared",
              items: [
                { id: "water", label: "Water" },
                { id: "map", label: "Map" },
              ],
            },
          },
          {
            definition: {
              type: "event",
              title: "Meet at the station",
              guestList: "named",
              startsAt: "2026-11-14T14:00:00Z",
              timeZone: "America/New_York",
            },
          },
        ],
      },
      {
        id: "closing",
        kind: "text",
        text: "Add the trip photo as an image part before these decisions. A custom itinerary can be another part when the plan needs richer interaction.",
      },
    ],
  },
} as const;
