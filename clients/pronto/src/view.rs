use feed_ui::{ClientView, HomePage, Navigation, State, Theme, components, model::FeedState};
use rune::{El, col};

pub struct View;

impl ClientView for View {
    const NAME: &'static str = "Feed";
    const COMPOSER_PROMPT: &'static str = "What’s new?";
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
