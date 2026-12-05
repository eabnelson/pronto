//! The frame around the feed: the sidebar on a wide window, the tab bar on a narrow one, the
//! header, and the screens each route shows.

use feed_model::{Actor, FeedState, relative_time};
use rune::{Cx, El, Icon, ScrollSpec, col, el, icon, row, text};

use crate::post::{avatar, post_card};
use crate::{Route, State, Theme, glyphs};

pub fn app(s: &State, cx: &mut Cx<State>, t: &Theme) -> El {
    let (width, _) = cx.window_size();
    let wide = width >= t.size.wide_from;
    let [top, _, bottom, _] = cx.safe_area();
    let Some(feed) = &s.feed else {
        return col().w_full().h_full().center().fill(t.canvas).child(
            text("Couldn't read the feed.")
                .font(t.ty.body)
                .color(t.muted),
        );
    };
    let main = col()
        .key("main")
        .grow(1.0)
        .min_h(0.0)
        .h_full()
        .child(header(s, feed, t, wide, top))
        .child(page(s, feed, t, wide));
    if wide {
        row()
            .w_full()
            .h_full()
            .fill(t.canvas)
            .child(sidebar(s, feed, t, top))
            .child(main)
    } else {
        col()
            .w_full()
            .h_full()
            .fill(t.canvas)
            .child(main)
            .child(tab_bar(s, feed, t, bottom))
    }
}

fn title(s: &State, feed: &FeedState) -> String {
    match &s.route {
        Route::Feed => "Feed".into(),
        Route::Space(id) => feed
            .actor(id)
            .map_or_else(|| "Space".into(), |a| a.name.clone()),
        Route::Thread(_) => "Thread".into(),
        Route::Activity => "Activity".into(),
        Route::Spaces => "Spaces".into(),
    }
}

fn header(s: &State, feed: &FeedState, t: &Theme, wide: bool, top: f32) -> El {
    let back = !s.back.is_empty();
    let leading = if back {
        icon_button("back", &glyphs::BACK, "Back", t).on_press(|s: &mut State| s.go_back())
    } else {
        el().size(36.0, 36.0)
    };
    let mut bar = row()
        .key("header")
        .w_full()
        .h(if wide { 60.0 } else { 52.0 })
        .px(if wide { 16.0 } else { 8.0 })
        .center_y()
        .justify_between()
        .child(leading)
        .child(
            text(title(s, feed))
                .font(t.ty.title)
                .color(t.text)
                .role("heading"),
        )
        .child(el().size(36.0, 36.0));
    if !wide {
        bar = bar.mt(top);
    }
    col().w_full().child(bar).child(rule(t))
}

fn page(s: &State, feed: &FeedState, t: &Theme, wide: bool) -> El {
    let body = match &s.route {
        Route::Feed => feed_list(s, feed, t, None),
        Route::Space(id) => feed_list(s, feed, t, Some(id)),
        Route::Thread(id) => thread(s, feed, t, id),
        Route::Activity => activity(feed, s, t),
        Route::Spaces => spaces(feed, t),
    };
    // One column, centred, as wide as reads well.
    col()
        .key(format!("page/{:?}", s.route))
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .items_center()
        .child(
            col()
                .w_full()
                .max_w(t.size.column)
                .pb(if wide { 40.0 } else { 16.0 })
                .child(body),
        )
}

fn feed_list(s: &State, feed: &FeedState, t: &Theme, space: Option<&str>) -> El {
    let posts = feed.threads(space);
    let mut list = col().w_full();
    if let Some(id) = space
        && let Some(space) = feed.actor(id)
    {
        list = list.child(space_header(space, t));
    }
    if posts.is_empty() {
        return list.child(
            col()
                .w_full()
                .py(48.0)
                .items_center()
                .child(text("Nothing here yet.").font(t.ty.body).color(t.muted)),
        );
    }
    for post in posts {
        list = list.child(post_card(s, feed, post, t, true)).child(rule(t));
    }
    list
}

fn space_header(space: &Actor, t: &Theme) -> El {
    let mut info = col().gap(4.0).grow(1.0).shrink().child(
        text(space.name.clone())
            .font(t.ty.large_title)
            .color(t.text),
    );
    if !space.bio.is_empty() {
        info = info.child(
            text(space.bio.clone())
                .font(t.ty.body)
                .color(t.muted)
                .wrap(),
        );
    }
    col()
        .w_full()
        .child(
            row()
                .w_full()
                .px(t.size.gutter)
                .py(20.0)
                .gap(14.0)
                .center_y()
                .child(avatar(space, 56.0, t))
                .child(info),
        )
        .child(rule(t))
}

fn thread(s: &State, feed: &FeedState, t: &Theme, id: &str) -> El {
    let Some(post) = feed.post(id) else {
        return col().w_full().py(48.0).items_center().child(
            text("This Post is unavailable.")
                .font(t.ty.body)
                .color(t.muted),
        );
    };
    let mut list = col()
        .w_full()
        .child(post_card(s, feed, post, t, false))
        .child(rule(t));
    let replies = feed.replies(id);
    if !replies.is_empty() {
        list = list.child(
            row().w_full().px(t.size.gutter).py(12.0).child(
                text(format!(
                    "{} {}",
                    replies.len(),
                    if replies.len() == 1 {
                        "reply"
                    } else {
                        "replies"
                    }
                ))
                .font(t.ty.small_strong)
                .color(t.muted),
            ),
        );
    }
    for reply in replies {
        list = list
            .child(post_card(s, feed, reply, t, true))
            .child(rule(t));
    }
    list
}

fn activity(feed: &FeedState, s: &State, t: &Theme) -> El {
    let mut list = col().w_full();
    if feed.notifications.is_empty() {
        return list.child(
            col()
                .w_full()
                .py(48.0)
                .items_center()
                .child(text("No activity yet.").font(t.ty.body).color(t.muted)),
        );
    }
    for n in &feed.notifications {
        let post_id = n.post_id.clone();
        let mut lines = col().grow(1.0).shrink().gap(2.0).child(
            row()
                .w_full()
                .gap(6.0)
                .child(
                    text(n.title.clone())
                        .font(t.ty.body_strong)
                        .color(t.text)
                        .truncate(),
                )
                .child(
                    text(relative_time(&n.created_at, s.now_ms))
                        .font(t.ty.body)
                        .color(t.muted),
                ),
        );
        if let Some(body) = &n.body {
            lines = lines.child(
                text(body.clone())
                    .font(t.ty.body)
                    .color(t.muted)
                    .max_lines(2),
            );
        }
        let mut item = row()
            .key(format!("activity/{}", n.id))
            .w_full()
            .px(t.size.gutter)
            .py(14.0)
            .gap(12.0)
            .role("button")
            .label(n.title.clone())
            .focusable(true)
            .hover_fill(t.hover)
            .child(avatar(&n.actor, t.size.avatar, t))
            .child(lines);
        if !n.read {
            item = item.child(el().size(8.0, 8.0).radius(4.0).fill(t.link).mt(6.0));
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
        list = list.child(item).child(rule(t));
    }
    list
}

fn spaces(feed: &FeedState, t: &Theme) -> El {
    let mut list = col().w_full();
    for space in feed.spaces() {
        let id = space.id.clone();
        let mut info = col().grow(1.0).shrink().gap(2.0).child(
            text(space.name.clone())
                .font(t.ty.body_strong)
                .color(t.text),
        );
        if !space.bio.is_empty() {
            info = info.child(
                text(space.bio.clone())
                    .font(t.ty.small)
                    .color(t.muted)
                    .truncate(),
            );
        }
        list = list
            .child(
                row()
                    .key(format!("spaces/{}", space.id))
                    .w_full()
                    .px(t.size.gutter)
                    .py(12.0)
                    .gap(12.0)
                    .center_y()
                    .role("button")
                    .label(space.name.clone())
                    .focusable(true)
                    .hover_fill(t.hover)
                    .on_press(move |s: &mut State| s.go(Route::Space(id.clone())))
                    .child(avatar(space, 40.0, t))
                    .child(info)
                    .child(icon(&glyphs::ARROW, 16.0).color(t.muted)),
            )
            .child(rule(t));
    }
    list
}

/// The wide layout's left column: the workspace, the places to go, then the Spaces.
fn sidebar(s: &State, feed: &FeedState, t: &Theme, top: f32) -> El {
    let unread = feed.unread_notifications();
    let mut nav = col()
        .key("sidebar")
        .w(t.size.sidebar)
        .h_full()
        .pt(top + 18.0)
        .px(12.0)
        .gap(2.0)
        .scroll(ScrollSpec::default())
        .child(
            row().w_full().px(10.0).pb(14.0).gap(10.0).center_y().child(
                text(feed.studio_name.clone())
                    .font(t.ty.title)
                    .color(t.text)
                    .truncate(),
            ),
        )
        .child(
            nav_row(
                "nav/feed",
                &glyphs::HOME,
                "Feed",
                s.route == Route::Feed,
                None,
                t,
            )
            .on_press(|s: &mut State| s.go(Route::Feed)),
        )
        .child(
            nav_row(
                "nav/activity",
                &glyphs::BELL,
                "Activity",
                s.route == Route::Activity,
                (unread > 0).then_some(unread),
                t,
            )
            .on_press(|s: &mut State| s.go(Route::Activity)),
        )
        .child(
            nav_row(
                "nav/spaces",
                &glyphs::SPACES,
                "Spaces",
                s.route == Route::Spaces,
                None,
                t,
            )
            .on_press(|s: &mut State| s.go(Route::Spaces)),
        )
        .child(
            row()
                .w_full()
                .px(10.0)
                .pt(20.0)
                .pb(6.0)
                .child(text("Spaces").font(t.ty.section).color(t.muted)),
        );
    for space in feed.spaces() {
        let id = space.id.clone();
        let selected = s.route == Route::Space(space.id.clone());
        nav = nav.child(
            row()
                .key(format!("nav/space/{}", space.id))
                .w_full()
                .h(38.0)
                .px(10.0)
                .gap(10.0)
                .center_y()
                .radius(10.0)
                .role("button")
                .label(space.name.clone())
                .focusable(true)
                .fill(if selected {
                    t.raised
                } else {
                    rune::Color::TRANSPARENT
                })
                .hover_fill(if selected { t.raised } else { t.hover })
                .on_press(move |s: &mut State| s.go(Route::Space(id.clone())))
                .child(avatar(space, 24.0, t))
                .child(
                    text(space.name.clone())
                        .font(if selected {
                            t.ty.body_strong
                        } else {
                            t.ty.body
                        })
                        .color(t.text)
                        .truncate(),
                ),
        );
    }
    row()
        .h_full()
        .child(nav)
        .child(el().w(1.0).h_full().fill(t.line))
}

fn nav_row(
    key: &str,
    glyph: &'static Icon,
    label: &str,
    selected: bool,
    badge: Option<usize>,
    t: &Theme,
) -> El {
    let mut r = row()
        .key(key.to_owned())
        .w_full()
        .h(42.0)
        .px(10.0)
        .gap(12.0)
        .center_y()
        .radius(10.0)
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .fill(if selected {
            t.raised
        } else {
            rune::Color::TRANSPARENT
        })
        .hover_fill(if selected { t.raised } else { t.hover })
        .child(
            icon(if selected { solid(glyph) } else { glyph }, 22.0).color(if selected {
                t.text
            } else {
                t.muted
            }),
        )
        .child(
            text(label.to_owned())
                .font(if selected {
                    t.ty.body_strong
                } else {
                    t.ty.body
                })
                .color(t.text)
                .grow(1.0),
        );
    if let Some(n) = badge {
        r = r.child(count_badge(n, t));
    }
    r
}

fn count_badge(n: usize, t: &Theme) -> El {
    row()
        .h(18.0)
        .min_w(18.0)
        .px(5.0)
        .radius(9.0)
        .center()
        .fill(t.liked)
        .child(
            text(if n > 99 {
                "99+".to_owned()
            } else {
                n.to_string()
            })
            .font(t.ty.section)
            .color(rune::Color::WHITE),
        )
}

/// The narrow layout's bottom bar.
fn tab_bar(s: &State, feed: &FeedState, t: &Theme, bottom: f32) -> El {
    let unread = feed.unread_notifications();
    let in_feed = matches!(s.route, Route::Feed)
        || (matches!(s.route, Route::Thread(_)) && s.back.first() == Some(&Route::Feed));
    let in_spaces = matches!(s.route, Route::Spaces | Route::Space(_));
    let in_activity = s.route == Route::Activity;
    let tab = |key: &str, glyph: &'static Icon, label: &str, on: bool, badge: usize| {
        let mut mark = row().child(
            icon(if on { solid(glyph) } else { glyph }, 26.0).color(if on {
                t.text
            } else {
                t.muted
            }),
        );
        if badge > 0 {
            mark = mark.child(
                el().size(8.0, 8.0)
                    .radius(4.0)
                    .fill(t.liked)
                    .absolute(22.0, -1.0),
            );
        }
        col()
            .key(key.to_owned())
            .grow(1.0)
            .h(50.0)
            .center()
            .role("tab")
            .label(label.to_owned())
            .checked(on)
            .focusable(true)
            .child(mark)
    };
    col()
        .key("tabs")
        .w_full()
        .fill(t.canvas)
        .child(rule(t))
        .child(
            row()
                .w_full()
                .pb(bottom)
                .role("tablist")
                .child(
                    tab("tab/feed", &glyphs::HOME, "Feed", in_feed, 0)
                        .on_press(|s: &mut State| s.go(Route::Feed)),
                )
                .child(
                    tab("tab/spaces", &glyphs::SPACES, "Spaces", in_spaces, 0)
                        .on_press(|s: &mut State| s.go(Route::Spaces)),
                )
                .child(
                    tab(
                        "tab/activity",
                        &glyphs::BELL,
                        "Activity",
                        in_activity,
                        unread,
                    )
                    .on_press(|s: &mut State| s.go(Route::Activity)),
                ),
        )
}

pub fn icon_button(key: &str, glyph: &'static Icon, label: &str, t: &Theme) -> El {
    row()
        .key(key.to_owned())
        .size(36.0, 36.0)
        .radius(18.0)
        .center()
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .hover_fill(t.hover)
        .child(icon(glyph, 22.0).color(t.text))
}

pub fn rule(t: &Theme) -> El {
    el().w_full().h(1.0).fill(t.line).hairline()
}

/// The filled form of a glyph, for what is selected.
fn solid(glyph: &'static Icon) -> &'static Icon {
    match glyph.name {
        "zf-home" => &glyphs::HOME_FILLED,
        "zf-bell" => &glyphs::BELL_FILLED,
        "zf-spaces" => &glyphs::SPACES_FILLED,
        _ => glyph,
    }
}
