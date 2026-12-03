/**
 * Keyboard and clipboard input for the composer: ⌘↵ (Ctrl+Enter off the
 * Mac) sends, and a copied picture pasted into the text becomes an
 * attachment.
 */

/** ⌘↵, or Ctrl+Enter where there's no ⌘ key. Never while an IME is composing. */
export function isSendShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
}): boolean {
  return (
    event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !event.isComposing
  );
}

/** Browsers name a copied picture "image.png"; give it a name that says where it came from. */
function pastedName(file: File, index: number): string {
  if (file.name && !/^image\.[a-z0-9]+$/iu.test(file.name)) return file.name;
  const extension = file.type.split("/")[1]?.replace("jpeg", "jpg").replace(/\+.*$/u, "") || "png";
  return `Pasted image ${index + 1}.${extension}`;
}

/**
 * The pictures on a paste, named for the post, or none when the paste holds
 * no picture (so text pastes as usual). `existing` counts files already
 * waiting, so names don't repeat.
 */
export function pastedImages(data: Pick<DataTransfer, "files"> | null, existing = 0): File[] {
  if (!data) return [];
  return Array.from(data.files)
    .filter((file) => file.type.startsWith("image/"))
    .map((file, index) => {
      const name = pastedName(file, existing + index);
      return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
    });
}
