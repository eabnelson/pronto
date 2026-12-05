"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { nativeWidgetClosed, type NativeMutation, type NativeWidgetSnapshot } from "@zo-feed/contracts";
import type { StudioActions } from "../use-studio-actions";

type Intent = {
  mutation: NativeMutation;
  intentId: string;
  base?: NativeWidgetSnapshot;
};
const target = (m: NativeMutation) =>
  m.operation === "check" ? `check:${m.itemId}` : m.operation === "add" ? `add:${m.itemId}` : m.operation;

/** Local presentation only. Revisions, hidden totals and participant identities stay server-owned. */
function optimistic(snapshot: NativeWidgetSnapshot, mutation: NativeMutation): NativeWidgetSnapshot {
  if (mutation.operation === "add")
    return snapshot.definition.type === "checklist"
      ? {
          ...snapshot,
          definition: {
            ...snapshot.definition,
            items: [...snapshot.definition.items, { id: mutation.itemId, label: mutation.label, archived: false }],
          },
        }
      : snapshot;
  if (mutation.operation === "decide")
    return {
      ...snapshot,
      decision: mutation.decision
        ? {
            value: mutation.decision,
            note: mutation.note,
            at: new Date().toISOString(),
            by: {
              principalId: snapshot.viewerPrincipalId ?? "",
              name: snapshot.viewerName ?? "You",
              avatarUrl: snapshot.viewerAvatarUrl ?? null,
            },
          }
        : null,
    };
  if (mutation.operation === "check")
    return {
      ...snapshot,
      completed: {
        ...snapshot.completed,
        [mutation.itemId]: mutation.completed,
      },
    };
  if (mutation.operation === "choose") {
    const before = new Set(snapshot.ownResponses ?? []),
      after = new Set(mutation.choiceIds);
    const counts = snapshot.counts && { ...snapshot.counts };
    if (counts) {
      for (const id of before) if (!after.has(id)) counts[id] = Math.max(0, (counts[id] ?? 0) - 1);
      for (const id of after) if (!before.has(id)) counts[id] = (counts[id] ?? 0) + 1;
    }
    const next = { ...snapshot, ownResponses: mutation.choiceIds, counts };
    if (snapshot.responseCount !== undefined)
      next.responseCount =
        snapshot.responseCount + (after.size && !before.size ? 1 : !after.size && before.size ? -1 : 0);
    return next;
  }
  if (mutation.operation === "submit") {
    const answers = Object.fromEntries(Object.entries(mutation.answers).filter(([, value]) => value.trim()));
    const had = Object.keys(snapshot.ownAnswers ?? {}).length > 0,
      has = Object.keys(answers).length > 0;
    const next = { ...snapshot, ownAnswers: answers };
    if (snapshot.responseCount !== undefined)
      next.responseCount = snapshot.responseCount + (has && !had ? 1 : !has && had ? -1 : 0);
    return next;
  }
  const ownResponse = mutation.operation === "vote" ? mutation.choiceId : mutation.response;
  const counts = snapshot.counts && { ...snapshot.counts };
  if (counts && snapshot.ownResponse !== ownResponse) {
    if (snapshot.ownResponse) counts[snapshot.ownResponse] = Math.max(0, (counts[snapshot.ownResponse] ?? 0) - 1);
    if (ownResponse) counts[ownResponse] = (counts[ownResponse] ?? 0) + 1;
  }
  return {
    ...snapshot,
    ownResponse,
    counts:
      snapshot.definition.type === "poll" &&
      snapshot.definition.results === "after_voting" &&
      !ownResponse &&
      !nativeWidgetClosed(snapshot.definition)
        ? null
        : counts,
  };
}

/** Serial conditional writes with immediate feedback and coalesced unsent edits. No timers or offline replay. */
export function useNativeWidgetResponse(
  initial: NativeWidgetSnapshot,
  actions: StudioActions,
  publish?: (next: NativeWidgetSnapshot) => void,
) {
  const confirmed = useRef(initial),
    queue = useRef<Intent[]>([]),
    running = useRef(false),
    generation = useRef(0),
    failure = useRef("");
  const [state, setState] = useState({
    snapshot: initial,
    saving: false,
    error: "",
    canRetry: false,
  });
  const notify = useCallback(
    () =>
      setState({
        snapshot: failure.current
          ? confirmed.current
          : queue.current.reduce((s, intent) => optimistic(s, intent.mutation), confirmed.current),
        saving: running.current,
        error: failure.current,
        canRetry: queue.current.length > 0,
      }),
    [],
  );
  const merge = useCallback(
    (next: NativeWidgetSnapshot) => {
      const previous = confirmed.current;
      const identityChanged =
        next.viewerPrincipalId !== previous.viewerPrincipalId ||
        next.artifactId !== previous.artifactId ||
        next.studioId !== previous.studioId;
      if (!identityChanged && next.revision < previous.revision) return;
      if (
        identityChanged ||
        next.versionId !== previous.versionId ||
        !next.canParticipate ||
        nativeWidgetClosed(next.definition)
      ) {
        generation.current++;
        queue.current = [];
        running.current = false;
        failure.current = "";
      }
      confirmed.current = next;
      notify();
    },
    [notify],
  );
  useLayoutEffect(() => merge(initial), [initial, merge]);

  const drain = async () => {
    if (running.current) return;
    const expectedGeneration = generation.current;
    running.current = true;
    failure.current = "";
    notify();
    while (queue.current.length) {
      const intent = queue.current[0]!;
      intent.base ??= confirmed.current;
      const base = intent.base;
      try {
        const result = await actions(
          "studio.widget.mutate",
          {
            ...(base.viewerPrincipalId ? { expectedViewerId: base.viewerPrincipalId } : {}),
            artifactId: base.artifactId,
            versionId: base.versionId,
            expectedRevision: base.revision,
            intentId: intent.intentId,
            mutation: intent.mutation,
          },
          intent.intentId,
        );
        if (generation.current !== expectedGeneration) return;
        queue.current.shift();
        merge(result.data as NativeWidgetSnapshot);
        if (generation.current !== expectedGeneration) return;
        publish?.(result.data as NativeWidgetSnapshot);
      } catch (error) {
        if (generation.current !== expectedGeneration) return;
        // Roll back the visual projection immediately, even when reconciliation is slow/offline.
        failure.current = error instanceof Error ? error.message : "Could not confirm your changes.";
        notify();
        try {
          const result = await actions("studio.widget.read", {
            artifactIds: [base.artifactId],
          });
          if (generation.current !== expectedGeneration) return;
          const next = (result.data as NativeWidgetSnapshot[])[0];
          if (next) merge(next);
          if (generation.current !== expectedGeneration) return;
          if (
            next &&
            error &&
            typeof error === "object" &&
            "actionError" in error &&
            JSON.stringify(error.actionError).includes("conflict")
          ) {
            intent.base = confirmed.current;
            intent.intentId = crypto.randomUUID();
          }
        } catch {
          /* Exact retry retains the original envelope after an ambiguous failure. */
        }
        if (generation.current === expectedGeneration) {
          running.current = false;
          notify();
        }
        return;
      }
    }
    running.current = false;
    notify();
  };
  const save = (mutation: NativeMutation) => {
    if (failure.current || !confirmed.current.canParticipate || nativeWidgetClosed(confirmed.current.definition))
      return;
    const intent = { mutation, intentId: crypto.randomUUID() };
    const index = queue.current.findIndex((queued) => !queued.base && target(queued.mutation) === target(mutation));
    if (index < 0) queue.current.push(intent);
    else queue.current[index] = intent;
    notify();
    void drain();
  };
  return {
    ...state,
    merge,
    save,
    retry: () => {
      void drain();
    },
  };
}
