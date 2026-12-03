"use client";
import { useEffect, useState } from "react";
import {
  AGENT_TRUST_LABELS,
  cloudAgentStatusLabel,
  cloudModelLabel,
  type AgentTrust,
  type CloudFeedState,
} from "@zo-feed/contracts";
import s from "../studio-app.module.css";
import { ListPlaceholder } from "./loading-placeholder";

type Actions = (actionId: string, input?: Record<string, unknown>) => Promise<unknown>;

type SettingsProps = {
  state: CloudFeedState;
  busy: boolean;
  actions: Actions;
  run: (work: () => Promise<void>) => void;
  refresh: () => Promise<void>;
};

/** Which models each part of the Studio uses. */
export function ModelSettings({ state }: Pick<SettingsProps, "state">) {
  return (
    <section className={s.settingsSection} aria-labelledby="settings-models">
      <h2 id="settings-models">Models</h2>
      {(state.agents ?? []).map((agent) => (
        <ModelRow
          key={agent.id}
          name={agent.name}
          detail={cloudAgentStatusLabel(agent).label}
          model={agent.agentModel?.label}
        />
      ))}
      <ModelRow
        name="Judgments"
        detail="Picks Space emoji and suggests where to file things"
        model={cloudModelLabel(state.models?.judgment) ?? undefined}
      />
    </section>
  );
}

function ModelRow({ name, detail, model }: { name: string; detail: string; model: string | undefined }) {
  return (
    <div className={s.settingsRow}>
      <div>
        <strong>{name}</strong>
        <span className={s.muted}>{detail}</span>
      </div>
      <code className={s.settingsModel}>{model ?? "—"}</code>
    </div>
  );
}

/**
 * What your agents can do without asking (ADR 0022). Choosing "Always allow"
 * on an agent's request adds a row; stopping it makes the agent ask again.
 */
export function AgentPermissionSettings({ busy, actions, run }: Pick<SettingsProps, "busy" | "actions" | "run">) {
  const [trusted, setTrusted] = useState<readonly AgentTrust[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    actions("studio.agent.trust.list")
      .then((value) => {
        if (!cancelled) setTrusted((value as { data?: { trusted?: AgentTrust[] } }).data?.trusted ?? []);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [actions, version]);
  return (
    <section className={s.settingsSection} aria-labelledby="settings-agent-permissions">
      <h2 id="settings-agent-permissions">Agent permissions</h2>
      <p className={s.muted}>
        Your agents can do anything you can. Agents you sign in to yourself, over MCP or the CLI, just do it. Agents in
        a channel, a hosted agent, or a schedule ask first before sharing with someone new, making something public, or
        doing something that can’t be undone. Choose Always allow on a request to let one of them share or publish
        without asking.
      </p>
      {trusted === null && !failed && (
        <ListPlaceholder
          label="Loading agent permissions…"
          rowClassName={s.settingsRow}
          avatar={0}
          trailing
          count={1}
        />
      )}
      {failed && <p className={s.muted}>Agent permissions could not be loaded right now.</p>}
      {trusted !== null && trusted.length === 0 && <p className={s.muted}>No agent is set to Always allow.</p>}
      {trusted?.map((trust) => (
        <div className={s.settingsRow} key={`${trust.agentKey}:${trust.category}`}>
          <div>
            <strong>{trust.agentName}</strong>
            <span className={s.muted}>{AGENT_TRUST_LABELS[trust.category]}</span>
          </div>
          <button
            type="button"
            className={s.smallButton}
            disabled={busy}
            aria-label={`Ask again before ${trust.agentName} ${trust.category === "share" ? "shares" : "publishes"}`}
            onClick={() =>
              run(async () => {
                await actions("studio.agent.trust.revoke", { agentKey: trust.agentKey, category: trust.category });
                setVersion((current) => current + 1);
              })
            }
          >
            Ask again
          </button>
        </div>
      ))}
    </section>
  );
}
