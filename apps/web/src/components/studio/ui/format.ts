export function age(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 1
    ? "now"
    : minutes < 60
      ? `${minutes}m`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h`
        : `${Math.floor(minutes / 1440)}d`;
}

/** Who can see a Space, in a word: anyone with the link, the whole workspace, or only the people it names. */
export function spaceAccess(space: { visibility: "private" | "public"; open?: boolean | undefined }): {
  label: "Public" | "Workspace" | "Private";
  icon: "globe" | "people" | "lock";
} {
  if (space.visibility === "public") return { label: "Public", icon: "globe" };
  return space.open ? { label: "Workspace", icon: "people" } : { label: "Private", icon: "lock" };
}
