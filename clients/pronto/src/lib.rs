//! The production home screen. Platform entry points share this layout and title.
#![forbid(unsafe_code)]

use feed_ui::{
    ClientView, Config, HomePage, Layout, Navigation, State, Theme, components, model::FeedState,
};
use rune::{El, col};

pub struct Feed;

impl ClientView for Feed {
    const NAME: &'static str = "Feed";
    const PAGE: HomePage = HomePage::Latest;
    const NAVIGATION: Navigation = Navigation::Deck;

    fn home(state: &State, feed: &FeedState, theme: &Theme, width: f32) -> El {
        let phone = width < theme.size.wide_from;
        let mut page = col().w_full();
        if !feed.writable_spaces().is_empty() {
            page = page.child(components::intake(state, feed, theme, phone, None));
        }
        components::timeline(page, state, feed, theme, phone)
    }
}

pub fn run(config: Config) {
    let title = if feed_ui::app_icon::is_next_channel() {
        "Pronto Next"
    } else {
        "Pronto"
    };
    feed_ui::run_named(config, Layout::of::<Feed>(), title);
}
