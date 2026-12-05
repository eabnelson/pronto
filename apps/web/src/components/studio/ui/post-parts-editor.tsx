"use client";
import type { PostPart } from "@zo-feed/contracts";
import { NativeDefinitionEditor } from "./native-widget-editor";
import s from "../studio-app.module.css";
export function pendingFileId(file: File) {
  const value = `${file.name}:${file.lastModified}:${file.size}`;
  let a = 2166136261,
    b = 5381;
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ value.charCodeAt(i);
  }
  return `pending-file:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
}
const KIND: Record<string, string> = {
  poll: "poll",
  checklist: "list",
  event: "event",
  approval: "approval",
  schedule: "time finder",
  form: "questions",
};
/** Existing content stays editable without a second layout workflow. */
export function PostPartsEditor({
  parts,
  onChange,
  resources = [],
}: {
  parts: PostPart[];
  onChange: (parts: PostPart[]) => void;
  resources?: {
    id: string;
    name: string;
    kind: "image" | "video" | "file" | "custom_widget" | "native_widget";
  }[];
}) {
  const replace = (index: number, part: PostPart) => onChange(parts.map((old, i) => (i === index ? part : old)));
  const name = (id: string | undefined) => resources.find((r) => r.id === id)?.name ?? "Attached resource";
  return (
    <div className={s.bodyPartEditor}>
      {parts.map((part, i) => (
        <section key={part.id}>
          {part.kind === "text" ? (
            <textarea
              aria-label="Post text"
              placeholder="What's new?"
              value={part.text}
              onChange={(e) => replace(i, { ...part, text: e.target.value })}
            />
          ) : part.kind === "link" ? (
            <input
              aria-label="Link URL"
              type="url"
              value={part.url}
              onChange={(e) => replace(i, { id: part.id, kind: "link", url: e.target.value })}
            />
          ) : part.kind === "native_widget" && part.widget.definition ? (
            <NativeDefinitionEditor
              creating
              value={part.widget.definition}
              onChange={(definition) => replace(i, { ...part, widget: { definition } })}
            />
          ) : part.kind === "widget_group" ? (
            <>
              {part.widgets.map((widget, n) =>
                widget.definition ? (
                  <NativeDefinitionEditor
                    key={n}
                    value={widget.definition}
                    onChange={(definition) =>
                      replace(i, {
                        ...part,
                        widgets: part.widgets.map((w, k) => (k === n ? { definition } : w)),
                      })
                    }
                  />
                ) : (
                  <p key={n}>{name(widget.artifactId)}</p>
                ),
              )}
            </>
          ) : (
            <p>{name("artifactId" in part ? part.artifactId : part.widget.artifactId)}</p>
          )}
          <button
            type="button"
            className={s.smallButton}
            aria-label={`Remove ${KIND[part.kind === "native_widget" ? (part.widget.definition?.type ?? "") : ""] ?? `content ${i + 1}`}`}
            onClick={() => onChange(parts.filter((_, n) => n !== i))}
          >
            {part.kind === "native_widget" && part.widget.definition
              ? `Remove ${KIND[part.widget.definition.type]}`
              : "Remove"}
          </button>
        </section>
      ))}
    </div>
  );
}
