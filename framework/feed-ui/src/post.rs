//! A Post, as the web's post-card.tsx draws it: who wrote it, where, when, options menu,
//! Markdown with pill-styled clickable @mentions and #tags, Show more/less, attachments,
//! Zo resource cards, widgets, agent reply issues, thread lines, and like/reply actions.

use feed_model::{Artifact, Post, Reference, relative_time};
use rune::{
    Color, Drag, El, Icon, LinkPaint, Phase, SurfaceFit, TextStyle, col, el, icon, row, text,
};
use rune_kit::{Markdown, MarkdownStyle};

use crate::avatar::{avatar, channel_badge, verified};
use crate::modals::MediaItem;
use crate::video::{self, VideoState};
use crate::widget::widget;
use crate::{Modal, Route, State, Theme, glyphs};

/// How a Post sits in its list.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// In a feed: the whole card opens its thread, and long Posts collapse with "Show more".
    Feed,
    /// The Post a thread is about: a little larger, full text, and not a link to itself.
    Focus,
    /// A submission waiting for a server post and its interaction targets.
    Posting,
    /// A reply under it.
    Reply,
}

/// Vertical thread connector lines above and below the author's avatar.
#[derive(Clone, Copy, Default)]
pub struct ThreadRail {
    pub incoming: bool,
    pub continues: bool,
}

#[allow(clippy::too_many_arguments)]
pub fn post_card(
    s: &State,
    post: &Post,
    t: &Theme,
    place: Place,
    phone: bool,
    rail: ThreadRail,
    replying_to: Option<&str>,
    in_space: bool,
) -> El {
    post_card_with_run(s, post, &[], t, place, phone, rail, replying_to, in_space)
}

/// Renders a post card, optionally stacking consecutive self-replies (`run`) by the root author
/// under the same avatar and header so multi-part updates read as one cohesive post.
#[allow(clippy::too_many_arguments)]
pub fn post_card_with_run(
    s: &State,
    post: &Post,
    run: &[&Post],
    t: &Theme,
    place: Place,
    phone: bool,
    rail: ThreadRail,
    replying_to: Option<&str>,
    in_space: bool,
) -> El {
    let posting = place == Place::Posting;
    let place = match place {
        Place::Posting if post.is_reply() => Place::Reply,
        Place::Posting => Place::Feed,
        other => other,
    };
    let gutter = if phone { 16.0 } else { t.size.gutter };
    let top = if rail.incoming {
        10.0
    } else if phone || place == Place::Focus {
        18.0
    } else {
        14.0
    };

    let author = post.contributor(s.feed.as_ref());
    let byline = post.byline(s.feed.as_ref());
    let mut heading = row()
        .w_full()
        .gap(6.0)
        .center_y()
        .min_h(21.0)
        .child(byline_link(
            text(byline.to_owned())
                .key(format!("post/{}/author", post.id))
                .font(t.ty.name)
                .color(t.text)
                .max_w(if phone { 150.0 } else { 200.0 })
                .truncate(),
            post,
            author,
        ));
    if author.verified && post.activity_function().is_none() {
        heading = heading.child(verified(t, 18.0));
    }
    if !post.is_reply() && !in_space {
        let space = post.destination.id.clone();
        heading = heading
            .child(icon(&glyphs::ARROW, 14.0).color(t.muted))
            .child(
                text(post.destination.name.clone())
                    .key(format!("post/{}/space", post.id))
                    .font(t.ty.name)
                    .color(t.link)
                    .max_w(if phone { 110.0 } else { 170.0 })
                    .truncate()
                    .role("link")
                    .focusable(true)
                    .on_press(move |s: &mut State| s.go(Route::Profile(space.clone()))),
            );
    }
    heading = heading.child(
        text(relative_time(
            post.agent_response()
                .and_then(|via| via.replied_at.as_deref())
                .unwrap_or(&post.created_at),
            s.now_ms,
        ))
        .font(t.ty.meta)
        .color(t.muted),
    );
    if posting {
        heading = heading.min_h(28.0);
    } else {
        // Spacer + post options button (`…`).
        let menu_open = s.post_menu.as_deref() == Some(post.id.as_str());
        let menu_pid = post.id.clone();
        heading = heading.child(el().grow(1.0)).child(
            row()
                .key(format!("post/{}/more", post.id))
                .size(30.0, 28.0)
                .radius(8.0)
                .center()
                .fill(if menu_open {
                    t.raised
                } else {
                    Color::TRANSPARENT
                })
                .hover_fill(t.raised)
                .role("button")
                .label("Post options")
                .focusable(true)
                .on_press(move |s: &mut State| {
                    s.post_menu = if s.post_menu.as_deref() == Some(menu_pid.as_str()) {
                        None
                    } else {
                        Some(menu_pid.clone())
                    };
                })
                .child(icon(&glyphs::MORE, 18.0).color(t.muted)),
        );
    }
    let mut body = col().grow(1.0).shrink().min_w(0.0);
    if let Some(whom) = replying_to {
        body = body.child(
            text(format!("Replying to {whom}"))
                .font(t.ty.small)
                .color(t.muted)
                .mb(2.0),
        );
    }
    body = body.child(heading.mb(3.0));

    body = body.child(post_content(s, post, t, place, phone));
    for step in run {
        body = body.child(
            col()
                .key(format!("post/{}/run/{}", post.id, step.id))
                .w_full()
                .mt(10.0)
                .child(post_content(s, step, t, place, phone)),
        );
    }
    body = body.child(if posting {
        row()
            .key(format!("posting/{}", post.id))
            .w_full()
            .mt(6.0)
            .h(40.0)
            .center_y()
            .child(text(s.sending_label(&post.id)).font(t.ty.small).color(t.muted))
    } else {
        actions(s, post, t, place)
    });

    // Failed agent replies (expandable warning).
    let failed: Vec<&feed_model::AgentReply> = post.failed_agent_replies().collect();
    if !failed.is_empty() {
        body = body.child(agent_reply_warning(s, &post.id, &failed, t));
    }
    if rail.continues {
        body = body.pb(14.0);
    }

    // Avatar column, with a clean rounded-tip vertical thread line connecting to the next avatar.
    let rail_color = if t.dark {
        Color::WHITE.alpha(0.18)
    } else {
        Color::BLACK.alpha(0.14)
    };
    let mut avatar_col = col().w(t.size.avatar).items_center();
    if !rail.incoming {
        avatar_col = avatar_col.pt(2.0);
    }
    avatar_col = avatar_col.child(byline_link(
        row()
            .label(format!("View {byline}"))
            .child(post_avatar(s, post, t.size.avatar, t)),
        post,
        author,
    ));
    if rail.continues {
        avatar_col = avatar_col.child(
            el().w(2.0)
                .grow(1.0)
                .min_h(16.0)
                .mt(6.0)
                .mb(6.0)
                .radius(1.0)
                .fill(rail_color),
        );
    }

    let card = row()
        .key(format!("post/{}", post.id))
        .w_full()
        .px(gutter)
        .pt(if rail.incoming { 0.0 } else { top })
        .pb(if rail.continues {
            0.0
        } else if place == Place::Focus {
            14.0
        } else {
            12.0
        })
        .gap(12.0)
        .child(avatar_col)
        .child(body)
        .role("article")
        .label(format!("{byline}: {}", first_line(&post.text)));

    if posting {
        card.opacity(0.70).inert()
    } else if matches!(place, Place::Focus | Place::Reply) {
        card
    } else {
        let root = post.root_id.clone();
        card.on_press(move |s: &mut State| {
            s.post_menu = None;
            s.open_thread(&root);
        })
    }
}

pub(crate) fn post_avatar(s: &State, post: &Post, size: f32, t: &Theme) -> El {
    if post.activity_function().is_some() {
        return row()
            .size(size, size)
            .radius(size / 2.0)
            .center()
            .fill(t.mention_bg)
            .child(icon(&glyphs::CODE, size * 0.52).color(t.link));
    }
    avatar(s, post.contributor(s.feed.as_ref()), size, t)
}

fn byline_link(node: El, post: &Post, actor: &feed_model::Actor) -> El {
    let node = node.role("link").focusable(true);
    if let Some(function) = post.activity_function() {
        return node.on_press_tx(open_reference(function));
    }
    let id = actor.id.clone();
    node.on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
}

/// Shared rich content, independent of the surrounding author, actions and navigation.
pub fn post_content(s: &State, post: &Post, t: &Theme, place: Place, phone: bool) -> El {
    let mut body = col().w_full().min_w(0.0);
    // Auto-recognize bare links so they render as Open Graph preview cards instead of raw URLs.
    let resources: Vec<&Reference> = post.resources().collect();
    let resource_hrefs: std::collections::BTreeSet<&str> =
        resources.iter().filter_map(|r| r.href.as_deref()).collect();
    let preview_links: Vec<String> = links_in_text(&post.text)
        .into_iter()
        .filter(|u| !resource_hrefs.contains(u.as_str()))
        .collect();
    let display_text = if preview_links.is_empty() {
        post.text.clone()
    } else {
        strip_previewed_links(&post.text, &preview_links)
    };

    // Body text with Show more / Show less for long Posts in feeds.
    let preview = if place == Place::Feed {
        post_preview(&display_text)
    } else {
        None
    };
    let expanded = s.expanded.contains(&post.id);
    let shown_text = match &preview {
        Some(short) if !expanded => short.as_str(),
        _ => display_text.as_str(),
    };
    if !shown_text.is_empty() {
        body = body.child(post_text(
            shown_text,
            post,
            &resources,
            t,
            place == Place::Focus,
        ));
    }
    if preview.is_some() {
        let pid = post.id.clone();
        body = body.child(
            text(if expanded { "Show less" } else { "Show more" })
                .key(format!("post/{}/expand", post.id))
                .font(t.ty.small_strong)
                .color(t.link)
                .py(4.0)
                .role("button")
                .focusable(true)
                .on_press(move |s: &mut State| {
                    if !s.expanded.remove(&pid) {
                        s.expanded.insert(pid.clone());
                    }
                }),
        );
    }

    // Show each attached resource once, directly below the text. An imported
    // function already has a clickable preview in the byline.
    if !resources.is_empty() {
        let mut seen = std::collections::BTreeSet::new();
        let mut cards = col().w_full().mt(8.0).gap(6.0);
        for res in resources {
            if Some(res.id.as_str()) != post.activity_source() && seen.insert(&res.id) {
                cards = cards.child(resource_card(s, res, t));
            }
        }
        if !seen.is_empty() {
            body = body.child(cards);
        }
    }

    // Open Graph link preview cards.
    if !preview_links.is_empty() {
        let mut cards = col()
            .w_full()
            .mt(if shown_text.is_empty() { 4.0 } else { 8.0 })
            .gap(8.0);
        for (idx, url) in preview_links.iter().enumerate() {
            cards = cards.child(link_preview_card(s, &post.id, idx, url, t, phone));
        }
        body = body.child(cards);
    }

    // Attachments (photos, videos, files).
    let attachments: Vec<&Artifact> = post.attachments().collect();
    if !attachments.is_empty() {
        body = body.child(attachment_gallery(s, &attachments, t));
    }

    // Native widgets (poll, checklist, event, approval, schedule, form).
    for w in post.widgets() {
        body = body.child(widget(s, w, t));
    }

    let images: Vec<_> = attachments
        .iter()
        .filter_map(|a| {
            a.poster
                .as_ref()
                .filter(|url| !url.is_empty())
                .or_else(|| a.is_image().then_some(&a.url))
        })
        .filter(|url| !s.photos_asked.contains(*url))
        .cloned()
        .collect();
    let post_id_for_lookahead = post.id.clone();
    let do_lookahead = place == Place::Feed && !post.is_reply();
    let should_mount_media =
        !images.is_empty() || (s.net.is_some() && !preview_links.is_empty()) || do_lookahead;
    if should_mount_media {
        // Including `images.len()` in the key ensures an image evicted from a still-mounted card
        // transitions `0 -> N` and immediately re-fires `on_mount` to reload it.
        body = body.child(
            el().key(format!("media/{}/{}/{}", post.id, post.revision, images.len()))
                .size(0.0, 0.0)
                .on_mount(move |s: &mut State, _| {
                    for url in &images {
                        crate::photos::request(s, url);
                    }
                    if do_lookahead {
                        crate::photos::prefetch_lookahead(s, &post_id_for_lookahead);
                    }
                    s.queue_link_previews(&preview_links);
                }),
        );
    }
    body
}

pub fn post_menu_overlay(s: &State, t: &Theme, width: f32) -> El {
    let Some(pid) = s.post_menu.as_deref() else {
        return el();
    };
    let post = s
        .loaded_thread
        .as_ref()
        .and_then(|th| {
            std::iter::once(&th.root)
                .chain(&th.replies)
                .find(|p| p.id == pid)
        })
        .or_else(|| s.post(pid));
    let Some(post) = post else {
        return el();
    };
    let card_w = (width - 32.0).min(280.0);
    let item = |key: String, glyph: &'static Icon, label: &str, ink: Color| {
        row()
            .key(key)
            .w_full()
            .h(42.0)
            .px(14.0)
            .gap(12.0)
            .center_y()
            .radius(10.0)
            .hover_fill(t.raised)
            .role("button")
            .label(label.to_owned())
            .focusable(true)
            .child(icon(glyph, 17.0).color(ink))
            .child(text(label.to_owned()).font(t.ty.body).color(ink))
    };
    let mut menu = col()
        .key(format!("post/{}/menu", post.id))
        .w(card_w)
        .padding(6.0)
        .radius(16.0)
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(12.0, 32.0, Color::BLACK.alpha(0.28))
        .on_press(|_: &mut State| {});

    if post.can.edit {
        let pid = post.id.clone();
        let rev = post.revision;
        let current_text = post.text.clone();
        menu = menu.child(
            item(
                format!("post/{}/menu/edit", post.id),
                &glyphs::COMPOSE,
                "Edit post",
                t.text,
            )
            .on_press_tx(move |s: &mut State, tx| {
                s.post_menu = None;
                s.open_edit_composer(&pid, rev, &current_text);
                tx.focus_when_shown("composer/input", false);
            }),
        );
    }

    let origin = s
        .net
        .as_ref()
        .map(|n| n.server.origin.clone())
        .unwrap_or_default();
    let link_url = if origin.is_empty() {
        format!("/p/{}", post.id)
    } else {
        format!("{origin}/p/{}", post.id)
    };
    menu = menu.child(
        item(
            format!("post/{}/menu/copy", post.id),
            &glyphs::LINK,
            "Copy link",
            t.text,
        )
        .on_press_tx(move |s: &mut State, tx| {
            s.post_menu = None;
            tx.copy(link_url.clone());
            s.show_notice("Link copied.");
        }),
    );

    if post.destination.is_space() {
        let space_id = post.destination.id.clone();
        menu = menu.child(
            item(
                format!("post/{}/menu/space", post.id),
                &glyphs::SQUARE,
                "View space",
                t.text,
            )
            .on_press(move |s: &mut State| {
                s.post_menu = None;
                s.go(Route::Profile(space_id.clone()));
            }),
        );
    }

    if post.can.r#move {
        let pid = post.id.clone();
        let current_space = post.destination.id.clone();
        menu = menu.child(
            item(
                format!("post/{}/menu/move", post.id),
                &glyphs::ARROW,
                "Move to…",
                t.text,
            )
            .on_press(move |s: &mut State| {
                s.post_menu = None;
                s.modal = Some(Modal::MovePost {
                    post_id: pid.clone(),
                    current_space: current_space.clone(),
                });
            }),
        );
    }

    if post.can.delete {
        let pid = post.id.clone();
        menu = menu.child(el().w_full().h(1.0).my(3.0).fill(t.line)).child(
            item(
                format!("post/{}/menu/delete", post.id),
                &glyphs::DELETE,
                "Delete post",
                t.danger,
            )
            .on_press(move |s: &mut State| {
                s.post_menu = None;
                s.modal = Some(Modal::ConfirmDeletePost {
                    post_id: pid.clone(),
                });
            }),
        );
    }

    col()
        .key("post/menu/backdrop")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .center()
        .fill(t.scrim)
        .on_press(|s: &mut State| s.post_menu = None)
        .child(menu)
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or_default()
}

/// A compact, plain-text label for a post or its first attachment.
pub fn post_summary(post: &Post) -> String {
    if post.text.trim().is_empty() {
        post.artifacts
            .first()
            .map_or("Attachment", |a| a.name.as_str())
            .to_owned()
    } else {
        use pulldown_cmark::{Event, Parser};
        let preview = post_preview(&post.text);
        let mut body = String::new();
        for event in Parser::new(preview.as_deref().unwrap_or(&post.text)) {
            match event {
                Event::Text(text) | Event::Code(text) => body.push_str(&text),
                Event::SoftBreak
                | Event::HardBreak
                | Event::End(pulldown_cmark::TagEnd::Paragraph) => body.push(' '),
                _ => {}
            }
        }
        body
    }
}

/// Truncates a long Post for feed view, returning `Some(preview)` when it should collapse.
pub fn post_preview(src: &str) -> Option<String> {
    const MAX_CHARS: usize = 620;
    const MAX_LINES: usize = 9;
    let lines: Vec<&str> = src.lines().collect();
    if lines.len() <= MAX_LINES && src.chars().count() <= MAX_CHARS {
        return None;
    }
    let joined = if lines.len() > MAX_LINES {
        lines[..MAX_LINES].join("\n")
    } else {
        src.to_owned()
    };
    let mut out: String = joined.chars().take(MAX_CHARS).collect();
    if joined.chars().count() > MAX_CHARS
        && let Some(cut) = out.rfind(|c: char| c.is_whitespace())
        && cut > out.len() / 2
    {
        out.truncate(cut);
    }
    let mut trimmed = out.trim_end().to_owned();
    // Avoid leaving dangling unclosed inline markdown markers like "**R…" when truncating.
    for marker in ["**", "__", "`"] {
        if trimmed.matches(marker).count() % 2 == 1 {
            if let Some(pos) = trimmed.rfind(marker) {
                trimmed.truncate(pos);
                trimmed = trimmed.trim_end().to_owned();
            }
        }
    }
    Some(format!("{trimmed}…"))
}

/// Markdown, with pill-styled clickable `@handles`, `#tags`, and `https://` links.
fn post_text(src: &str, post: &Post, resources: &[&Reference], t: &Theme, focus: bool) -> El {
    let body = if focus {
        TextStyle {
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
    let link_color = t.link;
    let mention = t.mention_span(0, 0);
    let mention_hover = t.mention_hover;
    let post_tags: Vec<(String, String, String)> = post
        .tags
        .iter()
        .map(|tg| (tg.handle.to_lowercase(), tg.id.clone(), tg.name.clone()))
        .collect();
    let workspace_tags: Vec<(String, String)> = post
        .workspace_tags
        .iter()
        .map(|tg| {
            let key = tg.token.as_deref().unwrap_or(&tg.name).to_lowercase();
            (key, tg.name.clone())
        })
        .collect();

    let rendered = link_tags_resolved(src, &post_tags, &workspace_tags, resources);
    let targets: Vec<_> = resources.iter().map(|res| space_resource(res)).collect();

    Markdown::new(rendered)
        .hard_breaks(true)
        .style(style)
        .link_style(move |url| {
            if url.starts_with("zofeed:") {
                Some((
                    mention.clone(),
                    LinkPaint::new().color(link_color).bg(mention_hover),
                ))
            } else {
                None
            }
        })
        .on_link_tx(move |s: &mut State, url, tx| {
            if let Some(handle) = url.strip_prefix("zofeed:actor/") {
                let lower = handle.to_lowercase();
                let id = post_tags
                    .iter()
                    .find(|(h, _, _)| h == &lower)
                    .map(|(_, id, _)| id.clone())
                    .or_else(|| {
                        s.feed
                            .as_ref()
                            .and_then(|f| f.actor_by_handle(handle))
                            .map(|a| a.id.clone())
                    });
                if let Some(id) = id {
                    s.go(Route::Profile(id));
                } else {
                    s.search_for(&format!("@{handle}"));
                }
            } else if let Some(tag) = url.strip_prefix("zofeed:tag/") {
                s.search_for(&format!("#{tag}"));
            } else if let Some(index) = url.strip_prefix("zofeed:resource/") {
                if let Some(resource) = index.parse::<usize>().ok().and_then(|i| targets.get(i)) {
                    s.open_resource(resource, tx);
                }
            } else if url.starts_with("https://") || url.starts_with("http://") {
                tx.open_url(url).ok();
            }
        })
        .build(&t.kit)
}

/// `@sam_okafor` and `#launch` become `zofeed:` links the app opens itself.
/// Tags strip their leading `#` so they display as clean highlighted text like tagged names.
#[cfg(test)]
pub fn link_tags(src: &str) -> String {
    link_tags_resolved(src, &[], &[], &[])
}

// Preserve authored link labels (even "#12") without nesting mention links.
// Only turn a URL into a resource link when it matches a visible reference.
fn inline_links(src: &str, resources: &[&Reference]) -> Vec<(usize, usize, String)> {
    use pulldown_cmark::{Event, Parser, Tag};

    let mut links = Vec::new();
    if src.contains("](") {
        for (event, span) in Parser::new(src).into_offset_iter() {
            let Event::Start(Tag::Link { dest_url, .. }) = event else {
                continue;
            };
            let original = &src[span.clone()];
            let link = match (
                original.rsplit_once("]("),
                resources
                    .iter()
                    .position(|res| res.href.as_deref() == Some(dest_url.as_ref())),
            ) {
                (Some((label, _)), Some(idx)) => format!("{label}](zofeed:resource/{idx})"),
                _ => original.to_owned(),
            };
            links.push((span.start, span.end, link));
        }
    }
    if resources.is_empty() || !src.contains("https://") {
        return links;
    }
    for (start, end, url) in bare_link_spans(src) {
        if let Some((idx, res)) = resources
            .iter()
            .enumerate()
            .find(|(_, res)| res.href.as_deref() == Some(url.as_str()))
            && !links
                .iter()
                .any(|(from, to, _)| (*from..*to).contains(&start))
        {
            let label = ui_kit::task_number(res).unwrap_or(&res.label);
            let mut short = String::new();
            for ch in label.chars().take(40) {
                if matches!(ch, '\\' | '[' | ']' | '*' | '_' | '`' | '<' | '>') {
                    short.push('\\');
                }
                short.push(if ch.is_whitespace() { ' ' } else { ch });
            }
            if label.chars().nth(40).is_some() {
                short.push('…');
            }
            links.push((start, end, format!("[{short}](zofeed:resource/{idx})")));
        }
    }
    links.sort_unstable_by_key(|link| link.0);
    links
}

fn link_tags_resolved(
    src: &str,
    actors: &[(String, String, String)],
    workspace_tags: &[(String, String)],
    resources: &[&Reference],
) -> String {
    let mut out = String::with_capacity(src.len() + 32);
    let mut chars = src.char_indices().peekable();
    let mut links = inline_links(src, resources).into_iter().peekable();
    let mut prev: Option<char> = None;
    let mut prev_was_pill = false;
    let mut gap_since_pill = String::new();
    let mut in_code = false;
    while let Some((i, c)) = chars.next() {
        if c == '`' {
            in_code = !in_code;
            if !gap_since_pill.is_empty() {
                out.push_str(&gap_since_pill);
                gap_since_pill.clear();
            }
            prev_was_pill = false;
            out.push(c);
            prev = Some(c);
            continue;
        }
        if links.peek().is_some_and(|(start, _, _)| *start == i) {
            let (_, end, link) = links.next().unwrap();
            out.push_str(&gap_since_pill);
            gap_since_pill.clear();
            out.push_str(&link);
            while chars.next_if(|(pos, _)| *pos < end).is_some() {}
            prev = Some(']');
            prev_was_pill = true;
            continue;
        }
        let starts_word = prev.is_none_or(|p| p.is_whitespace() || "([{".contains(p));
        if !in_code && (c == '@' || c == '#') && starts_word {
            let rest = &src[i + 1..];
            let len = rest
                .find(|ch: char| !(ch.is_alphanumeric() || ch == '_' || ch == '-'))
                .unwrap_or(rest.len());
            let numeric = c == '#' && rest.starts_with(|ch: char| ch.is_ascii_digit());
            let task = if numeric {
                resources
                    .iter()
                    .position(|res| ui_kit::task_number(res) == Some(&src[i..i + 1 + len]))
            } else {
                None
            };
            if len > 0 && (!numeric || task.is_some()) {
                if prev_was_pill {
                    // Add clear visual separation between adjacent pill backgrounds so they never overlap.
                    if gap_since_pill.contains('·') {
                        out.push_str("\u{2002}·\u{2002}");
                    } else if gap_since_pill.chars().all(|ch| ch == ' ') {
                        out.push_str("\u{2002}");
                    } else {
                        out.push_str(&gap_since_pill);
                    }
                    gap_since_pill.clear();
                }
                let word = &rest[..len];
                let lower = word.to_lowercase();
                if let Some(idx) = task {
                    out.push_str(&format!("[#{word}](zofeed:resource/{idx})"));
                } else if c == '@' {
                    let display = actors
                        .iter()
                        .find(|(h, _, _)| h == &lower)
                        .map(|(_, _, name)| name.as_str())
                        .filter(|name| !name.is_empty());
                    if let Some(name) = display {
                        out.push_str(&format!("[{name}](zofeed:actor/{word})"));
                    } else {
                        out.push_str(&format!("[@{word}](zofeed:actor/{word})"));
                    }
                } else {
                    let display = workspace_tags
                        .iter()
                        .find(|(tok, _)| tok == &lower)
                        .map(|(_, name)| name.as_str())
                        .filter(|name| !name.is_empty())
                        .unwrap_or(word);
                    out.push_str(&format!("[{display}](zofeed:tag/{word})"));
                }
                for _ in 0..word.chars().count() {
                    chars.next();
                }
                prev = word.chars().last();
                prev_was_pill = true;
                continue;
            }
        }
        if prev_was_pill && (c == ' ' || c == '·') {
            gap_since_pill.push(c);
        } else {
            if !gap_since_pill.is_empty() {
                out.push_str(&gap_since_pill);
                gap_since_pill.clear();
            }
            prev_was_pill = false;
            out.push(c);
        }
        prev = Some(c);
    }
    if !gap_since_pill.is_empty() {
        out.push_str(&gap_since_pill);
    }
    out
}

fn attachment_gallery(s: &State, items: &[&Artifact], t: &Theme) -> El {
    let mut images: Vec<&Artifact> = Vec::new();
    let mut videos: Vec<&Artifact> = Vec::new();
    let mut files: Vec<&Artifact> = Vec::new();
    let mut gallery_items: Vec<MediaItem> = Vec::new();

    for a in items {
        if a.is_image() {
            images.push(*a);
            gallery_items.push(MediaItem {
                url: a.url.clone(),
                name: a.name.clone(),
                is_video: false,
                mime_type: a.mime_type.clone(),
                poster: None,
            });
        } else if a.is_video() {
            videos.push(*a);
            gallery_items.push(MediaItem {
                url: a.url.clone(),
                name: a.name.clone(),
                is_video: true,
                mime_type: a.mime_type.clone(),
                poster: a.poster.clone(),
            });
        } else {
            files.push(*a);
        }
    }

    let mut out = col().w_full().mt(8.0).gap(8.0);
    if !images.is_empty() {
        out = out.child(image_gallery(s, &images, &gallery_items, t));
    }
    for v in videos {
        let gallery_idx = gallery_items
            .iter()
            .position(|m| m.is_video && m.url == v.url)
            .unwrap_or(0);
        out = out.child(video_attachment(s, v, &gallery_items, gallery_idx, t));
    }
    for f in files {
        out = out.child(file_attachment(s, f, t));
    }
    out
}

/// Computes a natural width/height ratio from artifact metadata or decoded image pixels.
fn image_aspect_ratio(s: &State, a: &Artifact) -> f32 {
    if let Some((w, h)) = a.dimensions() {
        return (w / h).clamp(0.65, 2.2);
    }
    if let Some([w, h]) = s.photos.get(&a.url).and_then(|p| p.size())
        && w > 0
        && h > 0
    {
        return (w as f32 / h as f32).clamp(0.65, 2.2);
    }
    1.5
}

fn image_gallery(s: &State, images: &[&Artifact], gallery_items: &[MediaItem], t: &Theme) -> El {
    let open_index = |a: &Artifact| -> usize {
        gallery_items
            .iter()
            .position(|m| !m.is_video && m.url == a.url)
            .unwrap_or(0)
    };
    match images.len() {
        1 => single_image_attachment(s, images[0], gallery_items, open_index(images[0]), t),
        2 => {
            let h = 236.0;
            row()
                .w_full()
                .h(h)
                .gap(3.0)
                .radius(14.0)
                .continuous_corners()
                .clip_rounded(14.0)
                .border(1.0, t.line)
                .child(image_tile(
                    s,
                    images[0],
                    gallery_items,
                    open_index(images[0]),
                    None,
                    t,
                ))
                .child(image_tile(
                    s,
                    images[1],
                    gallery_items,
                    open_index(images[1]),
                    None,
                    t,
                ))
        }
        3 => {
            let h = 276.0;
            row()
                .w_full()
                .h(h)
                .gap(3.0)
                .radius(14.0)
                .continuous_corners()
                .clip_rounded(14.0)
                .border(1.0, t.line)
                .child(image_tile(
                    s,
                    images[0],
                    gallery_items,
                    open_index(images[0]),
                    None,
                    t,
                ))
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .h_full()
                        .gap(3.0)
                        .child(image_tile(
                            s,
                            images[1],
                            gallery_items,
                            open_index(images[1]),
                            None,
                            t,
                        ))
                        .child(image_tile(
                            s,
                            images[2],
                            gallery_items,
                            open_index(images[2]),
                            None,
                            t,
                        )),
                )
        }
        _ => {
            let h = 280.0;
            let extra = images.len().saturating_sub(4);
            col()
                .w_full()
                .h(h)
                .gap(3.0)
                .radius(14.0)
                .continuous_corners()
                .clip_rounded(14.0)
                .border(1.0, t.line)
                .child(
                    row()
                        .w_full()
                        .grow(1.0)
                        .min_h(0.0)
                        .gap(3.0)
                        .child(image_tile(
                            s,
                            images[0],
                            gallery_items,
                            open_index(images[0]),
                            None,
                            t,
                        ))
                        .child(image_tile(
                            s,
                            images[1],
                            gallery_items,
                            open_index(images[1]),
                            None,
                            t,
                        )),
                )
                .child(
                    row()
                        .w_full()
                        .grow(1.0)
                        .min_h(0.0)
                        .gap(3.0)
                        .child(image_tile(
                            s,
                            images[2],
                            gallery_items,
                            open_index(images[2]),
                            None,
                            t,
                        ))
                        .child(image_tile(
                            s,
                            images[3],
                            gallery_items,
                            open_index(images[3]),
                            (extra > 0).then_some(extra),
                            t,
                        )),
                )
        }
    }
}

fn single_image_attachment(
    s: &State,
    a: &Artifact,
    gallery_items: &[MediaItem],
    index: usize,
    t: &Theme,
) -> El {
    let ratio = image_aspect_ratio(s, a);
    let max_h = (440.0_f32 / ratio).clamp(180.0, 440.0);
    let items_clone = gallery_items.to_vec();
    let copy_target = crate::media_copy::CopyTarget::from_artifact(a);
    let frame = row()
        .key(format!("att/{}", a.id))
        .w_full()
        .h(max_h)
        .radius(14.0)
        .continuous_corners()
        .clip_rounded(14.0)
        .fill(t.raised)
        .border(1.0, t.line)
        .center()
        .role("button")
        .label(format!("Open {}", a.name))
        .focusable(true)
        .on_press(move |s: &mut State| {
            s.modal = Some(Modal::Media {
                items: items_clone.clone(),
                index,
            });
        })
        .on_secondary_press(move |s: &mut State, press, tx| {
            crate::media_copy::open_menu(s, copy_target.clone(), press, tx);
        });
    if let Some(photo) = s.photos.get(&a.url).filter(|p| p.size().is_some()) {
        frame.child(
            el().w_full()
                .h_full()
                .pixels_fit(photo.pixels(), SurfaceFit::Fill),
        )
    } else if let Some(ph) = a.placeholder.as_deref()
        && let Some(pixels) = s.thumbhash_pixels(ph)
    {
        frame.child(el().w_full().h_full().pixels_fit(&pixels, SurfaceFit::Fill))
    } else {
        frame.child(
            row()
                .gap(8.0)
                .center_y()
                .child(icon(&glyphs::IMAGE, 20.0).color(t.muted))
                .child(
                    text(if a.name.is_empty() {
                        "Loading photo…".into()
                    } else {
                        a.name.clone()
                    })
                    .font(t.ty.small)
                    .color(t.muted)
                    .truncate(),
                ),
        )
    }
}

fn image_tile(
    s: &State,
    a: &Artifact,
    gallery_items: &[MediaItem],
    index: usize,
    overflow_count: Option<usize>,
    t: &Theme,
) -> El {
    let items_clone = gallery_items.to_vec();
    let copy_target = crate::media_copy::CopyTarget::from_artifact(a);
    let mut tile = row()
        .key(format!("att/{}", a.id))
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h_full()
        .min_h(0.0)
        .fill(t.raised)
        .center()
        .role("button")
        .label(format!("Open {}", a.name))
        .focusable(true)
        .on_press(move |s: &mut State| {
            s.modal = Some(Modal::Media {
                items: items_clone.clone(),
                index,
            });
        })
        .on_secondary_press(move |s: &mut State, press, tx| {
            crate::media_copy::open_menu(s, copy_target.clone(), press, tx);
        });
    if let Some(photo) = s.photos.get(&a.url).filter(|p| p.size().is_some()) {
        tile = tile.child(
            el().w_full()
                .h_full()
                .pixels_fit(photo.pixels(), SurfaceFit::Fill),
        );
    } else if let Some(ph) = a.placeholder.as_deref()
        && let Some(pixels) = s.thumbhash_pixels(ph)
    {
        tile = tile.child(el().w_full().h_full().pixels_fit(&pixels, SurfaceFit::Fill));
    } else {
        tile = tile.child(icon(&glyphs::IMAGE, 20.0).color(t.muted));
    }
    if let Some(extra) = overflow_count {
        tile = tile.child(
            row()
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .center()
                .fill(Color::BLACK.alpha(0.54))
                .child(
                    text(format!("+{extra}"))
                        .font(t.ty.title)
                        .color(Color::WHITE),
                ),
        );
    }
    tile
}

fn video_aspect_ratio(s: &State, a: &Artifact) -> f32 {
    if let Some((w, h)) = a.dimensions() {
        return (w / h).clamp(0.62, 2.2);
    }
    if let Some((w, h)) = s.videos.get(&a.url).and_then(|c| c.natural_size()) {
        return (w as f32 / h as f32).clamp(0.62, 2.2);
    }
    if let Some(poster) = &a.poster
        && let Some([w, h]) = s.photos.get(poster).and_then(|p| p.size())
        && w > 0
        && h > 0
    {
        return (w as f32 / h as f32).clamp(0.62, 2.2);
    }
    16.0 / 9.0
}

fn video_attachment(
    s: &State,
    a: &Artifact,
    gallery_items: &[MediaItem],
    gallery_index: usize,
    t: &Theme,
) -> El {
    let ratio = video_aspect_ratio(s, a);
    let height = (460.0_f32 / ratio).clamp(200.0, 460.0);
    let clip = s.videos.get(&a.url);
    let engaged = s.videos.is_engaged(&a.url);
    let is_playing = clip.is_some_and(|c| c.is_playing());
    let state = clip.map(|c| c.state()).unwrap_or(VideoState::Ready);
    let has_frame = clip.is_some_and(|c| c.has_frame());
    let duration = clip.and_then(|c| c.duration());
    let url = a.url.clone();
    let toggle_url = a.url.clone();
    let expand_items = gallery_items.to_vec();
    let copy_target = crate::media_copy::CopyTarget::from_artifact(a);

    let mut frame = row()
        .key(format!("att/video/{}", a.id))
        .w_full()
        .h(height)
        .radius(14.0)
        .continuous_corners()
        .clip_rounded(14.0)
        .fill(Color::BLACK)
        .border(1.0, t.line)
        .center()
        .role("button")
        .label(if is_playing {
            format!("Pause {}", a.name)
        } else {
            format!("Play {}", a.name)
        })
        .focusable(true)
        .on_press(move |s: &mut State| {
            video::toggle_play(s, &toggle_url);
        })
        .on_secondary_press(move |s: &mut State, press, tx| {
            crate::media_copy::open_menu(s, copy_target.clone(), press, tx);
        });

    if clip.is_none()
        && !url.starts_with("pending:")
        && a.poster.as_deref().is_none_or(str::is_empty)
        && s.images.is_some()
    {
        let src = url.clone();
        frame = frame.on_mount(move |s: &mut State, _| {
            if s.videos.get(&src).is_none()
                && let Some(clip) = video::ensure(s, &src)
            {
                clip.preload();
            }
        });
    }
    // 1. Poster image underneath until the live video surface has a decoded frame.
    if !has_frame
        && let Some(poster) = &a.poster
        && let Some(photo) = s.photos.get(poster).filter(|p| p.size().is_some())
    {
        frame = frame.child(
            el().w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .pixels_fit(photo.pixels(), SurfaceFit::Fill),
        );
    }

    // 2. Live GPU video surface (macOS AVPlayer, Web `<video>`, or iOS AVPlayer NV12 bridge).
    if let Some(c) = clip {
        frame = frame.child(
            el().w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .native_surface(c.surface(), SurfaceFit::Fit),
        );
    }

    // 3. Error fallback (if codec/network fails, offer a direct Open button).
    if let VideoState::Failed(err) = &state {
        let mut err_box = col()
            .px(16.0)
            .py(12.0)
            .gap(8.0)
            .center()
            .radius(12.0)
            .fill(Color::BLACK.alpha(0.72))
            .child(
                text(format!("Couldn't play video ({err})"))
                    .font(t.ty.small)
                    .color(Color::WHITE),
            );
        if crate::download::open_original_url(s, &a.url).is_some() {
            let open_raw = a.url.clone();
            err_box = err_box.child(
                row()
                    .h(32.0)
                    .px(12.0)
                    .radius(16.0)
                    .center()
                    .fill(Color::WHITE.alpha(0.18))
                    .hover_fill(Color::WHITE.alpha(0.28))
                    .role("button")
                    .label("Open video in Zo")
                    .focusable(true)
                    .on_press_tx(move |s: &mut State, tx| {
                        crate::download::open_original(s, &open_raw, tx);
                    })
                    .child(text("Open video").font(t.ty.small_strong).color(Color::WHITE)),
            );
        }
        return frame.child(err_box);
    }

    // 4. Center play indicator when paused/idle, or subtle loading pill while buffering.
    if !is_playing {
        frame = frame.child(
            row()
                .size(54.0, 54.0)
                .radius(27.0)
                .center()
                .fill(Color::BLACK.alpha(0.56))
                .border(1.0, Color::WHITE.alpha(0.24))
                .child(icon(&glyphs::PLAY_FILLED, 22.0).color(Color::WHITE).ml(2.0)),
        );
    } else if state == VideoState::Loading && !has_frame {
        frame = frame.child(
            row()
                .px(12.0)
                .py(6.0)
                .radius(14.0)
                .fill(Color::BLACK.alpha(0.62))
                .child(text("Loading…").font(t.ty.tiny).color(Color::WHITE)),
        );
    }

    // 5. Controls: compact duration badge when untouched; full interactive scrub/mute/expand bar once engaged.
    if engaged {
        let bar = video_controls_bar(
            s,
            &url,
            Some((expand_items, gallery_index)),
            t,
        );
        frame = frame.child(
            col()
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .justify_end()
                .child(bar),
        );
    } else {
        let pill_label = duration
            .map(video::format_time)
            .unwrap_or_else(|| "Video".into());
        frame = frame.child(
            row()
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .items_end()
                .justify_end()
                .padding(10.0)
                .child(
                    row()
                        .h(24.0)
                        .px(8.0)
                        .gap(4.0)
                        .radius(12.0)
                        .center_y()
                        .fill(Color::BLACK.alpha(0.62))
                        .border(1.0, Color::WHITE.alpha(0.16))
                        .child(icon(&glyphs::FILM, 12.0).color(Color::WHITE))
                        .child(text(pill_label).font(t.ty.tiny).color(Color::WHITE)),
                ),
        );
    }

    frame
}

/// Shared native-feeling bottom control bar (Play/Pause, live scrub bar, time, Mute, optional Expand).
pub(crate) fn video_controls_bar(
    s: &State,
    raw_url: &str,
    expand: Option<(Vec<MediaItem>, usize)>,
    t: &Theme,
) -> El {
    let clip = s.videos.get(raw_url);
    let is_playing = clip.is_some_and(|c| c.is_playing());
    let is_muted = clip.is_none_or(|c| c.muted());
    let duration = clip.and_then(|c| c.duration());
    let current = s
        .videos
        .scrub_target(raw_url)
        .unwrap_or_else(|| clip.map(|c| c.time()).unwrap_or(0.0));
    let progress = match duration {
        Some(d) if d > 0.0 => (current / d).clamp(0.0, 1.0) as f32,
        _ => 0.0,
    };

    let play_url = raw_url.to_owned();
    let mute_url = raw_url.to_owned();
    let scrub_url = raw_url.to_owned();

    let time_str = match duration {
        Some(d) => format!("{} / {}", video::format_time(current), video::format_time(d)),
        None => video::format_time(current),
    };

    let filled_grow = progress.max(0.001);
    let remain_grow = (1.0 - progress).max(0.001);

    let scrub_bar = row()
        .key(format!("video/scrub/{raw_url}"))
        .grow(1.0)
        .shrink()
        .min_w(44.0)
        .h(28.0)
        .center_y()
        .role("slider")
        .label("Seek video")
        .touch_drags_at_once()
        .claims_drag_axis(true)
        .on_press(|_: &mut State| {})
        .on_drag(move |s: &mut State, d: &mut Drag, tx| {
            let Some(dur) = s.videos.get(&scrub_url).and_then(|c| c.duration()) else {
                return;
            };
            let frac = (d.x / d.w.max(1.0)).clamp(0.0, 1.0) as f64;
            let target = frac * dur;
            match d.phase {
                Phase::Down => {
                    d.data = s.videos.get(&scrub_url).map(|c| c.time() as f32).unwrap_or(0.0);
                    video::seek(s, &scrub_url, target, true);
                }
                Phase::Move => {
                    video::seek(s, &scrub_url, target, true);
                    tx.instant();
                }
                Phase::Up => {
                    let final_t = if d.cancelled() { f64::from(d.data) } else { target };
                    video::seek(s, &scrub_url, final_t, false);
                }
            }
        })
        .child(
            row()
                .w_full()
                .h(4.0)
                .radius(2.0)
                .center_y()
                .fill(Color::WHITE.alpha(0.28))
                .child(
                    el().grow(filled_grow)
                        .min_w(0.0)
                        .h(4.0)
                        .radius(2.0)
                        .fill(Color::WHITE),
                )
                .child(
                    el().size(11.0, 11.0)
                        .radius(5.5)
                        .fill(Color::WHITE),
                )
                .child(el().grow(remain_grow).min_w(0.0).h(4.0)),
        );

    let mut bar = row()
        .w_full()
        .px(10.0)
        .pt(18.0)
        .pb(8.0)
        .gap(8.0)
        .center_y()
        .linear_gradient(
            std::f32::consts::PI,
            [
                (0.0, Color::BLACK.alpha(0.0)),
                (0.45, Color::BLACK.alpha(0.42)),
                (1.0, Color::BLACK.alpha(0.78)),
            ],
        )
        .on_press(|_: &mut State| {})
        .child(
            row()
                .key(format!("video/play/{raw_url}"))
                .size(30.0, 30.0)
                .radius(15.0)
                .center()
                .fill(Color::WHITE.alpha(0.16))
                .hover_fill(Color::WHITE.alpha(0.28))
                .role("button")
                .label(if is_playing { "Pause" } else { "Play" })
                .focusable(true)
                .on_press(move |s: &mut State| {
                    video::toggle_play(s, &play_url);
                })
                .child(
                    icon(
                        if is_playing {
                            &glyphs::PAUSE
                        } else {
                            &glyphs::PLAY_FILLED
                        },
                        14.0,
                    )
                    .color(Color::WHITE),
                ),
        )
        .child(scrub_bar)
        .child(
            text(time_str)
                .font(t.ty.tiny)
                .color(Color::WHITE.alpha(0.9)),
        )
        .child(
            row()
                .key(format!("video/mute/{raw_url}"))
                .size(30.0, 30.0)
                .radius(15.0)
                .center()
                .fill(Color::WHITE.alpha(0.14))
                .hover_fill(Color::WHITE.alpha(0.26))
                .role("button")
                .label(if is_muted { "Unmute" } else { "Mute" })
                .focusable(true)
                .on_press(move |s: &mut State| {
                    video::toggle_mute(s, &mute_url);
                })
                .child(
                    icon(
                        if is_muted {
                            &glyphs::VOLUME_OFF
                        } else {
                            &glyphs::VOLUME
                        },
                        15.0,
                    )
                    .color(Color::WHITE),
                ),
        );

    if let Some((items, idx)) = expand {
        bar = bar.child(
            row()
                .key(format!("video/expand/{raw_url}"))
                .size(30.0, 30.0)
                .radius(15.0)
                .center()
                .fill(Color::WHITE.alpha(0.14))
                .hover_fill(Color::WHITE.alpha(0.26))
                .role("button")
                .label("Expand video")
                .focusable(true)
                .on_press(move |s: &mut State| {
                    s.modal = Some(Modal::Media {
                        items: items.clone(),
                        index: idx,
                    });
                })
                .child(icon(&glyphs::EXPAND, 14.0).color(Color::WHITE)),
        );
    }

    bar
}

/// Full-screen video stage rendered inside `Modal::Media`, sharing the inline clip seamlessly.
pub(crate) fn lightbox_video_stage(s: &State, item: &MediaItem, t: &Theme) -> El {
    let url = item.url.clone();
    let toggle_url = item.url.clone();
    let clip = s.videos.get(&item.url);
    let is_playing = clip.is_some_and(|c| c.is_playing());
    let has_frame = clip.is_some_and(|c| c.has_frame());

    let mut stage = col()
        .key(format!("lightbox/video/{}", item.url))
        .w_full()
        .h_full()
        .min_h(0.0)
        .radius(14.0)
        .continuous_corners()
        .clip_rounded(14.0)
        .fill(Color::BLACK)
        .center()
        .on_press(move |s: &mut State| {
            video::toggle_play(s, &toggle_url);
        });

    if !has_frame
        && let Some(poster) = &item.poster
        && let Some(photo) = s.photos.get(poster).filter(|p| p.size().is_some())
    {
        stage = stage.child(
            el().w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .pixels_fit(photo.pixels(), SurfaceFit::Fit),
        );
    }
    if let Some(c) = clip {
        stage = stage.child(
            el().w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .native_surface(c.surface(), SurfaceFit::Fit),
        );
    }
    if !is_playing {
        stage = stage.child(
            row()
                .size(64.0, 64.0)
                .radius(32.0)
                .center()
                .fill(Color::BLACK.alpha(0.56))
                .border(1.0, Color::WHITE.alpha(0.24))
                .child(icon(&glyphs::PLAY_FILLED, 26.0).color(Color::WHITE).ml(2.0)),
        );
    }

    stage.child(
        col()
            .w_full()
            .h_full()
            .absolute(0.0, 0.0)
            .justify_end()
            .child(video_controls_bar(s, &url, None, t)),
    )
}

pub(crate) fn file_attachment(s: &State, a: &Artifact, t: &Theme) -> El {
    let glyph = if a.is_video() {
        &glyphs::FILM
    } else if a
        .mime_type
        .as_deref()
        .is_some_and(|m| m.starts_with("audio/"))
    {
        &glyphs::MUSIC
    } else if a.mime_type.as_deref() == Some("application/pdf") {
        &glyphs::PDF
    } else {
        &glyphs::FILE
    };
    let mut meta = Vec::new();
    if let Some(mime) = &a.mime_type
        && let Some(sub) = mime.split('/').nth(1)
    {
        meta.push(sub.to_uppercase());
    }
    if let Some(size) = a.size {
        meta.push(format_bytes(size));
    }
    let mut card = row()
        .key(format!("att/{}", a.id))
        .w_full()
        .px(12.0)
        .py(10.0)
        .gap(10.0)
        .center_y()
        .radius(12.0)
        .fill(t.raised)
        .border(1.0, t.line)
        .hover_fill(Theme::mix(t.text, 0.06, t.raised))
        .role("button")
        .label(a.name.clone())
        .focusable(true)
        .child(
            row()
                .size(36.0, 36.0)
                .radius(8.0)
                .center()
                .fill(t.canvas)
                .border(1.0, t.line)
                .child(icon(glyph, 18.0).color(t.text)),
        )
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(1.0)
                .child(
                    text(if a.name.is_empty() {
                        "Attachment".into()
                    } else {
                        a.name.clone()
                    })
                    .font(t.ty.small_strong)
                    .color(t.text)
                    .truncate(),
                )
                .child(if meta.is_empty() {
                    el()
                } else {
                    text(meta.join(" · "))
                        .font(t.ty.tiny)
                        .color(t.muted)
                        .truncate()
                }),
        )
        .child(icon(&glyphs::ARROW, 16.0).color(t.muted));
    if crate::download::open_original_url(s, &a.url).is_some() {
        let open_raw = a.url.clone();
        card = card.on_press_tx(move |s: &mut State, tx| {
            crate::download::open_original(s, &open_raw, tx);
        });
    }
    card
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

pub use ui_kit::zo_resource_meta;

fn knowledge_thumbnail(res: &Reference, workspace: &str) -> Option<String> {
    // The Knowledge route serves original bytes. Only load small raster images
    // through the signed-in viewer's session, never a user-supplied remote URL.
    let safe_id = |s: &str| {
        !s.is_empty()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    };
    (res.available
        && res.resource_type.as_deref() == Some("file")
        && matches!(
            res.mime_type.as_deref(),
            Some("image/png" | "image/jpeg" | "image/webp")
        )
        && matches!(res.size, Some(1..=2_097_152))
        && safe_id(&res.id)
        && safe_id(workspace))
    .then(|| format!("/knowledge/{}?workspace={workspace}", res.id))
}

fn resource_card(s: &State, res: &Reference, t: &Theme) -> El {
    let url = s
        .net
        .as_ref()
        .and_then(|net| net.client.id())
        .and_then(|workspace| knowledge_thumbnail(res, workspace));
    let thumbnail = url
        .as_ref()
        .and_then(|url| s.photos.get(url))
        .filter(|photo| photo.size().is_some())
        .map(|photo| {
            el().w_full()
                .h_full()
                .pixels_fit(photo.pixels(), SurfaceFit::Fill)
        });
    let card = ui_kit::resource_preview(res, t, thumbnail, open_reference(res));
    if let Some(url) = url {
        card.on_mount(move |s: &mut State, _| crate::photos::request(s, &url))
    } else {
        card
    }
}

fn space_resource(res: &Reference) -> feed_model::SpaceResource {
    feed_model::SpaceResource {
        id: res.id.clone(),
        label: res.label.clone(),
        resource_type: res.resource_type.clone().unwrap_or_default(),
        description: res.description.clone(),
        detail: res.detail.clone(),
        href: res.href.clone(),
    }
}

fn open_reference(res: &Reference) -> impl Fn(&mut State, &mut rune::Tx) + 'static {
    let resource = space_resource(res);
    move |s: &mut State, tx| s.open_resource(&resource, tx)
}

fn agent_reply_warning(
    s: &State,
    post_id: &str,
    failed: &[&feed_model::AgentReply],
    t: &Theme,
) -> El {
    let key = format!("agent-err:{post_id}");
    let open = s.expanded.contains(&key);
    let names: Vec<&str> = failed.iter().map(|r| r.name.as_str()).collect();
    let label = format!("{} couldn’t reply", names.join(", "));
    let mut out = col().w_full().mt(4.0).gap(4.0).child(
        row()
            .key(format!("post/{post_id}/agent-issue"))
            .gap(6.0)
            .py(4.0)
            .center_y()
            .role("button")
            .label(label.clone())
            .focusable(true)
            .on_press(move |s: &mut State| {
                if !s.expanded.remove(&key) {
                    s.expanded.insert(key.clone());
                }
            })
            .child(icon(&glyphs::ALERT, 15.0).color(t.warning))
            .child(text(label).font(t.ty.small).color(t.muted)),
    );
    if open {
        for r in failed {
            let reason = r
                .reason
                .as_deref()
                .unwrap_or("This agent couldn’t answer right now.");
            out = out.child(
                text(format!("{}: {reason}", r.name))
                    .font(t.ty.tiny)
                    .color(t.muted)
                    .wrap()
                    .pl(21.0),
            );
        }
    }
    out
}

/// Tray-with-up-arrow share icon (mirror of `glyphs::DOWNLOAD`, Hugeicons 1.8 stroke style).
static SHARE_OUT: Icon = Icon {
    name: "zf-share-out",
    view: 24.0,
    body: r##"<path d="M2.99969 17.0002C2.99969 17.9302 2.99969 18.3952 3.10192 18.7767C3.37932 19.8119 4.18796 20.6206 5.22324 20.898C5.60474 21.0002 6.06972 21.0002 6.99969 21.0002L16.9997 21.0002C17.9297 21.0002 18.3947 21.0002 18.7762 20.898C19.8114 20.6206 20.6201 19.8119 20.8975 18.7767C20.9997 18.3952 20.9997 17.9302 20.9997 17.0002" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" fill="none"/><path d="M16.4998 7.50016C16.4998 7.50016 13.1856 3.00016 11.9997 3.00016C10.8139 3.00016 7.49976 7.50016 7.49976 7.50016M11.9997 4.00016V15.5002" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" fill="none"/>"##,
};

/// Like, like-count (opens Likes dialog), reply, and share.
fn actions(s: &State, post: &Post, t: &Theme, place: Place) -> El {
    let liked = s.is_liked(post);
    let likes = s.likes(post);
    let id = post.id.clone();
    let likes_pid = post.id.clone();
    let root = post.root_id.clone();
    let reply_pid = post.id.clone();
    let can_reply = post.destination.can_post;
    let ink = if liked { t.liked } else { t.muted };

    // Give each group the same outer padding. Only the count that exists takes up space.
    let pad = 8.0;
    let count_gap = 5.0;
    let mut bar = row().w_full().mt(6.0).center_y().child(
        row()
            .key(format!("post/{}/like", post.id))
            .h(40.0)
            .pl(pad)
            .pr(if likes > 0 { 2.0 } else { pad })
            .ml(-pad)
            .center_y()
            .role("button")
            .label(if liked { "Unlike" } else { "Like" })
            .checked(liked)
            .focusable(true)
            .on_press(move |s: &mut State| s.toggle_like(&id))
            .child(
                icon(
                    if liked {
                        &glyphs::HEART_FILLED
                    } else {
                        &glyphs::HEART
                    },
                    20.0,
                )
                .color(ink),
            ),
    );
    if likes > 0 {
        bar = bar.child(
            row()
                .key(format!("post/{}/likes-btn", post.id))
                .h(40.0)
                .pl(count_gap - 2.0)
                .pr(pad)
                .center_y()
                .role("button")
                .label(format!("See who liked this Post ({likes})"))
                .focusable(true)
                .on_press(move |s: &mut State| s.open_likes(&likes_pid))
                .child(
                    text(likes.to_string())
                        .key(format!("post/{}/like-count", post.id))
                        .font(t.ty.small)
                        .color(ink),
                ),
        );
    }

    let mut reply_btn = row()
        .key(format!("post/{}/reply", post.id))
        .h(40.0)
        .px(pad)
        .gap(count_gap)
        .center_y()
        .role("button")
        .label(if can_reply { "Reply" } else { "View replies" })
        .focusable(true)
        .child(icon(&glyphs::REPLY, 20.0).color(t.muted));
    if post.replies > 0 {
        reply_btn = reply_btn.child(
            text(post.replies.to_string())
                .key(format!("post/{}/reply-count", post.id))
                .font(t.ty.small)
                .color(t.muted),
        );
    }
    reply_btn = reply_btn.on_press_tx(move |s: &mut State, tx| {
        if matches!(place, Place::Focus | Place::Reply) && can_reply {
            s.open_inline_reply(&reply_pid);
            tx.focus_when_shown("reply/input", false);
        } else {
            s.open_thread(&root);
        }
    });

    let mut out = bar.child(reply_btn);
    let share_pid = post.id.clone();
    out = out.child(
        row()
            .key(format!("post/{}/share", post.id))
            .h(40.0)
            .px(pad)
            .center_y()
            .role("button")
            .label("Share")
            .focusable(true)
            .on_press(move |s: &mut State| {
                s.close_popovers();
                s.modal = Some(Modal::SharePost {
                    post_id: share_pid.clone(),
                });
            })
            .child(icon(&SHARE_OUT, 20.0).color(t.muted)),
    );
    out = out.child(el().grow(1.0));
    if let Some(via) = post.agent_response()
        && let Some(model) = via.session_model.as_deref()
    {
        let mut details = format!("Session model {model}");
        if let Some(time) = &via.replied_at {
            details.push_str(&format!(
                " · {} UTC",
                feed_model::format_event_time(time, None)
            ));
        }
        out = out.child(
            text(model.to_owned())
                .key(format!("post/{}/session-model", post.id))
                .font(t.ty.meta)
                .color(t.muted)
                .shrink()
                .truncate()
                .role("button")
                .focusable(true)
                .label(details.clone())
                .on_press(move |s: &mut State| s.show_notice(details.clone())),
        );
    }
    if post.activity_source().is_some() {
        let publisher = post.author.name.clone();
        out = out.child(
            text("Zo activity")
                .key(format!("post/{}/source", post.id))
                .font(t.ty.meta)
                .color(t.muted)
                .shrink()
                .truncate()
                .role("button")
                .focusable(true)
                .label(format!("Zo activity imported by {publisher}"))
                .on_press(move |s: &mut State| {
                    s.show_notice(format!("Imported by {publisher} from Zo activity."))
                }),
        );
    }
    if let Some(ch_kind) = post.channel_kind() {
        let ch_name = match ch_kind {
            "imessage" => "iMessage",
            "whatsapp" => "WhatsApp",
            "slack" => "Slack",
            other => other,
        };
        out = out.child(
            row()
                .key(format!("post/{}/via-channel", post.id))
                .w(30.0)
                .center()
                .label(format!("Sent via {ch_name}"))
                .child(channel_badge(ch_kind, 20.0)),
        );
    }
    if post.edited_at.is_some() {
        out = out.child(
            text("Edited")
                .key(format!("post/{}/edited", post.id))
                .font(t.ty.meta)
                .color(t.muted)
                .ml(6.0),
        );
    }
    out
}

// ---------------------------------------------------------------------------
// Open Graph link detection, stripping & preview cards
// ---------------------------------------------------------------------------

fn trim_link_punctuation(raw: &str) -> &str {
    let mut url = raw.trim_end_matches(['.', ',', ';', '!', '?']);
    for (open, close) in [('(', ')'), ('[', ']')] {
        while url.ends_with(close) && url.matches(close).count() > url.matches(open).count() {
            url = &url[..url.len() - 1];
        }
    }
    url.trim_end_matches(['.', ',', ';', '!', '?'])
}

fn url_parts(url: &str) -> Option<(&str, &str)> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let (authority, path_and_query) = match rest.find(['/', '?', '#']) {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.is_empty() || authority.contains('@') || authority.contains(':') {
        return None;
    }
    let host = authority.trim_end_matches('.');
    if !host.contains('.') || host.starts_with('.') {
        return None;
    }
    Some((host, path_and_query))
}

/// Finds byte ranges of bare `http://` / `https://` URLs outside backticks and Markdown `[text](url)`.
fn bare_link_spans(text: &str) -> Vec<(usize, usize, String)> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut in_code = false;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'`' {
            in_code = !in_code;
            i += 1;
            continue;
        }
        if !in_code && (bytes[i..].starts_with(b"https://") || bytes[i..].starts_with(b"http://")) {
            let preceded_by_md_link = i >= 2 && bytes[i - 1] == b'(' && bytes[i - 2] == b']';
            let preceded_by_word = i > 0
                && !bytes[i - 1].is_ascii_whitespace()
                && !matches!(bytes[i - 1], b'(' | b'[' | b'<' | b'"' | b'\'' | b':');
            let mut end = i;
            while end < bytes.len() {
                let b = bytes[end];
                if b.is_ascii_whitespace() || b < 0x20 || matches!(b, b'<' | b'>' | b'"') {
                    break;
                }
                end += 1;
            }
            if !preceded_by_md_link && !preceded_by_word {
                let trimmed = trim_link_punctuation(&text[i..end]);
                if url_parts(trimmed).is_some() {
                    out.push((i, i + trimmed.len(), trimmed.to_owned()));
                }
            }
            i = end;
            continue;
        }
        i += 1;
    }
    out
}

/// Up to three distinct bare public URLs in a Post's text.
pub fn links_in_text(text: &str) -> Vec<String> {
    let mut seen = Vec::new();
    for (_, _, url) in bare_link_spans(text) {
        if !seen.contains(&url) {
            seen.push(url);
            if seen.len() == 3 {
                break;
            }
        }
    }
    seen
}

/// Removes bare previewed links from Post text so the OG preview card replaces the raw URL.
pub fn strip_previewed_links(text: &str, previewed: &[String]) -> String {
    if previewed.is_empty() {
        return text.to_owned();
    }
    let bytes = text.as_bytes();
    let spans: Vec<(usize, usize)> = bare_link_spans(text)
        .into_iter()
        .filter(|(_, _, u)| previewed.contains(u))
        .map(|(mut s, mut e, _)| {
            if s > 0 && bytes[s - 1] == b'(' && e < bytes.len() && bytes[e] == b')' {
                s -= 1;
                e += 1;
            }
            if s > 0
                && bytes[s - 1] == b' '
                && e < bytes.len()
                && matches!(bytes[e], b'.' | b',' | b';' | b'!' | b'?')
            {
                s -= 1;
            }
            (s, e)
        })
        .collect();
    if spans.is_empty() {
        return text.to_owned();
    }
    let mut stripped = String::with_capacity(text.len());
    let mut cursor = 0;
    for (s, e) in spans {
        let start = s.max(cursor);
        stripped.push_str(&text[cursor..start]);
        cursor = e.max(start);
    }
    stripped.push_str(&text[cursor..]);

    let mut lines: Vec<String> = Vec::new();
    for line in stripped.split('\n') {
        let mut collapsed = String::with_capacity(line.len());
        let mut prev_space = false;
        for ch in line.trim().chars() {
            if ch == ' ' || ch == '\t' {
                if !prev_space {
                    collapsed.push(' ');
                    prev_space = true;
                }
            } else {
                collapsed.push(ch);
                prev_space = false;
            }
        }
        let cleaned = collapsed.trim();
        let empty = cleaned.is_empty()
            || cleaned
                .chars()
                .all(|c| matches!(c, '.' | ',' | ';' | ':' | '!'));
        if empty {
            if !lines.is_empty() && !lines.last().is_some_and(String::is_empty) {
                lines.push(String::new());
            }
        } else {
            lines.push(cleaned.to_owned());
        }
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    lines.join("\n")
}

fn short_link(url: &str) -> String {
    let Some((host, rest)) = url_parts(url) else {
        return url.to_owned();
    };
    let clean_host = host
        .strip_prefix("www.")
        .or_else(|| host.strip_prefix("m."))
        .unwrap_or(host);
    let path = rest.split(['?', '#']).next().unwrap_or("");
    if path.is_empty() || path == "/" {
        clean_host.to_owned()
    } else {
        format!("{clean_host}{path}")
    }
}

fn fallback_link_preview(url: &str) -> feed_client::LinkPreview {
    let Some((host_raw, rest)) = url_parts(url) else {
        return feed_client::LinkPreview {
            url: url.to_owned(),
            title: url.to_owned(),
            ..Default::default()
        };
    };
    let host_lc = host_raw.to_lowercase();
    let host = host_lc
        .strip_prefix("www.")
        .or_else(|| host_lc.strip_prefix("m."))
        .or_else(|| host_lc.strip_prefix("mobile."))
        .unwrap_or(&host_lc);
    let path = rest.split(['?', '#']).next().unwrap_or("");

    if host == "youtu.be" || host == "youtube.com" || host == "youtube-nocookie.com" {
        return feed_client::LinkPreview {
            url: url.to_owned(),
            title: "YouTube video".into(),
            site_name: Some("YouTube".into()),
            kind: Some("video".into()),
            action_label: Some("Watch video".into()),
            ..Default::default()
        };
    }
    if matches!(
        host,
        "x.com"
            | "twitter.com"
            | "fxtwitter.com"
            | "vxtwitter.com"
            | "fixupx.com"
            | "fixvx.com"
    ) {
        let segs: Vec<&str> = path.trim_start_matches('/').split('/').collect();
        let handle = if segs.len() >= 3
            && (segs[1].eq_ignore_ascii_case("status") || segs[1].eq_ignore_ascii_case("statuses"))
            && !segs[0].eq_ignore_ascii_case("i")
            && !segs[0].is_empty()
        {
            Some(segs[0])
        } else {
            None
        };
        let is_status = handle.is_some()
            || (segs.len() >= 3
                && segs[0].eq_ignore_ascii_case("i")
                && (segs[1].eq_ignore_ascii_case("status")
                    || segs[1].eq_ignore_ascii_case("statuses")))
            || (segs.len() >= 4
                && segs[0].eq_ignore_ascii_case("i")
                && segs[1].eq_ignore_ascii_case("web")
                && (segs[2].eq_ignore_ascii_case("status")
                    || segs[2].eq_ignore_ascii_case("statuses")));
        if is_status {
            return feed_client::LinkPreview {
                url: url.to_owned(),
                title: handle.map_or_else(|| "Post on X".into(), |h| format!("Post by @{h}")),
                site_name: Some("X".into()),
                kind: Some("post".into()),
                author: handle.map(|h| format!("@{h}")),
                author_handle: handle.map(|h| format!("@{h}")),
                action_label: Some("View post".into()),
                ..Default::default()
            };
        }
    }
    if host == "tiktok.com" || host.ends_with(".tiktok.com") {
        return feed_client::LinkPreview {
            url: url.to_owned(),
            title: "TikTok video".into(),
            site_name: Some("TikTok".into()),
            kind: Some("video".into()),
            action_label: Some("Watch video".into()),
            ..Default::default()
        };
    }
    if host == "maps.google.com" || host == "maps.app.goo.gl" {
        return feed_client::LinkPreview {
            url: url.to_owned(),
            title: "Location on Google Maps".into(),
            site_name: Some("Google Maps".into()),
            kind: Some("place".into()),
            action_label: Some("Open in Google Maps".into()),
            ..Default::default()
        };
    }
    feed_client::LinkPreview {
        url: url.to_owned(),
        title: host.to_owned(),
        site_name: Some(host.to_owned()),
        ..Default::default()
    }
}

fn link_preview_card(
    s: &State,
    post_id: &str,
    idx: usize,
    url: &str,
    t: &Theme,
    phone: bool,
) -> El {
    let fallback = fallback_link_preview(url);
    let state = s.link_previews.get(url);
    let (meta, loading, unavailable_only) = match state {
        Some(crate::LinkPreviewState::Ready(p)) => {
            let unavailable_only = p.unavailable && p.kind.is_none() && fallback.kind.is_none();
            let merged = feed_client::LinkPreview {
                url: url.to_owned(),
                title: if p.title.is_empty() {
                    fallback.title.clone()
                } else {
                    p.title.clone()
                },
                description: p.description.clone().filter(|d| !d.is_empty()),
                image: p.image.clone().filter(|i| !i.is_empty()),
                image_width: p.image_width,
                image_height: p.image_height,
                site_name: p
                    .site_name
                    .clone()
                    .filter(|s| !s.is_empty())
                    .or(fallback.site_name.clone()),
                kind: p.kind.clone().or(fallback.kind.clone()),
                author: p
                    .author
                    .clone()
                    .filter(|a| !a.is_empty())
                    .or(fallback.author.clone()),
                author_handle: p
                    .author_handle
                    .clone()
                    .filter(|h| !h.is_empty())
                    .or(fallback.author_handle.clone()),
                author_avatar: p.author_avatar.clone().filter(|a| !a.is_empty()),
                media_kind: p.media_kind.clone().filter(|m| !m.is_empty()),
                published_at: p.published_at.clone().filter(|d| !d.is_empty()),
                quote_author: p.quote_author.clone().filter(|a| !a.is_empty()),
                quote_text: p.quote_text.clone().filter(|q| !q.is_empty()),
                action_label: p.action_label.clone().or(fallback.action_label.clone()),
                unavailable: p.unavailable,
            };
            (merged, false, unavailable_only)
        }
        Some(crate::LinkPreviewState::Loading) => (fallback, true, false),
        Some(crate::LinkPreviewState::Failed) => {
            let unavailable_only = fallback.kind.is_none();
            (fallback, false, unavailable_only)
        }
        None => (fallback, false, false),
    };

    if meta.kind.as_deref() == Some("post") {
        return x_post_preview_card(s, post_id, idx, url, &meta, loading, t, phone);
    }

    let href = url.to_owned();
    let short = short_link(url);
    if unavailable_only {
        return row()
            .key(format!("post/{post_id}/link/{idx}"))
            .w_full()
            .px(12.0)
            .py(10.0)
            .gap(8.0)
            .center_y()
            .radius(12.0)
            .continuous_corners()
            .border(1.0, t.line)
            .fill(t.surface)
            .hover_fill(t.hover)
            .role("link")
            .label(short.clone())
            .focusable(true)
            .on_press_tx(move |_: &mut State, tx| {
                tx.open_url(&href).ok();
            })
            .child(icon(&glyphs::LINK, 15.0).color(t.link))
            .child(
                text(short)
                    .font(t.ty.small_strong)
                    .color(t.link)
                    .truncate()
                    .grow(1.0)
                    .shrink(),
            )
            .child(icon(&glyphs::EXTERNAL, 13.0).color(t.muted));
    }

    let kind_icon = match meta.kind.as_deref() {
        Some("video") => &glyphs::PLAY,
        Some("place") => &glyphs::MAP,
        Some("post") => &glyphs::REPLY,
        _ => &glyphs::GLOBE,
    };

    let card = col()
        .key(format!("post/{post_id}/link/{idx}"))
        .w_full()
        .padding(1.0)
        .radius(14.0)
        .continuous_corners()
        .border(1.0, t.line)
        .fill(t.surface)
        .hover_fill(t.hover)
        .role("link")
        .label(format!("{} — {short}", meta.title))
        .focusable(true)
        .on_press_tx(move |_: &mut State, tx| {
            tx.open_url(&href).ok();
        });

    let mut inner = col()
        .w_full()
        .radius(13.0)
        .continuous_corners()
        .clip_rounded(13.0);

    if let Some(img_url) = &meta.image {
        if !s.photos_asked.contains(img_url) {
            let reload_url = img_url.clone();
            inner = inner.child(
                el().key(format!("lp-reload/{post_id}/{idx}"))
                    .size(0.0, 0.0)
                    .on_mount(move |s: &mut State, _| {
                        crate::photos::request(s, &reload_url);
                    }),
            );
        }
        let cached = s.photos.get(img_url);
        let photo = cached.filter(|p| p.size().is_some());
        let failed = cached.is_some_and(|p| p.error().is_some());
        let valid_dims = meta
            .image_width
            .zip(meta.image_height)
            .filter(|(w, h)| *w > 0 && *h > 0);
        let cover_h = if let Some((pw, ph)) =
            valid_dims.or_else(|| photo.and_then(|p| p.size()).map(|[w, h]| (w, h)))
        {
            let card_w: f32 = if phone { 320.0 } else { 520.0 };
            (card_w * (ph as f32 / pw as f32)).clamp(150.0, if phone { 210.0 } else { 260.0 })
        } else if phone {
            184.0
        } else {
            224.0
        };
        if photo.is_some() || (valid_dims.is_some() && !failed) {
            let copy_target = crate::media_copy::CopyTarget::from_image_url(img_url, &meta.title);
            let mut cover = col()
                .w_full()
                .h(cover_h)
                .fill(t.raised)
                .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                .on_secondary_press(move |s: &mut State, press, tx| {
                    crate::media_copy::open_menu(s, copy_target.clone(), press, tx);
                });
            if let Some(photo) = photo {
                cover = cover.child(
                    el().w_full()
                        .h_full()
                        .pixels_fit(photo.pixels(), SurfaceFit::Fill),
                );
            }
            if meta.kind.as_deref() == Some("video") {
                cover = cover.child(
                    row().absolute(0.0, 0.0).w_full().h_full().center().child(
                        row()
                            .size(48.0, 48.0)
                            .radius(24.0)
                            .center()
                            .fill(Color::BLACK.alpha(0.62))
                            .border(1.0, Color::WHITE.alpha(0.22))
                            .child(icon(&glyphs::PLAY, 20.0).color(Color::WHITE).ml(2.0)),
                    ),
                );
            }
            inner = inner.child(cover);
        }
    }

    let site = meta.site_name.clone().unwrap_or_else(|| short.clone());
    let mut eyebrow = row()
        .w_full()
        .gap(6.0)
        .center_y()
        .child(icon(kind_icon, 13.0).color(t.muted))
        .child(text(site).font(t.ty.tiny).color(t.muted).truncate());
    if let Some(author) = &meta.author
        && meta.kind.as_deref() != Some("post")
    {
        eyebrow = eyebrow
            .child(text("·").font(t.ty.tiny).color(t.muted))
            .child(
                text(author.clone())
                    .font(t.ty.tiny)
                    .color(t.muted)
                    .truncate()
                    .grow(1.0)
                    .shrink(),
            );
    } else if loading {
        eyebrow = eyebrow
            .child(text("·").font(t.ty.tiny).color(t.muted))
            .child(text("Loading preview…").font(t.ty.tiny).color(t.muted));
    }

    let mut content = col()
        .w_full()
        .px(13.0)
        .py(11.0)
        .gap(4.0)
        .child(eyebrow)
        .child(
            text(meta.title.clone())
                .font(t.ty.name)
                .color(t.text)
                .max_lines(2)
                .wrap(),
        );
    if let Some(desc) = &meta.description {
        content = content.child(
            text(desc.clone())
                .font(t.ty.small)
                .color(t.muted)
                .max_lines(3)
                .wrap(),
        );
    }
    let footer = meta.action_label.clone().unwrap_or(short);
    content = content.child(
        text(footer)
            .font(t.ty.tiny)
            .color(t.muted)
            .truncate()
            .mt(2.0),
    );

    card.child(inner.child(content))
}

#[allow(clippy::too_many_arguments)]
fn x_post_preview_card(
    s: &State,
    post_id: &str,
    idx: usize,
    url: &str,
    meta: &feed_client::LinkPreview,
    loading: bool,
    t: &Theme,
    phone: bool,
) -> El {
    let href = url.to_owned();
    let short = short_link(url);
    let display_name = meta
        .author
        .as_deref()
        .filter(|a| !a.is_empty())
        .or(meta.author_handle.as_deref().filter(|h| !h.is_empty()))
        .unwrap_or("Post on X");
    let handle_distinct = meta
        .author_handle
        .as_deref()
        .filter(|h| !h.is_empty() && !h.eq_ignore_ascii_case(display_name));

    let avatar_size = 30.0;
    let avatar_el = if let Some(avatar_url) = &meta.author_avatar
        && let Some(photo) = s.photos.get(avatar_url).filter(|p| p.size().is_some())
    {
        row()
            .size(avatar_size, avatar_size)
            .radius(avatar_size / 2.0)
            .clip_rounded(avatar_size / 2.0)
            .child(
                el().size(avatar_size, avatar_size)
                    .pixels_fit(photo.pixels(), SurfaceFit::Fill),
            )
    } else {
        let letter = crate::avatar::initial(display_name.trim_start_matches('@'));
        row()
            .size(avatar_size, avatar_size)
            .radius(avatar_size / 2.0)
            .center()
            .fill(t.raised)
            .border(1.0, t.line)
            .child(text(letter).font(t.ty.small_strong).color(t.muted))
    };

    let mut sub_parts: Vec<&str> = Vec::new();
    if let Some(h) = handle_distinct {
        sub_parts.push(h);
    }
    if let Some(date) = meta.published_at.as_deref().filter(|d| !d.is_empty()) {
        sub_parts.push(date);
    } else if loading {
        sub_parts.push("Loading preview…");
    }

    let mut author_col = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(1.0)
        .child(
            text(display_name.to_owned())
                .font(t.ty.name)
                .color(t.text)
                .truncate(),
        );
    if !sub_parts.is_empty() {
        author_col = author_col.child(
            text(sub_parts.join(" · "))
                .font(t.ty.tiny)
                .color(t.muted)
                .truncate(),
        );
    }

    let x_badge = row()
        .h(22.0)
        .px(7.0)
        .radius(6.0)
        .center()
        .fill(t.raised)
        .child(text("X").font(t.ty.tiny).color(t.muted));

    let header = row()
        .w_full()
        .gap(9.0)
        .center_y()
        .child(avatar_el)
        .child(author_col)
        .child(x_badge);

    let mut body = col().w_full().px(14.0).py(12.0).gap(9.0).child(header);
    let reload_x_urls: Vec<String> = [meta.image.as_deref(), meta.author_avatar.as_deref()]
        .into_iter()
        .flatten()
        .filter(|u| !u.is_empty() && !s.photos_asked.contains(*u))
        .map(str::to_owned)
        .collect();
    if !reload_x_urls.is_empty() {
        body = body.child(
            el().key(format!("xp-reload/{post_id}/{idx}/{}", reload_x_urls.len()))
                .size(0.0, 0.0)
                .on_mount(move |s: &mut State, _| {
                    for url in &reload_x_urls {
                        crate::photos::request(s, url);
                    }
                }),
        );
    }

    // Show a dedicated heading for X Articles (when title isn't the generic "Post by ...").
    let is_generic_title = meta.title.is_empty()
        || meta.title.starts_with("Post by ")
        || meta.title == "Post on X";
    if !is_generic_title {
        body = body.child(
            text(meta.title.clone())
                .font(t.ty.body_strong)
                .color(t.text)
                .max_lines(2)
                .wrap(),
        );
    }

    if let Some(desc) = &meta.description {
        body = body.child(
            text(desc.clone())
                .font(t.ty.body)
                .color(t.text)
                .max_lines(8)
                .wrap(),
        );
    }

    if let Some(quote_text) = &meta.quote_text {
        let mut quote_box = col()
            .key(format!("post/{post_id}/link/{idx}/quote"))
            .w_full()
            .px(11.0)
            .py(9.0)
            .gap(3.0)
            .radius(10.0)
            .continuous_corners()
            .fill(t.raised)
            .border(1.0, t.line);
        if let Some(qa) = &meta.quote_author {
            quote_box = quote_box.child(
                text(qa.clone())
                    .font(t.ty.small_strong)
                    .color(t.text)
                    .truncate(),
            );
        }
        quote_box = quote_box.child(
            text(quote_text.clone())
                .font(t.ty.small)
                .color(t.muted)
                .max_lines(4)
                .wrap(),
        );
        body = body.child(quote_box);
    }

    if let Some(img_url) = &meta.image
        && let Some(photo) = s.photos.get(img_url).filter(|p| p.size().is_some())
    {
        let inner_w: f32 = if phone { 300.0 } else { 490.0 };
        let max_h: f32 = if phone { 260.0 } else { 340.0 };
        let media_h: f32 = match meta
            .image_width
            .zip(meta.image_height)
            .filter(|(w, h)| *w > 0 && *h > 0)
            .or_else(|| photo.size().map(|[w, h]| (w, h)))
        {
            Some((pw, ph)) if pw > 0 && ph > 0 => {
                (inner_w * (ph as f32 / pw as f32)).clamp(150.0, max_h)
            }
            _ => {
                if phone {
                    190.0
                } else {
                    240.0
                }
            }
        };
        let copy_target = crate::media_copy::CopyTarget::from_image_url(img_url, display_name);
        let mut media = col()
            .key(format!("post/{post_id}/link/{idx}/media"))
            .w_full()
            .h(media_h)
            .radius(10.0)
            .continuous_corners()
            .clip_rounded(10.0)
            .fill(t.raised)
            .border(1.0, t.line)
            .on_secondary_press(move |s: &mut State, press, tx| {
                crate::media_copy::open_menu(s, copy_target.clone(), press, tx);
            })
            .child(
                el().w_full()
                    .h_full()
                    .pixels_fit(photo.pixels(), SurfaceFit::Fill),
            );
        if meta.media_kind.as_deref() == Some("video") {
            media = media.child(
                row().absolute(0.0, 0.0).w_full().h_full().center().child(
                    row()
                        .size(48.0, 48.0)
                        .radius(24.0)
                        .center()
                        .fill(Color::BLACK.alpha(0.62))
                        .border(1.0, Color::WHITE.alpha(0.22))
                        .child(icon(&glyphs::PLAY, 20.0).color(Color::WHITE).ml(2.0)),
                ),
            );
        }
        body = body.child(media);
    }

    let has_content =
        meta.description.is_some() || meta.image.is_some() || meta.quote_text.is_some();
    if !has_content {
        let hint = if loading {
            "Loading post…"
        } else {
            "Open post on X"
        };
        body = body.child(
            row()
                .w_full()
                .gap(5.0)
                .center_y()
                .child(text(hint).font(t.ty.small).color(t.muted))
                .child(icon(&glyphs::EXTERNAL, 12.0).color(t.muted)),
        );
    }

    col()
        .key(format!("post/{post_id}/link/{idx}"))
        .w_full()
        .radius(14.0)
        .continuous_corners()
        .border(1.0, t.line)
        .fill(t.surface)
        .hover_fill(t.hover)
        .role("link")
        .label(format!("{display_name} — {short}"))
        .focusable(true)
        .on_press_tx(move |_: &mut State, tx| {
            tx.open_url(&href).ok();
        })
        .child(body)
}

#[cfg(test)]
mod tests {
    use super::{link_tags, links_in_text, post_preview, strip_previewed_links};

    #[test]
    fn resource_mentions_are_inline_and_scoped_to_the_post() {
        let task: super::Reference = serde_json::from_value(serde_json::json!({
            "kind":"resource", "resourceType":"task", "id":"task", "label":"#12 · Launch notes",
            "href":"https://example.test/tasks/12"
        }))
        .unwrap();
        let file: super::Reference = serde_json::from_value(serde_json::json!({
            "kind":"resource", "resourceType":"file", "id":"file", "label":"Draft [v2]",
            "href":"https://example.test/draft"
        }))
        .unwrap();
        let render = |src| super::link_tags_resolved(src, &[], &[], &[&task, &file]);
        assert_eq!(
            render("See #12, #123 and `#12`. Read https://example.test/draft."),
            r"See [#12](zofeed:resource/0), #123 and `#12`. Read [Draft \[v2\]](zofeed:resource/1)."
        );
        assert_eq!(
            render("[Notes](https://example.test/tasks/12) or [#12](https://other.test/)"),
            "[Notes](zofeed:resource/0) or [#12](https://other.test/)"
        );
        assert_eq!(
            render("https://example.test/drafts"),
            "https://example.test/drafts"
        );
        assert_eq!(link_tags("See #12"), "See #12");
    }

    #[test]
    fn image_previews_use_only_small_visible_knowledge_files() {
        let mut res: super::Reference = serde_json::from_value(serde_json::json!({
            "kind":"resource", "resourceType":"file", "id":"kb_file", "mimeType":"image/png", "size":1024
        })).unwrap();
        let url = |r: &super::Reference| super::knowledge_thumbnail(r, "cloud");
        assert_eq!(
            url(&res).as_deref(),
            Some("/knowledge/kb_file?workspace=cloud")
        );
        res.available = false;
        assert!(url(&res).is_none());
        res.available = true;
        res.size = Some(10_000_000);
        assert!(url(&res).is_none());
        res.size = Some(1024);
        res.mime_type = Some("image/svg+xml".into());
        assert!(url(&res).is_none());
    }

    #[test]
    fn agent_model_fits_the_footer_and_is_hidden_after_an_edit() {
        for size in [(320., 812.), (1280., 900.)] {
            let mut state = crate::State::sample();
            let feed = state.feed.as_mut().unwrap();
            let mut post = feed.threads(None)[0].clone();
            post.author = feed.agents.first().unwrap().clone();
            post.text = "Try the park.".into();
            post.artifacts.clear();
            post.edited_at = None;
            post.via = Some(
                serde_json::from_value(serde_json::json!({
                    "kind": "agent", "sessionModel": "example-long-model-name-for-a-small-screen",
                    "repliedAt": "2026-01-01T12:00:00.000Z"
                }))
                .unwrap(),
            );
            let id = post.id.clone();
            assert!(post.agent_response().is_some());
            feed.posts = vec![post.clone()];
            post.edited_at = Some("2026-01-01T12:01:00.000Z".into());
            assert!(post.agent_response().is_none());
            let mut rt =
                rune::Runtime::new(state, crate::view, size, rune::Env::new(size.0 > 400., 2.));
            for _ in 0..10 {
                rt.frame(1. / 60.);
            }
            let label = rt.presented(&format!("post/{id}/session-model")).unwrap().0;
            let share = rt.presented(&format!("post/{id}/share")).unwrap().0;
            assert!(
                label[0] >= share[0] + share[2] && label[2] > 0. && label[0] + label[2] <= size.0,
                "{size:?}: {share:?} {label:?}"
            );
        }
    }

    #[test]
    fn activity_previews_fit_between_text_and_actions_on_phone_and_desktop() {
        for size in [(320., 812.), (375., 812.), (1280., 900.)] {
            let mut state = crate::State::sample();
            let feed = state.feed.as_mut().unwrap();
            let mut post = feed.threads(None)[0].clone();
            post.text = "Updated #12 in https://example.test/draft.".into();
            post.edited_at = None;
            post.via = Some(
                serde_json::from_value(serde_json::json!({
                    "kind":"zo_activity", "activity":{"sourceId":"source", "revision":post.revision}
                }))
                .unwrap(),
            );
            post.references = serde_json::from_value(serde_json::json!([
                {"kind":"resource","resourceType":"function","id":"source","label":"Updates"},
                {"kind":"resource","resourceType":"task","id":"ticket","label":"#12 · Review the new sign-in checklist before launch",
                    "status":{"label":"In progress","tone":"busy"},"detail":"Assigned to Alex Rivera"},
                {"kind":"resource","resourceType":"file","id":"draft","label":"Draft · Sign-in checklist",
                    "mimeType":"text/html","detail":"HTML · 4 KB","href":"https://example.test/draft"}
            ])).unwrap();
            post.artifacts.clear();
            let id = post.id.clone();
            feed.posts = vec![post];
            let mut rt =
                rune::Runtime::new(state, crate::view, size, rune::Env::new(size.0 > 400., 2.));
            for _ in 0..10 {
                rt.frame(1. / 60.);
            }
            assert!(rt.presented("res/source").is_none());
            assert!(rt.presented(&format!("post/{id}/link/0")).is_none());
            let task = rt.presented("res/ticket").unwrap().0;
            let file = rt.presented("res/draft").unwrap().0;
            let share = rt.presented(&format!("post/{id}/share")).unwrap().0;
            for card in [task, file] {
                assert!(
                    card[0] > 0. && card[0] + card[2] <= size.0 && card[3] >= 58.,
                    "{size:?}: {card:?}"
                );
            }
            assert!(task[1] + task[3] < file[1] && file[1] + file[3] <= share[1]);
            if size.0 == 320. {
                // The assignee wraps below the status on narrow phones.
                assert!(task[3] >= file[3] + 14.);
            }
            rt.click("res/draft");
            rt.frame(1. / 60.);
            assert!(rt.presented("resource/preview").is_some());
        }
    }

    #[test]
    fn editing_imported_activity_restores_the_publisher_and_marks_only_the_footer() {
        let mut state = crate::State::sample();
        let feed = state.feed.as_mut().unwrap();
        let mut post = feed.threads(None)[0].clone();
        let source = feed
            .actors
            .iter()
            .find(|a| a.is_agent() && a.id != post.author.id)
            .or_else(|| feed.agents.iter().find(|a| a.id != post.author.id))
            .unwrap();
        post.via = Some(
            serde_json::from_value(serde_json::json!({
                "kind":"zo_activity", "activity":{"sourceId":source.id, "revision":post.revision}
            }))
            .unwrap(),
        );
        post.text = "Published the launch notes.".into();
        post.edited_at = None;
        post.references = serde_json::from_value(serde_json::json!([
            {"kind":"resource","id":"sample","resourceType":"task","label":"Launch notes","available":true},
            {"kind":"resource","id":"hidden","resourceType":"file","label":"Restricted","available":false}
        ])).unwrap();
        post.artifacts.clear();
        post.likes = 12;
        post.replies = 3;
        assert_eq!(post.byline(Some(feed)), source.name);
        post.revision += 1;
        assert_eq!(post.byline(Some(feed)), post.author.name);
        post.revision -= 1;
        let id = post.id.clone();
        feed.posts = vec![post];
        let mut rt =
            rune::Runtime::new(state, crate::view, (375., 812.), rune::Env::new(false, 2.));
        for _ in 0..30 {
            rt.frame(1. / 60.);
        }
        assert!(rt.presented("res/sample").is_some());
        assert!(rt.presented("res/hidden").is_none());
        assert!(rt.presented(&format!("post/{id}/edited")).is_none());
        assert!(rt.presented(&format!("post/{id}/source")).is_some());
        rt.update(|s, _| {
            let p = &mut s.feed.as_mut().unwrap().posts[0];
            p.edited_at = Some(p.created_at.clone());
            assert_eq!(p.byline(None), p.author.name);
        });
        for _ in 0..30 {
            rt.frame(1. / 60.);
        }
        assert!(rt.presented(&format!("post/{id}/source")).is_none());
        let rect = |key: &str| rt.presented(&format!("post/{id}/{key}")).unwrap().0;
        let edit = rect("edited");
        let share = rect("share");
        assert!(edit[0] >= share[0] + share[2] && edit[0] + edit[2] <= 375.);
        assert!((edit[1] + edit[3] / 2. - share[1] - share[3] / 2.).abs() < 1.);
    }

    #[test]
    fn post_actions_keep_equal_gaps_after_each_icon_and_its_own_count() {
        let mut state = crate::State::sample();
        let feed = state.feed.as_mut().unwrap();
        let mut post = feed.threads(None)[0].clone();
        post.text = "Hello".into();
        post.references.clear();
        post.artifacts.clear();
        let id = post.id.clone();
        feed.posts = vec![post];
        let mut rt =
            rune::Runtime::new(state, crate::view, (390., 844.), rune::Env::new(false, 2.));
        for (likes, replies) in [(0, 0), (0, 1), (1, 0), (0, 12), (123, 4), (1, 2345)] {
            rt.update(|s, _| {
                let post = &mut s.feed.as_mut().unwrap().posts[0];
                post.likes = likes;
                post.liked = false;
                post.replies = replies;
            });
            for _ in 0..30 {
                rt.frame(1. / 60.);
            }
            let icon_x =
                |action: &str| rt.presented(&format!("post/{id}/{action}")).unwrap().0[0] + 8.;
            let group_end = |action: &str, has_count: bool| {
                let end = icon_x(action) + 20.;
                let count = rt.presented(&format!("post/{id}/{action}-count"));
                assert_eq!(count.is_some(), has_count);
                if let Some((rect, _)) = count {
                    assert!((rect[0] - end - 5.).abs() < 0.6);
                    rect[0] + rect[2]
                } else {
                    end
                }
            };
            let first = icon_x("reply") - group_end("like", likes > 0);
            let second = icon_x("share") - group_end("reply", replies > 0);
            assert!(
                (first - 16.).abs() < 0.6 && (second - 16.).abs() < 0.6,
                "{first} vs {second}"
            );
            assert_eq!(
                rt.presented(&format!("post/{id}/likes-btn")).is_some(),
                likes > 0
            );
        }
    }

    #[test]
    fn tags_become_links() {
        assert_eq!(
            link_tags("@sam_okafor can you? #launch"),
            "[@sam_okafor](zofeed:actor/sam_okafor) can you? [launch](zofeed:tag/launch)"
        );
        assert_eq!(
            link_tags("email me at a@b.test, item #1, code `@ignored`"),
            "email me at a@b.test, item #1, code `@ignored`"
        );
    }

    #[test]
    fn truncates_long_posts() {
        assert!(post_preview("short post").is_none());
        let long = "line\n".repeat(12);
        assert!(post_preview(&long).is_some());
    }

    #[test]
    fn extracts_and_strips_bare_links_while_keeping_markdown_links() {
        let solo = "https://example.test/products/voltra";
        let links = links_in_text(solo);
        assert_eq!(links, vec!["https://example.test/products/voltra"]);
        assert_eq!(strip_previewed_links(solo, &links), "");

        let solo_dot = "https://example.test/products/voltra.";
        let links = links_in_text(solo_dot);
        assert_eq!(links, vec!["https://example.test/products/voltra"]);
        assert_eq!(strip_previewed_links(solo_dot, &links), "");

        let inline = "cool prototype https://example.test/demo.";
        let links = links_in_text(inline);
        assert_eq!(links, vec!["https://example.test/demo"]);
        assert_eq!(strip_previewed_links(inline, &links), "cool prototype.");

        let parens = "See (https://example.test/demo) for details";
        let links = links_in_text(parens);
        assert_eq!(links, vec!["https://example.test/demo"]);
        assert_eq!(strip_previewed_links(parens, &links), "See for details");

        let multiline = "really like this\n\nhttps://x.com/alex/status/123456";
        let links = links_in_text(multiline);
        assert_eq!(links, vec!["https://x.com/alex/status/123456"]);
        assert_eq!(strip_previewed_links(multiline, &links), "really like this");

        let md = "Check [this guide](https://example.test/guide) out";
        assert!(links_in_text(md).is_empty());

        let utf8 = "Good breakdown — 🚀 see https://example.test/café too";
        let links = links_in_text(utf8);
        assert_eq!(links, vec!["https://example.test/café"]);
        assert_eq!(
            strip_previewed_links(utf8, &links),
            "Good breakdown — 🚀 see too"
        );
    }

    #[test]
    fn renders_rich_x_post_preview_cards_and_recognizes_x_hosts() {
        let fb1 = super::fallback_link_preview("https://fxtwitter.com/alex_rivera/status/12345");
        assert_eq!(fb1.kind.as_deref(), Some("post"));
        assert_eq!(fb1.author_handle.as_deref(), Some("@alex_rivera"));

        let fb2 = super::fallback_link_preview("https://x.com/i/status/12345");
        assert_eq!(fb2.kind.as_deref(), Some("post"));
        assert_eq!(fb2.author_handle, None);

        let fb3 = super::fallback_link_preview("https://twitter.com/sam/statuses/98765/photo/1");
        assert_eq!(fb3.kind.as_deref(), Some("post"));
        assert_eq!(fb3.author_handle.as_deref(), Some("@sam"));

        let mut s = crate::State::sample();
        let x_url = "https://x.com/alex_rivera/status/1900000000000000099";
        let home = s.feed.as_ref().unwrap().home_id.clone();
        s.feed.as_mut().unwrap().posts.clear();
        s.sample_create_post(x_url.into(), &home, None, Vec::new());
        let post_id = s.feed.as_ref().unwrap().posts[0].id.clone();
        s.link_previews.insert(
            x_url.into(),
            crate::LinkPreviewState::Ready(feed_client::LinkPreview {
                url: x_url.into(),
                title: "Post by Alex Rivera".into(),
                description: Some("First line.\n\nSecond line.".into()),
                site_name: Some("X".into()),
                kind: Some("post".into()),
                author: Some("Alex Rivera".into()),
                author_handle: Some("@alex_rivera".into()),
                published_at: Some("Dec 9, 2026".into()),
                quote_author: Some("Sam Okafor @sam_okafor".into()),
                quote_text: Some("Quoted note".into()),
                ..Default::default()
            }),
        );

        let mut rt = rune::Runtime::new(s, crate::view, (1280.0, 860.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);
        assert!(rt.presented(&format!("post/{post_id}/link/0")).is_some());
        assert!(rt.presented(&format!("post/{post_id}/link/0/quote")).is_some());
    }

    #[test]
    fn single_newlines_in_post_text_render_on_separate_lines() {
        let share_top = |body: &str| {
            let mut state = crate::State::sample();
            let feed = state.feed.as_mut().unwrap();
            let mut post = feed.threads(None)[0].clone();
            post.text = body.into();
            post.references.clear();
            post.artifacts.clear();
            let id = post.id.clone();
            feed.posts = vec![post];
            let mut rt = rune::Runtime::new(
                state,
                crate::view,
                (1280.0, 900.0),
                rune::Env::new(true, 2.0),
            );
            for _ in 0..10 {
                rt.frame(1.0 / 60.0);
            }
            rt.presented(&format!("post/{id}/share")).unwrap().0[1]
        };

        let single_line = share_top("New members: 1 New users: 8 Total users: 12");
        let three_lines = share_top("New members: 1\nNew users: 8\nTotal users: 12");
        // Two extra body lines (21 px each) push the action bar down by ~42 px.
        assert!(
            three_lines - single_line >= 36.0,
            "expected three lines to push the action bar down: single={single_line}, multi={three_lines}"
        );
    }
}
