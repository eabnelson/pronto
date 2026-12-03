export const WORKSPACE_MESSAGE = "studio-four:workspace";
export type WorkspaceSelection = {
  studioId: string;
  spaceId?: string;
  artifactId?: string;
  title: string;
};
export function isWorkspaceSelection(value: unknown): value is WorkspaceSelection {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.studioId === "string" &&
    data.studioId.length > 0 &&
    data.studioId.length <= 160 &&
    typeof data.title === "string" &&
    data.title.length <= 500 &&
    [data.spaceId, data.artifactId].every(
      (id) => id === undefined || (typeof id === "string" && id.length > 0 && id.length <= 160),
    )
  );
}
export function isWorkspaceHost(origin: string): boolean {
  return (
    origin === "https://web-sandbox.oaiusercontent.com" ||
    // The desktop host serves the same per-app sandbox under its own scheme.
    /^(?:https|codex-sandbox):\/\/[a-z0-9-]+\.web-sandbox\.oaiusercontent\.com$/u.test(origin)
  );
}
