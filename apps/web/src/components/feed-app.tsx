"use client";
import { useCallback, useEffect, useState } from "react";
import type { CloudFeedState } from "@zo-feed/contracts";
import { StudioApp } from "./studio/studio-app";
import s from "./feed-app.module.css";

type Workspace = { id: string; name: string; ready: boolean };
type SessionAnswer =
  { signedIn: false } | { signedIn: true; person: { id: string; name: string }; workspaces: Workspace[] };
type Stage =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "no-workspace"; person: string; workspaces: Workspace[] }
  | { kind: "ready"; initial: CloudFeedState; digest: string | undefined }
  | { kind: "failed"; message: string };

const CHOICE = "zo-feed:workspace";
const SIGN_IN_PROBLEMS: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in took too long. Try again.",
  no_workspace: "Choose yourself under “acts as” for at least one workspace, then allow.",
  failed: "Zo could not complete the sign-in. Try again.",
};

function remembered(): string | null {
  try {
    return localStorage.getItem(CHOICE);
  } catch {
    return null;
  }
}

async function bootstrap(workspaceId: string) {
  const response = await fetch("/api/studio/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-studio-four-content": "1" },
    body: JSON.stringify({
      actionId: "studio.state.read",
      studioId: workspaceId,
      input: { mode: "latest", postFilter: "all" },
      idempotencyKey: crypto.randomUUID(),
    }),
  });
  const result = (await response.json()) as {
    ok?: boolean;
    digest?: string;
    value?: { data?: CloudFeedState };
    message?: string;
    error?: { code?: string };
  };
  if (!result.ok || !result.value?.data)
    throw Object.assign(new Error(result.message ?? "The feed could not be loaded."), { code: result.error?.code });
  return { initial: result.value.data, digest: result.digest };
}

/** Signs in with Zo, picks a workspace that has Zo Feed, and shows its feed. */
export function FeedApp() {
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [problem, setProblem] = useState<string | null>(null);

  const start = useCallback(async (look = false) => {
    setStage({ kind: "loading" });
    try {
      const response = await fetch(`/api/session${look ? "?refresh=1" : ""}`, { cache: "no-store" });
      const session = (await response.json()) as SessionAnswer;
      if (!session.signedIn) return setStage({ kind: "signed-out" });
      const ready = session.workspaces.filter((workspace) => workspace.ready);
      const chosen = ready.find((workspace) => workspace.id === remembered()) ?? ready[0];
      if (!chosen)
        return setStage({ kind: "no-workspace", person: session.person.name, workspaces: session.workspaces });
      try {
        setStage({ kind: "ready", ...(await bootstrap(chosen.id)) });
      } catch (error) {
        if ((error as { code?: string }).code === "signed_out") return setStage({ kind: "signed-out" });
        throw error;
      }
    } catch (error) {
      setStage({ kind: "failed", message: error instanceof Error ? error.message : "Zo Feed could not start." });
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const signin = params.get("signin");
    if (signin) {
      setProblem(SIGN_IN_PROBLEMS[signin] ?? SIGN_IN_PROBLEMS.failed!);
      params.delete("signin");
      history.replaceState(null, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
    }
    void start();
  }, [start]);

  if (stage.kind === "ready")
    return (
      <StudioApp
        initial={stage.initial}
        initialDigest={stage.digest}
        initialInput={{ mode: "latest", postFilter: "all" }}
      />
    );

  return (
    <main className={s.page}>
      <div className={s.card}>
        <h1 className={s.title}>Zo Feed</h1>
        {stage.kind === "loading" && <p className={s.text}>Loading…</p>}
        {stage.kind === "signed-out" && (
          <>
            <p className={s.text}>A feed for your Zo workspace: its people, its agents and what they post.</p>
            {problem && <p className={s.problem}>{problem}</p>}
            <a className={s.button} href="/api/auth/start">
              Sign in with Zo
            </a>
            <p className={s.hint}>
              On Zo’s page, pick the workspace and choose yourself under “acts as”.{" "}
              <a href="/demo">See a sample workspace</a>
            </p>
          </>
        )}
        {stage.kind === "no-workspace" && (
          <>
            <p className={s.text}>
              {stage.workspaces.length
                ? `Zo Feed isn’t set up in ${stage.workspaces.map((workspace) => workspace.name).join(" or ")} yet.`
                : "This sign-in doesn’t include a workspace."}
            </p>
            <button className={s.button} onClick={() => void start(true)}>
              Check again
            </button>
            <form action="/api/auth/sign-out" method="post" className={s.hint}>
              Signed in as {stage.person}. <a href="/api/auth/start">Sign in again</a> to choose another workspace.
            </form>
          </>
        )}
        {stage.kind === "failed" && (
          <>
            <p className={s.problem}>{stage.message}</p>
            <button className={s.button} onClick={() => void start()}>
              Try again
            </button>
          </>
        )}
      </div>
    </main>
  );
}
