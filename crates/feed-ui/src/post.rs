//! A Post: who wrote it, where, when, its text, its widgets, and what can be done with it.

use feed_model::{Actor, ActorKind, FeedState, Post, relative_time};
use rune::{El, col, icon, row, text};
use rune_kit::{Markdown, MarkdownStyle};

use crate::widget::widget;
use crate::{Route, State, Theme, glyphs};

/// One Post in a list. `open` makes the whole card open its thread.
pub fn post_card(s: &State, _feed: &FeedState, post: &Post, t: &Theme, open: bool) -> El {
    let root = post.root_id.clone();
    let mut heading = row().w_full().gap(6.0).center_y().child(
        text(post.author.name.clone())
            .font(t.ty.body_strong)
            .color(t.text)
            .truncate(),
    );
    if post.author.kind == ActorKind::Agent {
        heading = heading.child(agent_tag(t));
    }
    // Where it was posted, unless the list already says so.
    let in_space = matches!(&s.route, Route::Space(id) if *id == post.destination.id);
    if !post.is_reply() && !in_space {
        let space = post.destination.id.clone();
        heading = heading
            .child(text("in").font(t.ty.body).color(t.muted))
            .child(
                text(post.destination.name.clone())
                    .key(format!("post/{}/space", post.id))
                    .font(t.ty.body_strong)
                    .color(t.text)
                    .role("link")
                    .focusable(true)
                    .on_press(move |s: &mut State| s.go(Route::Space(space.clone())))
                    .truncate(),
            );
    }
    heading = heading.child(
        text(relative_time(&post.created_at, s.now_ms))
            .font(t.ty.body)
            .color(t.muted)
            .ml(2.0),
    );

    let mut body = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(6.0)
        .child(heading)
        .child(post_text(&post.text, t));
    for w in post.widgets() {
        body = body.child(widget(s, w, t));
    }
    body = body.child(actions(s, post, t));

    let card = row()
        .key(format!("post/{}", post.id))
        .w_full()
        .px(t.size.gutter)
        .pt(14.0)
        .pb(8.0)
        .gap(12.0)
        .child(avatar(&post.author, t.size.avatar, t))
        .child(body);
    if open {
        card.role("article")
            .label(format!("{}: {}", post.author.name, first_line(&post.text)))
            .on_press(move |s: &mut State| s.go(Route::Thread(root.clone())))
    } else {
        card.role("article")
    }
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or_default()
}

fn agent_tag(t: &Theme) -> El {
    row()
        .h(18.0)
        .px(6.0)
        .radius(5.0)
        .center()
        .fill(t.raised)
        .child(text("Agent").font(t.ty.section).color(t.muted))
}

/// Markdown, with @handles and #tags drawn as links.
fn post_text(src: &str, t: &Theme) -> El {
    let style = MarkdownStyle::from_kit(&t.kit)
        .body_font(t.ty.body)
        .text(t.text)
        .muted(t.muted)
        .link(t.link)
        .paragraph_margin(0.0, 8.0);
    Markdown::new(link_tags(src)).style(style).build(&t.kit)
}

/// `@sam_okafor` and `#launch` become `zofeed:` links the app opens itself.
pub fn link_tags(src: &str) -> String {
    let mut out = String::with_capacity(src.len() + 32);
    let mut chars = src.char_indices().peekable();
    let mut prev: Option<char> = None;
    while let Some((i, c)) = chars.next() {
        let starts_word = prev.is_none_or(|p| p.is_whitespace() || "([{".contains(p));
        if (c == '@' || c == '#') && starts_word {
            let rest = &src[i + 1..];
            let len = rest
                .find(|ch: char| !(ch.is_alphanumeric() || ch == '_' || ch == '-'))
                .unwrap_or(rest.len());
            if len > 0 && !rest.starts_with(|ch: char| ch.is_ascii_digit() && c == '#') {
                let word = &rest[..len];
                let kind = if c == '@' { "actor" } else { "tag" };
                out.push_str(&format!("[{c}{word}](zofeed:{kind}/{word})"));
                for _ in 0..word.chars().count() {
                    chars.next();
                }
                prev = word.chars().last();
                continue;
            }
        }
        out.push(c);
        prev = Some(c);
    }
    out
}

fn actions(s: &State, post: &Post, t: &Theme) -> El {
    let liked = s.is_liked(post);
    let likes = s.likes(post);
    let id = post.id.clone();
    let root = post.root_id.clone();
    let action = |key: String, glyph: &'static rune::Icon, label: String, count: u32, ink| {
        let mut r = row()
            .key(key)
            .h(34.0)
            .px(8.0)
            .gap(5.0)
            .center_y()
            .radius(17.0)
            .role("button")
            .label(label)
            .focusable(true)
            .hover_fill(t.hover)
            .child(icon(glyph, 19.0).color(ink));
        if count > 0 {
            r = r.child(text(count.to_string()).font(t.ty.small).color(ink));
        }
        r
    };
    row()
        .ml(-8.0)
        .gap(4.0)
        .child(
            action(
                format!("post/{}/like", post.id),
                if liked {
                    &glyphs::HEART_FILLED
                } else {
                    &glyphs::HEART
                },
                if liked {
                    "Unlike".into()
                } else {
                    "Like".into()
                },
                likes,
                if liked { t.liked } else { t.muted },
            )
            .checked(liked)
            .on_press(move |s: &mut State| s.toggle_like(&id)),
        )
        .child(
            action(
                format!("post/{}/reply", post.id),
                &glyphs::REPLY,
                "Reply".into(),
                post.replies,
                t.muted,
            )
            .on_press(move |s: &mut State| s.go(Route::Thread(root.clone()))),
        )
}

/// A picture, or initials on a colour picked from the id. People are round, Agents and Spaces
/// rounded squares, so an Agent never passes for a person at a glance.
pub fn avatar(actor: &Actor, size: f32, t: &Theme) -> El {
    let radius = match actor.kind {
        ActorKind::Person | ActorKind::Other => size / 2.0,
        ActorKind::Agent | ActorKind::Space => size * 0.28,
    };
    let frame = row().size(size, size).radius(radius).center().a11y_hidden();
    if let Some(emoji) = actor.emoji.as_ref().filter(|e| !e.is_empty()) {
        return frame
            .fill(t.raised)
            .child(text(emoji.clone()).font(rune::TextStyle {
                size: size * 0.55,
                line_height: size * 0.7,
                ..t.ty.body
            }));
    }
    frame.fill(t.avatar_color(&actor.id)).child(
        text(actor.initials())
            .font(rune::TextStyle {
                size: (size * 0.38).round(),
                line_height: size * 0.5,
                weight: 600.0,
                ..t.ty.body
            })
            .color(rune::Color::WHITE),
    )
}

#[cfg(test)]
mod tests {
    use super::link_tags;

    #[test]
    fn tags_become_links() {
        assert_eq!(
            link_tags("@sam_okafor can you? #launch"),
            "[@sam_okafor](zofeed:actor/sam_okafor) can you? [#launch](zofeed:tag/launch)"
        );
        assert_eq!(
            link_tags("email me at a@b.test, item #1"),
            "email me at a@b.test, item #1"
        );
    }
}
