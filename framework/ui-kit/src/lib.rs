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

/// Zo task labels begin with a number, optionally followed by a title.
pub fn task_number(res: &Reference) -> Option<&str> {
    if res.resource_type.as_deref() != Some("task") {
        return None;
    }
    let number = res.label.split(char::is_whitespace).next()?;
    let digits = number.strip_prefix('#')?;
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then_some(number)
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
    resource_preview(res, t, None, open)
}

/// A native resource preview. The host supplies any authorized thumbnail.
pub fn resource_preview<S: 'static>(
    res: &Reference,
    t: &Theme,
    thumbnail: Option<El>,
    open: impl Fn(&mut S, &mut rune::Tx) + 'static,
) -> El {
    let (kind_label, glyph) = zo_resource_meta(res.resource_type.as_deref());
    let (kind, title) = match task_number(res) {
        Some(number) if res.label.len() > number.len() => (
            format!("Task {number}"),
            res.label[number.len()..].trim_start_matches([' ', '·']),
        ),
        _ => (kind_label.to_owned(), res.label.as_str()),
    };
    let mut meta = row()
        .center_y()
        .flex_wrap()
        .gaps(2.0, 7.0)
        .min_w(0.0)
        .child(text(kind).font(t.ty.tiny).color(t.muted));
    let mut tint = t.link;
    if let Some(st) = &res.status {
        tint = match st.tone.as_deref() {
            Some("good" | "positive" | "success") => t.success,
            Some("busy") => t.link,
            Some("warn" | "warning") => t.warning,
            Some("negative") | Some("danger") | Some("error") => t.danger,
            _ => t.muted,
        };
        meta = meta.child(
            row()
                .center_y()
                .gap(4.0)
                .px(6.0)
                .radius(8.0)
                .shrink()
                .min_w(0.)
                .fill(Theme::mix(tint, 0.10, t.canvas))
                .child(row().size(5.0, 5.0).radius(3.0).fill(tint))
                .child(
                    text(st.label.clone())
                        .font(t.ty.tiny)
                        .color(t.text)
                        .shrink()
                        .truncate(),
                ),
        );
    }
    let detail = res.detail.as_deref().filter(|s| !s.is_empty());
    let host = (res.resource_type.as_deref() == Some("website"))
        .then(|| host_of(res.href.as_deref()))
        .flatten();
    if let Some(detail) = detail.or(host.as_deref()) {
        let detail = if res.status.is_some() {
            detail.to_owned()
        } else {
            format!("·  {detail}")
        };
        meta = meta.child(
            text(detail)
                .font(t.ty.tiny)
                .color(t.muted)
                .shrink()
                .max_lines(2),
        );
    }
    let mut info = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(3.0)
        .child(
            text(title.to_owned())
                .font(t.ty.section)
                .color(t.text)
                .max_lines(2),
        )
        .child(meta);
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
    if let Some(host) = host.filter(|_| detail.is_some()) {
        info = info.child(text(host).font(t.ty.tiny).color(t.muted).truncate());
    }

    let tile = row()
        .size(40.0, 40.0)
        .radius(10.0)
        .clip_rounded(10.0)
        .center();
    let tile = if let Some(image) = thumbnail {
        tile.child(image)
    } else {
        let symbol = match res.mime_type.as_deref() {
            Some("text/html") => &glyphs::CODE,
            Some(mime) if mime.starts_with("image/") => &glyphs::IMAGE,
            _ => glyph,
        };
        tile.fill(Theme::mix(tint, 0.10, t.canvas))
            .child(icon(symbol, 21.0).color(tint))
    };
    let card = row()
        .key(format!("res/{}", res.id))
        .w_full()
        .padding(10.0)
        .gap(10.0)
        .center_y()
        .radius(12.0)
        .fill(t.surface)
        .border(1.0, t.line)
        .hover_fill(t.hover)
        .role("button")
        .label(format!("{kind_label}: {}", res.label))
        .focusable(true)
        .on_press_tx(open)
        .child(tile)
        .child(info);
    if res
        .href
        .as_deref()
        .is_some_and(|url| url.starts_with("https://"))
    {
        card.child(icon(&glyphs::EXTERNAL, 15.0).color(t.muted))
    } else {
        card
    }
}
