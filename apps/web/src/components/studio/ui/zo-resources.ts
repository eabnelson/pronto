import type { ZoResourceType } from "@zo-feed/contracts";
import type { Glyph } from "../icons";

/** How each kind of Zo resource is named and drawn wherever one is shown. */
const KINDS: Record<ZoResourceType, { label: string; icon: Glyph }> = {
  website: { label: "Website", icon: "globe" },
  database: { label: "Database", icon: "spreadsheet" },
  machine: { label: "Machine", icon: "machine" },
  function: { label: "Function", icon: "code" },
  workflow: { label: "Workflow", icon: "tools" },
  file: { label: "File", icon: "file" },
  folder: { label: "Folder", icon: "folder" },
  task: { label: "Task", icon: "done" },
  schedule: { label: "Schedule", icon: "calendar" },
  connection: { label: "Connection", icon: "link" },
  machine_image: { label: "Machine image", icon: "archive" },
  event: { label: "Event", icon: "bell" },
  event_subscription: { label: "Event subscription", icon: "bell" },
};

export const zoResourceKind = (type: ZoResourceType | undefined) => KINDS[type ?? "file"];

/** Opens a Zo resource where it lives: a Website's own address, or a file's page in Zo. */
export function openZoResource(
  resource: { label: string; href?: string | null | undefined },
  onNoAddress: (text: string) => void,
) {
  if (resource.href && /^https:\/\//u.test(resource.href)) window.open(resource.href, "_blank", "noopener,noreferrer");
  else onNoAddress(`${resource.label} opens in Zo.`);
}
