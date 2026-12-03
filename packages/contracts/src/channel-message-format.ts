/** Head channel messages with the tag name, omitting @ to avoid reactivation. */
export function formatChannelMessageText(handle: string, message: string): string {
  const heading = handle.startsWith("@") ? handle.slice(1) : handle;
  return message === "" ? heading : `${heading}\n${message}`;
}
