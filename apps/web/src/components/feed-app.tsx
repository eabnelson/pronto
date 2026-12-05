"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CloudFeedState } from "@zo-feed/contracts";
import { StudioApp } from "./studio/studio-app";
import s from "./feed-app.module.css";

type Workspace = { id: string; name: string; ready: boolean; installed?: boolean; owner?: boolean };
type SessionAnswer =
  { signedIn: false } | { signedIn: true; person: { id: string; name: string }; workspaces: Workspace[] };
type Stage =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "no-workspace"; person: string; workspaces: Workspace[] }
  | { kind: "setup"; workspace: Workspace; step: SetupStep; problem?: string }
  | { kind: "ready"; workspace: Workspace; initial: CloudFeedState; digest: string | undefined }
  | { kind: "failed"; message: string };

/** The pieces of a setup, in order, as the setup screen names them. */
const SETUP_STEPS = [
  ["prepare", "Getting the workspace ready"],
  ["upload", "Sending the server to Zo"],
  ["build", "Building the server"],
  ["start", "Starting the server"],
  ["connect", "Connecting"],
  ["move", "Finishing up"],
] as const;
type SetupStep = (typeof SETUP_STEPS)[number][0];
type SetupAnswer =
  | { state: "working"; step: SetupStep; cursor: string; waitMs: number }
  | { state: "ready" }
  | { state: "not_owner" }
  | { state: "failed"; message: string; cursor?: string };

const CHOICE = "zo-feed:workspace";
/** Where a setup has got to, kept so a reload carries on. Only this app's server can read it. */
const setupKey = (workspaceId: string) => `zo-feed:setup:${workspaceId}`;
const kept = {
  read(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  write(key: string, value: string | null | undefined) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      // Without storage a reload starts the setup over, which makes nothing twice.
    }
  },
};
const SIGN_IN_PROBLEMS: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in took too long. Try again.",
  no_workspace: "Choose yourself under “acts as” for at least one workspace, then allow.",
  failed: "Zo could not complete the sign-in. Try again.",
};

const remembered = () => kept.read(CHOICE);

/** One update at a time per workspace across this browser's tabs; a stale claim is taken over. */
const updatingKey = (workspaceId: string) => `zo-feed:updating:${workspaceId}`;
const UPDATE_CLAIM_MS = 15 * 60_000;

/**
 * Brings a workspace's server up to the one this app carries, the same steps
 * as setup, with nothing shown. Answers how it ended; "busy" means another
 * tab is already doing it.
 */
async function updateQuietly(workspaceId: string, wanted: () => boolean): Promise<"ready" | "failed" | "busy"> {
  const claim = updatingKey(workspaceId);
  const held = Number(kept.read(claim) ?? 0);
  if (Date.now() - held < UPDATE_CLAIM_MS) return "busy";
  kept.write(claim, String(Date.now()));
  const key = setupKey(workspaceId);
  let cursor = kept.read(key);
  let misses = 0;
  try {
    while (wanted()) {
      let answer: SetupAnswer;
      try {
        const response = await fetch("/api/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-studio-four-content": "1" },
          body: JSON.stringify({ workspaceId, cursor }),
        });
        answer = (await response.json()) as SetupAnswer;
        misses = 0;
      } catch {
        if (++misses < 6) {
          await new Promise((resolve) => setTimeout(resolve, 5000));
          continue;
        }
        return "failed";
      }
      if (answer.state === "working") {
        cursor = answer.cursor;
        kept.write(key, cursor);
        kept.write(claim, String(Date.now()));
        await new Promise((resolve) => setTimeout(resolve, answer.waitMs));
        continue;
      }
      kept.write(key, answer.state === "failed" ? answer.cursor : null);
      return answer.state === "ready" ? "ready" : "failed";
    }
    // The page closed part way: the next owner visit carries on from the kept cursor.
    return "failed";
  } finally {
    kept.write(claim, null);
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
        setStage({ kind: "ready", workspace: chosen, ...(await bootstrap(chosen.id)) });
      } catch (error) {
        if ((error as { code?: string }).code === "signed_out") return setStage({ kind: "signed-out" });
        // The server this sign-in remembers may be gone or moved: look for it again once, which
        // offers to set Zo Feed up when the workspace no longer has it.
        if (!look) return void start(true);
        throw error;
      }
    } catch (error) {
      setStage({ kind: "failed", message: error instanceof Error ? error.message : "Zo Feed could not start." });
    }
  }, []);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Sets Zo Feed up in a workspace, a step at a time, then opens its feed. */
  const setUp = useCallback(
    async (workspace: Workspace) => {
      const key = setupKey(workspace.id);
      let cursor = kept.read(key);
      let step: SetupStep = "prepare";
      let misses = 0;
      setStage({ kind: "setup", workspace, step });
      while (mounted.current) {
        let answer: SetupAnswer;
        try {
          const response = await fetch("/api/setup", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-studio-four-content": "1" },
            body: JSON.stringify({ workspaceId: workspace.id, cursor }),
          });
          if (response.status === 401) return setStage({ kind: "signed-out" });
          answer = (await response.json()) as SetupAnswer;
          misses = 0;
        } catch {
          // A dropped connection is tried again; the setup itself carries on in Zo meanwhile.
          if (++misses < 6) {
            await new Promise((resolve) => setTimeout(resolve, 5000));
            continue;
          }
          answer = { state: "failed", message: "Zo Feed could not be reached. Check your connection and try again." };
        }
        if (!mounted.current) return;
        if (answer.state === "working") {
          cursor = answer.cursor;
          step = answer.step;
          kept.write(key, cursor);
          setStage({ kind: "setup", workspace, step });
          await new Promise((resolve) => setTimeout(resolve, answer.waitMs));
          continue;
        }
        if (answer.state === "ready") {
          kept.write(key, null);
          kept.write(CHOICE, workspace.id);
          return void start();
        }
        if (answer.state === "not_owner") {
          kept.write(key, null);
          return void start(true);
        }
        kept.write(key, answer.cursor);
        return setStage({ kind: "setup", workspace, step, problem: answer.message });
      }
    },
    [start],
  );

  // An owner whose workspace runs an older server than this app carries updates it without being asked,
  // in the background, while the feed stays open. Only if that fails is the update offered by hand.
  const [update, setUpdate] = useState<Workspace | null>(null);
  const readyWorkspace = stage.kind === "ready" ? stage.workspace : null;
  useEffect(() => {
    // Each time a feed opens, including after an update, ask again.
    setUpdate(null);
    if (!readyWorkspace) return;
    let live = true;
    fetch(`/api/setup?workspace=${encodeURIComponent(readyWorkspace.id)}`, { cache: "no-store" })
      .then((response) => response.json() as Promise<{ update?: boolean }>)
      .then(async (answer) => {
        if (!live || answer.update !== true) return;
        const done = await updateQuietly(readyWorkspace.id, () => live && mounted.current);
        if (live && done === "failed") setUpdate(readyWorkspace);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [readyWorkspace]);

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
        onUpdate={update ? () => void setUp({ ...update, installed: true }) : undefined}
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
              <a href="/demo">See a sample workspace</a> · <a href="/docs">How it works</a>
            </p>
          </>
        )}
        {stage.kind === "no-workspace" && (
          <>
            {stage.workspaces.length === 0 && <p className={s.text}>This sign-in doesn’t include a workspace.</p>}
            {stage.workspaces.map((workspace) => {
              // A server that is there but was set up from another copy of this app has to be told to take this one.
              const missing = workspace.installed
                ? `Zo Feed in ${workspace.name} doesn’t take sign-ins from this app yet.`
                : `Zo Feed isn’t set up in ${workspace.name} yet.`;
              return workspace.owner ? (
                <div key={workspace.id} className={s.choice}>
                  <p className={s.text}>
                    {missing}{" "}
                    {workspace.installed
                      ? "Updating it takes about five minutes and keeps everything in it."
                      : "Setting it up adds a database, a server and a Website to the workspace, and takes about five minutes."}
                  </p>
                  <button className={s.button} onClick={() => void setUp(workspace)}>
                    {workspace.installed ? "Update" : "Set up"} Zo Feed in {workspace.name}
                  </button>
                </div>
              ) : (
                <p key={workspace.id} className={s.text}>
                  {missing} Ask an owner of the workspace to sign in here once; that{" "}
                  {workspace.installed ? "updates it" : "sets it up"} for everyone.
                </p>
              );
            })}
            {!stage.workspaces.some((workspace) => workspace.owner) && (
              <button className={s.button} onClick={() => void start(true)}>
                Check again
              </button>
            )}
            <form action="/api/auth/sign-out" method="post" className={s.hint}>
              Signed in as {stage.person}. <a href="/api/auth/start">Sign in again</a> to choose another workspace.
            </form>
          </>
        )}
        {stage.kind === "setup" && (
          <>
            <p className={s.text}>
              {stage.problem
                ? `${stage.workspace.installed ? "Updating" : "Setting up"} Zo Feed in ${stage.workspace.name} stopped.`
                : `${stage.workspace.installed ? "Updating" : "Setting up"} Zo Feed in ${stage.workspace.name}. This takes about five minutes; keep this page open.`}
            </p>
            <ol className={s.steps} aria-live="polite">
              {SETUP_STEPS.map(([id, label], index) => {
                const at = SETUP_STEPS.findIndex(([step]) => step === stage.step);
                const state = index < at ? "done" : index > at ? "next" : stage.problem ? "stopped" : "now";
                return (
                  <li key={id} className={s.step} data-state={state} aria-current={index === at ? "step" : undefined}>
                    <span className={s.mark} aria-hidden="true" />
                    {label}
                  </li>
                );
              })}
            </ol>
            {stage.problem && (
              <>
                <p className={s.problem}>{stage.problem}</p>
                <button className={s.button} onClick={() => void setUp(stage.workspace)}>
                  Try again
                </button>
              </>
            )}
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
