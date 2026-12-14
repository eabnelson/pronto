//! A board over the loaded workspace page. Moving a card moves its actual thread.
use feed_core::model::{FeedState, Post};
use feed_ui::{ClientView, Modal, State, Theme, components::*, glyphs};
use rune::{El, ScrollSpec, col, row, text};

pub struct Board;
impl ClientView for Board {
    const NAME: &'static str = "Board";
    const PAGE: feed_ui::HomePage = feed_ui::HomePage::Roots;
    fn home(s: &State, feed: &FeedState, t: &Theme, width: f32) -> El {
        let mut columns = row().h_full().gap(14.).padding(14.);
        let mut grouped = std::collections::HashMap::<&str, Vec<&Post>>::new();
        for post in feed.posts.iter().filter(|p| !p.is_reply()) {
            grouped.entry(&post.destination.id).or_default().push(post);
        }
        for space in feed.spaces() {
            let id = space.id.clone();
            let mut heading = row().center_y().h(52.).w_full().pl(14.).pr(4.).child(
                text(space.name.clone())
                    .font(t.ty.name)
                    .color(t.text)
                    .grow(1.)
                    .shrink()
                    .truncate(),
            );
            if space.can_post {
                heading = heading.child(
                    icon_button(&format!("board/new/{id}"), &glyphs::PLUS, "New card", t)
                        .on_press(move |s: &mut State| s.open_new_composer(Some(id.clone()))),
                );
            }
            let mut cards = col().w_full().px(10.).pb(14.).gap(10.);
            let mut empty = true;
            for item in s.pending_in(&space.id) {
                empty = false;
                cards = cards.child(submission(s, feed, item, t, true));
            }
            for post in grouped.remove(space.id.as_str()).unwrap_or_default() {
                empty = false;
                cards = cards.child(card(s, post, t));
            }
            if empty {
                cards = cards.child(
                    text("No recent cards")
                        .font(t.ty.small)
                        .color(t.muted)
                        .padding(8.),
                );
            }
            columns = columns.child(
                col()
                    .key(format!("board/space/{}", space.id))
                    .w((width - 44.).min(310.))
                    .h_full()
                    .radius(16.)
                    .fill(t.raised)
                    .child(heading)
                    .child(
                        col()
                            .key(format!("board/list/{}", space.id))
                            .w_full()
                            .min_h(0.)
                            .grow(1.)
                            .scroll(ScrollSpec::default())
                            .child(cards),
                    ),
            );
        }
        let mut page = col()
            .w_full()
            .grow(1.)
            .min_h(0.)
            .child(super::header(Self::NAME, feed, t))
            .child(
                row()
                    .key("board/columns")
                    .grow(1.)
                    .min_h(0.)
                    .w_full()
                    .scroll_x()
                    .child(columns),
            );
        if feed.next_cursor.is_some() {
            page = page.child(super::more(s, t));
        }
        page
    }
}

fn card(s: &State, post: &Post, t: &Theme) -> El {
    let id = post.id.clone();
    let mut by = row()
        .center_y()
        .gap(7.)
        .w_full()
        .child(avatar(s, &post.author, 23., t))
        .child(
            text(post.author.name.clone())
                .font(t.ty.small_strong)
                .color(t.text)
                .grow(1.)
                .shrink()
                .truncate(),
        );
    if post.can.r#move {
        let pid = post.id.clone();
        let space = post.destination.id.clone();
        by = by.child(
            icon_button(
                &format!("board/move/{pid}"),
                &glyphs::ARROW,
                "Move to another Space",
                t,
            )
            .on_press(move |s: &mut State| {
                s.modal = Some(Modal::MovePost {
                    post_id: pid.clone(),
                    current_space: space.clone(),
                })
            }),
        );
    }
    let summary = post_summary(post);
    let mut body = col()
        .key(format!("board/card/{id}"))
        .w_full()
        .radius(12.)
        .fill(t.canvas)
        .border(1., t.line)
        .hover_fill(t.hover)
        .padding(12.)
        .gap(6.)
        .role("button")
        .label("Open thread")
        .focusable(true)
        .on_press(move |s: &mut State| s.open_thread(&id))
        .child(by)
        .child(text(summary).font(t.ty.body).color(t.text).max_lines(5));
    if let Some(resource) = post.resources().next() {
        body = body.child(
            text(resource.label.clone())
                .font(t.ty.small_strong)
                .color(t.link)
                .truncate(),
        );
    }
    if !post.workspace_tags.is_empty() {
        let tags = post
            .workspace_tags
            .iter()
            .take(3)
            .map(|tag| format!("#{}", tag.name))
            .collect::<Vec<_>>()
            .join("  ");
        body = body.child(text(tags).font(t.ty.small).color(t.muted).truncate());
    }
    body.child(super::discussion(post, t))
}
