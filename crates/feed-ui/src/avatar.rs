//! Avatars as the web draws them (identity-badge.tsx): a picture, or one letter or an emoji
//! or an icon on a chosen colour. People and agents are round; a Space is a rounded square.

use feed_model::{Actor, ActorKind};
use rune::{Color, El, SurfaceFit, TextStyle, el, icon, row, text};

use crate::{State, Theme, glyphs};

/// What an avatar value (`Actor::avatar_url`) asks for.
#[derive(Debug, PartialEq)]
pub enum Badge<'a> {
    /// A picture's address: `https://…` or a `data:image/…` URL.
    Picture(&'a str),
    /// Short text (an emoji, a letter or a few) on a colour.
    Text(String, Option<&'a str>),
    /// One of the web's icons on a colour.
    Icon(&'a str, Option<&'a str>),
    /// Nothing usable: the name's first letter, or a Space's emoji.
    None,
}

pub fn badge(value: Option<&str>) -> Badge<'_> {
    let Some(value) = value.filter(|v| !v.is_empty()) else {
        return Badge::None;
    };
    if value.starts_with("https://")
        || value.starts_with("data:image/")
        || value.starts_with("/api/studio/")
        || value.starts_with("/artifacts/")
        || value.starts_with("/agent-icons/")
        || value.starts_with("/demo-avatars/")
    {
        return Badge::Picture(value);
    }
    if let Some(rest) = value.strip_prefix("text:")
        && let Some((encoded, color)) = rest.rsplit_once(':')
    {
        let text = percent_decode(encoded);
        if !text.trim().is_empty() && text.chars().count() <= 12 {
            return Badge::Text(text, Some(color));
        }
    }
    if let Some(rest) = value.strip_prefix("icon:") {
        let (name, color) = rest
            .split_once(':')
            .map_or((rest, None), |(n, c)| (n, Some(c)));
        if glyphs::by_name(name).is_some() {
            return Badge::Icon(name, color);
        }
    }
    Badge::None
}

fn percent_decode(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The first letter of a name, as the web shows it.
pub fn initial(name: &str) -> String {
    name.trim()
        .chars()
        .next()
        .map_or_else(|| "?".into(), |c| c.to_uppercase().collect())
}

fn is_emoji(s: &str) -> bool {
    let mut chars = s.chars();
    chars
        .next()
        .is_some_and(|c| (c as u32) >= 0x2190 && !c.is_alphanumeric())
}

pub fn avatar(s: &State, actor: &Actor, size: f32, t: &Theme) -> El {
    let radius = match actor.kind {
        ActorKind::Space => (size * 0.25).max(6.0),
        _ => size / 2.0,
    };
    let frame = row()
        .size(size, size)
        .radius(radius)
        .center()
        .clip_rounded(radius)
        .a11y_hidden();
    let badge = badge(actor.avatar_url.as_deref());
    if let Badge::Picture(url) = badge
        && let Some(photo) = s.photos.get(url).filter(|p| p.size().is_some())
    {
        return frame.child(
            el().size(size, size)
                .pixels_fit(photo.pixels(), SurfaceFit::Fill),
        );
    }
    let frame = if let Badge::Picture(url) = &badge
        && !s.photos_asked.contains(*url)
    {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut key = DefaultHasher::new();
        url.hash(&mut key);
        let url = url.to_string();
        frame
            .key(format!("avatar/{}", key.finish()))
            .on_mount(move |s: &mut State, _| crate::photos::request(s, &url))
    } else {
        frame
    };
    let (label, glyph, color) = match badge {
        Badge::Text(label, color) => (Some(label), None, color),
        Badge::Icon(name, color) => (None, glyphs::by_name(name), color),
        Badge::Picture(_) | Badge::None => {
            let emoji = actor
                .emoji
                .clone()
                .filter(|e| actor.is_space() && is_emoji(e));
            (
                Some(emoji.unwrap_or_else(|| initial(&actor.name))),
                None,
                None,
            )
        }
    };
    let (fill, ink, ring) = t.avatar_colors(color);
    let mut frame = frame.fill(fill);
    if let Some(ring) = ring {
        frame = frame.border(1.0, ring);
    }
    if let Some(glyph) = glyph {
        return frame.child(icon(glyph, (size * 0.58).round()).color(ink));
    }
    let label = label.unwrap_or_default();
    let mut shown: String = label.clone();
    if size < 40.0 && label.chars().count() > 2 {
        shown = label.chars().take(2).collect();
    }
    let n = shown.chars().count() as f32;
    let font_size = if is_emoji(&shown) {
        size * 0.55
    } else if n > 2.0 {
        (size * 0.27).min(size * 1.25 / n).max(7.0)
    } else if n > 1.0 {
        size * 0.40
    } else {
        size * 0.46
    };
    frame.child(text(shown).color(ink).font(TextStyle {
        size: font_size,
        line_height: font_size * 1.2,
        weight: 700.0,
        ..t.ty.body
    }))
}

/// The web's verified mark: a filled blue badge with a check cut in it.
pub fn verified(t: &Theme, size: f32) -> El {
    row()
        .size(size, size)
        .center()
        .a11y_hidden()
        .child(icon(&glyphs::VERIFIED_BADGE, size).color(t.accent))
        .child(
            icon(&glyphs::VERIFIED_CHECK, size)
                .color(t.canvas)
                .absolute(0.0, 0.0),
        )
}

/// Solid white iMessage speech bubble path centered on a 24×24 viewbox.
static IMESSAGE_BUBBLE: rune::Icon = rune::Icon {
    name: "zf-imessage-bubble",
    view: 24.0,
    body: r##"<path d="M12 4.154a8.809 7.337 0 0 1 8.809 7.338A8.809 7.337 0 0 1 12 18.828a8.809 7.337 0 0 1-2.492-.303A8.656 7.337 0 0 1 5.93 19.93a9.929 7.337 0 0 0 1.54-2.155 8.809 7.337 0 0 1-4.279-6.283A8.809 7.337 0 0 1 12 4.154Z" fill="currentColor" stroke="none"/>"##,
};

/// Official 4-color Slack octothorpe quadrants on a 24×24 viewbox.
static SLACK_BLUE: rune::Icon = rune::Icon {
    name: "zf-slack-blue",
    view: 24.0,
    body: r##"<rect x="3.2" y="7.5" width="7.2" height="3.5" rx="1.75" fill="currentColor"/><path d="M8.65 3.2A1.75 1.75 0 1 0 6.9 4.95a1.75 1.75 0 0 0 1.75 1.75h1.75V4.95A1.75 1.75 0 0 0 8.65 3.2Z" fill="currentColor"/>"##,
};
static SLACK_GREEN: rune::Icon = rune::Icon {
    name: "zf-slack-green",
    view: 24.0,
    body: r##"<rect x="13.0" y="3.2" width="3.5" height="7.2" rx="1.75" fill="currentColor"/><path d="M19.05 6.9A1.75 1.75 0 0 0 17.3 8.65v1.75h1.75a1.75 1.75 0 1 0 0-3.5Z" fill="currentColor"/>"##,
};
static SLACK_YELLOW: rune::Icon = rune::Icon {
    name: "zf-slack-yellow",
    view: 24.0,
    body: r##"<rect x="13.6" y="13.0" width="7.2" height="3.5" rx="1.75" fill="currentColor"/><path d="M15.35 17.3H13.6v1.75a1.75 1.75 0 1 0 1.75-1.75Z" fill="currentColor"/>"##,
};
static SLACK_RED: rune::Icon = rune::Icon {
    name: "zf-slack-red",
    view: 24.0,
    body: r##"<rect x="7.5" y="13.6" width="3.5" height="7.2" rx="1.75" fill="currentColor"/><path d="M4.95 13.6a1.75 1.75 0 1 0 1.75 1.75V13.6H4.95Z" fill="currentColor"/>"##,
};

/// Crisp colored brand badge for iMessage, WhatsApp, and Slack.
pub fn channel_badge(kind: &str, size: f32) -> El {
    let radius = (size * 0.25).max(4.0);
    match kind {
        "imessage" => {
            let green = rune::color::hex("#34C759").unwrap_or(Color::WHITE);
            row()
                .size(size, size)
                .radius(radius)
                .continuous_corners()
                .center()
                .fill(green)
                .child(icon(&IMESSAGE_BUBBLE, size * 0.78).color(Color::WHITE))
        }
        "whatsapp" => {
            let green = rune::color::hex("#25D366").unwrap_or(Color::WHITE);
            row()
                .size(size, size)
                .radius(radius)
                .continuous_corners()
                .center()
                .fill(green)
                .child(icon(&glyphs::WHATSAPP, size * 0.72).color(Color::WHITE))
        }
        _ => {
            let blue = rune::color::hex("#36C5F0").unwrap_or(Color::WHITE);
            let green = rune::color::hex("#2EB67D").unwrap_or(Color::WHITE);
            let yellow = rune::color::hex("#ECB22E").unwrap_or(Color::WHITE);
            let red = rune::color::hex("#E01E5A").unwrap_or(Color::WHITE);
            let inner = (size * 0.74).round().max(10.0);
            let mark = row()
                .size(inner, inner)
                .child(icon(&SLACK_BLUE, inner).color(blue))
                .child(icon(&SLACK_GREEN, inner).color(green).absolute(0.0, 0.0))
                .child(icon(&SLACK_YELLOW, inner).color(yellow).absolute(0.0, 0.0))
                .child(icon(&SLACK_RED, inner).color(red).absolute(0.0, 0.0));
            row()
                .size(size, size)
                .radius(radius)
                .continuous_corners()
                .center()
                .fill(Color::WHITE)
                .border(0.75, Color::BLACK.alpha(0.10))
                .child(mark)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_avatar_values() {
        assert_eq!(badge(None), Badge::None);
        assert_eq!(
            badge(Some("https://img.example.test/a.png")),
            Badge::Picture("https://img.example.test/a.png")
        );
        assert_eq!(
            badge(Some("text:%F0%9F%8E%A8:teal")),
            Badge::Text("🎨".into(), Some("teal"))
        );
        assert_eq!(
            badge(Some("icon:rocket:pink")),
            Badge::Icon("rocket", Some("pink"))
        );
        assert_eq!(badge(Some("icon:rocket")), Badge::Icon("rocket", None));
        assert_eq!(badge(Some("icon:nothing-like-this")), Badge::None);
        assert_eq!(badge(Some("http://plain.example.test/a.png")), Badge::None);
        assert_eq!(initial("ålex"), "Å");
    }
}
