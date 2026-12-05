//! A Post, as the web's post-card.tsx draws it: who wrote it, where, when, its text, its
//! widgets, and the like and reply buttons.

use feed_model::{Post, relative_time};
use rune::{El, col, el, icon, row, text};
use rune_kit::{Markdown, MarkdownStyle};

use crate::avatar::{avatar, verified};
use crate::widget::widget;
use crate::{Route, State, Theme, glyphs};

/// How a Post sits in its list.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// In a feed: the whole card opens its thread.
    Feed,
    /// The Post a thread is about: a little larger, and not a link to itself.
    Focus,
    /// A reply under it.
    Reply,
}

pub fn post_card(s: &State, post: &Post, t: &Theme, place: Place, phone: bool) -> El {
    let gutter = if phone { 16.0 } else { t.size.gutter };
    let top = if phone || place == Place::Focus {
        18.0
    } else {
        14.0
    };
    let mut heading = row().w_full().gap(6.0).center_y().min_h(21.0).child(
        text(post.author.name.clone())
            .key(format!("post/{}/author", post.id))
            .font(t.ty.name)
            .color(t.text)
            .max_w(200.0)
            .truncate()
            .role("link")
            .focusable(true)
            .on_press({
                let id = post.author.id.clone();
                move |s: &mut State| s.go(Route::Profile(id.clone()))
            }),
    );
    if post.author.verified {
        heading = heading.child(verified(t, 18.0));
    }
    // Where it was posted, unless this is a reply or the list already says so.
    let in_space = matches!(&s.route, Route::Profile(id) if *id == post.destination.id);
    if !post.is_reply() && !in_space {
        let space = post.destination.id.clone();
        heading = heading
            .child(icon(&glyphs::ARROW, 14.0).color(t.muted))
            .child(
                text(post.destination.name.clone())
                    .key(format!("post/{}/space", post.id))
                    .font(t.ty.name)
                    .color(t.link)
                    .max_w(if phone { 130.0 } else { 170.0 })
                    .truncate()
                    .role("link")
                    .focusable(true)
                    .on_press(move |s: &mut State| s.go(Route::Profile(space.clone()))),
            );
    }
    heading = heading.child(
        text(relative_time(&post.created_at, s.now_ms))
            .font(t.ty.meta)
            .color(t.muted),
    );
    if post.edited_at.is_some() {
        heading = heading.child(text("Edited").font(t.ty.meta).color(t.muted));
    }

    let mut body = col().grow(1.0).shrink().min_w(0.0);
    if post.is_reply()
        && place == Place::Feed
        && let Some(parent) = post
            .parent_id
            .as_deref()
            .and_then(|id| s.feed.as_ref()?.post(id))
    {
        body = body.child(
            text(format!("Replying to {}", parent.author.name))
                .font(t.ty.small)
                .color(t.muted)
                .mb(2.0),
        );
    }
    body = body
        .child(heading.mb(3.0))
        .child(post_text(&post.text, t, place == Place::Focus));
    for w in post.widgets() {
        body = body.child(widget(s, w, t));
    }
    body = body.child(actions(s, post, t));

    let card = row()
        .key(format!("post/{}", post.id))
        .w_full()
        .px(gutter)
        .pt(top)
        .pb(if place == Place::Focus { 16.0 } else { 8.0 })
        .gap(12.0)
        .child(
            col()
                .pt(2.0)
                .child(avatar(s, &post.author, t.size.avatar, t)),
        )
        .child(body)
        .role("article")
        .label(format!("{}: {}", post.author.name, first_line(&post.text)));
    if place == Place::Focus {
        card
    } else {
        let root = post.root_id.clone();
        card.on_press(move |s: &mut State| s.go(Route::Thread(root.clone())))
    }
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or_default()
}

/// Markdown, with @handles and #tags drawn as links.
fn post_text(src: &str, t: &Theme, focus: bool) -> El {
    let body = if focus {
        rune::TextStyle {
            size: 16.0,
            line_height: 24.0,
            ..t.ty.body
        }
    } else {
        t.ty.body
    };
    let style = MarkdownStyle::from_kit(&t.kit)
        .body_font(body)
        .text(t.text)
        .muted(t.muted)
        .link(t.link)
        .paragraph_margin(0.0, 10.0);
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

/// Like and reply, each a 44-point target: a 20-point glyph, then its count.
fn actions(s: &State, post: &Post, t: &Theme) -> El {
    let liked = s.is_liked(post);
    let likes = s.likes(post);
    let id = post.id.clone();
    let root = post.root_id.clone();
    let action = |key: String, glyph: &'static rune::Icon, label: String, count: u32, ink| {
        let mut r = row()
            .key(key)
            .h(44.0)
            .min_w(44.0)
            .gap(4.0)
            .center_y()
            .role("button")
            .label(label)
            .focusable(true)
            .child(icon(glyph, 20.0).color(ink));
        if count > 0 {
            r = r
                .pr(22.0)
                .child(text(count.to_string()).font(t.ty.small).color(ink));
        }
        r
    };
    row()
        .mt(6.0)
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
        .child(el())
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
