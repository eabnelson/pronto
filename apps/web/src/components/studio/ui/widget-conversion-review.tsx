"use client";
import { useState } from "react";
import type { NativeWidgetDefinition } from "@zo-feed/contracts";
import { useStudioActions } from "../use-studio-actions";
import { Dialog } from "./dialog";
import s from "../studio-app.module.css";
type Plan = {
  artifactId: string;
  migrationId: string;
  planHash: string;
  target: NativeWidgetDefinition;
  records: number;
  status: string;
};
export function WidgetConversionReview({ artifactId, studioId }: { artifactId: string; studioId: string }) {
  const actions = useStudioActions(studioId),
    [open, setOpen] = useState(false),
    [plan, setPlan] = useState<Plan | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const load = async () => {
    setOpen(true);
    setBusy(true);
    setError("");
    try {
      const r = await actions("studio.widget.conversion.read", { artifactId });
      setPlan(r.data as Plan | null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the plan.");
    } finally {
      setBusy(false);
    }
  };
  const apply = async (mode: "apply" | "rollback") => {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      await actions("studio.widget.convert", {
        artifactId,
        migrationId: plan.migrationId,
        mode,
        planHash: plan.planHash,
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not apply this plan.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className={s.smallButton} onClick={() => void load()}>
        Review native conversion
      </button>
      {open && (
        <Dialog title="Native conversion" onClose={() => setOpen(false)}>
          {busy ? (
            <p>Checking the plan…</p>
          ) : plan ? (
            <div className={s.nativeControls}>
              <h3>{plan.target.title}</h3>
              <p>
                {plan.target.type} · {plan.records} saved records · {plan.status.replaceAll("_", " ")}
              </p>
              <p>
                This reviewed conversion keeps the Widget’s identity, saved responses and existing links. Its controls
                use Zo Feed’s native design.
              </p>
              {plan.status === "prepared" && (
                <button className={`${s.button} ${s.primary}`} onClick={() => void apply("apply")}>
                  Apply reviewed conversion
                </button>
              )}
              {plan.status === "applied" && (
                <>
                  <p>Reload the Post to see its native controls.</p>
                  <button className={s.smallButton} onClick={() => void apply("rollback")}>
                    Restore previous representation
                  </button>
                  <small>Restoration is available only before later responses or changes.</small>
                </>
              )}
            </div>
          ) : (
            <p>
              Ask your Agent to prepare a native conversion preview for this Widget. Unsupported behavior stays custom.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </>
  );
}
