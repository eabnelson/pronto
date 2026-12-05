//! Avatars as the web draws them (identity-badge.tsx): a picture, or one letter or an emoji
//! or an icon on a chosen colour. People and agents are round; a Space is a rounded square.

use feed_model::{Actor, ActorKind};
use rune::{El, SurfaceFit, TextStyle, el, icon, row, text};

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
    if value.starts_with("https://") || value.starts_with("data:image/") {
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
    } else {
        size * 0.43
    };
    frame.child(text(shown).color(ink).font(TextStyle {
        size: font_size,
        line_height: font_size * 1.2,
        weight: 650.0,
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
