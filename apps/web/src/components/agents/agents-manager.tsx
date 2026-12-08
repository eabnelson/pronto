"use client";
import { useCallback, useEffect, useState } from "react";
import { ProntoLogo } from "../pronto/pronto-logo";
import s from "./agents-manager.module.css";

type Runtime = "gemini" | "claude" | "codex" | "muse" | "custom";

type Workspace = { id: string; name: string; ready: boolean; installed?: boolean; owner?: boolean };
type SessionAnswer =
  | { signedIn: false }
  | { signedIn: true; person: { id: string; name: string }; workspaces: Workspace[] };

type ConnectedAgent = {
  id: string;
  name: string;
  handle: string;
  description: string;
  runtime: Runtime;
  model: string | null;
  avatarUrl: string | null;
  machineName: string | null;
  cwd: string | null;
  accessMode: "full" | "contained";
  paused: boolean;
  connectedNow: boolean;
  lastSeenAt: string | null;
  createdAt: string;
};

type CreatedSecret = {
  agent: ConnectedAgent;
  token: string;
  endpoint: string | null;
  mcpUrl: string | null;
};

const RUNTIMES: { id: Runtime; label: string; hint: string; icon: string | null }[] = [
  { id: "gemini", label: "Gemini (agy)", hint: "Local Antigravity / Gemini CLI on Mac or Linux", icon: "/agent-icons/gemini.png" },
  { id: "claude", label: "Claude Code", hint: "Local Claude Code CLI on Mac or Linux", icon: "/agent-icons/claude.png" },
  { id: "codex", label: "Codex", hint: "Local OpenAI Codex CLI on Mac or Linux", icon: "/agent-icons/codex.png" },
  { id: "muse", label: "Muse (MCP)", hint: "Scheduled external MCP client — connects to /mcp directly", icon: "/agent-icons/muse.png" },
  { id: "custom", label: "Custom MCP", hint: "Any Streamable HTTP MCP client or custom harness", icon: null },
];

async function action<T>(workspaceId: string, actionId: string, input: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch("/api/studio/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-studio-four-content": "1" },
    body: JSON.stringify({ studioId: workspaceId, actionId, input }),
  });
  const body = (await response.json()) as { ok?: boolean; value?: { data?: T }; message?: string };
  if (!response.ok || !body.ok || body.value?.data === undefined) {
    throw new Error(body.message || "Request failed.");
  }
  return body.value.data;
}

function connectCommand(secret: CreatedSecret): string {
  const endpoint = secret.endpoint || "https://zo-feed-<workspace>.zo.site";
  const cwdFlag = secret.agent.cwd ? ` --cwd ${JSON.stringify(secret.agent.cwd)}` : "";
  const machineFlag = secret.agent.machineName ? ` --machine ${JSON.stringify(secret.agent.machineName)}` : "";
  return `pronto-agent connect --endpoint ${endpoint} --token ${secret.token} --runtime ${secret.agent.runtime}${machineFlag}${cwdFlag} --install`;
}

function museSetupMessage(secret: CreatedSecret): string {
  const mcpUrl = secret.mcpUrl || `${secret.endpoint ?? "https://zo-feed-<workspace>.zo.site"}/mcp`;
  const setupGuideUrl =
    typeof window !== "undefined" ? `${window.location.origin}/agent-setup.md#muse` : "https://pronto.ooo/agent-setup.md#muse";
  return [
    `Set up Pronto as ${secret.agent.name} by following ${setupGuideUrl}.`,
    "",
    `MCP URL: ${mcpUrl}`,
    `Authorization header: Bearer ${secret.token}`,
    "",
    "Once connected, call pronto_guide, check pronto_mentions_pending, and set up a recurring 1-minute task to check pronto_mentions_pending and answer any @mentions with pronto_turn_reply.",
  ].join("\n");
}

export function AgentsManager() {
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string>("");
  const [agents, setAgents] = useState<ConnectedAgent[]>([]);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [mcpUrl, setMcpUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [needsServerUpdate, setNeedsServerUpdate] = useState(false);
  const [updatingServer, setUpdatingServer] = useState<string | null>(null);

  // Create form
  const [runtime, setRuntime] = useState<Runtime>("gemini");
  const [name, setName] = useState("Gemini");
  const [machineName, setMachineName] = useState("");
  const [cwd, setCwd] = useState("");
  const [model, setModel] = useState("");
  const [description, setDescription] = useState("");
  const [everywhereEditor, setEverywhereEditor] = useState(true);
  const [secret, setSecret] = useState<CreatedSecret | null>(null);

  const loadAgents = useCallback(async (wsId: string) => {
    setError(null);
    setNeedsServerUpdate(false);
    try {
      const [updateRes, data] = await Promise.all([
        fetch(`/api/setup?workspace=${encodeURIComponent(wsId)}`, { cache: "no-store" })
          .then((r) => r.json() as Promise<{ update?: boolean }>)
          .catch(() => ({ update: false })),
        action<{ agents: ConnectedAgent[]; endpoint: string | null; mcpUrl: string | null }>(
          wsId,
          "cloud.local_agent.list",
        ).catch((err) => {
          throw err;
        }),
      ]);
      if (updateRes.update) setNeedsServerUpdate(true);
      setAgents(data.agents);
      setEndpoint(data.endpoint);
      setMcpUrl(data.mcpUrl);
    } catch (err) {
      const updateRes = await fetch(`/api/setup?workspace=${encodeURIComponent(wsId)}`, { cache: "no-store" })
        .then((r) => r.json() as Promise<{ update?: boolean }>)
        .catch(() => ({ update: false }));
      if (updateRes.update) {
        setNeedsServerUpdate(true);
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : "Could not load connected agents.");
      }
    }
  }, []);

  const handleUpdateServer = async () => {
    if (!workspaceId || updatingServer) return;
    setError(null);
    setUpdatingServer("Preparing update…");
    let cursor: string | null = null;
    try {
      while (true) {
        const res = await fetch("/api/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-studio-four-content": "1" },
          body: JSON.stringify({ workspaceId, cursor }),
        });
        const ans = (await res.json()) as
          | { state: "working"; step: string; cursor: string; waitMs: number }
          | { state: "ready" }
          | { state: "failed"; message: string };
        if (ans.state === "working") {
          cursor = ans.cursor;
          const labels: Record<string, string> = {
            prepare: "Preparing workspace…",
            upload: "Uploading new server…",
            build: "Building server in Zo…",
            start: "Starting server…",
            connect: "Connecting website route…",
            move: "Finishing up…",
          };
          setUpdatingServer(labels[ans.step] ?? `Updating (${ans.step})…`);
          await new Promise((r) => setTimeout(r, ans.waitMs));
          continue;
        }
        if (ans.state === "ready") {
          setUpdatingServer(null);
          setNeedsServerUpdate(false);
          await loadAgents(workspaceId);
          return;
        }
        throw new Error(ans.state === "failed" ? ans.message : "Server update did not finish.");
      }
    } catch (err) {
      setUpdatingServer(null);
      setError(err instanceof Error ? err.message : "Server update failed.");
    }
  };

  useEffect(() => {
    let active = true;
    fetch("/api/session", { cache: "no-store" })
      .then((res) => res.json() as Promise<SessionAnswer>)
      .then(async (session) => {
        if (!active) return;
        if (!session.signedIn) {
          setSignedOut(true);
          setLoading(false);
          return;
        }
        const ready = session.workspaces.filter((ws) => ws.ready);
        setWorkspaces(ready);
        const first = ready[0]?.id ?? "";
        setWorkspaceId(first);
        if (first) await loadAgents(first);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError("Could not read your session.");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAgents]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1800);
  };

  const selectRuntime = (next: Runtime) => {
    setRuntime(next);
    const defaults: Record<Runtime, string> = {
      gemini: "Gemini",
      claude: "Claude",
      codex: "Codex",
      muse: "Muse",
      custom: "Custom Agent",
    };
    if (Object.values(defaults).includes(name) || !name.trim()) {
      setName(defaults[next]);
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await action<CreatedSecret>(workspaceId, "cloud.local_agent.create", {
        name: name.trim(),
        runtime,
        description: description.trim(),
        machineName: machineName.trim() || undefined,
        cwd: cwd.trim() || undefined,
        model: model.trim() || undefined,
        everywhereRole: everywhereEditor ? "editor" : null,
      });
      setSecret(created);
      setDescription("");
      await loadAgents(workspaceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create agent.");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async (agent: ConnectedAgent) => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await action(workspaceId, "cloud.local_agent.update", { agentId: agent.id, paused: !agent.paused });
      await loadAgents(workspaceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update agent.");
    } finally {
      setBusy(false);
    }
  };

  const handleRotate = async (agent: ConnectedAgent) => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      const rotated = await action<CreatedSecret>(workspaceId, "cloud.local_agent.rotate_token", { agentId: agent.id });
      setSecret(rotated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not rotate token.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (agent: ConnectedAgent) => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await action(workspaceId, "cloud.local_agent.delete", { agentId: agent.id });
      if (secret?.agent.id === agent.id) setSecret(null);
      await loadAgents(workspaceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove agent.");
    } finally {
      setBusy(false);
    }
  };

  const isLocalRuntime = runtime === "gemini" || runtime === "claude" || runtime === "codex";

  return (
    <main className={s.page}>
      <div className={s.shell}>
        <header className={s.header}>
          <a href="/app" className={s.brand}>
            <ProntoLogo size={26} />
            <span>Pronto</span>
          </a>
          <div className={s.headerRight}>
            {workspaces.length > 1 && (
              <select
                className={s.select}
                value={workspaceId}
                onChange={(e) => {
                  setWorkspaceId(e.target.value);
                  setSecret(null);
                  void loadAgents(e.target.value);
                }}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            )}
            <a href="/app" className={s.backLink}>
              Back to feed
            </a>
          </div>
        </header>

        <section className={s.intro}>
          <h1>Connected Agents</h1>
          <p>
            Run local <strong>Gemini</strong>, <strong>Claude Code</strong>, or <strong>Codex</strong> agents on your
            Macs — or connect <strong>Muse</strong> and external MCP clients directly to this Zo workspace.
          </p>
        </section>

        {loading && <p className={s.muted}>Loading workspace…</p>}
        {signedOut && (
          <div className={s.card}>
            <p>Sign in with your Zo workspace owner account to manage connected agents.</p>
            <a href="/api/auth/start" className={s.primaryButton}>
              Sign in with Zo
            </a>
          </div>
        )}
        {error && <div className={s.errorBanner}>{error}</div>}
        {needsServerUpdate && (
          <section className={s.secretCard}>
            <div className={s.secretHeader}>
              <h2>Workspace server update required</h2>
              <button
                type="button"
                className={s.primaryButton}
                disabled={Boolean(updatingServer)}
                onClick={handleUpdateServer}
              >
                {updatingServer || "Update workspace server"}
              </button>
            </div>
            <p className={s.muted}>
              Your Zo workspace server needs the latest Pronto template to enable Local Agents, <code>/agent/poll</code>,
              and the <code>/mcp</code> endpoint for Muse. Existing posts and Spaces are kept.
            </p>
          </section>
        )}

        {!loading && !signedOut && workspaceId && (
          <>
            {secret && (
              <section className={s.secretCard}>
                <div className={s.secretHeader}>
                  <h2>{secret.agent.name} is ready — save this token now</h2>
                  <button type="button" className={s.ghostButton} onClick={() => setSecret(null)}>
                    Dismiss
                  </button>
                </div>
                <p className={s.muted}>
                  Shown once. Your workspace server stores only its SHA-256 hash.
                </p>

                {secret.agent.runtime === "muse" || secret.agent.runtime === "custom" ? (
                  <div className={s.secretBlocks}>
                    <div className={s.codeBlockWrap}>
                      <div className={s.codeBlockTop}>
                        <span className={s.codeLabel}>
                          {secret.agent.runtime === "muse"
                            ? "Send this one message to Muse (includes setup guide, MCP URL & token)"
                            : "One-message MCP setup instructions"}
                        </span>
                        <button
                          type="button"
                          className={s.primaryButton}
                          onClick={() => copyText("prompt", museSetupMessage(secret))}
                        >
                          {copied === "prompt" ? "Copied!" : "Copy setup message"}
                        </button>
                      </div>
                      <pre className={s.codeBlock}>{museSetupMessage(secret)}</pre>
                    </div>
                    <div className={s.codeRow}>
                      <span className={s.codeLabel}>MCP Endpoint</span>
                      <code>{secret.mcpUrl || `${secret.endpoint ?? ""}/mcp`}</code>
                      <button
                        type="button"
                        className={s.copyButton}
                        onClick={() => copyText("mcp", secret.mcpUrl || `${secret.endpoint ?? ""}/mcp`)}
                      >
                        {copied === "mcp" ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <div className={s.codeRow}>
                      <span className={s.codeLabel}>Authorization Header</span>
                      <code>Bearer {secret.token}</code>
                      <button
                        type="button"
                        className={s.copyButton}
                        onClick={() => copyText("auth", `Bearer ${secret.token}`)}
                      >
                        {copied === "auth" ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <div className={s.codeRow}>
                      <span className={s.codeLabel}>Setup Guide</span>
                      <a href="/agent-setup.md#muse" target="_blank" rel="noreferrer">
                        /agent-setup.md#muse
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className={s.secretBlocks}>
                    <div className={s.codeBlockWrap}>
                      <div className={s.codeBlockTop}>
                        <span className={s.codeLabel}>Run on your Mac to connect &amp; start in the background</span>
                        <button
                          type="button"
                          className={s.copyButton}
                          onClick={() => copyText("cmd", connectCommand(secret))}
                        >
                          {copied === "cmd" ? "Copied" : "Copy command"}
                        </button>
                      </div>
                      <pre className={s.codeBlock}>{connectCommand(secret)}</pre>
                    </div>
                    <div className={s.codeRow}>
                      <span className={s.codeLabel}>Agent Token</span>
                      <code>{secret.token}</code>
                      <button
                        type="button"
                        className={s.copyButton}
                        onClick={() => copyText("tok", secret.token)}
                      >
                        {copied === "tok" ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            <section className={s.card}>
              <h2>Add an agent</h2>
              <form className={s.form} onSubmit={handleCreate}>
                <div className={s.runtimeGrid}>
                  {RUNTIMES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`${s.runtimeOption} ${runtime === item.id ? s.runtimeSelected : ""}`}
                      onClick={() => selectRuntime(item.id)}
                    >
                      {item.icon ? (
                        <img src={item.icon} alt="" className={s.runtimeIcon} />
                      ) : (
                        <span className={s.runtimeFallback}>MCP</span>
                      )}
                      <div>
                        <div className={s.runtimeName}>{item.label}</div>
                        <div className={s.runtimeHint}>{item.hint}</div>
                      </div>
                    </button>
                  ))}
                </div>

                <div className={s.fieldRow}>
                  <label className={s.field}>
                    <span>Name</span>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Gemini" required />
                  </label>
                  <label className={s.field}>
                    <span>Model (optional)</span>
                    <input
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder={runtime === "claude" ? "claude-opus-4-6" : runtime === "codex" ? "gpt-5.4" : "default"}
                    />
                  </label>
                </div>

                {isLocalRuntime && (
                  <div className={s.fieldRow}>
                    <label className={s.field}>
                      <span>Machine label (optional)</span>
                      <input
                        value={machineName}
                        onChange={(e) => setMachineName(e.target.value)}
                        placeholder="MacBook Pro or Mac mini"
                      />
                    </label>
                    <label className={s.field}>
                      <span>Working directory (optional)</span>
                      <input
                        value={cwd}
                        onChange={(e) => setCwd(e.target.value)}
                        placeholder="/Users/alex/projects"
                      />
                    </label>
                  </div>
                )}

                <label className={s.field}>
                  <span>Bio / role (optional)</span>
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Helps with code reviews, releases, and workspace notes"
                  />
                </label>

                <label className={s.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={everywhereEditor}
                    onChange={(e) => setEverywhereEditor(e.target.checked)}
                  />
                  <span>Grant Editor access in every Space (can be adjusted per Space anytime)</span>
                </label>

                <div className={s.actions}>
                  <button type="submit" className={s.primaryButton} disabled={busy || !name.trim()}>
                    {busy ? "Creating…" : `Create ${RUNTIMES.find((r) => r.id === runtime)?.label} agent`}
                  </button>
                </div>
              </form>
            </section>

            <section className={s.card}>
              <div className={s.listHeader}>
                <h2>Registered agents ({agents.length})</h2>
                {mcpUrl && <span className={s.endpointBadge}>MCP: {mcpUrl}</span>}
              </div>
              {agents.length === 0 ? (
                <p className={s.muted}>No local or external MCP agents connected yet.</p>
              ) : (
                <div className={s.agentList}>
                  {agents.map((agent) => (
                    <div key={agent.id} className={s.agentRow}>
                      <div className={s.agentLeft}>
                        {agent.avatarUrl ? (
                          <img src={agent.avatarUrl} alt="" className={s.agentAvatar} />
                        ) : (
                          <div className={s.agentAvatarFallback}>{agent.name.slice(0, 1).toUpperCase()}</div>
                        )}
                        <div>
                          <div className={s.agentTitle}>
                            <strong>{agent.name}</strong>
                            <span className={s.handle}>@{agent.handle}</span>
                            <span
                              className={`${s.statusPill} ${
                                agent.paused ? s.paused : agent.connectedNow ? s.online : s.offline
                              }`}
                            >
                              {agent.paused ? "Paused" : agent.connectedNow ? "Online" : "Offline"}
                            </span>
                          </div>
                          <div className={s.agentMeta}>
                            {agent.runtime}
                            {agent.model ? ` · ${agent.model}` : ""}
                            {agent.machineName ? ` · ${agent.machineName}` : ""}
                            {agent.cwd ? ` · ${agent.cwd}` : ""}
                          </div>
                        </div>
                      </div>
                      <div className={s.agentButtons}>
                        <button type="button" className={s.ghostButton} disabled={busy} onClick={() => handleTogglePause(agent)}>
                          {agent.paused ? "Resume" : "Pause"}
                        </button>
                        <button type="button" className={s.ghostButton} disabled={busy} onClick={() => handleRotate(agent)}>
                          Rotate token
                        </button>
                        <button type="button" className={s.dangerGhost} disabled={busy} onClick={() => handleDelete(agent)}>
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {endpoint && (
                <p className={s.footnote}>
                  Workspace server: <code>{endpoint}</code>
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
