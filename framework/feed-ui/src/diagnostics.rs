//! Local zero-PII client diagnostics: cold-start timings, feed read latency & `Server-Timing`,
//! Cloud switch latency, active decoded photo memory / eviction counts, and bounded deduplicated
//! error lines. Never records post bodies, actor emails, handles, or auth tokens.

use std::collections::VecDeque;

use rune::{El, col, icon, row, text};

use crate::{State, Theme, glyphs};

const MAX_ERRORS: usize = 10;

#[derive(Clone, Debug, Default)]
pub struct Diagnostics {
    pub started_at_ms: i64,
    pub first_snapshot_ms: Option<i64>,
    pub first_live_ms: Option<i64>,
    pub feed_read_started_ms: Option<i64>,
    pub last_feed_read_ms: Option<i64>,
    pub last_server_timing: Option<String>,
    pub cloud_switch_started_ms: Option<i64>,
    pub last_cloud_switch_ms: Option<i64>,
    pub recent_errors: VecDeque<(String, u32)>,
}

impl Diagnostics {
    pub fn new(now_ms: i64) -> Self {
        Self {
            started_at_ms: now_ms,
            ..Default::default()
        }
    }

    pub fn note_snapshot_painted(&mut self, now_ms: i64) {
        if self.first_snapshot_ms.is_none() && self.started_at_ms > 0 {
            self.first_snapshot_ms = Some((now_ms - self.started_at_ms).max(0));
        }
    }

    pub fn note_feed_read_start(&mut self, now_ms: i64) {
        self.feed_read_started_ms = Some(now_ms);
    }

    pub fn note_cloud_switch_start(&mut self, now_ms: i64) {
        self.cloud_switch_started_ms = Some(now_ms);
    }

    pub fn note_feed_read_done(&mut self, now_ms: i64, server_timing: Option<&str>) {
        if self.first_live_ms.is_none() && self.started_at_ms > 0 {
            self.first_live_ms = Some((now_ms - self.started_at_ms).max(0));
        }
        if let Some(started) = self.feed_read_started_ms.take() {
            self.last_feed_read_ms = Some((now_ms - started).max(0));
        }
        if let Some(started) = self.cloud_switch_started_ms.take() {
            self.last_cloud_switch_ms = Some((now_ms - started).max(0));
        }
        if let Some(st) = server_timing.map(str::trim).filter(|v| !v.is_empty()) {
            self.last_server_timing = Some(st.chars().take(120).collect());
        }
    }

    /// Records a short sanitized error line, deduplicating consecutive identical messages.
    pub fn note_error(&mut self, raw: &str) {
        let line: String = raw
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .chars()
            .take(120)
            .collect();
        if line.is_empty() {
            return;
        }
        if let Some((last, count)) = self.recent_errors.back_mut()
            && last == &line
        {
            *count = count.saturating_add(1);
            return;
        }
        if self.recent_errors.len() >= MAX_ERRORS {
            self.recent_errors.pop_front();
        }
        self.recent_errors.push_back((line, 1));
    }
}

fn platform_label() -> &'static str {
    if cfg!(target_arch = "wasm32") {
        "web"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        std::env::consts::OS
    }
}

fn fmt_ms(ms: Option<i64>) -> String {
    match ms {
        Some(v) => format!("{v} ms"),
        None => "—".into(),
    }
}

/// Formats a zero-PII diagnostic snapshot suitable for copying into a bug report.
pub fn format_report(s: &State) -> String {
    let d = &s.diagnostics;
    let decoded_px = crate::photos::decoded_pixels(s);
    let decoded_mp = (decoded_px as f64) / (1024.0 * 1024.0);
    let budget_mp = (crate::photos::ACTIVE_PHOTO_PIXELS as f64) / (1024.0 * 1024.0);
    let protocol = s
        .feed
        .as_ref()
        .map(|f| {
            format!(
                "v{} ({} features)",
                f.protocol.version,
                f.protocol.features.len()
            )
        })
        .unwrap_or_else(|| "none".into());
    let mut lines = vec![
        format!(
            "Client: {} {} ({})",
            s.layout.name,
            env!("CARGO_PKG_VERSION"),
            platform_label()
        ),
        format!("Protocol: {protocol}"),
        format!(
            "Cold start: snapshot {}, live {}",
            fmt_ms(d.first_snapshot_ms),
            fmt_ms(d.first_live_ms)
        ),
        format!(
            "Last feed read: {} (Server-Timing: {})",
            fmt_ms(d.last_feed_read_ms),
            d.last_server_timing.as_deref().unwrap_or("—")
        ),
        format!("Last Cloud switch: {}", fmt_ms(d.last_cloud_switch_ms)),
        format!(
            "Photo cache: {:.1} / {:.0} MP ({} images, {} evicted)",
            decoded_mp,
            budget_mp,
            s.photos.len(),
            s.photo_lru.evictions
        ),
    ];
    if !d.recent_errors.is_empty() {
        lines.push("Recent errors:".into());
        for (msg, count) in &d.recent_errors {
            if *count > 1 {
                lines.push(format!("  - {msg} (x{count})"));
            } else {
                lines.push(format!("  - {msg}"));
            }
        }
    }
    lines.join("\n")
}

/// Compact Diagnostics card rendered in the Settings screen.
pub(crate) fn settings_section(s: &State, t: &Theme, g: f32) -> El {
    let d = &s.diagnostics;
    let decoded_mp = (crate::photos::decoded_pixels(s) as f64) / (1024.0 * 1024.0);
    let summary = format!(
        "Live {} · Read {} · Photos {:.1} MP ({} evicted)",
        fmt_ms(d.first_live_ms),
        fmt_ms(d.last_feed_read_ms),
        decoded_mp,
        s.photo_lru.evictions,
    );
    let timing_line = d
        .last_server_timing
        .as_deref()
        .map(|st| format!("Server-Timing: {st}"));

    let mut card = col()
        .w_full()
        .px(14.0)
        .py(12.0)
        .gap(8.0)
        .radius(14.0)
        .continuous_corners()
        .fill(t.raised)
        .border(1.0, t.line)
        .child(
            row()
                .w_full()
                .gap(10.0)
                .center_y()
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(2.0)
                        .child(text("Local diagnostics").font(t.ty.small_strong).color(t.text))
                        .child(
                            text(summary)
                                .font(t.ty.tiny)
                                .color(t.muted)
                                .truncate(),
                        ),
                )
                .child(
                    row()
                        .key("settings/copy-diagnostics")
                        .h(32.0)
                        .px(11.0)
                        .gap(6.0)
                        .radius(16.0)
                        .center_y()
                        .fill(t.surface)
                        .hover_fill(t.hover)
                        .border(1.0, t.line)
                        .role("button")
                        .label("Copy diagnostics")
                        .focusable(true)
                        .on_press_tx(|s: &mut State, tx| {
                            let report = format_report(s);
                            tx.copy(report);
                            s.show_notice("Copied diagnostics");
                        })
                        .child(icon(&glyphs::COPY, 14.0).color(t.text))
                        .child(text("Copy").font(t.ty.tiny).color(t.text)),
                ),
        );

    if let Some(st) = timing_line {
        card = card.child(text(st).font(t.ty.tiny).color(t.muted).truncate());
    }
    if !d.recent_errors.is_empty() {
        let count: u32 = d.recent_errors.iter().map(|(_, n)| *n).sum();
        card = card.child(
            text(format!("{count} recent error(s) — zero message content included"))
                .font(t.ty.tiny)
                .color(t.muted),
        );
    }

    col().w_full().px(g).py(16.0).child(card)
}
