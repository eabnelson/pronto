#![doc = include_str!("../../../docs/rust-clients.md")]
#![forbid(unsafe_code)]
pub mod board;
pub mod chat;

#[cfg(personal_client)]
pub mod personal {
    include!(env!("PERSONAL_CLIENT_VIEW"));
}

use feed_core::model::{FeedState, Post};
use feed_ui::{Config, Route, State, Theme, components::icon_button, glyphs};
use rune::{El, icon, row, text};

pub const VIEWS: &[feed_ui::Layout] = &[
    feed_ui::Layout::of::<social_feed::Feed>(),
    feed_ui::Layout::of::<chat::Chat>(),
    feed_ui::Layout::of::<board::Board>(),
];

/// Production always launches the social feed. Only an explicit dedicated
/// build can select another client. Deep links cannot change the app.
#[cfg(not(personal_client))]
pub fn run(config: Config) {
    if let Some(only) = option_env!("ZO_FEED_STANDALONE") {
        let Some(view) = VIEWS
            .iter()
            .find(|view| view.name().eq_ignore_ascii_case(only))
        else {
            panic!("Unknown ZO_FEED_STANDALONE view: {only}");
        };
        feed_ui::run_layout(config, *view);
    } else {
        social_feed::run(config);
    }
}

#[cfg(personal_client)]
pub fn run(config: Config) {
    feed_ui::run_client::<personal::View>(config);
}

fn header(label: &str, feed: &FeedState, t: &Theme) -> El {
    row()
        .w_full()
        .h(56.)
        .px(14.)
        .gap(8.)
        .center_y()
        .border_sides([0., 0., 1., 0.], t.line)
        .child(text(label.to_owned()).font(t.ty.title).color(t.text))
        .child(
            text(feed.studio_name.clone())
                .font(t.ty.small)
                .color(t.muted)
                .grow(1.)
                .shrink()
                .min_w(0.)
                .truncate(),
        )
        .child(
            icon_button("client/search", &glyphs::SEARCH, "Search", t)
                .on_press(|s: &mut State| s.go(Route::Search)),
        )
        .child(
            icon_button(
                "client/settings",
                &glyphs::SETTINGS,
                "Settings and Zo Cloud",
                t,
            )
            .on_press(|s: &mut State| s.go(Route::Settings)),
        )
}

fn discussion(post: &Post, t: &Theme) -> El {
    let id = post.id.clone();
    let label = match post.replies {
        0 if post.destination.can_post => "Reply".to_owned(),
        0 => "Open thread".to_owned(),
        1 => "1 reply".to_owned(),
        n => format!("{n} replies"),
    };
    row()
        .key(format!("client/thread/{id}"))
        .center_y()
        .gap(5.)
        .h(32.)
        .role("button")
        .label(label.clone())
        .focusable(true)
        .hover_fill(t.hover)
        .on_press(move |s: &mut State| s.open_thread(&id))
        .child(icon(&glyphs::REPLY, 15.).color(t.link))
        .child(text(label).font(t.ty.small_strong).color(t.link))
}

fn more(s: &State, t: &Theme) -> El {
    row()
        .key("client/older")
        .px(12.)
        .h(38.)
        .center_y()
        .radius(10.)
        .hover_fill(t.hover)
        .role("button")
        .label("Load older posts")
        .focusable(true)
        .on_press(State::load_more)
        .child(
            text(if s.loading_more {
                "Loading…"
            } else {
                "Load older"
            })
            .color(t.link)
            .font(t.ty.small_strong),
        )
}
