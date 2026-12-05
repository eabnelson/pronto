import {
  cloudActionSchemas,
  nativeDefinitionChangeAllowed,
  nativeWidgetClosed,
  nativeWidgetDefinitionSchema,
  postBodyProjection,
  postBodySchema,
  type CloudAttachment,
  type NativeWidgetSnapshot,
  type PostPart,
} from "@zo-feed/contracts";

type DemoArtifact = { attachment: CloudAttachment; destinationId: string; content: Record<string, unknown> };

/** Native Demo state shares the real contracts, but never leaves this frame. */
export function createDemoWidgets(
  artifacts: Map<string, DemoArtifact>,
  studioId: string,
  viewerPrincipalId: string,
  viewerName: string,
  viewerAvatarUrl: string | null,
) {
  const store = new Map<string, NativeWidgetSnapshot>();
  for (const { attachment } of artifacts.values()) {
    if (attachment.nativeWidget) store.set(attachment.id, structuredClone(attachment.nativeWidget));
  }
  const intents = new Map<string, string>();
  const snapshot = (value: NativeWidgetSnapshot): NativeWidgetSnapshot => ({
    ...structuredClone(value),
    canParticipate: !nativeWidgetClosed(value.definition),
    // The sample's reader is an Editor of every Space and posted nothing here, so it may add and decide.
    ...(value.definition.type === "checklist" ? { canAdd: !nativeWidgetClosed(value.definition) } : {}),
    ...(value.definition.type === "approval"
      ? {
          canDecide: !nativeWidgetClosed(value.definition),
          approvers: value.approvers ?? [],
          decision: value.decision ?? null,
        }
      : {}),
    counts:
      value.definition.type === "poll" &&
      value.definition.results === "after_voting" &&
      !value.ownResponse &&
      !nativeWidgetClosed(value.definition)
        ? null
        : structuredClone(value.counts),
  });
  const read = (ids: string[]) => ids.flatMap((id) => (store.has(id) ? [snapshot(store.get(id)!)] : []));
  function publish(value: NativeWidgetSnapshot) {
    store.set(value.artifactId, value);
    const item = artifacts.get(value.artifactId)!;
    item.attachment.name = value.definition.title;
    item.attachment.versionId = value.versionId;
    item.attachment.nativeWidget = snapshot(value);
    item.content = { kind: "native_widget", nativeWidget: snapshot(value) };
    return snapshot(value);
  }
  function resolveBody(source: unknown, destinationId: string) {
    const body = postBodySchema.parse(source);
    const refs = body.parts.flatMap((p) =>
      p.kind === "widget_group" ? p.widgets : p.kind === "native_widget" ? [p.widget] : [],
    );
    for (const ref of refs)
      if (ref.artifactId && !store.has(ref.artifactId)) throw new Error("That native Widget is unavailable.");
    for (const p of body.parts)
      if ("artifactId" in p && !artifacts.has(p.artifactId)) throw new Error("That file is unavailable.");
    const resolve = (ref: (typeof refs)[number]): (typeof refs)[number] => {
      if (!ref.definition) return ref;
      const artifactId = `demo-${crypto.randomUUID()}`;
      artifacts.set(artifactId, {
        destinationId,
        attachment: {
          id: artifactId,
          name: ref.definition.title,
          kind: "native_widget",
          url: `/demo/artifacts/${artifactId}`,
          versionId: null,
        },
        content: {},
      });
      publish({
        studioId,
        viewerPrincipalId,
        viewerName,
        viewerAvatarUrl,
        artifactId,
        versionId: crypto.randomUUID(),
        revision: 0,
        definition: ref.definition,
        canEdit: true,
        canParticipate: !nativeWidgetClosed(ref.definition),
        ownResponse: null,
        counts: ref.definition.type === "checklist" ? null : {},
        completed: {},
      });
      return { artifactId };
    };
    body.parts = body.parts.map((p): PostPart =>
      p.kind === "widget_group"
        ? { ...p, widgets: p.widgets.map(resolve) }
        : p.kind === "native_widget"
          ? { ...p, widget: resolve(p.widget) }
          : p,
    );
    const projection = postBodyProjection(body);
    return {
      body,
      text: projection.text,
      attachments: projection.artifactIds.map((id) => artifacts.get(id)!.attachment),
    };
  }
  function mutate(input: Record<string, unknown>) {
    const request = cloudActionSchemas["cloud.widget.mutate"].parse({ ...input, studioId });
    const current = store.get(request.artifactId);
    if (!current) throw new Error("That Widget is unavailable.");
    if (request.expectedViewerId && request.expectedViewerId !== viewerPrincipalId)
      throw new Error("This response belongs to another viewer.");
    const key = `${request.artifactId}:${request.intentId}`,
      digest = JSON.stringify(request);
    if (intents.has(key)) {
      if (intents.get(key) !== digest) throw new Error("This response retry has changed.");
      return snapshot(current);
    }
    if (request.versionId !== current.versionId) throw new Error("The Widget changed. Refresh and try again.");
    if (nativeWidgetClosed(current.definition)) throw new Error("Responses are closed.");
    const next = structuredClone(current),
      d = next.definition,
      m = request.mutation;
    if (m.operation === "check" && d.type === "checklist") {
      if (!d.items.some((i) => i.id === m.itemId && !i.archived))
        throw new Error("That checklist item is unavailable.");
      next.completed[m.itemId] = m.completed;
      next.completedBy ??= {};
      if (m.completed)
        next.completedBy[m.itemId] = {
          principalId: viewerPrincipalId,
          name: next.viewerName ?? "You",
          avatarUrl: next.viewerAvatarUrl ?? null,
        };
      else delete next.completedBy[m.itemId];
    } else if ((m.operation === "vote" && d.type === "poll") || (m.operation === "rsvp" && d.type === "event")) {
      const response = m.operation === "vote" ? m.choiceId : m.response;
      if (m.operation === "vote" && response && d.type === "poll" && !d.choices.some((c) => c.id === response))
        throw new Error("That choice is unavailable.");
      next.counts ??= {};
      if (next.ownResponse) next.counts[next.ownResponse] = Math.max(0, (next.counts[next.ownResponse] ?? 0) - 1);
      next.ownResponse = response;
      if (response) next.counts[response] = (next.counts[response] ?? 0) + 1;
    } else if (m.operation === "add" && d.type === "checklist") {
      if (!d.items.some((i) => i.id === m.itemId)) d.items.push({ id: m.itemId, label: m.label, archived: false });
    } else if (m.operation === "decide" && d.type === "approval") {
      next.decision = m.decision
        ? {
            value: m.decision,
            note: m.note,
            at: new Date().toISOString(),
            by: {
              principalId: viewerPrincipalId,
              name: next.viewerName ?? "You",
              avatarUrl: next.viewerAvatarUrl ?? null,
            },
          }
        : null;
    } else throw new Error("Choose an action supported by this Widget.");
    next.revision++;
    intents.set(key, digest);
    return publish(next);
  }
  function update(artifactId: string, versionId: unknown, content: unknown) {
    const current = store.get(artifactId);
    if (!current || versionId !== current.versionId) throw new Error("The Widget changed. Refresh and try again.");
    const definition = nativeWidgetDefinitionSchema.parse(content);
    const hasResponses = !!current.ownResponse || Object.keys(current.completed).length > 0;
    if (
      !nativeDefinitionChangeAllowed(current.definition, definition, hasResponses) ||
      (hasResponses &&
        current.definition.type === "checklist" &&
        definition.type === "checklist" &&
        current.definition.items.some((i) => !definition.items.some((n) => n.id === i.id)))
    )
      throw new Error("This change would alter saved participation. Create a new Widget instead.");
    publish({ ...current, definition, versionId: crypto.randomUUID(), revision: current.revision + 1 });
    return { id: artifactId };
  }
  return { resolveBody, read, mutate, update };
}
