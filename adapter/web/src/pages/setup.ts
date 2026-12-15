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
  .ws-name { font-weight:600; overflow-wrap:anywhere; }
  .actions { display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end; }
  @media(max-width:440px) { .ws { flex-direction:column; align-items:stretch; } .actions { justify-content:flex-start; } }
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
    <div id="root" aria-live="polite"><p>Checking your Zo Clouds…</p></div>
  </main>
<script>
(() => {
  const STEPS = [
    ["prepare", "Getting the Cloud ready"],
    ["upload", "Sending the server to Zo"],
    ["build", "Building the server"],
    ["start", "Starting the server"],
    ["connect", "Connecting"],
    ["move", "Finishing up"],
  ];
  const root = document.getElementById("root");
  const esc = (s) => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/'/g,"&#39;").replace(/"/g,"&quot;");
  const openCloud = (id) => location.replace("/?cloud=" + encodeURIComponent(id));

  async function load(refresh = false) {
    root.innerHTML = "<p>Checking your Zo Clouds…</p>";
    try {
      await discover(refresh);
    } catch {
      root.innerHTML = "<p>Couldn’t check your Clouds. Check your connection and try again.</p><button id='retry'>Check again</button>";
      document.getElementById("retry").onclick = () => load(true);
    }
  }

  async function discover(refresh) {
    const res = await fetch("/api/session" + (refresh ? "?refresh=1" : ""), { cache: "no-store" });
    if (!res.ok) throw new Error("Session unavailable");
    const data = await res.json();
    if (!data.signedIn) { location.replace("/"); return; }
    const ready = (data.workspaces || []).filter((w) => w.ready);
    if (ready.length > 0 && !new URLSearchParams(location.search).has("manage")) {
      openCloud(ready[0].id);
      return;
    }
    // Signed-in apps skip the owner lookup for connected workspaces. Only the
    // management page needs to ask which of those servers can be upgraded.
    // A slow health check on one Cloud should not hold up Open on another.
    const workspaces = data.workspaces || [];
    for (const w of ready) w.checking = true;
    renderList(workspaces);
    const list = root.firstElementChild;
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
      w.checking = false;
    }));
    if (ready.length && root.firstElementChild === list) renderList(workspaces);
  }

  function statusFor(w, resume) {
    if (resume) return "Setup unfinished";
    if (w.checking) return "Ready · Checking for updates…";
    if (w.checkFailed) return "Couldn’t check for updates";
    if (w.update) return "Update available";
    if (w.needsOwner) return "Owner update needed";
    if (w.ready) return "Ready";
    if (w.owner) return w.installed ? "Needs update" : "Ready to set up";
    return w.installed ? "Ask an owner to update the adapter" : "Ask an owner to set up this Cloud";
  }

  function renderList(workspaces) {
    if (!workspaces.length) {
      root.innerHTML = "<p>This sign-in doesn’t include a Zo Cloud. Sign in with a different Zo account or ask the owner for an invitation.</p><div class='foot'><button id='signout' class='ghost'>Sign out</button></div>";
      document.getElementById("signout")?.addEventListener("click", signOut);
      return;
    }
    const items = workspaces.map((w) => {
      let resume = false;
      const canInstall = w.ready ? w.update : w.owner;
      try { resume = canInstall && !!localStorage.getItem("zo-feed:setup:" + w.id); } catch {}
      const install = canInstall
        ? "<button data-setup='" + esc(w.id) + "'>" + (resume ? "Resume" : w.ready || w.installed ? "Update" : "Set up") + "</button>"
        : "";
      const open = w.ready ? "<button data-open='" + esc(w.id) + "'>Open</button>" : "";
      const status = statusFor(w, resume);
      return "<div class='ws'><div><div class='ws-name'>" + esc(w.name) + "</div><div class='ws-sub'>" + status + "</div>" + (w.details ? "<div class='ws-sub'>" + esc(w.details) + "</div>" : "") + "</div><div class='actions'>" + open + install + "</div></div>";
    }).join("");
    const intro = workspaces.some(w => !w.ready)
      ? "A Cloud owner sets up the adapter once. Everyone with access can then use Pronto or another compatible client. Posts and replies stay in Zo."
      : "Your Clouds are connected. Routine updates install for everyone when an owner opens the feed.";
    const upgrade = workspaces.some(w => w.update || (!w.ready && w.installed && w.owner))
      ? "<p>When importing Space roles from Zo groups, pause sharing changes until the update finishes. Existing groups are kept.</p>" : "";
    root.innerHTML = "<p>" + intro + "</p>" + items + upgrade + "<div class='foot'><button id='refresh' class='ghost'>Check again</button><a href='/demo'>Try the demo</a><button id='signout' class='ghost'>Sign out</button></div>";
    root.querySelectorAll("[data-open]").forEach((btn) => {
      btn.addEventListener("click", () => openCloud(btn.getAttribute("data-open")));
    });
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
      root.innerHTML = "<p>Setting up your Zo Cloud…</p><ul class='steps'>" + list + "</ul>" + (err ? "<p class='err'>" + esc(err) + "</p><button id='retry'>Try again</button>" : "");
      document.getElementById("retry")?.addEventListener("click", () => runSetup(workspaceId));
    };
    renderProgress();
    for (;;) {
      let ans;
      try {
        const res = await fetch("/api/setup", {
          method: "POST",
          headers: { "content-type": "application/json", "x-studio-four-content": "1" },
          body: JSON.stringify({ workspaceId, cursor }),
        });
        if (res.status === 401) { location.replace("/"); return; }
        ans = await res.json();
      } catch {
        renderProgress("Lost connection during setup. Try again to resume.");
        return;
      }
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
        openCloud(workspaceId);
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
