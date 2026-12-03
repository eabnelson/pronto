"use client";
import { useEffect, useState } from "react";
import type { BetaInvite } from "../../../shared/beta-invites";
import s from "../studio-app.module.css";

type Actions = (id: string, input?: Record<string, unknown>) => Promise<{ data?: unknown }>;
export function BetaInvites({ actions }: { actions: Actions }) {
  const [invites, setInvites] = useState<BetaInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState("10");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    actions("profile.beta_invite.list")
      .then((result) => {
        if (active) setInvites((result.data as { invites: BetaInvite[] }).invites);
      })
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : "Invites unavailable. Try again.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [actions]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update invites. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.betaInvites}>
      <p className={s.bio}>Give people a code to create their Studio. Each code expires after 30 days.</p>
      <form
        className={s.betaInviteForm}
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const result = await actions("profile.beta_invite.create", {
              payload: { ...(label.trim() ? { label: label.trim() } : {}), maxUses: Number(maxUses) },
            });
            const invite = (result.data as { invite: BetaInvite }).invite;
            setInvites((current) => [invite, ...current].slice(0, 100));
            setLabel("");
            setMessage("Invite code created.");
          });
        }}
      >
        <label>
          Name
          <input
            className={s.input}
            placeholder="Friends, launch group…"
            maxLength={80}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
        <label>
          Maximum uses
          <input
            className={s.input}
            type="number"
            min={1}
            max={10000}
            required
            value={maxUses}
            onChange={(event) => setMaxUses(event.target.value)}
          />
        </label>
        <button className={s.button} disabled={busy || loading}>
          Create code
        </button>
      </form>
      <button
        className={s.button}
        disabled={busy || loading}
        onClick={() =>
          void run(async () => {
            const result = await actions("profile.beta_invite.list");
            setInvites((result.data as { invites: BetaInvite[] }).invites);
          })
        }
      >
        Refresh usage
      </button>
      {message && (
        <p role="status" className={s.bio}>
          {message}
        </p>
      )}
      {loading ? (
        <p className={s.bio}>Loading invites…</p>
      ) : !invites.length ? (
        <p className={s.bio}>No invite codes yet. Create one to invite your first group.</p>
      ) : (
        invites.map((invite) => (
          <section className={s.betaInviteCard} key={invite.id}>
            <strong>{invite.label}</strong>
            <p>
              {invite.useCount} of {invite.maxUses} used ·{" "}
              {invite.status === "active"
                ? `Expires ${new Date(invite.expiresAt).toLocaleDateString()}`
                : invite.status}
            </p>
            {invite.code && <code className={s.betaInviteCode}>{invite.code}</code>}
            <div className={s.betaInviteButtons}>
              {invite.code && (
                <button
                  className={s.button}
                  disabled={busy || invite.status !== "active"}
                  onClick={() =>
                    void run(async () => {
                      await navigator.clipboard.writeText(invite.code!);
                      setMessage("Invite code copied.");
                    })
                  }
                >
                  Copy code
                </button>
              )}
              {invite.status === "active" && (
                <button
                  className={s.button}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await actions("profile.beta_invite.revoke", { payload: { inviteId: invite.id } });
                      setInvites((current) =>
                        current.map((row) => (row.id === invite.id ? { ...row, status: "revoked" } : row)),
                      );
                      setMessage("Invite code revoked.");
                    })
                  }
                >
                  Revoke
                </button>
              )}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
