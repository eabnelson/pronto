//! The frame around the screens, as the web's studio-app lays it out.
//!
//! Wide (from 701 points): the sidebar's 68-point icon rail on the left, opening to 230 points
//! over the page while the pointer is on it; the 640-point feed column with its header and a
//! bordered panel; and from 1152 points "Recently used" on the right. Narrow: a top bar with
//! the menu, the title and your avatar, and a five-tab bar at the bottom.

use feed_model::FeedState;
use rune::{Color, Cx, El, Icon, ScrollSpec, col, el, icon, row, text};

use crate::avatar::avatar;
use crate::link::{self, Link};
use crate::screens;
use crate::{Appearance, Route, State, Theme, glyphs};

pub fn app(s: &State, cx: &mut Cx<State>, t: &Theme) -> El {
    let (width, _) = cx.window_size();
    let [top, _, bottom, _] = cx.safe_area();
    let Some(feed) = &s.feed else {
        return status(s, t, top);
    };
    let page = if width >= t.size.wide_from {
        wide(s, feed, t, width, top)
    } else {
        phone(s, feed, t, top, bottom)
    };
    let mut frame = row().w_full().h_full().fill(t.canvas).child(page);
    if let Some(notice) = &s.notice {
        frame = frame.child(toast(notice, t, width, top));
    }
    frame
}

fn wide(s: &State, feed: &FeedState, t: &Theme, width: f32, top: f32) -> El {
    let rail = t.size.rail;
    let recent = width >= t.size.recent_from;
    let column = t.size.column.min(width - rail - 48.0);
    let group = column + if recent { 24.0 + t.size.recent } else { 0.0 };
    // Centred on the window like the web, kept clear of the rail, and pulled left when
    // "Recently used" needs the room.
    let left = ((width - column) / 2.0)
        .min(width - 24.0 - group)
        .max(rail + 24.0);
    let mut main = row().w_full().h_full().child(el().w(left).h_full()).child(
        col()
            .key("column")
            .w(column)
            .h_full()
            .child(header(s, feed, t, top))
            .child(panel(s, feed, t)),
    );
    if recent {
        main = main.child(col().h_full().child(recently_used(s, feed, t, top)));
    }
    row()
        .w_full()
        .h_full()
        .child(main)
        .child(sidebar(s, feed, t, top, s.sidebar_open, false).absolute(0.0, 0.0))
}

fn header(s: &State, feed: &FeedState, t: &Theme, top: f32) -> El {
    let mut bar = row()
        .key("header")
        .w_full()
        .h(t.size.header)
        .mt(top)
        .px(24.0)
        .gap(8.0)
        .center_y();
    if !s.back.is_empty() {
        bar = bar.child(
            icon_button("back", &glyphs::BACK, "Back", t)
                .ml(-12.0)
                .on_press(|s: &mut State| s.go_back()),
        );
    }
    bar.child(
        text(title(s, feed))
            .font(t.ty.title)
            .color(t.text)
            .role("heading")
            .truncate(),
    )
}

/// The bordered, rounded panel the screens scroll in.
fn panel(s: &State, feed: &FeedState, t: &Theme) -> El {
    let mut panel = col()
        .key(format!("panel/{:?}", s.route))
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .corners([24.0, 24.0, 0.0, 0.0])
        .border_sides([1.0, 1.0, 0.0, 1.0], t.line)
        .clip_rounded(24.0)
        .fill(t.canvas);
    if let Link::Offline(why) = &s.link {
        panel = panel.child(offline_banner(why, t));
    }
    panel.child(
        col()
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .scroll(ScrollSpec::default())
            .child(screens::screen(s, feed, t, false).pb(40.0)),
    )
}

fn title(s: &State, feed: &FeedState) -> String {
    match &s.route {
        Route::Feed => "Latest".into(),
        Route::Profile(id) => feed
            .actor(id)
            .map_or_else(|| "Profile".into(), |a| a.name.clone()),
        Route::Thread(_) => "Thread".into(),
        Route::Activity => "Activity".into(),
        Route::Spaces => "Spaces".into(),
        Route::Contacts => "Contacts".into(),
        Route::Search => "Search".into(),
    }
}

/// "Recently used": the Spaces opened lately, or the workspace's Spaces until there are some.
fn recently_used(s: &State, feed: &FeedState, t: &Theme, top: f32) -> El {
    let mut card = col()
        .key("recent")
        .w(t.size.recent)
        .ml(24.0)
        .mt(top + t.size.header)
        .px(12.0)
        .py(16.0)
        .radius(20.0)
        .border(1.0, t.line)
        .role("complementary")
        .label("Recently used")
        .child(
            text("Recently used")
                .font(t.ty.body_strong)
                .color(t.text)
                .mx(6.0)
                .mb(8.0),
        );
    for space in recent_spaces(s, feed) {
        let id = space.id.clone();
        card = card.child(
            row()
                .key(format!("recent/{}", space.id))
                .w_full()
                .min_h(48.0)
                .padding(6.0)
                .gap(10.0)
                .center_y()
                .radius(10.0)
                .hover_fill(t.raised)
                .role("button")
                .label(format!("{} Space", space.name))
                .focusable(true)
                .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
                .child(avatar(s, space, 24.0, t))
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .child(
                            text(space.name.clone())
                                .font(rune::TextStyle {
                                    size: 14.0,
                                    line_height: 18.0,
                                    weight: 600.0,
                                    ..t.ty.body
                                })
                                .color(t.text)
                                .truncate(),
                        )
                        .child(
                            text("Space")
                                .font(rune::TextStyle {
                                    size: 12.0,
                                    line_height: 15.0,
                                    ..t.ty.body
                                })
                                .color(t.muted),
                        ),
                )
                .child(icon(&glyphs::ARROW, 18.0).color(t.muted)),
        );
    }
    card
}

fn recent_spaces<'a>(s: &State, feed: &'a FeedState) -> Vec<&'a feed_model::Actor> {
    let mut spaces: Vec<&feed_model::Actor> =
        s.recent.iter().filter_map(|id| feed.actor(id)).collect();
    if spaces.is_empty() {
        spaces = feed.spaces();
    }
    spaces.truncate(8);
    spaces
}

/// The sidebar: the rail, or open over the page with labels and the lists under them.
fn sidebar(s: &State, feed: &FeedState, t: &Theme, top: f32, open: bool, drawer: bool) -> El {
    let unread = feed.unread_notifications();
    let is = |r: Route| s.route == r;
    let me = feed.me.id.clone();
    let mut nav = col()
        .key("sidebar")
        .w(if open { t.size.sidebar } else { t.size.rail })
        .h_full()
        .pt(top + 20.0)
        .pl(if open { 15.0 } else { 16.0 })
        .pr(if open { 15.0 } else { 0.0 })
        .fill(t.canvas)
        .role("navigation")
        .label("Zo Feed navigation")
        .child(brand(s, feed, t, open));
    if open && s.settings_open {
        nav = nav.child(settings_menu(s, t));
    }
    nav = nav
        .child(
            nav_row(
                t,
                open,
                "nav/feed",
                &glyphs::HOME,
                "Feed",
                is(Route::Feed),
                0,
            )
            .on_press(|s: &mut State| s.go(Route::Feed)),
        )
        .child(nav_row(t, open, "nav/new", &glyphs::PLUS, "New post", false, 0).on_press(compose))
        .child(
            nav_row(
                t,
                open,
                "nav/search",
                &glyphs::SEARCH,
                "Search",
                is(Route::Search),
                0,
            )
            .on_press(|s: &mut State| s.go(Route::Search)),
        )
        .child(
            nav_row(
                t,
                open,
                "nav/activity",
                &glyphs::BELL,
                "Activity",
                is(Route::Activity),
                unread,
            )
            .on_press(|s: &mut State| s.go(Route::Activity)),
        )
        .child(
            nav_row(
                t,
                open,
                "nav/profile",
                &glyphs::PROFILE,
                "Profile",
                is(Route::Profile(me.clone())),
                0,
            )
            .on_press(move |s: &mut State| s.go(Route::Profile(me.clone()))),
        )
        .child(
            nav_row(
                t,
                open,
                "nav/spaces",
                &glyphs::SQUARE,
                "Spaces",
                is(Route::Spaces),
                0,
            )
            .on_press(|s: &mut State| s.go(Route::Spaces)),
        )
        .child(
            nav_row(
                t,
                open,
                "nav/contacts",
                &glyphs::AT,
                "Contacts",
                is(Route::Contacts),
                0,
            )
            .on_press(|s: &mut State| s.go(Route::Contacts)),
        );
    if open {
        let recent: Vec<&feed_model::Actor> = recent_spaces(s, feed).into_iter().take(5).collect();
        let agents: Vec<&feed_model::Actor> = feed.agents.iter().collect();
        for (label, actors) in [("Recent Spaces", recent), ("Your agents", agents)] {
            if actors.is_empty() {
                continue;
            }
            nav = nav.child(
                text(label)
                    .font(t.ty.section)
                    .color(t.muted)
                    .mx(10.0)
                    .mt(28.0)
                    .mb(8.0),
            );
            for a in actors {
                let id = a.id.clone();
                let on = is(Route::Profile(a.id.clone()));
                nav = nav.child(
                    row()
                        .key(format!("nav/actor/{}", a.id))
                        .h(32.0)
                        .radius(8.0)
                        .center_y()
                        .fill(if on { t.raised } else { Color::TRANSPARENT })
                        .hover_fill(t.raised)
                        .role("button")
                        .label(a.name.clone())
                        .focusable(true)
                        .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
                        .child(row().size(36.0, 32.0).center().child(avatar(s, a, 24.0, t)))
                        .child(
                            text(a.name.clone())
                                .font(if on { t.ty.nav_strong() } else { t.ty.nav })
                                .color(t.text)
                                .truncate()
                                .pl(12.0)
                                .pr(15.0),
                        ),
                );
            }
        }
    }
    let nav = nav.scroll(ScrollSpec::default());
    if drawer {
        return nav;
    }
    // The rail opens while the pointer is on it, as the web's does.
    nav.on_hover_change(|s: &mut State, on: bool, _| {
        s.sidebar_open = on;
        if !on {
            s.settings_open = false;
        }
    })
}

fn brand(s: &State, feed: &FeedState, t: &Theme, open: bool) -> El {
    let mut r = row()
        .key("brand")
        .h(34.0)
        .mb(31.0)
        .gap(4.0)
        .center_y()
        .child(
            row()
                .size(36.0, 34.0)
                .center()
                .role("button")
                .label("Feed")
                .focusable(true)
                .on_press(|s: &mut State| s.go(Route::Feed))
                .child(icon(&glyphs::LOGO, 32.0).color(t.text)),
        );
    if open {
        r = r
            .w_full()
            .child(
                text(feed.studio_name.clone())
                    .font(t.ty.brand)
                    .color(t.text)
                    .truncate()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
            .child(
                row()
                    .key("settings")
                    .size(34.0, 34.0)
                    .center()
                    .radius(8.0)
                    .hover_fill(t.raised)
                    .fill(if s.settings_open {
                        t.raised
                    } else {
                        Color::TRANSPARENT
                    })
                    .role("button")
                    .label("Settings")
                    .focusable(true)
                    .on_press(|s: &mut State| s.settings_open = !s.settings_open)
                    .child(icon(&glyphs::MENU, 24.0).color(t.text)),
            );
    }
    r
}

fn settings_menu(s: &State, t: &Theme) -> El {
    let item = |key: &str, label: String| {
        row()
            .key(key.to_owned())
            .w_full()
            .h(36.0)
            .px(10.0)
            .center_y()
            .radius(8.0)
            .hover_fill(t.raised)
            .role("button")
            .label(label.clone())
            .focusable(true)
            .child(text(label).font(t.ty.body).color(t.text))
    };
    let appearance = match s.appearance {
        Appearance::System => "Appearance: System",
        Appearance::Light => "Appearance: Light",
        Appearance::Dark => "Appearance: Dark",
    };
    let mut menu = col()
        .key("settings-menu")
        .w_full()
        .mt(-20.0)
        .mb(16.0)
        .padding(4.0)
        .radius(12.0)
        .fill(t.surface)
        .border(1.0, t.line)
        .child(
            item("settings/appearance", appearance.into()).on_press(|s: &mut State| {
                s.appearance = match s.appearance {
                    Appearance::System => Appearance::Light,
                    Appearance::Light => Appearance::Dark,
                    Appearance::Dark => Appearance::System,
                }
            }),
        );
    if s.net.is_some() {
        menu = menu.child(item("settings/sign-out", "Sign out".into()).on_press(link::sign_out));
    }
    menu
}

/// One place to go: an 18-point glyph in a 36 × 32 pill, its label beside it when open.
fn nav_row(
    t: &Theme,
    open: bool,
    key: &str,
    glyph: &'static Icon,
    label: &str,
    on: bool,
    badge: usize,
) -> El {
    let mut mark = row()
        .size(36.0, 32.0)
        .center()
        .child(icon(if on { solid(glyph) } else { glyph }, 18.0).color(t.text));
    if badge > 0 {
        mark = mark.child(count_badge(badge, t).absolute(22.0, -2.0));
    }
    let mut r = row()
        .key(key.to_owned())
        .h(32.0)
        .radius(8.0)
        .center_y()
        .fill(if on { t.raised } else { Color::TRANSPARENT })
        .hover_fill(t.raised)
        .role("button")
        .label(label.to_owned())
        .checked(on)
        .focusable(true)
        .child(mark);
    if open {
        r = r.child(
            text(label.to_owned())
                .font(if on { t.ty.nav_strong() } else { t.ty.nav })
                .color(t.text)
                .pl(12.0)
                .pr(15.0),
        );
    }
    r
}

/// The web's `.navBadge`: a red pill with a white count, ringed in the page colour.
pub fn count_badge(n: usize, t: &Theme) -> El {
    row()
        .h(14.0)
        .min_w(14.0)
        .px(3.0)
        .radius(7.0)
        .center()
        .fill(t.badge)
        .border(1.5, t.canvas)
        .child(
            text(if n > 99 {
                "99+".to_owned()
            } else {
                n.to_string()
            })
            .font(t.ty.badge)
            .color(Color::WHITE),
        )
}

fn compose(s: &mut State) {
    s.notice = Some("Writing Posts isn't in this app yet. Post from the web for now.".into());
}

/// The phone layout: top bar, the screen, and the tab bar.
fn phone(s: &State, feed: &FeedState, t: &Theme, top: f32, bottom: f32) -> El {
    let leading = if s.back.is_empty() {
        icon_button("menu", &glyphs::MENU, "Menu", t)
            .on_press(|s: &mut State| s.sidebar_open = true)
    } else {
        icon_button("back", &glyphs::BACK, "Back", t).on_press(|s: &mut State| s.go_back())
    };
    let me = feed.me.id.clone();
    let bar = row()
        .key("header")
        .w_full()
        .h(60.0)
        .mt(top)
        .px(16.0)
        .center_y()
        .child(leading)
        .child(
            row().grow(1.0).shrink().min_w(0.0).center().child(
                text(title(s, feed))
                    .font(rune::TextStyle {
                        size: 19.0,
                        ..t.ty.title
                    })
                    .color(t.text)
                    .role("heading")
                    .truncate(),
            ),
        )
        .child(
            row()
                .key("me")
                .size(44.0, 44.0)
                .center()
                .role("button")
                .label("Profile")
                .focusable(true)
                .on_press(move |s: &mut State| s.go(Route::Profile(me.clone())))
                .child(avatar(s, &feed.me, 28.0, t)),
        );
    let mut body = col().w_full().grow(1.0).min_h(0.0);
    if let Link::Offline(why) = &s.link {
        body = body.child(offline_banner(why, t));
    }
    body = body.child(
        col()
            .key(format!("page/{:?}", s.route))
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .scroll(ScrollSpec::default())
            .child(screens::screen(s, feed, t, true).pb(16.0)),
    );
    let page = col()
        .w_full()
        .h_full()
        .child(bar)
        .child(body)
        .child(tab_bar(s, feed, t, bottom));
    if !s.sidebar_open {
        return page;
    }
    // The menu opens the sidebar as a drawer over a dimmed page.
    row().w_full().h_full().child(page).child(
        row()
            .key("drawer")
            .w_full()
            .h_full()
            .absolute(0.0, 0.0)
            .fill(Color::BLACK.alpha(0.4))
            .on_press(|s: &mut State| {
                s.sidebar_open = false;
                s.settings_open = false;
            })
            .child(sidebar(s, feed, t, top, true, true).on_press(|_: &mut State| {})),
    )
}

/// The phone's bottom bar: Feed, Spaces, New post, Activity and Search.
fn tab_bar(s: &State, feed: &FeedState, t: &Theme, bottom: f32) -> El {
    let unread = feed.unread_notifications();
    let tab = |key: &str, glyph: &'static Icon, label: &str, on: bool, badge: usize| {
        let mut mark = row().size(44.0, 44.0).center().child(
            icon(if on { solid(glyph) } else { glyph }, 24.0).color(if on {
                t.text
            } else {
                t.muted
            }),
        );
        if badge > 0 {
            mark = mark.child(count_badge(badge, t).absolute(24.0, 6.0));
        }
        row()
            .key(key.to_owned())
            .grow(1.0)
            .h(54.0)
            .center()
            .role("tab")
            .label(label.to_owned())
            .checked(on)
            .focusable(true)
            .child(mark)
    };
    let in_spaces = matches!(s.route, Route::Spaces)
        || matches!(&s.route, Route::Profile(id) if feed.actor(id).is_some_and(|a| a.is_space()));
    col()
        .key("tabs")
        .w_full()
        .fill(t.canvas)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(
            row()
                .w_full()
                .px(8.0)
                .pt(4.0)
                .pb(5.0 + bottom)
                .role("tablist")
                .child(
                    tab("tab/feed", &glyphs::HOME, "Feed", s.route == Route::Feed, 0)
                        .on_press(|s: &mut State| s.go(Route::Feed)),
                )
                .child(
                    tab("tab/spaces", &glyphs::SQUARE, "Spaces", in_spaces, 0)
                        .on_press(|s: &mut State| s.go(Route::Spaces)),
                )
                .child(
                    row()
                        .key("tab/new")
                        .grow(1.0)
                        .h(44.0)
                        .mx(7.0)
                        .my(5.0)
                        .radius(12.0)
                        .center()
                        .fill(t.raised)
                        .role("button")
                        .label("New post")
                        .focusable(true)
                        .on_press(compose)
                        .child(icon(&glyphs::PLUS, 24.0).color(t.muted)),
                )
                .child(
                    tab(
                        "tab/activity",
                        &glyphs::BELL,
                        "Activity",
                        s.route == Route::Activity,
                        unread,
                    )
                    .on_press(|s: &mut State| s.go(Route::Activity)),
                )
                .child(
                    tab(
                        "tab/search",
                        &glyphs::SEARCH,
                        "Search",
                        s.route == Route::Search,
                        0,
                    )
                    .on_press(|s: &mut State| s.go(Route::Search)),
                ),
        )
}

fn offline_banner(why: &str, t: &Theme) -> El {
    row()
        .key("offline")
        .w_full()
        .px(24.0)
        .py(10.0)
        .gap(8.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(icon(&glyphs::OFFLINE, 18.0).color(t.muted))
        .child(
            text(format!("{why} Showing what was read last."))
                .font(t.ty.small)
                .color(t.muted)
                .wrap()
                .grow(1.0)
                .shrink(),
        )
        .child(
            text("Try again")
                .key("offline/retry")
                .font(t.ty.small_strong)
                .color(t.link)
                .role("button")
                .focusable(true)
                .on_press(|s: &mut State| crate::link::read_feed(s)),
        )
}

fn toast(message: &str, t: &Theme, width: f32, top: f32) -> El {
    let w = 380.0_f32.min(width - 32.0);
    row()
        .key("toast")
        .w(w)
        .absolute(width - w - 16.0, top + 16.0)
        .px(16.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .radius(16.0)
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(10.0, 32.0, Color::BLACK.alpha(0.28))
        .role("status")
        .child(
            text(message.to_owned())
                .font(t.ty.body)
                .color(t.text)
                .wrap()
                .grow(1.0)
                .shrink(),
        )
        .child(
            icon_button("toast/close", &glyphs::CLOSE, "Dismiss", t)
                .on_press(|s: &mut State| s.notice = None),
        )
}

/// What shows before there is a feed: signing in, connecting, or why it can't open.
fn status(s: &State, t: &Theme, top: f32) -> El {
    type Action = Option<(&'static str, fn(&mut State, &mut rune::Tx))>;
    let (heading, body, action): (&str, String, Action) = match &s.link {
        Link::Sample | Link::Connecting | Link::Live => ("Opening your workspace…", String::new(), None),
        Link::SignedOut { problem } => (
            "Sign in to Zo Feed",
            problem
                .clone()
                .unwrap_or_else(|| "Zo Feed opens your Zo workspace as you. Sign in with Zo, then approve Zo Feed.".into()),
            Some(("Sign in with Zo", link::sign_in)),
        ),
        Link::SigningIn => (
            "Finish signing in in your browser",
            "Approve Zo Feed on Zo's page, then come back here.".into(),
            Some(("Cancel", |s: &mut State, _: &mut rune::Tx| s.link = Link::SignedOut { problem: None })),
        ),
        Link::NotSetUp => (
            "Zo Feed isn't set up yet",
            "None of the workspaces you approved has Zo Feed. An owner sets it up from the web app, then it opens here.".into(),
            Some(("Sign out", |s: &mut State, _: &mut rune::Tx| link::sign_out(s))),
        ),
        Link::Offline(why) => (
            "Zo Feed can't be reached",
            why.clone(),
            Some(("Try again", |s: &mut State, _: &mut rune::Tx| link::start(s))),
        ),
    };
    let mut card = col()
        .key("status")
        .w_full()
        .max_w(380.0)
        .px(24.0)
        .gap(12.0)
        .items_center()
        .child(icon(&glyphs::LOGO, 56.0).color(t.text).mb(8.0))
        .child(text(heading).font(t.ty.title).color(t.text).role("heading"));
    if !body.is_empty() {
        card = card.child(
            text(body)
                .font(t.ty.body)
                .color(t.muted)
                .wrap()
                .align(rune::Align::Center),
        );
    }
    if let Some((label, act)) = action {
        card = card.child(
            row()
                .key("status/action")
                .mt(12.0)
                .h(44.0)
                .px(20.0)
                .radius(10.0)
                .center()
                .fill(t.text)
                .role("button")
                .label(label)
                .focusable(true)
                .on_press_tx(act)
                .child(text(label).font(t.ty.body_strong).color(t.canvas)),
        );
    }
    col()
        .w_full()
        .h_full()
        .pt(top)
        .center()
        .fill(t.canvas)
        .child(card)
}

pub fn icon_button(key: &str, glyph: &'static Icon, label: &str, t: &Theme) -> El {
    row()
        .key(key.to_owned())
        .size(44.0, 44.0)
        .radius(8.0)
        .center()
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .hover_fill(t.raised)
        .child(icon(glyph, 24.0).color(t.text))
}

/// The web's 1-point rule between Posts and rows.
pub fn rule(t: &Theme) -> El {
    el().w_full().h(1.0).fill(t.line).hairline()
}

/// The filled form of a glyph, for what is selected (as the web fills Feed, Profile and
/// Activity).
fn solid(glyph: &'static Icon) -> &'static Icon {
    match glyph.name {
        "zf-home" => &glyphs::HOME_FILLED,
        "zf-bell" => &glyphs::BELL_FILLED,
        "zf-profile" => &glyphs::PROFILE_FILLED,
        "zf-square" => &glyphs::SQUARE_FILLED,
        _ => glyph,
    }
}
