//! Zo Feed's screens, drawn with Rune. macOS, iOS and the web all run this one view of one
//! state; each platform's app only says where the workspace is ([`Config`]) and opens a window
//! (or a canvas) around it.
//!
//! The layout follows the window, as the web app's does: from `Sizes::wide_from` points wide
//! the sidebar's icon rail sits beside the feed (opening over it on hover), and from
//! `Sizes::recent_from` "Recently used" sits on the other side; narrower, a phone's top bar and
//! tab bar take their place. So a Mac window made narrow looks like the phone, and an iPad
//! looks like the Mac.

#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};

use feed_model::{FeedState, SAMPLE_FEED, SAMPLE_NOW_MS};
use rune::{App, AppSpec, Cx, El, Image, ImageCache, TextEdit, Tx};

mod avatar;
pub mod glyphs;
pub mod link;
mod photos;
mod post;
mod screens;
mod shell;
pub mod theme;
mod widget;

pub use link::Link;
pub use theme::Theme;

/// Where the reader is.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub enum Route {
    /// The Latest feed: everything in the workspace.
    #[default]
    Feed,
    /// A Space, a person or an agent, with what they hold or posted.
    Profile(String),
    /// A Post with its replies.
    Thread(String),
    Activity,
    Spaces,
    Contacts,
    Search,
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
    /// "Now", for "5m"; the sample feed fixes it.
    pub now_ms: i64,
    /// Likes and votes made here and not yet in what the server sent, so a tap shows at once.
    pub liked: BTreeMap<String, bool>,
    pub votes: BTreeMap<String, Option<String>>,
    /// Posts whose long text is shown in full.
    pub expanded: BTreeSet<String>,
    /// The sidebar is open over the page: the rail under the pointer, or the phone's menu.
    pub sidebar_open: bool,
    /// The settings menu under the workspace's name is open.
    pub settings_open: bool,
    /// Spaces opened lately, newest first, for "Recently used" and "Recent Spaces".
    pub recent: Vec<String>,
    pub search: TextEdit,
    /// Something to tell the reader once, like a like the server refused.
    pub notice: Option<String>,
    pub link: Link,
    /// The link to a real workspace; none for the sample.
    pub net: Option<link::Net>,
    pub images: Option<ImageCache>,
    /// Pictures by address, once they arrive.
    pub photos: BTreeMap<String, Image>,
    photos_asked: BTreeSet<String>,
    photos_ready: usize,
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
            sidebar_open: false,
            settings_open: false,
            recent: Vec::new(),
            search: TextEdit::new(""),
            notice: None,
            link: Link::Sample,
            net: None,
            images: None,
            photos: BTreeMap::new(),
            photos_asked: BTreeSet::new(),
            photos_ready: 0,
        }
    }

    /// A workspace reached through `net`; empty until the first read lands.
    fn live(net: link::Net) -> State {
        State {
            feed: None,
            now_ms: link::now_ms(),
            link: Link::Connecting,
            net: Some(net),
            ..State::sample()
        }
    }

    pub fn go(&mut self, route: Route) {
        self.sidebar_open = false;
        if let Route::Profile(id) = &route
            && self
                .feed
                .as_ref()
                .and_then(|f| f.actor(id))
                .is_some_and(|a| a.is_space())
        {
            self.recent.retain(|r| r != id);
            self.recent.insert(0, id.clone());
            self.recent.truncate(8);
        }
        if self.route != route {
            let from = std::mem::replace(&mut self.route, route);
            // A sidebar or tab choice starts over; a thread or a profile stacks on what led there.
            if matches!(self.route, Route::Thread(_) | Route::Profile(_)) {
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
        link::like(self, post_id, now);
    }

    /// Votes for `choice`, or takes the vote back when it is the one already given.
    pub fn toggle_vote(&mut self, widget_id: &str, choice: &str, own: Option<String>) {
        let again = own.as_deref() == Some(choice);
        let next = (!again).then(|| choice.to_owned());
        self.votes.insert(widget_id.to_owned(), next.clone());
        link::vote(self, widget_id, next.as_deref());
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

/// A named starting state, for screenshots and checks (`--scene`).
pub type Scene = (&'static str, fn(&mut State));

fn first_space_named(s: &State, name: &str) -> Option<String> {
    s.feed.as_ref().and_then(|f| {
        f.spaces()
            .iter()
            .find(|a| a.name == name)
            .map(|a| a.id.clone())
    })
}

pub const SCENES: &[Scene] = &[
    ("feed", |_| {}),
    ("dark", |s| s.appearance = Appearance::Dark),
    ("light", |s| s.appearance = Appearance::Light),
    ("space", |s| {
        if let Some(id) = first_space_named(s, "Launch") {
            s.go(Route::Profile(id));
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
    ("activity", |s| s.go(Route::Activity)),
    ("spaces", |s| s.go(Route::Spaces)),
    ("contacts", |s| s.go(Route::Contacts)),
    ("sidebar", |s| s.sidebar_open = true),
    ("signed-out", |s| {
        s.feed = None;
        s.link = Link::SignedOut { problem: None };
    }),
];

/// Where a platform's app finds its workspace.
#[derive(Clone, Debug, Default)]
pub struct Config {
    /// The Zo Feed web app: `https://…` on the Mac, `""` (the page's own) in the browser.
    /// None shows the made-up sample workspace.
    pub origin: Option<String>,
}

fn spec() -> AppSpec<State> {
    AppSpec {
        scenes: SCENES,
        min_size: Some((360.0, 480.0)),
        setup: Some(|s: &mut State, waker| s.images = Some(ImageCache::new(waker))),
        // The image cache's waker runs this when a picture finished decoding.
        poll: Some(|s: &mut State, _, _: &mut Tx| photos::poll(s)),
        ..AppSpec::new("Zo Feed", (1280.0, 860.0), State::sample, view)
    }
}

/// Runs the app every platform shares.
pub fn run(config: Config) {
    let app = App::new(spec());
    let handle = app.handle();
    // Screenshots and scripted checks always draw the sample, and never sign in.
    let origin = config.origin.filter(|_| !rune::is_headless());
    let live = origin.is_some();
    let init_handle = handle.clone();
    app.init(move || match origin {
        Some(origin) => State::live(link::Net::new(init_handle, origin)),
        None => State::sample(),
    })
    .on_ready(move |_| {
        if live {
            handle.update(|s, _| link::start(s));
        }
    })
    .run();
}
