//! What each route shows inside the frame.

use feed_model::{Actor, ActorKind, FeedState, Post, relative_time};
use rune::{El, col, el, icon, row, text, text_input};

use crate::avatar::{avatar, verified};
use crate::post::{Place, post_card};
use crate::shell::rule;
use crate::{Route, State, Theme, glyphs};

pub fn screen(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    match &s.route {
        Route::Feed => col().w_full().child(intake(s, feed, t, phone)).child(posts(
            s,
            feed.threads(None),
            t,
            phone,
            "Nothing here yet.",
        )),
        Route::Profile(id) => profile(s, feed, t, phone, id),
        Route::Thread(id) => thread(s, feed, t, phone, id),
        Route::Activity => activity(s, feed, t, phone),
        Route::Spaces => spaces(s, feed, t, phone),
        Route::Contacts => contacts(s, feed, t, phone),
        Route::Search => search(s, feed, t, phone),
    }
}

fn gutter(t: &Theme, phone: bool) -> f32 {
    if phone { 16.0 } else { t.size.gutter }
}

/// The web's "What's new?" row at the top of a feed.
fn intake(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    row()
        .key("intake")
        .w_full()
        .px(gutter(t, phone))
        .py(16.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .role("button")
        .label("New post")
        .focusable(true)
        .on_press(|s: &mut State| {
            s.notice =
                Some("Writing Posts isn't in this app yet. Post from the web for now.".into());
        })
        .child(avatar(s, &feed.me, t.size.avatar, t))
        .child(
            row()
                .grow(1.0)
                .min_h(40.0)
                .center_y()
                .child(text("What’s new?").font(t.ty.body).color(t.muted)),
        )
        .child(
            row()
                .min_h(38.0)
                .px(18.0)
                .radius(10.0)
                .center()
                .border(1.0, t.line)
                .hover_fill(t.raised)
                .child(text("Post").font(t.ty.body_strong).color(t.text)),
        )
}

fn posts(s: &State, list: Vec<&Post>, t: &Theme, phone: bool, empty: &str) -> El {
    let mut out = col().w_full();
    if list.is_empty() {
        return out.child(empty_note(empty, t));
    }
    for post in list {
        out = out
            .child(post_card(s, post, t, Place::Feed, phone))
            .child(rule(t));
    }
    out
}

fn empty_note(message: &str, t: &Theme) -> El {
    col().w_full().py(48.0).px(24.0).items_center().child(
        text(message.to_owned())
            .font(t.ty.body)
            .color(t.muted)
            .wrap(),
    )
}

fn profile(s: &State, feed: &FeedState, t: &Theme, phone: bool, id: &str) -> El {
    let Some(actor) = feed.actor(id) else {
        return empty_note("This profile is unavailable.", t);
    };
    let mut info = col().gap(4.0).grow(1.0).shrink().min_w(0.0).child(
        row()
            .gap(6.0)
            .center_y()
            .child(
                text(actor.name.clone())
                    .font(t.ty.large_title)
                    .color(t.text)
                    .wrap(),
            )
            .child(if actor.verified {
                verified(t, 20.0)
            } else {
                el()
            }),
    );
    let kind = match actor.kind {
        ActorKind::Space if actor.home => "Home Space".to_owned(),
        ActorKind::Space => "Space".to_owned(),
        ActorKind::Agent => format!("@{} · Agent", actor.handle),
        _ => format!("@{}", actor.handle),
    };
    info = info.child(text(kind).font(t.ty.meta).color(t.muted));
    if !actor.bio.is_empty() {
        info = info.child(
            text(actor.bio.clone())
                .font(t.ty.body)
                .color(t.text)
                .wrap()
                .mt(6.0),
        );
    }
    let header = row()
        .key("profile/header")
        .w_full()
        .px(gutter(t, phone))
        .py(24.0)
        .gap(16.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(info)
        .child(avatar(s, actor, if phone { 64.0 } else { 84.0 }, t));
    let list = if actor.is_space() {
        feed.threads(Some(id))
    } else {
        feed.posts_by(id)
    };
    let mut page = col().w_full().child(header);
    if actor.is_space() && actor.can_post {
        page = page.child(intake(s, feed, t, phone));
    }
    page.child(posts(s, list, t, phone, "No Posts here yet."))
}

fn thread(s: &State, feed: &FeedState, t: &Theme, phone: bool, id: &str) -> El {
    let Some(post) = feed.post(id) else {
        return empty_note("This Post is unavailable.", t);
    };
    let mut list = col()
        .w_full()
        .child(post_card(s, post, t, Place::Focus, phone))
        .child(rule(t));
    for reply in feed.replies(id) {
        list = list
            .child(post_card(s, reply, t, Place::Reply, phone))
            .child(rule(t));
    }
    list
}

/// The web's notification rows: avatar, title, body, "Workspace · Space · 3h", unread dot.
fn activity(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let mut list = col().w_full();
    if feed.notifications.is_empty() {
        return list.child(empty_note("No activity yet.", t));
    }
    for n in &feed.notifications {
        let post_id = n.post_id.clone();
        let mut meta = vec![feed.studio_name.clone()];
        if let Some(post) = n.post_id.as_deref().and_then(|id| feed.post(id)) {
            meta.push(post.destination.name.clone());
        }
        meta.push(relative_time(&n.created_at, s.now_ms));
        let mut lines = col().grow(1.0).shrink().min_w(0.0).gap(2.0).child(
            text(n.title.clone())
                .font(rune::TextStyle {
                    line_height: 20.0,
                    weight: if n.read { 500.0 } else { 600.0 },
                    ..t.ty.body
                })
                .color(t.text)
                .wrap(),
        );
        if let Some(body) = &n.body {
            lines = lines.child(
                text(body.clone())
                    .font(rune::TextStyle {
                        size: 14.0,
                        line_height: 19.0,
                        ..t.ty.body
                    })
                    .color(t.text.alpha(0.85))
                    .max_lines(2),
            );
        }
        lines = lines.child(text(meta.join(" · ")).font(t.ty.small).color(t.muted));
        let mut item = row()
            .key(format!("activity/{}", n.id))
            .w_full()
            .px(gutter(t, phone))
            .py(16.0)
            .gap(14.0)
            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
            .role("button")
            .label(n.title.clone())
            .focusable(true)
            .hover_fill(t.hover)
            .child(avatar(s, &n.actor, t.size.avatar, t))
            .child(lines);
        if !n.read {
            item = item.child(
                col()
                    .h_full()
                    .center()
                    .child(el().size(8.0, 8.0).radius(4.0).fill(t.link)),
            );
        }
        if let Some(id) = post_id {
            item = item.on_press(move |s: &mut State| {
                // A reply opens the thread it belongs to.
                let root = s
                    .feed
                    .as_ref()
                    .and_then(|f| f.post(&id))
                    .map_or_else(|| id.clone(), |p| p.root_id.clone());
                s.go(Route::Thread(root));
            });
        }
        list = list.child(item);
    }
    list
}

/// A row in a list of Spaces or people: avatar, name, a second line, an arrow.
fn actor_row(s: &State, actor: &Actor, subtitle: String, t: &Theme, phone: bool, key: &str) -> El {
    let id = actor.id.clone();
    let mut name = row().gap(6.0).center_y().child(
        text(actor.name.clone())
            .font(t.ty.name)
            .color(t.text)
            .truncate(),
    );
    if actor.verified {
        name = name.child(verified(t, 16.0));
    }
    let mut info = col().grow(1.0).shrink().min_w(0.0).gap(1.0).child(name);
    if !subtitle.is_empty() {
        info = info.child(text(subtitle).font(t.ty.small).color(t.muted).truncate());
    }
    row()
        .key(format!("{key}/{}", actor.id))
        .w_full()
        .px(gutter(t, phone))
        .py(12.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .role("button")
        .label(actor.name.clone())
        .focusable(true)
        .hover_fill(t.hover)
        .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
        .child(avatar(s, actor, t.size.avatar, t))
        .child(info)
        .child(icon(&glyphs::ARROW, 18.0).color(t.muted))
}

fn spaces(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let mut list = col().w_full();
    for space in feed.spaces() {
        list = list.child(actor_row(s, space, space.bio.clone(), t, phone, "spaces"));
    }
    list
}

fn contacts(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let mut list = col().w_full();
    for actor in feed.contacts() {
        let subtitle = if actor.is_agent() {
            format!("@{} · Agent", actor.handle)
        } else {
            format!("@{}", actor.handle)
        };
        list = list.child(actor_row(s, actor, subtitle, t, phone, "contacts"));
    }
    list
}

/// Searches what this app has read: Spaces, people and agents by name, Posts by their text.
fn search(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let field = row()
        .key("search/box")
        .w_full()
        .h(44.0)
        .px(14.0)
        .gap(10.0)
        .center_y()
        .radius(12.0)
        .fill(t.raised)
        .child(icon(&glyphs::SEARCH, 18.0).color(t.muted))
        .child(
            text_input(&s.search, t.ty.body)
                .key("search/input")
                .label("Search")
                .placeholder("Search Spaces, people and Posts", t.muted)
                .color(t.text)
                .grow(1.0)
                .on_edit(|s: &mut State| &mut s.search),
        );
    let mut page = col()
        .w_full()
        .child(col().w_full().px(gutter(t, phone)).py(16.0).child(field));
    let query = s.search.text.trim().to_lowercase();
    if query.is_empty() {
        return page;
    }
    let actors: Vec<&Actor> = feed
        .spaces()
        .into_iter()
        .chain(feed.contacts())
        .filter(|a| {
            a.name.to_lowercase().contains(&query) || a.handle.to_lowercase().contains(&query)
        })
        .collect();
    for actor in &actors {
        let subtitle = if actor.is_space() {
            "Space".to_owned()
        } else {
            format!("@{}", actor.handle)
        };
        page = page.child(actor_row(s, actor, subtitle, t, phone, "search/actor"));
    }
    let found: Vec<&Post> = feed
        .posts
        .iter()
        .filter(|p| p.text.to_lowercase().contains(&query))
        .collect();
    if actors.is_empty() && found.is_empty() {
        return page.child(empty_note("Nothing matches that in what's loaded.", t));
    }
    page.child(posts(s, found, t, phone, ""))
}
