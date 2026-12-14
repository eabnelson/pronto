//! macOS Menu Bar status item (`rune::Tray`) showing live unread notifications and
//! local channel status (iMessage / WhatsApp) on this Mac.

use crate::State;

#[cfg(target_os = "macos")]
mod imp {
    use rune::{AppHandle, Tray, TrayEvent, TrayIcon, TrayItem, TraySpec};

    use crate::{Route, State};

    const TRAY_PNG: &[u8] = include_bytes!("../assets/tray-icon-template@2x.png");
    const TRAY_BADGE_PNG: &[u8] = include_bytes!("../assets/tray-icon-badge-template@2x.png");

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct ChannelTrayRow {
        id: String,
        name: String,
        running: bool,
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct TraySnapshot {
        unread: usize,
        channels: Vec<ChannelTrayRow>,
        host_name: Option<String>,
        signed_in: bool,
    }

    pub struct MacTray {
        tray: Tray,
        last: Option<TraySnapshot>,
    }

    fn is_headless_invocation() -> bool {
        cfg!(test)
            || std::env::args().any(|a| {
                matches!(
                    a.as_str(),
                    "--snap" | "--tree" | "--script" | "--trace" | "--strip" | "--video" | "--html"
                )
            })
    }

    fn snapshot_of(s: &State) -> TraySnapshot {
        let unread = s
            .feed
            .as_ref()
            .map(|f| s.unread_notifications(f))
            .unwrap_or(0);
        let channels = if let Some(feed) = &s.feed {
            let mut rows: Vec<ChannelTrayRow> = feed
                .channels
                .iter()
                .filter(|ch| ch.kind == "imessage" || ch.kind == "whatsapp")
                .map(|ch| ChannelTrayRow {
                    id: ch.id.clone(),
                    name: ch.name.clone(),
                    running: s.mac_channels.is_running_locally(&ch.id),
                })
                .collect();
            if rows.is_empty() {
                rows.push(ChannelTrayRow {
                    id: "imessage".to_owned(),
                    name: "iMessage".to_owned(),
                    running: s.mac_channels.is_running_locally("imessage"),
                });
                rows.push(ChannelTrayRow {
                    id: "whatsapp".to_owned(),
                    name: "WhatsApp".to_owned(),
                    running: s.mac_channels.is_running_locally("whatsapp"),
                });
            }
            rows
        } else {
            Vec::new()
        };
        TraySnapshot {
            unread,
            channels,
            host_name: s.mac_channels.local_host_name.clone(),
            signed_in: s.feed.is_some(),
        }
    }

    fn build_icon(has_unread: bool) -> Option<TrayIcon> {
        let bytes = if has_unread { TRAY_BADGE_PNG } else { TRAY_PNG };
        Some(
            TrayIcon::from_png(bytes)
                .ok()?
                .point_size(22.0, 16.0)
                .template(true),
        )
    }

    fn build_title(_snap: &TraySnapshot) -> String {
        String::new()
    }

    fn build_tooltip(snap: &TraySnapshot) -> String {
        let mut parts: Vec<String> = Vec::new();
        if snap.unread > 0 {
            parts.push(if snap.unread == 1 {
                "1 unread notification".to_owned()
            } else {
                format!("{} unread notifications", snap.unread)
            });
        }
        let live: Vec<&str> = snap
            .channels
            .iter()
            .filter(|c| c.running)
            .map(|c| c.name.as_str())
            .collect();
        if !live.is_empty() {
            parts.push(format!("Channels on: {}", live.join(", ")));
        }
        if parts.is_empty() {
            "Pronto".to_owned()
        } else {
            format!("Pronto — {}", parts.join(" · "))
        }
    }

    fn build_menu(snap: &TraySnapshot) -> Vec<TrayItem> {
        let notif_label = if snap.unread > 0 {
            if snap.unread == 1 {
                "Notifications (1 unread)".to_owned()
            } else {
                format!("Notifications ({} unread)", snap.unread)
            }
        } else {
            "Notifications — All caught up".to_owned()
        };
        let host_header = match &snap.host_name {
            Some(name) if !name.is_empty() => format!("Channels on {name}"),
            _ => "Channels on this Mac".to_owned(),
        };

        let mut items = vec![
            TrayItem::action("open", "Open Pronto"),
            TrayItem::action("notifications", notif_label).enabled(snap.signed_in),
        ];
        if !snap.channels.is_empty() {
            items.push(TrayItem::Separator);
            items.push(TrayItem::action("host-header", host_header).enabled(false));
            for ch in &snap.channels {
                let label = if ch.running {
                    format!("●  {} — On", ch.name)
                } else {
                    format!("○  {} — Off", ch.name)
                };
                items.push(
                    TrayItem::action(format!("channel:{}", ch.id), label).enabled(snap.signed_in),
                );
            }
        }
        items.push(TrayItem::Separator);
        items.push(TrayItem::action("settings", "Settings…").enabled(snap.signed_in));
        items.push(TrayItem::action("quit", "Quit Pronto"));
        items
    }

    impl MacTray {
        pub fn install(handle: AppHandle<State>, s: &State) -> Option<Self> {
            if is_headless_invocation() {
                return None;
            }
            let snap = snapshot_of(s);
            let icon = build_icon(snap.unread > 0)?;
            let spec = TraySpec::new("dev.zofeed.mac.tray", build_title(&snap), icon)
                .tooltip(build_tooltip(&snap))
                .menu(build_menu(&snap))
                .menu_on_primary_click(true);

            let tray = Tray::new(spec, move |event| match event {
                TrayEvent::Activate { .. } => {
                    handle.show();
                    handle.focus();
                }
                TrayEvent::Menu(id) => {
                    if let Some(channel_id) = id.strip_prefix("channel:") {
                        let cid = channel_id.to_owned();
                        handle.show();
                        handle.focus();
                        handle.update(move |s, _| {
                            s.close_modal();
                            s.close_popovers();
                            s.go(Route::Channel(cid));
                        });
                        return;
                    }
                    match id.as_str() {
                        "open" => {
                            handle.show();
                            handle.focus();
                        }
                        "notifications" => {
                            handle.show();
                            handle.focus();
                            handle.update(|s, _| {
                                s.close_modal();
                                s.close_popovers();
                                s.go(Route::Activity);
                            });
                        }
                        "settings" => {
                            handle.show();
                            handle.focus();
                            handle.update(|s, _| {
                                s.close_modal();
                                s.close_popovers();
                                s.go(Route::Settings);
                            });
                        }
                        "quit" => {
                            handle.quit();
                        }
                        _ => {}
                    }
                }
                _ => {}
            })
            .ok()?;

            Some(Self {
                tray,
                last: Some(snap),
            })
        }

        pub fn sync(&mut self, s: &State) {
            let snap = snapshot_of(s);
            if self.last.as_ref() == Some(&snap) {
                return;
            }
            let prev_unread = self.last.as_ref().is_some_and(|p| p.unread > 0);
            let next_unread = snap.unread > 0;
            if (self.last.is_none() || prev_unread != next_unread)
                && let Some(icon) = build_icon(next_unread)
            {
                let _ = self.tray.set_icon(icon);
            }
            self.tray.set_title(build_title(&snap));
            self.tray.set_tooltip(build_tooltip(&snap));
            let _ = self.tray.set_menu(build_menu(&snap));
            self.last = Some(snap);
        }
    }
}

#[cfg(target_os = "macos")]
pub use imp::MacTray;

#[cfg(not(target_os = "macos"))]
pub struct MacTray;

/// Ensures the macOS menu bar icon is installed once `s.handle` is ready and syncs live status.
pub fn sync(s: &mut State) {
    #[cfg(target_os = "macos")]
    {
        if s.mac_tray.is_none()
            && !s.mac_tray_attempted
            && let Some(handle) = s.handle.clone()
        {
            s.mac_tray_attempted = true;
            s.mac_tray = MacTray::install(handle, s);
        }
        if let Some(mut tray) = s.mac_tray.take() {
            tray.sync(s);
            s.mac_tray = Some(tray);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}
