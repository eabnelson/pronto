"use client";
import { useState, type ReactNode } from "react";
import { cloudAgentStatusLabel, type CloudAgentCredential, type CloudAgentSetupLink } from "@zo-feed/contracts";
import {
  agentConnectedThroughLabel,
  agentReconnectGuidance,
  agentSetupInstructions,
  OWN_AGENT_REACH,
} from "../../../shared/agent-contact-setup";
import type { AgentSetupLink as MadeSetupLink, CreatedAgentContact } from "../../../shared/agent-contact-setup";
import { agentSetupPathForRuntime, agentSetupPrompt } from "../../../shared/agent-setup-paths";
import { usesInstinctClientName } from "../../../shared/instinct-sign-in";
import { ZO_REINSTALL_NOTE } from "../../../shared/zo-setup";
import type { ZoSetupApi } from "../zo-setup-client";
import { Button } from "./primitives";
import s from "../studio-app.module.css";

export interface AgentContactActions {
  create: (input: {
    name?: string;
    instructions: string;
    photo?: string;
    deferPublication?: true;
    provider?: "instinct";
  }) => Promise<CreatedAgentContact>;
  /** Zo Feed runs the Zo install (ticket 06): Add contact → Agent → Zo, and Repair and Remove for a Zo Agent. */
  zo?: ZoSetupApi;
  /** Makes the Agent's setup link (ticket 32), replacing a pending one; its address is shown only this once. */
  setup?: (agentId: string) => Promise<MadeSetupLink>;
  /**
   * Makes the Agent's pending connection (ADR 0059) for an app that connects
   * through OAuth: no link, just an hour in which its consent connects as this Agent.
   */
  connect?: (agentId: string) => Promise<{ createdAt: string; expiresAt: string }>;
  cancel?: (agentId: string) => Promise<void>;
  revoke?: (agentId: string) => Promise<void>;
  /** Asks the connected Agent to update its program now (`agent.update.request`). */
  update?: (agentId: string) => Promise<{ sent: boolean }>;
  /**
   * Reads and changes the Device that runs an Agent (`channel.settings.read` and `update`, ADR 0065):
   * with it, Edit contact offers the Agent's model and access when a managed Device runs it.
   */
  device?: (actionId: string, input?: Record<string, unknown>) => Promise<unknown>;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Credential made Oct 30, 3:12 PM": when the Agent last redeemed its setup link (ticket 32). */
export function agentCredentialLabel(credential: CloudAgentCredential): string {
  return `Credential made ${new Date(credential.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
}

/**
 * The Owner's controls for their Agent on its Edit contact page (ADR 0053,
 * amendment of 31 October 2026): whether it is connected and when its
 * credential was made; Update now, which asks the connected Agent to update
 * its program; Copy setup instructions, the same ones Add contact copies,
 * which set the Agent up, or fix it if it isn't working; and Remove access.
 * An Agent connected at consent (ADR 0056) shows the app it connected through
 * and how to connect again from it, in place of Copy setup instructions.
 * Copy setup instructions copies the prompt for the runtime the Agent last
 * reported (a Mac or Zo path), or the generic instructions.
 */
export function AgentAccount({
  name,
  runtime,
  credential,
  lastConnectedAt,
  connectedNow,
  setupLink,
  setup,
  cancel,
  update,
  revoke,
  onChanged,
  onToast,
  setupInstead,
}: {
  name: string;
  /** Shown in place of Copy setup instructions: a Zo Agent's Repair and Remove (ticket 06). */
  setupInstead?: ReactNode;
  /** The harness the Agent last reported (`agent.runtime.set`): claude, codex, zo or another. */
  runtime?: string | null | undefined;
  credential: CloudAgentCredential | null | undefined;
  lastConnectedAt: string | null | undefined;
  connectedNow?: boolean | undefined;
  setupLink?: CloudAgentSetupLink | null | undefined;
  setup: () => Promise<MadeSetupLink>;
  cancel?: (() => Promise<void>) | undefined;
  update?: (() => Promise<{ sent: boolean }>) | undefined;
  revoke?: (() => Promise<void>) | undefined;
  onChanged?: (() => void) | undefined;
  onToast?: ((title: string, tone?: "error") => void) | undefined;
}) {
  const [busy, setBusy] = useState<"update" | "copy" | "cancel" | "remove" | null>(null);
  const [updateNote, setUpdateNote] = useState<string | undefined>();
  /** Instructions made just now: shown to copy by hand if the clipboard refused. */
  const [made, setMade] = useState<{ link: MadeSetupLink; copied: boolean } | undefined>();
  const [cancelled, setCancelled] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const fail = (message: string) => onToast?.(message, "error");
  const connected = connectedNow === true;
  const act = async (which: NonNullable<typeof busy>, work: () => Promise<void>, failure: string) => {
    setBusy(which);
    try {
      await work();
    } catch {
      fail(failure);
    } finally {
      setBusy(null);
    }
  };
  const path =
    credential?.connectedThrough && usesInstinctClientName(credential.connectedThrough.clientName)
      ? "instinct"
      : agentSetupPathForRuntime(runtime);
  const instructions = (url: string) =>
    path && path !== "zo" ? agentSetupPrompt({ path, url }) : agentSetupInstructions(url);
  const waiting = !made && !cancelled ? (setupLink ?? undefined) : undefined;
  // Its one status (ADR 0059): how it's woken decides it, and only a listener shows its connection.
  const status = cloudAgentStatusLabel({ lastConnectedAt, connectedNow, credential });
  // Update now reaches a program holding its connection: a listener, or an Agent that hasn't said how it's woken.
  const canUpdate = !credential?.wake || credential.wake === "listener";
  // A Zo Agent that Zo Feed didn't install has nothing to copy: it's set up again from Add contact (pronto-zo-reset ticket 08).
  const copyInstructions =
    path === "zo" ? (
      <p className={`${s.field} ${s.muted}`}>{ZO_REINSTALL_NOTE}</p>
    ) : // An app that connects through OAuth has no link to copy: it connects at consent (ADR 0059).
    waiting?.via === "oauth" ? (
      <div className={s.field}>
        {cancel && (
          <div className={s.profileControls}>
            <Button
              disabled={busy !== null}
              onClick={() =>
                void act(
                  "cancel",
                  async () => {
                    await cancel();
                    setCancelled(true);
                    onChanged?.();
                  },
                  "Couldn’t cancel. Try again.",
                )
              }
            >
              {busy === "cancel" ? "Cancelling…" : "Cancel"}
            </Button>
          </div>
        )}
        <p className={s.muted}>
          Waiting for your app to connect as {name} until {time(waiting.expiresAt)}.
        </p>
      </div>
    ) : (
      <div className={s.field}>
        <div className={s.profileControls}>
          <Button
            variant={credential ? "outline" : "primary"}
            disabled={busy !== null}
            onClick={() =>
              void act(
                "copy",
                async () => {
                  const link = await setup();
                  let copied = true;
                  try {
                    await navigator.clipboard.writeText(instructions(link.url));
                  } catch {
                    copied = false;
                  }
                  setMade({ link, copied });
                  setCancelled(false);
                  if (copied) onToast?.("Setup instructions copied");
                  onChanged?.();
                },
                "Couldn’t make setup instructions. Try again.",
              )
            }
          >
            {busy === "copy" ? "Copying…" : "Copy setup instructions"}
          </Button>
          {(made || waiting) && cancel && (
            <Button
              disabled={busy !== null}
              onClick={() =>
                void act(
                  "cancel",
                  async () => {
                    await cancel();
                    setMade(undefined);
                    setCancelled(true);
                    onChanged?.();
                  },
                  "Couldn’t cancel the setup link. Try again.",
                )
              }
            >
              {busy === "cancel" ? "Cancelling…" : "Cancel link"}
            </Button>
          )}
        </div>
        {made && !made.copied && (
          <textarea
            className={s.input}
            rows={5}
            readOnly
            aria-label="Setup instructions"
            value={instructions(made.link.url)}
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
        <p className={s.muted}>
          {made
            ? `Give them to your agent. The link in them works once, until ${time(made.link.expiresAt)}.`
            : waiting
              ? `Setup instructions are waiting for your agent until ${time(waiting.expiresAt)}.`
              : credential
                ? "Not working? Give your agent these again: it sets itself up again, keeping its settings."
                : "Give them to your agent. It sets up its own account and chooses its name, photo and what it does."}
        </p>
      </div>
    );
  if (!credential)
    return (
      <section className={s.field} aria-label="Agent">
        <h3 className={s.sectionLabel}>Agent</h3>
        <p className={s.muted}>Not set up yet</p>
        {setupInstead ?? copyInstructions}
        {/* Your own agent has your reach, so there is no access to set (ADR 0051). */}
        <p className={s.muted}>{OWN_AGENT_REACH}</p>
      </section>
    );
  return (
    <section className={s.field} aria-label="Agent">
      <h3 className={s.sectionLabel}>Agent</h3>
      <p>
        <strong role="status">{status.label}</strong> · <span className={s.muted}>{status.detail}</span>
      </p>
      {credential.connectedThrough && <p>{agentConnectedThroughLabel(credential.connectedThrough.clientName)}</p>}
      <p className={s.muted}>{agentCredentialLabel(credential)}</p>
      {update && canUpdate && (
        <div className={s.field}>
          <div className={s.profileControls}>
            <Button
              disabled={!connected || busy !== null}
              onClick={() =>
                void act(
                  "update",
                  async () => {
                    const { sent } = await update();
                    setUpdateNote(
                      sent
                        ? `Update requested. ${name} reconnects if there’s a new version.`
                        : `Couldn’t reach ${name}. Try again once it’s connected.`,
                    );
                    onChanged?.();
                  },
                  "Couldn’t ask your agent to update. Try again.",
                )
              }
            >
              {busy === "update" ? "Asking…" : "Update now"}
            </Button>
          </div>
          <p className={s.muted}>
            {updateNote ??
              (connected ? "Updates its program now instead of at its next check." : "Available while it’s connected.")}
          </p>
        </div>
      )}
      {setupInstead ??
        (credential.connectedThrough &&
        !credential.connectedThrough.clientId.startsWith("pronto-agent-") &&
        path !== "zo" &&
        path !== "instinct" ? (
          <p className={`${s.field} ${s.muted}`}>
            {agentReconnectGuidance(name, credential.connectedThrough.clientName)}
          </p>
        ) : (
          copyInstructions
        ))}
      {revoke && (
        <div className={s.field}>
          {confirming ? (
            <div role="group" aria-label="Remove access">
              <p>Remove {name}’s access? It stops working until you set it up again.</p>
              <div className={s.profileControls}>
                <Button
                  disabled={busy !== null}
                  onClick={() =>
                    void act(
                      "remove",
                      async () => {
                        await revoke();
                        setConfirming(false);
                        setMade(undefined);
                        setUpdateNote(undefined);
                        onToast?.("Access removed");
                        onChanged?.();
                      },
                      "Couldn’t remove access. Try again.",
                    )
                  }
                >
                  {busy === "remove" ? "Removing…" : "Remove access"}
                </Button>
                <Button disabled={busy !== null} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className={s.profileControls}>
              <Button disabled={busy !== null} onClick={() => setConfirming(true)}>
                Remove access
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
