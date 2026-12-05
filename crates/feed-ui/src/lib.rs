//! Zo Feed's screens, drawn with Rune. macOS, iOS and the web all run this one view of one
//! state; each platform's app only opens a window (or a canvas) around it.
//!
//! The layout follows the window, not the platform: from `Sizes::wide_from` points wide the
//! Spaces sit in a sidebar beside the feed, narrower a tab bar takes their place. So a Mac
//! window made narrow looks like the phone, and an iPad looks like the Mac.

#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};

use feed_model::{FeedState, SAMPLE_FEED, SAMPLE_NOW_MS};
use rune::{AppSpec, Cx, El};

pub mod glyphs;
mod post;
mod shell;
pub mod theme;
mod widget;

pub use theme::Theme;

/// Where the reader is.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub enum Route {
    /// The feed, everywhere or in one Space.
    #[default]
    Feed,
    Space(String),
    /// A Post with its replies.
    Thread(String),
    Activity,
    Spaces,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Appearance {
    #[default]
    System,
    Light,
    Dark,
}

pub struct State {
    pub feed: Option<FeedState>,
    pub route: Route,
    /// Where Back goes.
    pub back: Vec<Route>,
    pub appearance: Appearance,
    /// "Now", for "5m ago"; the sample feed fixes it.
    pub now_ms: i64,
    /// Likes and votes made here and not yet confirmed by the server, so a tap shows at once.
    pub liked: BTreeMap<String, bool>,
    pub votes: BTreeMap<String, Option<String>>,
    /// Posts whose long text is shown in full.
    pub expanded: BTreeSet<String>,
}

impl State {
    /// The made-up sample workspace, as the demo and screenshots show it.
    pub fn sample() -> State {
        State {
            feed: FeedState::from_json(SAMPLE_FEED).ok(),
            route: Route::Feed,
            back: Vec::new(),
            appearance: Appearance::System,
            now_ms: SAMPLE_NOW_MS,
            liked: BTreeMap::new(),
            votes: BTreeMap::new(),
            expanded: BTreeSet::new(),
        }
    }

    pub fn go(&mut self, route: Route) {
        if self.route != route {
            let from = std::mem::replace(&mut self.route, route);
            // A tab or sidebar choice starts over; only a thread is stacked on what led to it.
            if matches!(self.route, Route::Thread(_)) {
                self.back.push(from);
            } else {
                self.back.clear();
            }
        }
    }

    pub fn go_back(&mut self) {
        self.route = self.back.pop().unwrap_or_default();
    }

    pub fn is_liked(&self, post: &feed_model::Post) -> bool {
        self.liked.get(&post.id).copied().unwrap_or(post.liked)
    }

    pub fn likes(&self, post: &feed_model::Post) -> u32 {
        match self.liked.get(&post.id) {
            Some(&now) if now != post.liked => {
                if now {
                    post.likes + 1
                } else {
                    post.likes.saturating_sub(1)
                }
            }
            _ => post.likes,
        }
    }

    pub fn toggle_like(&mut self, post_id: &str) {
        let Some(post) = self.feed.as_ref().and_then(|f| f.post(post_id)) else {
            return;
        };
        let now = !self.is_liked(post);
        self.liked.insert(post_id.to_owned(), now);
    }

    fn dark(&self, system_dark: bool) -> bool {
        match self.appearance {
            Appearance::System => system_dark,
            Appearance::Light => false,
            Appearance::Dark => true,
        }
    }
}

/// The whole app, for any window size.
pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    let t = Theme::new(s.dark(cx.system_dark()));
    shell::app(s, cx, &t)
}

/// Named starting points for screenshots and checks (`--scene`).
/// A named starting state.
pub type Scene = (&'static str, fn(&mut State));

pub const SCENES: &[Scene] = &[
    ("feed", |_| {}),
    ("dark", |s| s.appearance = Appearance::Dark),
    ("light", |s| s.appearance = Appearance::Light),
    ("space", |s| {
        let id = s.feed.as_ref().and_then(|f| {
            f.spaces()
                .iter()
                .find(|a| a.name == "Launch")
                .map(|a| a.id.clone())
        });
        if let Some(id) = id {
            s.route = Route::Space(id);
        }
    }),
    ("thread", |s| {
        let id = s.feed.as_ref().and_then(|f| {
            f.threads(None)
                .into_iter()
                .find(|p| p.replies > 0)
                .map(|p| p.id.clone())
        });
        if let Some(id) = id {
            s.go(Route::Thread(id));
        }
    }),
    ("activity", |s| s.route = Route::Activity),
];

/// What every platform's app runs.
pub fn spec() -> AppSpec<State> {
    AppSpec {
        scenes: SCENES,
        min_size: Some((360.0, 480.0)),
        ..AppSpec::new("Zo Feed", (1100.0, 760.0), State::sample, view)
    }
}
