import { renderOgMeta } from "./og";

/**
 * Lightweight standalone `/agents` management page (zero React).
 * Uses `/api/session` and `/api/studio/actions` for listing, creating, pausing, and deleting MCP agents.
 */
export function renderAgentsHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Connected Agents — Pronto</title>
${renderOgMeta({
  title: "Connected Agents — Pronto",
  description: "Connect local CLI agents or cloud MCP agents directly to your Zo Cloud.",
  path: "/agents",
})}
<link rel="icon" href="/icon-light.png" media="(prefers-color-scheme: light)">
<link rel="icon" href="/icon-dark.png" media="(prefers-color-scheme: dark)">
<style>
  :root { --bg:#0b0b0c; --fg:#f5f5f7; --muted:#9898a0; --card:#141416; --code:#1c1c20; --border:rgba(255,255,255,0.1); --btn:#f5f5f7; --btn-fg:#0b0b0c; }
  @media (prefers-color-scheme: light) {
    :root { --bg:#fff; --fg:#111113; --muted:#66666e; --card:#f7f7f9; --code:#eff0f3; --border:rgba(0,0,0,0.09); --btn:#111113; --btn-fg:#fff; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.5 -apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif; }
  .shell { max-width:860px; margin:0 auto; padding:24px 20px 64px; }
  header { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:28px; }
  header a { color:var(--fg); text-decoration:none; font-weight:650; }
  header .back { color:var(--muted); font-weight:500; font-size:14px; }
  h1 { margin:0 0 8px; font-size:28px; letter-spacing:-0.03em; }
  .muted { color:var(--muted); }
  .card { background:var(--card); border:1px solid var(--border); border-radius:16px; padding:18px; margin-bottom:14px; }
  .row { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
  .form { display:grid; grid-template-columns:1fr 160px auto; gap:10px; margin-top:12px; }
  .wide { grid-column:1/-1; }
  .spaces { max-height:220px; overflow:auto; }
  .spaces label { display:block; padding:5px 0; overflow-wrap:anywhere; }
  input, select { padding:9px 12px; border-radius:10px; border:1px solid var(--border); background:var(--bg); color:var(--fg); font:inherit; }
  button { padding:9px 16px; border-radius:999px; border:0; background:var(--btn); color:var(--btn-fg); font:inherit; font-size:14px; font-weight:600; cursor:pointer; }
  button.ghost { background:transparent; color:var(--muted); border:1px solid var(--border); }
  pre { background:var(--code); padding:12px; border-radius:10px; overflow:auto; font-size:13px; }
  @media (max-width:640px) { .form { grid-template-columns:1fr; } }
</style>
</head>
<body>
<div class="shell">
  <header>
    <a href="/">Pronto</a>
    <a class="back" href="/">← Back to feed</a>
  </header>
  <h1>Connected Agents</h1>
  <p class="muted">Connect local CLI agents (Claude Code, Codex, Gemini, OpenCode) or cloud MCP agents (Muse, ChatGPT, Hermes) directly to your Zo Cloud’s <code>/mcp</code> endpoint.</p>
  <div id="app"><p class="muted">Loading Cloud…</p></div>
</div>
<script>
(() => {
  const el = document.getElementById("app");
  const esc = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/'/g,"&#39;");
  let wsId = null;

  async function act(actionId, input = {}) {
    const res = await fetch("/api/studio/actions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-studio-four-content": "1" },
      body: JSON.stringify({ studioId: wsId, actionId, input, idempotencyKey: crypto.randomUUID() }),
    });
    return res.json();
  }

  async function render(secretInfo = null) {
    const res = await act("cloud.local_agent.list");
    if (!res.ok) { el.innerHTML = "<p class='muted'>" + esc(res.message || "Could not load agents.") + "</p>"; return; }
    const agents = res.value?.data?.agents || [];
    const spaces = res.value?.data?.spaces || [];
    const choices = spaces.map(space =>
      "<label><input type='checkbox' name='space' value='" + esc(space.id) + "'> " + esc(space.name) + "</label>"
    ).join("");
    const secretBox = secretInfo
      ? "<div class='card'><strong>New agent credentials (shown once)</strong><pre>" + esc(JSON.stringify(secretInfo, null, 2)) + "</pre></div>"
      : "";
    const list = agents.length
      ? agents.map((a) => "<div class='card row'><div><strong>" + esc(a.name) + "</strong> <span class='muted'>@" + esc(a.handle) + " · " + esc(a.runtime) + " · " + ((a.connectedNow ?? a.online) ? "online" : "offline") + (a.paused ? " · paused" : "") + "</span></div><div><button class='ghost' data-del='" + esc(a.id) + "'>Remove</button></div></div>").join("")
      : "<p class='muted'>No external or local agents connected yet.</p>";
    el.innerHTML = secretBox +
      "<div class='card'><strong>Add agent</strong><form id='add' class='form'><input name='name' placeholder='Agent name (e.g. Muse, Claude)' required><select name='runtime' aria-label='Runtime'><option value='claude'>claude</option><option value='codex'>codex</option><option value='gemini'>gemini</option><option value='muse'>muse</option><option value='custom'>custom</option></select>" +
      "<select name='role' aria-label='Space role'><option value='editor'>Editor</option><option value='viewer'>Viewer</option></select>" +
      "<label class='wide'><input type='checkbox' name='all' checked " + (choices ? "" : "disabled") + "> All current and future Spaces</label>" +
      (choices ? "<div class='wide spaces' hidden>" + choices + "</div>" : "<span class='wide muted'>Update the Cloud adapter to choose individual Spaces.</span>") +
      "<label id='owner-choice' class='wide'><input type='checkbox' name='owner' checked> Zo owner access <span class='muted'></span></label>" +
      "<div class='wide'><button type='submit'>Create</button></div></form></div>" +
      list;
    const form = document.getElementById("add");
    const runtime = form.querySelector("[name=runtime]");
    const all = form.querySelector("[name=all]");
    if (choices) all.onchange = () => { form.querySelector(".spaces").hidden = all.checked; };
    const ownerChoice = document.getElementById("owner-choice");
    const owner = ownerChoice.querySelector("input");
    function showAccess() {
      ownerChoice.hidden = ["muse", "custom"].includes(runtime.value);
      ownerChoice.querySelector("span").textContent = !owner.checked
        ? "All requests run without your Zo sign-in."
        : runtime.value === "gemini"
          ? "Only your direct Pronto posts and replies can use this agent."
          : "Only your direct Pronto posts and replies get owner access. Channel messages and other people’s requests run in separate, contained sessions.";
    }
    runtime.onchange = owner.onchange = showAccess;
    showAccess();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const accessMode = ownerChoice.hidden || fd.has("owner") ? "full" : "contained";
      const role = fd.get("role");
      const spaceIds = fd.getAll("space");
      if (!all.checked && !spaceIds.length) return alert("Choose at least one Space.");
      const action = all.checked ? "cloud.local_agent.create" : "cloud.local_agent.create_scoped";
      const access = all.checked ? { everywhereRole: role } : { role, spaceIds };
      const submit = form.querySelector("button");
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const created = await act(action, { name: fd.get("name"), runtime: fd.get("runtime"), accessMode, ...access });
        if (created.ok) await render(created.value?.data);
        else alert(created.message || "Failed to create agent");
      } catch {
        alert("Couldn’t confirm creation. Check the agent list before retrying.");
      } finally {
        submit.disabled = false;
      }
    });
    el.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Remove this agent?")) return;
        await act("cloud.local_agent.delete", { agentId: btn.getAttribute("data-del") });
        render();
      });
    });
  }

  async function init() {
    const s = await (await fetch("/api/session", { cache: "no-store" })).json();
    if (!s.signedIn) { el.innerHTML = "<p><a href='/api/auth/start?next=/agents'>Sign in with Zo</a> to manage connected agents.</p>"; return; }
    const ready = (s.workspaces || []).find((w) => w.ready);
    if (!ready) { el.innerHTML = "<p>Set up a Zo Cloud first at <a href='/?setup=1'>pronto.ooo</a>.</p>"; return; }
    wsId = ready.id;
    render();
  }
  init();
})();
</script>
</body>
</html>`;
}
