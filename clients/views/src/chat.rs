//! One Space per channel, one root per message. Replies stay in the thread.
use feed_core::model::{Actor, FeedState, Post, relative_time};
use feed_ui::{ClientView, State, Theme, components::*, glyphs};
use rune::{El, ScrollSpec, col, icon, row, text, text_input};

pub struct Chat;

impl ClientView for Chat {
    const NAME: &'static str = "Chat";
    const PAGE: feed_ui::HomePage = feed_ui::HomePage::BySpace;

    fn home(s: &State, feed: &FeedState, t: &Theme, width: f32) -> El {
        let compact = width < 720.;
        let mut view = col()
            .w_full()
            .grow(1.)
            .min_h(0.)
            .child(super::header(Self::NAME, feed, t));
        let spaces = feed.spaces();
        let active = spaces
            .iter()
            .copied()
            .find(|a| Some(&a.id) == s.selected_space.as_ref())
            .or_else(|| spaces.first().copied());
        let Some(space) = active else {
            return view.child(
                text("No Spaces available")
                    .font(t.ty.body)
                    .color(t.muted)
                    .padding(20.),
            );
        };
        let mut choices = if compact {
            row().gap(6.).px(10.).center_y()
        } else {
            col().w_full().padding(12.).gap(3.)
        };
        for channel in spaces {
            let id = channel.id.clone();
            let selected = space.id == id;
            let ink = if selected { t.link } else { t.text };
            let mut choice = row()
                .key(format!("chat/space/{id}"))
                .center_y()
                .gap(7.)
                .h(40.)
                .px(12.)
                .radius(10.)
                .role("button")
                .label(channel.name.clone())
                .checked(selected)
                .focusable(true)
                .on_press(move |s: &mut State| s.select_space(&id))
                .child(text("#").font(t.ty.name).color(ink))
                .child(
                    text(channel.name.clone())
                        .font(t.ty.nav)
                        .color(ink)
                        .max_w(160.)
                        .truncate(),
                );
            if !compact {
                choice = choice.w_full();
            }
            choices = choices.child(if selected {
                choice.fill(t.mention_bg)
            } else {
                choice.hover_fill(t.hover)
            });
        }
        let pane = conversation(s, feed, space, t, compact);
        if compact {
            view = view
                .child(
                    row()
                        .key("chat/channels")
                        .w_full()
                        .h(54.)
                        .scroll_x()
                        .child(choices),
                )
                .child(pane);
        } else {
            view = view.child(
                row()
                    .w_full()
                    .grow(1.)
                    .min_h(0.)
                    .child(
                        col()
                            .key("chat/channels")
                            .w(224.)
                            .h_full()
                            .fill(t.surface)
                            .border_sides([0., 1., 0., 0.], t.line)
                            .scroll(ScrollSpec::default())
                            .child(choices),
                    )
                    .child(pane),
            );
        }
        view
    }
}

fn conversation(s: &State, feed: &FeedState, space: &Actor, t: &Theme, compact: bool) -> El {
    let mut messages = col()
        .w_full()
        .px(if compact { 14. } else { 24. })
        .py(12.)
        .gap(12.);
    if feed.next_cursor.is_some() {
        messages = messages.child(super::more(s, t));
    }
    let posts: Vec<_> = feed
        .posts
        .iter()
        .rev()
        .filter(|p| !p.is_reply() && p.destination.id == space.id)
        .collect();
    let mut empty = posts.is_empty();
    if !empty {
        let theme = t.clone();
        messages = messages.child(post_rows(
            col().w_full().key(format!("chat/history/{}", space.id)),
            s,
            posts,
            110.,
            move |s, post| message(s, post, &theme, compact).py(6.),
        ));
    }
    for item in s.pending_in(&space.id) {
        empty = false;
        messages = messages.child(submission(s, feed, item, t, compact));
    }
    if empty {
        messages = messages.child(text("No messages here yet.").font(t.ty.body).color(t.muted));
    }
    let mut pane = col()
        .grow(1.)
        .shrink()
        .min_w(0.)
        .min_h(0.)
        .h_full()
        .child(
            row()
                .h(48.)
                .px(18.)
                .center_y()
                .w_full()
                .border_sides([0., 0., 1., 0.], t.line)
                .child(
                    text(format!("# {}", space.name))
                        .font(t.ty.name)
                        .color(t.text)
                        .truncate(),
                ),
        )
        .child(
            col()
                .key(format!("chat/messages/{}", space.id))
                .w_full()
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec { stick_bottom: true })
                .child(messages),
        );
    let typing = feed
        .typing
        .as_ref()
        .filter(|typing| typing.space_id == space.id && !typing.names.is_empty());
    let status = if let Some(typing) = typing {
        format!(
            "{} {} typing…",
            typing.names.join(", "),
            if typing.names.len() == 1 { "is" } else { "are" }
        )
    } else if feed
        .posts
        .iter()
        .any(|p| p.destination.id == space.id && p.work_state.as_deref() == Some("running"))
    {
        "Agent working…".to_owned()
    } else {
        String::new()
    };
    pane = pane.child(
        row()
            .w_full()
            .h(20.)
            .px(16.)
            .child(text(status).font(t.ty.meta).color(t.muted).truncate()),
    );
    if !space.can_post {
        return pane.child(
            text("View only")
                .font(t.ty.small)
                .color(t.muted)
                .padding(16.),
        );
    }
    if s.quick_message.focused {
        let mut menu = col().w_full().px(16.);
        for entry in suggestions(s, feed, &s.quick_message).into_iter().take(4) {
            let (sigil, token, label) = match entry {
                SuggestionEntry::Mention(a) => ('@', a.handle.clone(), a.name.clone()),
                SuggestionEntry::Tag { name, token, .. } => ('#', token, name),
            };
            menu = menu.child(
                row()
                    .key(format!("chat/suggest/{sigil}{token}"))
                    .w_full()
                    .h(36.)
                    .center_y()
                    .hover_fill(t.hover)
                    .role("button")
                    .label(label.clone())
                    .focusable(true)
                    .child(
                        text(format!("{sigil}{token}   {label}"))
                            .font(t.ty.small)
                            .color(t.link)
                            .truncate(),
                    )
                    .on_press_tx(move |s: &mut State, tx| {
                        replace_active_token(&mut s.quick_message, sigil, &token);
                        tx.focus_when_shown("chat/input", false);
                    }),
            );
        }
        pane = pane.child(menu);
    }
    let space_id = space.id.clone();
    pane.child(
        col().w_full().padding(12.).child(
            row()
                .w_full()
                .center_y()
                .gap(6.)
                .radius(16.)
                .border(1., t.line)
                .fill(t.surface)
                .padding(5.)
                .child(
                    icon_button(
                        "chat/compose",
                        &glyphs::PLUS,
                        "Compose with files or widgets",
                        t,
                    )
                    .on_press(move |s: &mut State| s.open_new_composer(Some(space_id.clone()))),
                )
                .child(
                    text_input(&s.quick_message, t.ty.body)
                        .key("chat/input")
                        .single_line()
                        .label("Message")
                        .placeholder(format!("Message #{}", space.name), t.muted)
                        .color(t.text)
                        .grow(1.)
                        .shrink()
                        .min_w(0.)
                        .on_edit(|s: &mut State| &mut s.quick_message)
                        .on_input_change(State::message_edited)
                        .on_submit(|s: &mut State, _| s.send_message()),
                )
                .child(
                    row()
                        .key("chat/send")
                        .size(40., 40.)
                        .center()
                        .radius(12.)
                        .role("button")
                        .focusable(true)
                        .label("Send message")
                        .fill(if s.quick_message.text.trim().is_empty() {
                            t.raised
                        } else {
                            t.link
                        })
                        .child(icon(&glyphs::SEND, 20.).color(
                            if s.quick_message.text.trim().is_empty() {
                                t.muted
                            } else {
                                t.canvas
                            },
                        ))
                        .on_press_tx(|s: &mut State, tx| {
                            s.send_message();
                            tx.focus_when_shown("chat/input", false);
                        }),
                ),
        ),
    )
}

fn message(s: &State, post: &Post, t: &Theme, compact: bool) -> El {
    let mut heading = row()
        .gap(8.)
        .center_y()
        .w_full()
        .child(
            text(post.author.name.clone())
                .font(t.ty.name)
                .color(t.text)
                .shrink()
                .truncate(),
        )
        .child(
            text(relative_time(&post.created_at, s.now_ms))
                .font(t.ty.meta)
                .color(t.muted),
        );
    if post.work_state.as_deref() == Some("running") {
        heading = heading.child(text("Working…").font(t.ty.tiny).color(t.muted));
    }
    row()
        .key(format!("chat/message/{}", post.id))
        .w_full()
        .gap(10.)
        .child(avatar(s, &post.author, 34., t))
        .child(
            col()
                .grow(1.)
                .shrink()
                .min_w(0.)
                .gap(3.)
                .child(heading)
                .child(post_content(s, post, t, Place::Reply, compact))
                .child(super::discussion(post, t)),
        )
}
