/**
 * Standalone workspace setup page (`/?setup=1` or signed-in without a ready workspace).
 * Talks directly to `/api/session` and `/api/setup`, then navigates to `/` once ready.
 */
export function renderSetupHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Set up Pronto</title>
<link rel="icon" href="/icon-light.png" media="(prefers-color-scheme: light)">
<link rel="icon" href="/icon-dark.png" media="(prefers-color-scheme: dark)">
<style>
  :root { --bg:#0b0b0c; --fg:#f5f5f7; --muted:#9898a0; --card:#141416; --border:rgba(255,255,255,0.1); --btn:#f5f5f7; --btn-fg:#0b0b0c; --danger:#f87171; }
  @media (prefers-color-scheme: light) {
    :root { --bg:#fff; --fg:#111113; --muted:#66666e; --card:#f7f7f9; --border:rgba(0,0,0,0.09); --btn:#111113; --btn-fg:#fff; --danger:#dc2626; }
  }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100svh; display:grid; place-items:center; padding:24px; background:var(--bg); color:var(--fg); font:15px/1.5 -apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif; }
  .card { width:100%; max-width:460px; background:var(--card); border:1px solid var(--border); border-radius:20px; padding:28px; }
  h1 { margin:0 0 8px; font-size:22px; letter-spacing:-0.02em; }
  p { margin:0 0 16px; color:var(--muted); }
  .ws { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 14px; border:1px solid var(--border); border-radius:12px; margin-bottom:10px; }
  .ws-name { font-weight:600; }
  .ws-sub { font-size:13px; color:var(--muted); }
  button { padding:8px 16px; border-radius:999px; border:0; background:var(--btn); color:var(--btn-fg); font:inherit; font-size:14px; font-weight:600; cursor:pointer; }
  button.ghost { background:transparent; color:var(--muted); border:1px solid var(--border); }
  button.danger { background:transparent; color:var(--danger); border:1px solid var(--danger); }
  .steps { list-style:none; padding:0; margin:16px 0; }
  .steps li { padding:6px 0; color:var(--muted); font-size:14px; }
  .steps li.active { color:var(--fg); font-weight:600; }
  .steps li.done { color:#34d399; }
  .err { color:var(--danger); font-size:14px; margin:12px 0; }
  .foot { margin-top:18px; display:flex; gap:10px; justify-content:space-between; align-items:center; }
  .foot a { color:var(--muted); font-size:13px; text-decoration:none; }
</style>
</head>
<body>
  <main class="card">
    <h1>Pronto</h1>
    <div id="root"><p>Checking your workspaces…</p></div>
  </main>
<script>
(() => {
  const STEPS = [
    ["prepare", "Getting the workspace ready"],
    ["upload", "Sending the server to Zo"],
    ["build", "Building the server"],
    ["start", "Starting the server"],
    ["connect", "Connecting"],
    ["move", "Finishing up"],
  ];
  const root = document.getElementById("root");
  const esc = (s) => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");

  async function load(refresh = false) {
    root.innerHTML = "<p>Checking your workspaces…</p>";
    const res = await fetch("/api/session" + (refresh ? "?refresh=1" : ""), { cache: "no-store" });
    const data = await res.json();
    if (!data.signedIn) { location.replace("/"); return; }
    const ready = (data.workspaces || []).filter((w) => w.ready);
    if (ready.length > 0 && !new URLSearchParams(location.search).has("manage")) {
      location.replace("/");
      return;
    }
    // Signed-in apps skip the owner lookup for connected workspaces. Only the
    // management page needs to ask which of those servers can be upgraded.
    await Promise.all(ready.map(async (w) => {
      try {
        const check = await fetch("/api/setup?workspace=" + encodeURIComponent(w.id), { cache: "no-store" });
        if (check.ok) {
          const info = await check.json();
          w.update = info.update === true;
          w.checkFailed = info.reachable === false;
          w.needsOwner = info.current === false && !w.update;
          w.details = info.reachable ? "Adapter " + (info.version || "unknown") + " · " + (info.protocol ? "Protocol " + info.protocol : "Legacy protocol") : "";
        }
        else w.checkFailed = true;
      } catch {
        w.checkFailed = true;
      }
    }));
    renderList(data.workspaces || []);
  }

  function renderList(workspaces) {
    if (!workspaces.length) {
      root.innerHTML = "<p>This sign-in doesn’t include a Zo workspace.</p><div class='foot'><button id='signout' class='ghost'>Sign out</button></div>";
      document.getElementById("signout")?.addEventListener("click", signOut);
      return;
    }
    const items = workspaces.map((w) => {
      let resume = false;
      try { resume = w.ready && !!localStorage.getItem("zo-feed:setup:" + w.id); } catch {}
      const canInstall = w.ready ? (w.update || resume) : w.owner;
      const action = canInstall
        ? "<button data-setup='" + esc(w.id) + "'>" + (resume ? "Resume" : w.ready || w.installed ? "Update" : "Set up") + "</button>"
        : w.ready ? "" : "<span class='ws-sub'>Ask a workspace owner to set up</span>";
      const status = resume ? "Setup unfinished" : w.checkFailed ? "Couldn’t check for updates" : w.update ? "Update available" : w.needsOwner ? "Owner update needed" : w.ready ? "Ready" : w.installed ? "Needs update" : "Not installed";
      return "<div class='ws'><div><div class='ws-name'>" + esc(w.name) + "</div><div class='ws-sub'>" + status + "</div>" + (w.details ? "<div class='ws-sub'>" + esc(w.details) + "</div>" : "") + "</div>" + action + "</div>";
    }).join("");
    root.innerHTML = "<p>Routine updates install in the background when an owner opens the feed. Everyone in the workspace gets the update.</p><p>Use Update for changes that need an owner. If importing Space roles from Zo groups, pause sharing changes until the import finishes. Existing groups are kept.</p>" + items + "<div class='foot'><button id='refresh' class='ghost'>Refresh</button><button id='signout' class='ghost'>Sign out</button></div>";
    root.querySelectorAll("[data-setup]").forEach((btn) => {
      btn.addEventListener("click", () => runSetup(btn.getAttribute("data-setup")));
    });
    document.getElementById("refresh")?.addEventListener("click", () => load(true));
    document.getElementById("signout")?.addEventListener("click", signOut);
  }

  async function runSetup(workspaceId) {
    let cursor = null;
    try { cursor = localStorage.getItem("zo-feed:setup:" + workspaceId); } catch {}
    let step = "prepare";
    const renderProgress = (err) => {
      const idx = STEPS.findIndex(([k]) => k === step);
      const list = STEPS.map(([k, label], i) => {
        const cls = i < idx ? "done" : i === idx ? "active" : "";
        return "<li class='" + cls + "'>" + (i < idx ? "✓ " : i === idx ? "→ " : "· ") + esc(label) + "</li>";
      }).join("");
      root.innerHTML = "<p>Setting up your workspace…</p><ul class='steps'>" + list + "</ul>" + (err ? "<p class='err'>" + esc(err) + "</p><button id='retry'>Try again</button>" : "");
      document.getElementById("retry")?.addEventListener("click", () => runSetup(workspaceId));
    };
    renderProgress();
    for (;;) {
      const res = await fetch("/api/setup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-studio-four-content": "1" },
        body: JSON.stringify({ workspaceId, cursor }),
      });
      if (res.status === 401) { location.replace("/"); return; }
      const ans = await res.json();
      if (ans.state === "working") {
        cursor = ans.cursor;
        step = ans.step || step;
        try { localStorage.setItem("zo-feed:setup:" + workspaceId, cursor); } catch {}
        renderProgress();
        await new Promise((r) => setTimeout(r, ans.waitMs || 2000));
        continue;
      }
      if (ans.state === "ready") {
        try { localStorage.removeItem("zo-feed:setup:" + workspaceId); } catch {}
        location.replace("/");
        return;
      }
      renderProgress(ans.message || "Setup did not finish. Try again.");
      return;
    }
  }

  async function signOut() {
    await fetch("/api/auth/sign-out", { method: "POST" });
    location.replace("/");
  }

  load();
})();
</script>
</body>
</html>`;
}
