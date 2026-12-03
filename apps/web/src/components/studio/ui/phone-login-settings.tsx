"use client";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { formatLoginIdentifier, normalizeLoginPhone } from "../../../shared/login-identifier";
import { PHONE_LOGIN_START, phoneLoginTransition } from "../../../ui/sign-in-flow-state";
import s from "../studio-app.module.css";
import { useStudioClient } from "../studio-client";

export function PhoneLoginSettings() {
  const { request } = useStudioClient();
  // One value for the whole flow (ADR 0060), named from AUTH_FLOW_STATES.
  const [flow, dispatch] = useReducer(phoneLoginTransition, PHONE_LOGIN_START);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  /** Only the latest read of the account applies. */
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    try {
      const response = await request("/api/auth/get-session");
      if (!response.ok) throw new Error("Phone sign-in unavailable. Try again.");
      const session = await response.json();
      if (read === reads.current)
        dispatch({ type: "loaded", phone: session?.user?.phoneNumberVerified ? session.user.phoneNumber : null });
    } catch (error) {
      if (read === reads.current)
        dispatch({
          type: "failed",
          message: error instanceof Error ? error.message : "Phone sign-in unavailable. Try again.",
        });
    }
  }, [request]);
  useEffect(() => {
    const counter = reads;
    void load();
    // A read that answers after this view closes changes nothing.
    return () => {
      counter.current++;
    };
  }, [load]);
  const busy = "request" in flow && flow.request.kind === "running";
  const message = "request" in flow && flow.request.kind === "failed" ? flow.request.message : "";
  const sentTo = flow.state === "pending" ? flow.to : undefined;
  return (
    <div className={s.betaInvites}>
      <p className={s.bio}>Add a verified phone number to sign in to this same account with a text message.</p>
      {flow.state === "already-authorized" || flow.state === "success" ? (
        <p>
          Phone sign-in enabled for <strong>{formatLoginIdentifier(flow.phone)}</strong>.
        </p>
      ) : flow.state === "retry" ? (
        <div role="status">
          <p>{message || "Loading…"}</p>
          {message && (
            <button
              className={s.button}
              type="button"
              onClick={() => {
                dispatch({ type: "request" });
                void load();
              }}
            >
              Try again
            </button>
          )}
        </div>
      ) : (
        <form
          className={s.betaInviteForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            const number = sentTo ?? normalizeLoginPhone(phone);
            if (!number) {
              dispatch({
                type: "failed",
                message: "Enter a phone number, including +country code for international numbers.",
              });
              return;
            }
            dispatch({ type: "request" });
            void request(`/api/auth/phone-number/${sentTo ? "verify" : "send-otp"}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                sentTo
                  ? { phoneNumber: number, code, updatePhoneNumber: true, disableSession: true }
                  : { phoneNumber: number },
              ),
            })
              .then(async (response) => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.message ?? "Phone sign-in could not finish. Try again.");
                dispatch(sentTo ? { type: "verified" } : { type: "code-sent", to: number });
              })
              .catch((error) =>
                dispatch({
                  type: "failed",
                  message: error instanceof Error ? error.message : "Phone sign-in could not finish. Try again.",
                }),
              );
          }}
        >
          {sentTo ? (
            <>
              <p>Enter the code texted to {phone.trim()}</p>
              <label>
                Verification code
                <input
                  className={s.input}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                />
              </label>
            </>
          ) : (
            <label>
              Phone number
              <input
                className={s.input}
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(formatLoginIdentifier(event.target.value))}
                required
              />
            </label>
          )}
          <button className={s.button} disabled={busy}>
            {sentTo ? "Verify and enable phone sign-in" : "Send code"}
          </button>
          {sentTo && (
            <button
              className={s.button}
              type="button"
              disabled={busy}
              onClick={() => {
                dispatch({ type: "reset" });
                setCode("");
              }}
            >
              Start again
            </button>
          )}
          {message && <p role="status">{message}</p>}
        </form>
      )}
    </div>
  );
}
