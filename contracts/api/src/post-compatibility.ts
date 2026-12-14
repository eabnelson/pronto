import type { PostBody, PostPart } from "./native-widgets";
import type { CloudPost } from "./studio";

/** The same ordered parts open in the editor for both saved bodies and legacy galleries. */
export function editablePostParts(post: CloudPost): PostPart[] {
  if (post.body) return [...post.body.parts];
  const parts: PostPart[] = post.text ? [{ id: "text", kind: "text", text: post.text }] : [];
  for (const [index, asset] of post.artifacts.entries()) {
    const id = "asset-" + index;
    if (asset.kind === "native_widget") parts.push({ id, kind: "native_widget", widget: { artifactId: asset.id } });
    else {
      const kind =
        asset.kind === "app"
          ? "custom_widget"
          : asset.mimeType?.startsWith("image/")
            ? "image"
            : asset.mimeType?.startsWith("video/")
              ? "video"
              : "file";
      parts.push({ id, kind, artifactId: asset.id });
    }
  }
  return parts;
}

/** Text-only clients edit the caption and leave existing attachments and Widgets in order. */
export function replacePostText(body: PostBody, text: string): PostBody {
  const parts: PostBody["parts"] = body.parts.filter((part) => part.kind !== "text");
  const first = body.parts.findIndex((part) => part.kind === "text");
  if (text) {
    let id = first < 0 ? "text" : body.parts[first]!.id;
    while (parts.some((part) => part.id === id)) id += "-";
    parts.splice(Math.max(0, first), 0, { id, kind: "text", text });
  }
  return { version: 1, parts };
}

/** Keep ordered content consistent with the attachments this execution is permitted to receive. */
export function postBodyForArtifacts(body: PostBody | null | undefined, allowed: ReadonlySet<string>): PostBody | null {
  if (!body) return null;
  return {
    ...body,
    parts: body.parts.flatMap((part): PostBody["parts"] => {
      if ("artifactId" in part) return allowed.has(part.artifactId) ? [part] : [];
      if (part.kind === "native_widget")
        return part.widget.artifactId && allowed.has(part.widget.artifactId) ? [part] : [];
      if (part.kind === "widget_group") {
        const widgets = part.widgets.filter((widget) => widget.artifactId && allowed.has(widget.artifactId));
        return widgets.length > 1
          ? [{ ...part, widgets }]
          : widgets.length
            ? [{ id: part.id, kind: "native_widget", widget: widgets[0]! }]
            : [];
      }
      return [part];
    }),
  };
}

/** Older clients get readable links and never receive caller-specific native snapshots. */
export function legacyPostProjection(value: unknown, origin?: string): unknown {
  if (Array.isArray(value)) return value.map((item) => legacyPostProjection(item, origin));
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  if (obj.kind === "native_widget" && typeof obj.id === "string") {
    return {
      ...Object.fromEntries(Object.entries(obj).filter(([key]) => key !== "nativeWidget")),
      kind: "structured_text",
      url: origin
        ? new URL(`/widgets/${encodeURIComponent(obj.id)}`, origin).href
        : `/widgets/${encodeURIComponent(obj.id)}`,
    };
  }
  if (Array.isArray(obj.artifacts) && typeof obj.text === "string") {
    const native = obj.artifacts.filter(
      (a): a is Record<string, unknown> =>
        !!a && typeof a === "object" && (a as Record<string, unknown>).kind === "native_widget",
    );
    const rest = Object.fromEntries(
      Object.entries(obj)
        .filter(([key]) => !["body", "artifacts", "text"].includes(key))
        .map(([key, item]) => [key, legacyPostProjection(item, origin)]),
    );
    return {
      ...rest,
      text: [
        obj.text,
        ...native.map(
          (a) =>
            `${a.name}\n[Open Widget](${origin ? new URL(`/widgets/${encodeURIComponent(String(a.id))}`, origin).href : `/widgets/${encodeURIComponent(String(a.id))}`})`,
        ),
      ]
        .filter(Boolean)
        .join("\n\n"),
      artifacts: obj.artifacts.map((a) =>
        a && typeof a === "object" && (a as Record<string, unknown>).kind === "native_widget"
          ? {
              ...(legacyPostProjection(a, origin) as object),
              kind: "structured_text",
              name: `${(a as Record<string, unknown>).name} · Open Widget`,
            }
          : legacyPostProjection(a, origin),
      ),
    };
  }
  return Object.fromEntries(
    Object.entries(obj)
      .filter(([key]) => key !== "nativeWidget")
      .map(([key, item]) => [key, legacyPostProjection(item, origin)]),
  );
}
