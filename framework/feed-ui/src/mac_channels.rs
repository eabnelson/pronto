//! Native macOS channel host integration inside Zo Feed.app:
//! - Live permission probes for Full Disk Access (`chat.db`) and Automation (`Messages.app`)
//! - One-click helpers to open System Settings panes and reveal `Zo Feed.app` in Finder for drag-and-drop
//! - Embedded child process manager for the bundled `Contents/Helpers/pronto-channel` binary
//!   (iMessage + WhatsApp Baileys QR), so macOS attributes all permissions directly to `Zo Feed.app`

use std::collections::{BTreeMap, BTreeSet};

use crate::State;

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub enum AutomationStatus {
    #[default]
    Unknown,
    Checking,
    Granted,
    NeedsApproval(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub enum LocalRelayStatus {
    #[default]
    Stopped,
    Starting,
    QrReady(String),
    Connected {
        account: Option<String>,
    },
    Error(String),
}

#[derive(Clone, Debug, Default)]
pub struct MacChannelHost {
    pub supported: bool,
    pub helper_ready: bool,
    pub app_bundle_path: Option<String>,
    pub local_host_name: Option<String>,
    pub full_disk_access: bool,
    pub messages_automation: AutomationStatus,
    pub saved_channel_ids: BTreeSet<String>,
    pub relays: BTreeMap<String, LocalRelayStatus>,
    pub expanded_local_setup: BTreeSet<String>,
    pub auto_started: bool,
    pub show_cli_fallback: bool,
    pub permissions_poller_active: bool,
}

impl MacChannelHost {
    pub fn init() -> Self {
        #[cfg(target_os = "macos")]
        {
            let mut host = Self {
                supported: true,
                helper_ready: platform::find_helper().is_some(),
                app_bundle_path: platform::app_bundle_path(),
                local_host_name: platform::computer_name(),
                ..Default::default()
            };
            host.refresh_sync();
            host
        }
        #[cfg(not(target_os = "macos"))]
        {
            Self::default()
        }
    }

    /// Fast (<1ms) synchronous refresh of Full Disk Access & locally saved channel configs.
    pub fn refresh_sync(&mut self) {
        #[cfg(target_os = "macos")]
        {
            self.full_disk_access = platform::check_full_disk_access();
            self.saved_channel_ids = platform::list_saved_channel_ids();
            self.helper_ready = platform::find_helper().is_some();
        }
    }

    pub fn is_running_locally(&self, channel_id: &str) -> bool {
        matches!(
            self.relays.get(channel_id),
            Some(
                LocalRelayStatus::Starting
                    | LocalRelayStatus::QrReady(_)
                    | LocalRelayStatus::Connected { .. }
            )
        )
    }

    pub fn local_qr(&self, channel_id: &str) -> Option<&str> {
        match self.relays.get(channel_id) {
            Some(LocalRelayStatus::QrReady(qr)) if !qr.is_empty() => Some(qr.as_str()),
            _ => None,
        }
    }
}

pub fn open_full_disk_access() {
    #[cfg(target_os = "macos")]
    platform::open_url("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
}

pub fn open_automation_settings() {
    #[cfg(target_os = "macos")]
    platform::open_url(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
    );
}

pub fn reveal_app_in_finder(s: &State) {
    #[cfg(target_os = "macos")]
    {
        if let Some(path) = &s.mac_channels.app_bundle_path {
            platform::reveal_path(path);
        } else if let Ok(exe) = std::env::current_exe() {
            platform::reveal_path(&exe.to_string_lossy());
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

pub fn request_messages_automation(s: &mut State) {
    #[cfg(target_os = "macos")]
    {
        if s.mac_channels.messages_automation == AutomationStatus::Checking {
            return;
        }
        let Some(handle) = s.net.as_ref().map(|n| n.handle.clone()) else {
            return;
        };
        s.mac_channels.messages_automation = AutomationStatus::Checking;
        platform::probe_messages_automation(handle);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

pub fn start_permissions_poller(s: &mut State) {
    #[cfg(target_os = "macos")]
    {
        if s.mac_channels.permissions_poller_active {
            return;
        }
        let Some(handle) = s.net.as_ref().map(|n| n.handle.clone()) else {
            return;
        };
        s.mac_channels.permissions_poller_active = true;
        platform::spawn_permissions_poller(handle);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

/// Starts (or restarts) a bundled channel relay right inside `Zo Feed.app`.
pub fn start_local_relay(
    s: &mut State,
    channel_id: &str,
    endpoint: Option<&str>,
    token: Option<&str>,
    kind: &str,
) {
    #[cfg(target_os = "macos")]
    {
        let Some(handle) = s.net.as_ref().map(|n| n.handle.clone()) else {
            return;
        };
        s.mac_channels.refresh_sync();
        if kind == "imessage" && !s.mac_channels.full_disk_access {
            s.mac_channels.relays.insert(
                channel_id.to_owned(),
                LocalRelayStatus::Error(
                    "Grant this app Full Disk Access first, then click Start iMessage.".into(),
                ),
            );
            return;
        }
        s.mac_channels
            .relays
            .insert(channel_id.to_owned(), LocalRelayStatus::Starting);
        platform::spawn_relay(
            handle,
            channel_id.to_owned(),
            endpoint.map(str::to_owned),
            token.map(str::to_owned),
            kind.to_owned(),
        );
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (s, channel_id, endpoint, token, kind);
    }
}

pub fn stop_local_relay(s: &mut State, channel_id: &str) {
    #[cfg(target_os = "macos")]
    {
        platform::stop_relay(channel_id);
        s.mac_channels
            .relays
            .insert(channel_id.to_owned(), LocalRelayStatus::Stopped);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (s, channel_id);
    }
}

/// Starts any saved local channels (`~/.config/pronto-channels/*.json`) immediately when
/// `ZO_FEED_AUTO_START_RELAYS=1` is set (useful on headless/always-on Macs where the app hosts
/// local iMessage/WhatsApp relays under its macOS TCC identity without an interactive GUI login).
pub fn maybe_auto_start_relays_from_env(s: &mut State) {
    #[cfg(target_os = "macos")]
    {
        if std::env::var_os("ZO_FEED_AUTO_START_RELAYS").is_none() {
            return;
        }
        if !s.mac_channels.supported || !s.mac_channels.helper_ready || s.mac_channels.auto_started
        {
            return;
        }
        s.mac_channels.refresh_sync();
        if s.mac_channels.saved_channel_ids.is_empty() {
            return;
        }
        s.mac_channels.auto_started = true;
        let ids: Vec<String> = s.mac_channels.saved_channel_ids.iter().cloned().collect();
        for id in ids {
            start_local_relay(s, &id, None, None, "imessage");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

/// Auto-starts any saved local channels (`~/.config/pronto-channels/*.json`) that belong to this
/// workspace and aren't paused.
pub fn maybe_auto_start_saved_relays(s: &mut State) {
    #[cfg(target_os = "macos")]
    {
        if !s.mac_channels.supported || !s.mac_channels.helper_ready || s.mac_channels.auto_started
        {
            return;
        }
        let Some(feed) = &s.feed else { return };
        if !feed.is_owner {
            return;
        }
        s.mac_channels.refresh_sync();
        s.mac_channels.auto_started = true;
        let to_start: Vec<(String, String)> = feed
            .channels
            .iter()
            .filter(|ch| {
                !ch.paused
                    && !ch.connected_now
                    && s.mac_channels.saved_channel_ids.contains(&ch.id)
                    && (ch.kind != "imessage" || s.mac_channels.full_disk_access)
            })
            .map(|ch| (ch.id.clone(), ch.kind.clone()))
            .collect();
        for (id, kind) in to_start {
            start_local_relay(s, &id, None, None, &kind);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn stop_all_relays() {
    #[cfg(target_os = "macos")]
    platform::stop_all_relays();
}

pub fn relaunch_app(s: &State) {
    #[cfg(target_os = "macos")]
    {
        if let Some(bundle) = &s.mac_channels.app_bundle_path {
            platform::stop_all_relays();
            let _ = std::process::Command::new("sh")
                .args([
                    "-c",
                    &format!("sleep 0.4 && open -n \"{}\"", bundle.replace('"', "\\\"")),
                ])
                .spawn();
            std::process::exit(0);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

#[cfg(target_os = "macos")]
mod platform {
    use std::collections::{BTreeSet, HashMap};
    use std::fs::File;
    use std::io::{BufRead, BufReader};
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, Stdio};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use rune::AppHandle;

    use super::{AutomationStatus, LocalRelayStatus};
    use crate::modals::Modal;
    use crate::{Route, State, link};

    pub enum HelperSpec {
        Compiled(PathBuf),
        BunCli { bun: PathBuf, cli: PathBuf },
    }

    static CHILDREN: OnceLock<Mutex<HashMap<String, Child>>> = OnceLock::new();

    fn children() -> &'static Mutex<HashMap<String, Child>> {
        CHILDREN.get_or_init(|| Mutex::new(HashMap::new()))
    }

    pub fn home_dir() -> Option<PathBuf> {
        std::env::var_os("HOME").map(PathBuf::from)
    }

    pub fn computer_name() -> Option<String> {
        let out = Command::new("scutil")
            .args(["--get", "ComputerName"])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let name = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        (!name.is_empty()).then_some(name)
    }

    pub fn app_bundle_path() -> Option<String> {
        let exe = std::env::current_exe().ok()?;
        let mut cur: Option<&Path> = Some(exe.as_path());
        while let Some(p) = cur {
            if p.extension().is_some_and(|e| e == "app") {
                return Some(p.to_string_lossy().into_owned());
            }
            cur = p.parent();
        }
        None
    }

    pub fn check_full_disk_access() -> bool {
        let Some(home) = home_dir() else {
            return false;
        };
        let chat_db = home.join("Library").join("Messages").join("chat.db");
        File::open(chat_db).is_ok()
    }

    pub fn list_saved_channel_ids() -> BTreeSet<String> {
        let mut ids = BTreeSet::new();
        let Some(home) = home_dir() else { return ids };
        let dir = home.join(".config").join("pronto-channels");
        let Ok(entries) = std::fs::read_dir(dir) else {
            return ids;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().is_some_and(|e| e == "json")
                && let Some(stem) = path.file_stem().and_then(|s| s.to_str())
            {
                ids.insert(stem.to_owned());
            }
        }
        ids
    }

    pub fn find_helper() -> Option<HelperSpec> {
        // 1. Inside `Zo Feed.app/Contents/Helpers/pronto-channel` (production / bundled app).
        if let Ok(exe) = std::env::current_exe()
            && let Some(contents) = exe.parent().and_then(Path::parent)
        {
            let bundled = contents.join("Helpers").join("pronto-channel");
            if bundled.is_file() {
                return Some(HelperSpec::Compiled(bundled));
            }
        }
        // 2. Dev workspace fallback (`target/mac-helper/pronto-channel` or `bun adapter/channels/src/cli.ts`).
        if let Ok(cwd) = std::env::current_dir() {
            let cached = cwd.join("target").join("mac-helper").join("pronto-channel");
            if cached.is_file() {
                return Some(HelperSpec::Compiled(cached));
            }
            let cli = cwd
                .join("adapter")
                .join("channels")
                .join("src")
                .join("cli.ts");
            if cli.is_file() {
                let bun = home_dir()
                    .map(|h| h.join(".bun").join("bin").join("bun"))
                    .filter(|p| p.is_file())
                    .unwrap_or_else(|| PathBuf::from("bun"));
                return Some(HelperSpec::BunCli { bun, cli });
            }
        }
        None
    }

    pub fn open_url(url: &str) {
        let _ = Command::new("open").arg(url).spawn();
    }

    pub fn reveal_path(path: &str) {
        let _ = Command::new("open").args(["-R", path]).spawn();
    }

    pub fn probe_messages_automation(handle: AppHandle<State>) {
        std::thread::spawn(move || {
            let mut cmd = Command::new("osascript");
            cmd.args(["-e", r#"tell application "Messages" to get count of chats"#])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let result = match cmd.spawn() {
                Ok(mut child) => {
                    let deadline = Instant::now() + Duration::from_secs(20);
                    loop {
                        match child.try_wait() {
                            Ok(Some(status)) => {
                                let mut err_text = String::new();
                                if let Some(mut stderr) = child.stderr.take() {
                                    let _ =
                                        std::io::Read::read_to_string(&mut stderr, &mut err_text);
                                }
                                if status.success() {
                                    break AutomationStatus::Granted;
                                }
                                let detail = err_text.trim().to_owned();
                                break AutomationStatus::NeedsApproval(if detail.is_empty() {
                                    "Click Allow in System Settings -> Automation -> this app -> Messages.".into()
                                } else {
                                    detail
                                });
                            }
                            Ok(None) => {
                                if Instant::now() >= deadline {
                                    let _ = child.kill();
                                    let _ = child.wait();
                                    break AutomationStatus::NeedsApproval(
                                        "Allow this app to control Messages in System Settings -> Privacy & Security -> Automation.".into(),
                                    );
                                }
                                std::thread::sleep(Duration::from_millis(120));
                            }
                            Err(e) => {
                                break AutomationStatus::NeedsApproval(e.to_string());
                            }
                        }
                    }
                }
                Err(e) => AutomationStatus::NeedsApproval(e.to_string()),
            };
            handle.update(move |s, _| {
                s.mac_channels.messages_automation = result;
            });
        });
    }

    pub fn spawn_permissions_poller(handle: AppHandle<State>) {
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(2));
                let fda = check_full_disk_access();
                let saved = list_saved_channel_ids();
                let keep_going = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                let keep_clone = keep_going.clone();
                handle.update(move |s, _| {
                    let prev_fda = s.mac_channels.full_disk_access;
                    s.mac_channels.full_disk_access = fda;
                    s.mac_channels.saved_channel_ids = saved;
                    let on_channel_screen = matches!(s.route, Route::Channel(_))
                        || matches!(s.modal, Some(Modal::SetupChannel(_)));
                    if on_channel_screen {
                        keep_clone.store(true, std::sync::atomic::Ordering::Relaxed);
                    } else {
                        s.mac_channels.permissions_poller_active = false;
                    }
                    // If Full Disk Access just flipped from false -> true while on a channel setup,
                    // trigger a crisp notice so the user sees it immediately.
                    if !prev_fda && fda {
                        s.show_notice("Full Disk Access granted!");
                    }
                });
                std::thread::sleep(Duration::from_millis(150));
                if !keep_going.load(std::sync::atomic::Ordering::Relaxed) {
                    break;
                }
            }
        });
    }

    pub fn stop_relay(channel_id: &str) {
        if let Ok(mut guard) = children().lock()
            && let Some(mut child) = guard.remove(channel_id)
        {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    pub fn stop_all_relays() {
        if let Ok(mut guard) = children().lock() {
            for (_, mut child) in guard.drain() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    pub fn spawn_relay(
        handle: AppHandle<State>,
        channel_id: String,
        endpoint: Option<String>,
        token: Option<String>,
        _kind: String,
    ) {
        stop_relay(&channel_id);
        let Some(helper) = find_helper() else {
            handle.update(move |s, _| {
                s.mac_channels.relays.insert(
                    channel_id,
                    LocalRelayStatus::Error(
                        "Bundled pronto-channel helper not found. Rebuild the app with the channel helper.".into(),
                    ),
                );
            });
            return;
        };

        let mut cmd = match helper {
            HelperSpec::Compiled(bin) => Command::new(bin),
            HelperSpec::BunCli { bun, cli } => {
                let mut c = Command::new(bun);
                c.arg(cli);
                c
            }
        };
        cmd.arg("start");
        if let (Some(ep), Some(tok)) = (endpoint.as_deref(), token.as_deref()) {
            cmd.args(["--endpoint", ep, "--token", tok]);
        } else {
            cmd.arg(&channel_id);
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(e) => {
                let msg = format!("Could not start local relay: {e}");
                handle.update(move |s, _| {
                    s.mac_channels
                        .relays
                        .insert(channel_id, LocalRelayStatus::Error(msg));
                });
                return;
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        if let Ok(mut guard) = children().lock() {
            guard.insert(channel_id.clone(), child);
        }

        // Read stderr in background to capture startup/runtime failures cleanly.
        if let Some(stderr) = stderr {
            let err_handle = handle.clone();
            let err_cid = channel_id.clone();
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim().to_owned();
                    if trimmed.is_empty() {
                        continue;
                    }
                    eprintln!("[relay:{err_cid}] {trimmed}");
                    if trimmed.contains("Full Disk Access")
                        || trimmed.contains("authorization denied")
                    {
                        let cid = err_cid.clone();
                        err_handle.update(move |s, _| {
                            s.mac_channels.full_disk_access = false;
                            s.mac_channels
                                .relays
                                .insert(cid, LocalRelayStatus::Error(trimmed));
                        });
                    }
                }
            });
        }

        // Stream stdout `PRONTO_CHANNEL_STATUS { ... }` lines straight into UI state!
        if let Some(stdout) = stdout {
            let out_handle = handle.clone();
            let out_cid = channel_id.clone();
            std::thread::spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    let Some(json_str) = line.strip_prefix("PRONTO_CHANNEL_STATUS ") else {
                        let trimmed = line.trim();
                        if !trimmed.is_empty() {
                            println!("[relay:{out_cid}] {trimmed}");
                        }
                        continue;
                    };
                    let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) else {
                        continue;
                    };
                    let state = val.get("state").and_then(|v| v.as_str()).unwrap_or("");
                    let cid = out_cid.clone();
                    match state {
                        "qr" => {
                            if let Some(qr) = val.get("qr").and_then(|v| v.as_str()) {
                                let qr = qr.to_owned();
                                out_handle.update(move |s, _| {
                                    s.mac_channels.saved_channel_ids.insert(cid.clone());
                                    s.mac_channels
                                        .relays
                                        .insert(cid, LocalRelayStatus::QrReady(qr));
                                });
                            }
                        }
                        "connected" => {
                            let account = val
                                .get("account")
                                .and_then(|v| v.as_str())
                                .map(str::to_owned);
                            out_handle.update(move |s, _| {
                                s.mac_channels.saved_channel_ids.insert(cid.clone());
                                s.mac_channels
                                    .relays
                                    .insert(cid, LocalRelayStatus::Connected { account });
                                link::reset_digest(s);
                                link::read_feed(s);
                            });
                        }
                        "automation_ok" => {
                            out_handle.update(move |s, _| {
                                s.mac_channels.messages_automation = AutomationStatus::Granted;
                            });
                        }
                        "needs_automation" => {
                            let detail = val
                                .get("detail")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Approve Messages Automation in System Settings.")
                                .to_owned();
                            out_handle.update(move |s, _| {
                                s.mac_channels.messages_automation =
                                    AutomationStatus::NeedsApproval(detail);
                            });
                        }
                        "logged_out" => {
                            out_handle.update(move |s, _| {
                                s.mac_channels.relays.insert(
                                    cid,
                                    LocalRelayStatus::Error(
                                        "WhatsApp was unlinked on your phone. Click Connect again to scan a new QR.".into(),
                                    ),
                                );
                            });
                        }
                        _ => {}
                    }
                }
            });
        }
    }
}
