import type { CloudAttachment } from "@zo-feed/contracts";
import type { Glyph } from "../icons";

type ArtifactType = { icon: Glyph; label: string };
/** A single classification for cards, chat attachments and document previews. */
export function artifactType(artifact: Pick<CloudAttachment, "kind" | "name" | "mimeType">): ArtifactType {
  const mime = artifact.mimeType?.split(";")[0]?.toLowerCase() ?? "";
  const extension = artifact.name.split(".").at(-1)?.toLowerCase() ?? "";
  if (artifact.kind === "native_widget") return { icon: "app", label: "Widget" };
  if (artifact.kind === "app") return { icon: "app", label: "App" };
  if (artifact.kind === "bookmark") return { icon: "link", label: "Link" };
  if (mime.startsWith("image/") || /^(png|jpe?g|gif|webp|svg|heic|avif)$/.test(extension))
    return { icon: "image", label: "Image" };
  if (mime.startsWith("video/") || /^(mp4|mov|webm|m4v)$/.test(extension)) return { icon: "film", label: "Video" };
  if (mime.startsWith("audio/") || /^(mp3|wav|m4a|ogg|flac)$/.test(extension)) return { icon: "music", label: "Audio" };
  if (mime === "application/pdf" || extension === "pdf") return { icon: "pdf", label: "PDF" };
  if (/spreadsheet|excel|csv/.test(mime) || /^(xlsx?|csv|ods|tsv)$/.test(extension))
    return { icon: "spreadsheet", label: "Spreadsheet" };
  if (/presentation|powerpoint/.test(mime) || /^(pptx?|key|odp)$/.test(extension))
    return { icon: "presentation", label: "Presentation" };
  if (/zip|compressed|archive|x-tar/.test(mime) || /^(zip|gz|tgz|tar|rar|7z)$/.test(extension))
    return { icon: "archive", label: "Archive" };
  if (artifact.kind === "structured_json" || mime === "application/json" || extension === "json")
    return { icon: "json", label: "JSON" };
  if (artifact.kind === "structured_text" || /markdown/.test(mime) || /^(md|markdown)$/.test(extension))
    return { icon: "markdown", label: "Markdown" };
  if (
    /javascript|typescript|html|css|xml/.test(mime) ||
    /^(jsx?|tsx?|py|rb|go|rs|sh|sql|html|css|xml|ya?ml)$/.test(extension)
  )
    return { icon: "code", label: "Code" };
  if (/word|opendocument.text|rtf/.test(mime) || /^(docx?|odt|rtf)$/.test(extension))
    return { icon: "document", label: "Document" };
  if (mime.startsWith("text/") || /^(txt|log)$/.test(extension)) return { icon: "text", label: "Text" };
  return { icon: "file", label: "File" };
}
