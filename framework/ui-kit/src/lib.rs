//! Shared Rune building blocks. No dependency on a specific application state.
#![forbid(unsafe_code)]
#[rustfmt::skip]
pub mod glyphs;
pub mod theme;
use rune::{El, Icon, col, icon, row, text};
pub use theme::Theme;
use zo_model::Reference;

pub fn zo_resource_meta(resource_type: Option<&str>) -> (&'static str, &'static Icon) {
    match resource_type.unwrap_or("file") {
        "website" => ("Website", &glyphs::GLOBE),
        "database" => ("Database", &glyphs::SPREADSHEET),
        "machine" => ("Machine", &glyphs::MACHINE),
        "function" => ("Function", &glyphs::CODE),
        "workflow" => ("Workflow", &glyphs::TOOLS),
        "folder" => ("Folder", &glyphs::FOLDER),
        "task" => ("Task", &glyphs::DONE),
        "schedule" => ("Schedule", &glyphs::CALENDAR),
        "connection" => ("Connection", &glyphs::LINK),
        "machine_image" => ("Machine image", &glyphs::ARCHIVE),
        "event" => ("Event", &glyphs::BELL),
        "event_subscription" => ("Event subscription", &glyphs::BELL),
        _ => ("File", &glyphs::FILE),
    }
}

fn host_of(href: Option<&str>) -> Option<String> {
    let url = href?;
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let host = rest.split('/').next()?;
    Some(host.strip_prefix("www.").unwrap_or(host).to_owned())
}

pub fn resource_card<S: 'static>(res: &Reference, t: &Theme, notice: fn(&mut S, String)) -> El {
    let href = res.href.clone();
    let label = res.label.clone();
    resource_card_with_action(res, t, move |s: &mut S, tx| {
        if let Some(url) = &href
            && url.starts_with("https://")
        {
            tx.open_url(url).ok();
        } else {
            notice(s, format!("{label} opens in Zo."));
        }
    })
}

/// Use the standard resource presentation with a client-specific open action.
pub fn resource_card_with_action<S: 'static>(
    res: &Reference,
    t: &Theme,
    open: impl Fn(&mut S, &mut rune::Tx) + 'static,
) -> El {
    let (kind_label, glyph) = zo_resource_meta(res.resource_type.as_deref());
    let mut header = row()
        .gap(6.0)
        .center_y()
        .child(icon(glyph, 12.0).color(t.muted))
        .child(text(kind_label).font(t.ty.tiny).color(t.muted));
    if let Some(st) = &res.status {
        let tone = match st.tone.as_deref() {
            Some("positive") | Some("success") => t.success,
            Some("warning") => t.warning,
            Some("negative") | Some("danger") | Some("error") => t.danger,
            _ => t.muted,
        };
        header = header.child(
            row()
                .px(6.0)
                .py(1.0)
                .radius(99.0)
                .fill(Theme::mix(tone, 0.14, t.canvas))
                .child(text(st.label.clone()).font(t.ty.tiny).color(tone)),
        );
    }
    let mut info = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(3.0)
        .child(header)
        .child(
            text(res.label.clone())
                .font(t.ty.small_strong)
                .color(t.text)
                .truncate(),
        );
    if let Some(desc) = &res.description
        && !desc.is_empty()
    {
        info = info.child(
            text(desc.clone())
                .font(t.ty.small)
                .color(t.muted)
                .max_lines(2),
        );
    }
    if !res.items.is_empty() {
        for item in res.items.iter().take(4) {
            info = info.child(
                text(format!("· {item}"))
                    .font(t.ty.tiny)
                    .color(t.muted)
                    .truncate(),
            );
        }
    }
    let host = host_of(res.href.as_deref());
    let mut foot_parts = Vec::new();
    if let Some(d) = &res.detail
        && !d.is_empty()
    {
        foot_parts.push(d.clone());
    }
    if let Some(h) = host {
        foot_parts.push(h);
    } else if foot_parts.is_empty() {
        foot_parts.push("In Zo".into());
    }
    info = info.child(
        text(foot_parts.join(" · "))
            .font(t.ty.tiny)
            .color(t.link)
            .truncate(),
    );

    row()
        .key(format!("res/{}", res.id))
        .w_full()
        .padding(12.0)
        .gap(12.0)
        .center_y()
        .radius(14.0)
        .fill(t.canvas)
        .border(1.0, t.line)
        .hover_fill(t.hover)
        .role("button")
        .label(format!("{kind_label}: {}", res.label))
        .focusable(true)
        .on_press_tx(open)
        .child(
            row()
                .size(44.0, 44.0)
                .radius(10.0)
                .center()
                .fill(t.raised)
                .child(icon(glyph, 22.0).color(t.muted)),
        )
        .child(info)
}
