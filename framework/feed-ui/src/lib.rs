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

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use feed_model::{
    AccessPerson, AccessRelationship, Actor, ActorAccess, ActorKind, ActorSpacePlace, Artifact,
    FeedState, LikesPage, Post, PostCan, SAMPLE_FEED, SAMPLE_NOW_MS, SearchHit, SpaceAccessGraph,
    ThreadData, Topic, Widget, WidgetDefinition, WorkspaceTag,
};
use rune::{App, AppSpec, Cx, El, Image, ImageCache, TextEdit, Tx};
use serde_json::json;

mod avatar;
pub mod background;
mod composer;
pub mod desktop_notify;
pub mod diagnostics;
pub mod download;
mod drafts;
pub use ui_kit::glyphs;
mod link;
mod mac_channels;
pub mod media_copy;
mod modals;
mod outbox;
mod photos;
mod post;
pub mod push;
mod qr;
mod screens;
mod services;
mod thumbhash;
pub use services::{ClientServices, Dialog, SidebarAction};
pub use mac_channels::stop_all_relays;
pub mod share;
#[cfg(any(target_os = "ios", test))]
mod shares;
mod shell;
pub use ui_kit::theme;
pub mod video;
mod widget;

pub use link::Link;
pub use modals::{Modal, Viewport};
pub use screens::Feed;
pub use theme::Theme;

use composer::{ComposerMode, ComposerState, InlineReplyState};
use modals::TopicEditorState;

/// Where the reader is.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub enum Route {
    /// The Latest feed (or an active Topic).
    #[default]
    Feed,
    /// A Space, a person, an agent or an app, with what they hold or posted.
    Profile(String),
    /// A Post with its replies.
    Thread(String),
    Activity,
    Spaces,
    Contacts,
    Search,
    /// A connected messaging channel (iMessage, WhatsApp, or Slack) and its mapped Space chats.
    Channel(String),
    /// Feed-shaped Settings screen (account, appearance, desktop app icon, local channels).
    Settings,
}

impl Route {
    /// The phone tab bar's own pages. Every other page can be left with a back swipe.
    pub(crate) fn is_main(&self) -> bool {
        matches!(
            self,
            Self::Feed | Self::Spaces | Self::Activity | Self::Search
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ProfileTab {
    #[default]
    Posts,
    Replies,
    Resources,
    Media,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ActivityFilter {
    #[default]
    All,
    Unread,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Appearance {
    #[default]
    System,
    Light,
    Dark,
}

/// A feed opened side-by-side in the web and desktop multi-column deck.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FeedColumn {
    /// The workspace-wide Latest feed.
    Latest,
    /// A named Topic feed.
    Topic(String),
    /// A Space, Agent, Person, or App feed (by actor id).
    Profile(String),
    /// The Activity feed.
    Activity,
}

impl FeedColumn {
    pub fn same_feed(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Latest, Self::Latest) | (Self::Activity, Self::Activity) => true,
            (Self::Topic(a), Self::Topic(b)) => a.eq_ignore_ascii_case(b),
            (Self::Profile(a), Self::Profile(b)) => a == b,
            _ => false,
        }
    }
}

/// An extra feed column pinned beside the primary column on wide screens.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeckColumn {
    pub id: u64,
    pub kind: FeedColumn,
}

/// Cached Open Graph preview status for a link inside a Post.
#[derive(Clone, Debug)]
pub enum LinkPreviewState {
    Loading,
    Ready(feed_client::LinkPreview),
    Failed,
}

pub use feed_core::{HomePage, model};

/// Stack gives the view the entire home screen. Deck supplies the shared
/// desktop columns and phone tabs and scrolls the home content for the view.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Navigation {
    Stack,
    Deck,
}

/// Supply a home screen while retaining sign-in, settings, the composer, overlays and threads.
pub trait ClientView {
    const NAME: &'static str;
    const COMPOSER_PROMPT: &'static str = "Write a post…";
    const PAGE: HomePage = HomePage::Latest;
    const NAVIGATION: Navigation = Navigation::Stack;
    fn home(state: &State, feed: &FeedState, theme: &Theme, width: f32) -> El;
}

#[derive(Clone, Copy)]
pub struct Layout {
    name: &'static str,
    prompt: &'static str,
    services: fn() -> Box<dyn ClientServices>,
    page: HomePage,
    navigation: Navigation,
    home: fn(&State, &FeedState, &Theme, f32) -> El,
}

impl Layout {
    pub fn name(self) -> &'static str {
        self.name
    }

    pub fn page(self) -> HomePage {
        self.page
    }

    /// Install optional product behavior for this launch only.
    pub const fn with_services<S: ClientServices + Default>(mut self) -> Self {
        self.services = || Box::new(S::default());
        self
    }

    pub const fn of<C: ClientView>() -> Self {
        Self {
            name: C::NAME,
            prompt: C::COMPOSER_PROMPT,
            services: || Box::new(()),
            page: C::PAGE,
            navigation: C::NAVIGATION,
            home: C::home,
        }
    }
}

/// Building blocks available to any client using the Rune host.
pub mod components {
    pub use crate::avatar::avatar;
    pub use crate::modals::dialog_shell;
    pub use crate::qr::qr_card;
    pub use crate::composer::{
        SuggestionEntry, active_token_at, replace_active_token, suggestions,
    };
    pub use crate::post::{Place, post_content, post_preview, post_summary};
    pub use crate::screens::{intake, intake_with_prompt, post_rows, submission, timeline};
    pub use crate::shell::{icon_button, rule};
    pub use crate::widget::widget;
}

pub struct State {
    layout: Layout,
    drafts: BTreeMap<String, TextEdit>,
    pub(crate) persisted_drafts: BTreeMap<String, String>,
    pub(crate) drafts_loaded_gen: Option<u64>,
    pub(crate) drafts_dirty: BTreeSet<String>,
    pub diagnostics: diagnostics::Diagnostics,
    pub selected_space: Option<String>,
    pub quick_message: TextEdit,
    pub feed: Option<FeedState>,
    pub route: Route,
    /// Where Back goes.
    pub back: Vec<Route>,
    pub appearance: Appearance,
    /// "Now", for "5m"; the sample feed fixes it.
    pub now_ms: i64,
    /// Selected Topic name (None = Latest).
    pub active_topic: Option<String>,
    pub profile_tab: ProfileTab,
    pub(crate) profile_filter: Option<String>,
    pub(crate) profile_filter_open: bool,
    pub activity_filter: ActivityFilter,
    /// Optimistic likes, votes, multi-picks and checklist ticks.
    pub liked: BTreeMap<String, bool>,
    pub votes: BTreeMap<String, Option<String>>,
    pub widget_multi: BTreeMap<String, Vec<String>>,
    pub widget_checks: BTreeMap<(String, String), bool>,
    /// Expanded checklists / form responses.
    pub widget_expanded: BTreeSet<String>,
    /// Per-widget text inputs (checklist add, approval note, form fields).
    pub widget_inputs: BTreeMap<String, TextEdit>,
    /// Fallback empty edit for dynamic bindings.
    pub empty_edit: TextEdit,
    /// Optimistic read notifications & Space notification level overrides.
    pub read_notifications: BTreeSet<String>,
    pub space_notif_overrides: BTreeMap<String, String>,
    /// Posts whose long text or agent-error details are expanded.
    pub expanded: BTreeSet<String>,
    /// Popovers and open drawers.
    pub sidebar_open: bool,
    pub sidebar_drag: Option<f32>,
    /// How far a phone back swipe has pulled the current page aside, in points.
    pub page_drag: Option<f32>,
    pub sidebar_hovered: bool,
    pub settings_open: bool,
    pub workspace_menu_open: bool,
    pub feed_menu_open: bool,
    pub space_notif_open: bool,
    pub add_column_menu: Option<usize>,
    pub brand_hovered: bool,
    pub hovered_nav: Option<String>,
    pub post_menu: Option<String>,
    pub media_menu: Option<media_copy::MediaContextMenu>,
    /// Extra side-by-side feeds open on web and desktop.
    pub extra_columns: Vec<DeckColumn>,
    /// Active composer, inline reply, and modal overlay.
    pub composer: Option<ComposerState>,
    pub reply: Option<InlineReplyState>,
    pub modal: Option<Modal>,
    /// Share payload waiting for initial feed load (e.g. cold launch from iOS Share Sheet).
    pub pending_share: Option<share::IncomingShare>,
    /// Shared App Group directory on iOS for syncing Spaces context and draining offline/sample shares.
    pub share_dir: Option<std::path::PathBuf>,
    outbox_checked_ms: i64,
    /// Full thread fetched via `studio.post.thread.read`.
    pub loaded_thread: Option<ThreadData>,
    pub thread_loading: bool,
    pub loading_more: bool,
    /// Likes modal state.
    pub likes_page: Option<LikesPage>,
    pub likes_loading: bool,
    pub likes_error: Option<String>,
    /// Space People & Actor Spaces access modals.
    pub space_access: Option<SpaceAccessGraph>,
    pub space_access_loading: bool,
    pub space_access_error: Option<String>,
    pub actor_access: Option<ActorAccess>,
    pub actor_access_loading: bool,
    pub actor_access_error: Option<String>,
    pub access_busy: bool,
    /// Workspace tags (for `#` autocomplete and Topic editor).
    pub workspace_tags: Vec<WorkspaceTag>,
    pub workspace_tags_loading: bool,
    /// Spaces opened lately, newest first, for "Recently used" and "Recent Spaces".
    pub recent: Vec<String>,
    /// Search inputs and server search results.
    pub search: TextEdit,
    pub search_hits: Vec<SearchHit>,
    pub search_loading: bool,
    pub spaces_filter: TextEdit,
    pub contacts_filter: TextEdit,
    /// Something to tell the reader once, like a copied link or a refused action.
    pub notice: Option<String>,
    pub notice_seq: u64,
    pub link: Link,
    /// The handle for background timers and file reads in both live and sample modes.
    pub handle: Option<rune::AppHandle<State>>,
    /// The link to a real workspace; none for the sample.
    pub(crate) net: Option<link::Net>,
    pub images: Option<ImageCache>,
    /// Pictures by address, once they arrive.
    pub photos: BTreeMap<String, Image>,
    photos_asked: BTreeSet<String>,
    pub(crate) photo_lru: photos::PhotoLru,
    thumbhashes: std::cell::RefCell<thumbhash::ThumbHashCache>,
    decoding_photos: Vec<Image>,
    composer_photos_ready: usize,
    /// Inline video playback handles keyed by attachment URL.
    pub videos: video::VideoPool,
    /// Cached Open Graph previews for links found in Posts.
    pub link_previews: BTreeMap<String, LinkPreviewState>,
    pub link_preview_queue: VecDeque<String>,
    pub link_previews_in_flight: usize,
    /// Native macOS channel host state (Full Disk Access / Messages Automation / bundled relays).
    pub mac_channels: mac_channels::MacChannelHost,
    services: Box<dyn ClientServices>,
    /// Native desktop notification delivery & Dock badge tracker.
    desktop_notify: desktop_notify::DesktopNotifyState,
    /// Input buffer for pasting a cross-device approval code on sign-in.
    pub remote_auth_code: TextEdit,
    /// Current vertical scroll offset of the active feed/space viewport (stored as `f32::to_bits`).
    pub feed_scroll_y: Arc<AtomicU32>,
    /// Newly arrived root posts held out of the stream while the reader is scrolled down,
    /// surfaced via the floating "New post(s)" pill at the top of the feed.
    pub pending_new_posts: Vec<Post>,
    sample_seq: u64,
}

impl State {
    /// The made-up sample workspace, as the demo and screenshots show it.
    pub fn sample() -> State {
        Self::sample_for::<Feed>()
    }

    pub fn sample_for<C: ClientView>() -> Self {
        Self::sample_with(Layout::of::<C>())
    }

    /// Build the sample Cloud with the same services as the selected client.
    pub fn sample_with(layout: Layout) -> Self {
        let mut state = Self::empty(layout);
        state.feed = FeedState::from_json(SAMPLE_FEED).ok();
        if let Some(feed) = &mut state.feed {
            state.services.prepare_sample(feed);
        }
        state.link = Link::Sample;
        state.now_ms = SAMPLE_NOW_MS;
        state.choose_initial_space();
        let sample_x_url = "https://x.com/tessa_lindqvist/status/1901234567890123456";
        state.link_previews.insert(
            sample_x_url.into(),
            LinkPreviewState::Ready(feed_client::LinkPreview {
                url: sample_x_url.into(),
                title: "Post by Tessa Lindqvist".into(),
                description: Some(
                    "Small teams don't need another noisy chat room. A quiet feed where agents drop finished research, specs, and polls you can answer in one tap feels ten times calmer."
                        .into(),
                ),
                site_name: Some("X".into()),
                kind: Some("post".into()),
                author: Some("Tessa Lindqvist".into()),
                author_handle: Some("@tessa_lindqvist".into()),
                author_avatar: Some("/demo-avatars/tessa.jpg".into()),
                published_at: Some("Jan 12, 2026".into()),
                action_label: Some("View post".into()),
                ..Default::default()
            }),
        );
        state
    }

    fn empty(layout: Layout) -> Self {
        State {
            feed: None,
            layout,
            drafts: BTreeMap::new(),
            persisted_drafts: BTreeMap::new(),
            drafts_loaded_gen: None,
            drafts_dirty: BTreeSet::new(),
            diagnostics: diagnostics::Diagnostics::default(),
            selected_space: None,
            quick_message: TextEdit::new(""),
            route: Route::Feed,
            back: Vec::new(),
            appearance: Appearance::System,
            now_ms: 0,
            active_topic: None,
            profile_tab: ProfileTab::Posts,
            profile_filter: None,
            profile_filter_open: false,
            activity_filter: ActivityFilter::All,
            liked: BTreeMap::new(),
            votes: BTreeMap::new(),
            widget_multi: BTreeMap::new(),
            widget_checks: BTreeMap::new(),
            widget_expanded: BTreeSet::new(),
            widget_inputs: BTreeMap::new(),
            empty_edit: TextEdit::new(""),
            read_notifications: BTreeSet::new(),
            space_notif_overrides: BTreeMap::new(),
            expanded: BTreeSet::new(),
            sidebar_open: false,
            sidebar_drag: None,
            page_drag: None,
            sidebar_hovered: false,
            settings_open: false,
            workspace_menu_open: false,
            feed_menu_open: false,
            space_notif_open: false,
            add_column_menu: None,
            brand_hovered: false,
            hovered_nav: None,
            post_menu: None,
            media_menu: None,
            extra_columns: Vec::new(),
            composer: None,
            reply: None,
            modal: None,
            pending_share: None,
            share_dir: None,
            outbox_checked_ms: 0,
            loaded_thread: None,
            thread_loading: false,
            loading_more: false,
            likes_page: None,
            likes_loading: false,
            likes_error: None,
            space_access: None,
            space_access_loading: false,
            space_access_error: None,
            actor_access: None,
            actor_access_loading: false,
            actor_access_error: None,
            access_busy: false,
            workspace_tags: Vec::new(),
            workspace_tags_loading: false,
            recent: Vec::new(),
            search: TextEdit::new(""),
            search_hits: Vec::new(),
            search_loading: false,
            spaces_filter: TextEdit::new(""),
            contacts_filter: TextEdit::new(""),
            notice: None,
            notice_seq: 0,
            link: Link::Connecting,
            handle: None,
            net: None,
            images: None,
            photos: BTreeMap::new(),
            photos_asked: BTreeSet::new(),
            photo_lru: photos::PhotoLru::default(),
            thumbhashes: std::cell::RefCell::new(thumbhash::ThumbHashCache::default()),
            decoding_photos: Vec::new(),
            composer_photos_ready: 0,
            videos: video::VideoPool::default(),
            link_previews: BTreeMap::new(),
            link_preview_queue: VecDeque::new(),
            link_previews_in_flight: 0,
            mac_channels: Default::default(),
            services: (layout.services)(),
            desktop_notify: desktop_notify::DesktopNotifyState::default(),
            remote_auth_code: TextEdit::new(""),
            feed_scroll_y: Arc::new(AtomicU32::new(0.0_f32.to_bits())),
            pending_new_posts: Vec::new(),
            sample_seq: 1,
        }
    }

    /// A live session starts without parsing or caching anything from the sample Cloud.
    fn live(layout: Layout, net: link::Net) -> State {
        let mut state = Self::empty(layout);
        let now = link::now_ms();
        state.now_ms = now;
        state.diagnostics = diagnostics::Diagnostics::new(now);
        state.handle = Some(net.handle.clone());
        state.net = Some(net);
        state
    }

    /// Access client-owned window state from a Rune event or async completion.
    pub fn services_mut<S: ClientServices>(&mut self) -> Option<&mut S> {
        (&mut *self.services as &mut dyn std::any::Any).downcast_mut()
    }

    pub fn origin(&self) -> Option<&str> {
        self.net.as_ref().map(|net| net.server.origin.as_str())
    }

    pub fn submissions(&self) -> &[feed_core::Submission] {
        self.net
            .as_ref()
            .map_or(&[], |net| net.client.submissions())
    }

    pub fn dismiss_failed(&mut self, id: &str) {
        if let Some(net) = &mut self.net {
            net.client.dismiss_failed(id);
            if !net.client.submissions().iter().any(|item| item.id == id) {
                net.uploads.remove(id);
            }
            self.prune_previews();
        }
    }

    /// What a post that hasn't arrived yet is doing.
    pub fn sending_label(&self, id: &str) -> String {
        let waiting = self
            .submissions()
            .iter()
            .find(|item| item.id == id)
            .map_or(0, |item| item.waiting_files());
        let done = self
            .net
            .as_ref()
            .and_then(|net| net.uploads.get(id))
            .map(|job| job.uploaded());
        match (waiting, done) {
            (0, _) => "Posting…".into(),
            (_, Some(done)) if done >= waiting => "Posting…".into(),
            (1, _) => "Finishing upload…".into(),
            (_, Some(done)) => format!("Finishing uploads… {done} of {waiting}"),
            (_, None) => "Finishing uploads…".into(),
        }
    }

    fn prune_previews(&mut self) {
        let Some(net) = &mut self.net else { return };
        crate::outbox::save(net);
        net.previews.retain(|id, post| {
            if net.client.submissions().iter().any(|item| item.id == *id) {
                return true;
            }
            for file in &post.artifacts {
                if file.url.starts_with("pending:") {
                    self.photos.remove(&file.url);
                    self.photos_asked.remove(&file.url);
                }
            }
            false
        });
    }

    pub(crate) fn thumbhash_pixels(&self, placeholder: &str) -> Option<rune::Pixels> {
        self.thumbhashes
            .borrow_mut()
            .get_or_decode(placeholder)
            .cloned()
    }

    pub fn pending_in<'a>(
        &'a self,
        space: &'a str,
    ) -> impl Iterator<Item = &'a feed_core::Submission> {
        self.submissions().iter().filter(move |item| {
            item.error.is_none()
                && item.parent.is_none()
                && item.destination.as_deref() == Some(space)
        })
    }

    /// A Post from the live feed or from a profile or Space opened since.
    pub fn post(&self, id: &str) -> Option<&Post> {
        let pages = self.net.iter().flat_map(|net| &net.pages);
        self.feed
            .iter()
            .chain(pages.filter_map(|page| page.feed.as_ref()))
            .find_map(|feed| feed.post(id))
    }

    pub fn load_more(&mut self) {
        link::load_more_posts(self);
    }

    fn uses_deck(&self) -> bool {
        self.layout.navigation == Navigation::Deck && !self.extra_columns.is_empty()
    }

    fn choose_initial_space(&mut self) -> bool {
        if self.layout.page != HomePage::BySpace {
            return false;
        }
        let Some(feed) = &self.feed else { return false };
        if let Some(id) = &self.selected_space {
            if feed.actor(id).is_some_and(|a| a.is_space() && !a.archived) {
                return false;
            }
            self.quick_message = Default::default();
        }
        self.selected_space = feed.spaces().first().map(|space| space.id.clone());
        if let Some(id) = &self.selected_space {
            self.quick_message = self.drafts.remove(id).unwrap_or_default();
        }
        self.selected_space.is_some()
    }

    /// A draft is local to its Space. Changing workspaces clears all drafts.
    pub fn select_space(&mut self, id: &str) {
        if self.selected_space.as_deref() == Some(id)
            || !self
                .feed
                .as_ref()
                .and_then(|f| f.actor(id))
                .is_some_and(|a| a.is_space() && !a.archived)
        {
            return;
        }
        if let Some(previous) = self.selected_space.replace(id.to_owned()) {
            self.drafts
                .insert(previous, std::mem::take(&mut self.quick_message));
        }
        self.quick_message = self.drafts.remove(id).unwrap_or_default();
        self.active_topic = None;
        self.close_popovers();
        if self.net.is_some() {
            link::read_feed(self);
        }
    }

    /// Only send presence on actual edits. Selection, focus and rendering are silent.
    pub fn message_edited(&mut self, _: &mut Tx) {
        if !self.quick_message.text.trim().is_empty() {
            link::typing(self);
        }
    }

    pub fn send_message(&mut self) {
        let message = self.quick_message.text.trim().to_owned();
        let Some(space) = self.selected_space.clone() else {
            return;
        };
        if message.is_empty()
            || !self
                .feed
                .as_ref()
                .and_then(|f| f.actor(&space))
                .is_some_and(|a| a.is_space() && a.can_post && !a.archived)
        {
            return;
        }
        if self.net.is_some() {
            link::create_post(self, message, Some(space), None, vec![], vec![], false);
        } else {
            self.sample_create_post(message, &space, None, vec![]);
        }
        self.quick_message = TextEdit::new("");
    }

    pub fn request_photos(&mut self) {
        photos::want(self);
    }

    /// Timestamp for local submissions, using the sample clock in the demo.
    pub fn sample_timestamp(&self) -> String {
        format_iso(self.now_ms)
    }

    pub fn next_local_id(&mut self) -> u64 {
        self.sample_seq += 1;
        self.sample_seq
    }

    pub fn show_notice(&mut self, msg: impl Into<String>) {
        self.notice_seq = self.notice_seq.wrapping_add(1);
        self.notice = Some(msg.into());
        let seq = self.notice_seq;
        link::schedule_notice_clear(self, seq);
    }

    pub fn any_popover_open(&self) -> bool {
        self.feed_menu_open
            || self.profile_filter_open
            || self.space_notif_open
            || self.settings_open
            || self.workspace_menu_open
            || self.add_column_menu.is_some()
            || self.post_menu.is_some()
            || self.media_menu.is_some()
    }

    pub fn close_popovers(&mut self) {
        self.feed_menu_open = false;
        self.profile_filter_open = false;
        self.space_notif_open = false;
        self.settings_open = false;
        self.workspace_menu_open = false;
        self.add_column_menu = None;
        self.post_menu = None;
        self.media_menu = None;
    }

    pub fn close_modal(&mut self) {
        if let Some(c) = &self.composer
            && let ComposerMode::New { space_id } = &c.mode
        {
            let key = drafts::post_key(space_id);
            let body = c.text.text.clone();
            drafts::set(self, key, &body);
        }
        composer::cleanup_composer_attachments(self);
        self.modal = None;
        self.composer = None;
    }

    pub fn feed_scroll_y(&self) -> f32 {
        f32::from_bits(self.feed_scroll_y.load(Ordering::Relaxed))
    }

    pub fn set_feed_scroll_y(&self, y: f32) {
        self.feed_scroll_y.store(y.to_bits(), Ordering::Relaxed);
    }

    fn near_feed_top(&self) -> bool {
        self.feed_scroll_y() <= 72.0
    }

    /// True if `post` belongs in the currently visible feed or Space list.
    fn post_matches_current_view(&self, post: &Post) -> bool {
        match &self.route {
            Route::Feed => {
                let Some(topic_name) = &self.active_topic else {
                    return true;
                };
                let Some(feed) = &self.feed else {
                    return false;
                };
                feed.topics
                    .iter()
                    .find(|tp| tp.name == *topic_name)
                    .is_some_and(|tp| {
                        let tags: Vec<String> = tp.tags.iter().map(|t| t.to_lowercase()).collect();
                        post.workspace_tags.iter().any(|wt| {
                            let tok = wt.token.as_deref().unwrap_or(&wt.name).to_lowercase();
                            tags.contains(&tok) || tags.contains(&wt.name.to_lowercase())
                        })
                    })
            }
            Route::Profile(id) => {
                self.profile_tab == ProfileTab::Posts && post.destination.id == *id
            }
            _ => false,
        }
    }

    /// Newly arrived posts waiting to be revealed in the current feed or Space view.
    pub fn pending_posts_for_current_view(&self) -> Vec<&Post> {
        self.pending_new_posts
            .iter()
            .filter(|p| self.post_matches_current_view(p))
            .collect()
    }

    /// Rebuild the buffer from the authorized response so edits and revocations
    /// take effect even before the reader reveals incoming posts.
    fn buffer_arrivals(&mut self, next: &mut FeedState) {
        self.pending_new_posts.clear();
        let Some(old) = &self.feed else { return };
        if self.layout.navigation != Navigation::Deck
            || self.near_feed_top()
            || old.studio_id != next.studio_id
            || old.posts.is_empty()
            || !matches!(self.route, Route::Feed | Route::Profile(_))
        {
            return;
        }
        let seen: std::collections::HashSet<_> = old.posts.iter().map(|p| p.id.as_str()).collect();
        let Some(boundary) = next.posts.iter().position(|p| seen.contains(p.id.as_str())) else {
            return;
        };
        let mut position = 0;
        next.posts.retain(|p| {
            position += 1;
            if position <= boundary
                && p.author.id != next.me.id
                && self.post_matches_current_view(p)
            {
                self.pending_new_posts.push(p.clone());
                false
            } else {
                true
            }
        });
        self.pending_new_posts.reverse();
    }

    /// Inserts a newly arrived root post immediately when the reader is near the top (or viewing
    /// another screen), or holds it in `pending_new_posts` when the reader is scrolled down so
    /// the floating "New post(s)" pill can reveal it without jumping their scroll position.
    pub fn enqueue_or_insert_live_post(&mut self, post: Post) {
        if let Some(feed) = &mut self.feed {
            feed.note_activity(&post);
        }
        let should_buffer = !self.near_feed_top() && self.post_matches_current_view(&post);
        if should_buffer {
            self.pending_new_posts.push(post);
        } else if let Some(feed) = &mut self.feed {
            feed.posts.insert(0, post);
        }
        photos::want(self);
    }

    /// Reveals all buffered new posts at the top of the feed and optionally glides back to top.
    pub fn flush_pending_new_posts(
        &mut self,
        tx: Option<&mut Tx>,
        scroll_key: Option<&str>,
    ) -> bool {
        if self.pending_new_posts.is_empty() {
            return false;
        }
        let queued = std::mem::take(&mut self.pending_new_posts);
        if let Some(feed) = &mut self.feed {
            feed.posts.splice(0..0, queued.into_iter().rev());
        }
        if let Some(tx) = tx {
            tx.animated();
            tx.motion(rune::Spring::new(0.42, 0.04));
            if let Some(key) = scroll_key {
                tx.scroll_to(key, 0.0, 0.0);
            }
        }
        photos::want(self);
        true
    }

    pub fn select_profile_tab(&mut self, tab: ProfileTab, filter: Option<&str>) {
        self.set_profile_tab(tab, filter);
        link::pages::sync(self);
    }

    fn set_profile_tab(&mut self, tab: ProfileTab, filter: Option<&str>) {
        self.close_popovers();
        self.profile_tab = tab;
        self.profile_filter = filter.map(str::to_owned);
    }

    pub fn go(&mut self, route: Route) {
        link::note_interaction(self);
        self.flush_pending_new_posts(None, None);
        self.set_feed_scroll_y(0.0);
        self.sidebar_open = false;
        self.sidebar_drag = None;
        self.page_drag = None;
        self.close_popovers();
        if let Route::Profile(id) = &route {
            self.set_profile_tab(ProfileTab::Posts, None);
            if self
                .feed
                .as_ref()
                .and_then(|f| f.actor(id))
                .is_some_and(|a| a.is_space())
            {
                self.recent.retain(|r| r != id);
                self.recent.insert(0, id.clone());
                self.recent.truncate(8);
                self.sync_share_context();
            }
        }
        if self.route != route {
            let from = std::mem::replace(&mut self.route, route);
            if matches!(self.route, Route::Thread(_) | Route::Profile(_)) {
                self.back.push(from);
            } else {
                self.back.clear();
            }
        }
        if matches!(&self.route, Route::Channel(_)) && self.mac_channels.supported {
            self.mac_channels.refresh_sync();
            mac_channels::start_permissions_poller(self);
        }
        link::pages::sync(self);
    }

    pub(crate) fn open_resource(&mut self, resource: &feed_model::SpaceResource, tx: &mut Tx) {
        if self.link == Link::Sample {
            self.modal = Some(Modal::ResourcePreview(resource.clone()));
        } else if let Some(href) = resource.href.as_deref().filter(|u| u.starts_with("https://")) {
            tx.open_url(href).ok();
        } else {
            self.show_notice(format!("{} opens in Zo.", resource.label));
        }
    }

    pub fn open_thread(&mut self, post_id: &str) {
        self.reply = Some(InlineReplyState::closed(post_id.to_owned()));
        self.go(Route::Thread(post_id.to_owned()));
        if self.net.is_some() {
            link::read_thread(self, post_id);
        }
    }

    pub fn go_back(&mut self) {
        self.flush_pending_new_posts(None, None);
        self.set_feed_scroll_y(0.0);
        self.page_drag = None;
        self.close_popovers();
        self.route = self.back.pop().unwrap_or_default();
        link::pages::sync(self);
    }

    /// The page a phone returns to from here, or `None` on the main pages in the tab bar.
    pub(crate) fn phone_back_route(&self) -> Option<Route> {
        self.back
            .last()
            .cloned()
            .or_else(|| (!self.route.is_main()).then(Route::default))
    }

    /// Whether the page a back swipe uncovers can itself go back.
    pub(crate) fn phone_page_can_go_back(&self, under: &Route) -> bool {
        self.back.len() > 1 || !under.is_main()
    }

    pub(crate) fn phone_depth(&self) -> usize {
        let root = self.back.first().unwrap_or(&self.route);
        self.back.len() + usize::from(!root.is_main())
    }

    pub fn search_for(&mut self, query: &str) {
        self.search = TextEdit::new(query);
        self.search_hits.clear();
        self.go(Route::Search);
        self.run_server_search();
    }

    pub fn run_server_search(&mut self) {
        let q = self.search.text.trim().to_owned();
        if q.len() >= 2 && self.net.is_some() {
            link::search_server(self, &q);
        }
    }

    pub fn select_topic(&mut self, topic: Option<String>) {
        self.feed_menu_open = false;
        if self.active_topic == topic {
            return;
        }
        self.active_topic = topic;
        if self.net.is_some() && !self.uses_deck() {
            link::reset_digest(self);
            link::read_feed(self);
        }
    }

    /// Which feed the primary column is currently showing, if it maps to a deck feed.
    pub fn primary_column(&self) -> Option<FeedColumn> {
        match &self.route {
            Route::Feed => Some(match &self.active_topic {
                Some(topic) => FeedColumn::Topic(topic.clone()),
                None => FeedColumn::Latest,
            }),
            Route::Profile(id) => Some(FeedColumn::Profile(id.clone())),
            Route::Activity => Some(FeedColumn::Activity),
            _ => None,
        }
    }

    /// Key of the column currently showing `kind`, if it is already open in the deck.
    pub fn open_column_key(&self, kind: &FeedColumn) -> Option<String> {
        if self
            .primary_column()
            .as_ref()
            .is_some_and(|primary| primary.same_feed(kind))
        {
            return Some("column".to_owned());
        }
        self.extra_columns
            .iter()
            .find(|col| col.kind.same_feed(kind))
            .map(|col| format!("deck/extra/{}", col.id))
    }

    /// Opens `kind` right next to `after_column` (0 = primary column, 1.. = extra columns),
    /// or returns the existing column key if that feed is already open.
    pub fn add_feed_column(&mut self, after_column: usize, kind: FeedColumn) -> String {
        self.add_column_menu = None;
        if let Some(existing) = self.open_column_key(&kind) {
            return existing;
        }
        let was_empty = self.extra_columns.is_empty();
        let id = self.next_local_id();
        let insert_at = after_column.min(self.extra_columns.len());
        self.extra_columns
            .insert(insert_at, DeckColumn { id, kind });
        if was_empty && self.active_topic.is_some() && self.net.is_some() {
            link::reset_digest(self);
            link::read_feed(self);
        }
        if matches!(&self.route, Route::Channel(_)) && self.mac_channels.supported {
            self.mac_channels.refresh_sync();
            mac_channels::start_permissions_poller(self);
        }
        link::pages::sync(self);
        format!("deck/extra/{id}")
    }

    /// Mounted cards share a four-request queue across columns.
    pub fn queue_link_previews(&mut self, urls: &[String]) {
        if self.net.is_none() {
            return;
        }
        for url in urls {
            if !self.link_previews.contains_key(url) {
                self.link_previews
                    .insert(url.clone(), LinkPreviewState::Loading);
                self.link_preview_queue.push_back(url.clone());
            }
        }
        link::pump_link_previews(self);
    }

    /// Closes a column in the deck (0 = primary column, 1.. = extra columns), keeping at least one.
    pub fn close_column(&mut self, column_index: usize) {
        self.close_popovers();
        if self.extra_columns.is_empty() {
            return;
        }
        if column_index == 0 {
            let promoted = self.extra_columns.remove(0);
            self.back.clear();
            match promoted.kind {
                FeedColumn::Latest => {
                    self.route = Route::Feed;
                    self.active_topic = None;
                }
                FeedColumn::Topic(name) => {
                    self.route = Route::Feed;
                    self.active_topic = Some(name);
                }
                FeedColumn::Profile(id) => {
                    self.route = Route::Profile(id);
                    self.select_profile_tab(ProfileTab::Posts, None);
                }
                FeedColumn::Activity => {
                    self.route = Route::Activity;
                }
            }
        } else {
            let idx = column_index - 1;
            if idx < self.extra_columns.len() {
                self.extra_columns.remove(idx);
            }
        }
        if self.extra_columns.is_empty()
            && self.route == Route::Feed
            && self.active_topic.is_some()
            && self.net.is_some()
        {
            link::reset_digest(self);
            link::read_feed(self);
        }
    }

    // -----------------------------------------------------------------------
    // Composer, replies, edit, delete, move
    // -----------------------------------------------------------------------

    pub fn accepts_composer_drop(&self) -> bool {
        matches!(self.modal, Some(Modal::Composer))
            && self
                .composer
                .as_ref()
                .is_some_and(|c| matches!(c.mode, ComposerMode::New { .. }) && !c.busy)
    }

    pub fn open_new_composer(&mut self, space_id: Option<String>) {
        link::note_interaction(self);
        self.close_popovers();
        self.sidebar_open = false;
        self.sidebar_drag = None;
        let Some(feed) = &self.feed else { return };
        let writable = feed.writable_spaces();
        if writable.is_empty() {
            self.show_notice("You don't have a Space you can post in yet.");
            return;
        }
        let chosen = space_id
            .or_else(|| self.selected_space.clone())
            .filter(|id| writable.iter().any(|s| s.id == *id))
            .or_else(|| match &self.route {
                Route::Profile(id) if writable.iter().any(|s| s.id == *id) => Some(id.clone()),
                _ => None,
            })
            .or_else(|| {
                writable
                    .iter()
                    .find(|s| s.id == feed.home_id)
                    .map(|s| s.id.clone())
            })
            .unwrap_or_else(|| writable[0].id.clone());
        let restored = drafts::get(self, &drafts::post_key(&chosen)).map(str::to_owned);
        let mut comp = ComposerState::new_post(chosen);
        if let Some(saved) = restored {
            comp.text = TextEdit::new(&saved);
        }
        comp.space_order = writable.iter().map(|s| s.id.clone()).collect();
        self.composer = Some(comp);
        self.modal = Some(Modal::Composer);
        if self.workspace_tags.is_empty() && self.net.is_some() {
            link::load_tags(self);
        }
    }

    pub fn open_edit_composer(&mut self, post_id: &str, revision: u32, text: &str) {
        self.close_popovers();
        self.composer = Some(ComposerState::edit_post(post_id.to_owned(), revision, text));
        self.modal = Some(Modal::Composer);
    }

    /// Opens the one-tap Space share composer pre-filled with content from iOS Share Sheet or
    /// a `zofeed://share` deep link.
    pub fn open_share_composer(&mut self, incoming: share::IncomingShare) {
        self.close_popovers();
        self.sidebar_open = false;
        self.sidebar_drag = None;
        let Some(feed) = &self.feed else {
            self.pending_share = Some(incoming);
            return;
        };
        let writable = feed.writable_spaces();
        if writable.is_empty() {
            self.show_notice("You don't have a Space you can post in yet.");
            return;
        }
        let chosen = incoming
            .space
            .as_deref()
            .and_then(|wanted| {
                writable
                    .iter()
                    .find(|sp| sp.id == wanted || sp.name.eq_ignore_ascii_case(wanted))
                    .map(|sp| sp.id.clone())
            })
            .or_else(|| {
                self.recent
                    .iter()
                    .find(|id| writable.iter().any(|sp| sp.id == **id))
                    .cloned()
            })
            .or_else(|| {
                writable
                    .iter()
                    .find(|s| s.id == feed.home_id)
                    .map(|s| s.id.clone())
            })
            .unwrap_or_else(|| writable[0].id.clone());

        let initial_text = incoming.initial_post_text();
        let mut comp = ComposerState::from_share(chosen.clone(), initial_text);
        comp.space_order = writable.iter().map(|s| s.id.clone()).collect();
        for file in incoming.files {
            let local_id = self.next_local_id();
            let preview = if file.mime_type.starts_with("image/") {
                self.images.as_ref().map(|c| c.load(file.bytes.clone()))
            } else {
                None
            };
            let (video_preview_url, temp_file) =
                composer::make_video_preview(self, local_id, &file.mime_type, &file.bytes);
            comp.attachments.push(composer::PendingAttachment {
                id: local_id,
                name: file.name,
                mime: file.mime_type.clone(),
                size: file.bytes.len(),
                status: composer::UploadStatus::Staged,
                preview,
                video_preview_url,
                temp_file,
                source: Some((file.mime_type, file.bytes)),
            });
        }
        self.composer = Some(comp);
        self.modal = Some(Modal::Composer);
        if self.workspace_tags.is_empty() && self.net.is_some() {
            link::load_tags(self);
        }
    }

    pub fn flush_pending_share(&mut self) {
        if self.feed.is_some()
            && let Some(share) = self.pending_share.take()
        {
            self.open_share_composer(share);
        }
    }

    pub fn switch_composer_space(&mut self, space_id: String) {
        let prev = self.composer.as_ref().and_then(|c| match &c.mode {
            ComposerMode::New { space_id: old } if old != &space_id => {
                Some((old.clone(), c.text.text.clone()))
            }
            _ => None,
        });
        let carrying_text = prev
            .as_ref()
            .is_some_and(|(_, text)| !text.trim().is_empty());
        if let Some((old_id, old_text)) = prev {
            if carrying_text {
                // Moving an in-progress post to a different Space relocates its draft rather than
                // leaving a ghost copy behind in the previous Space.
                drafts::clear(self, &drafts::post_key(&old_id));
                drafts::set(self, drafts::post_key(&space_id), &old_text);
            } else {
                drafts::set(self, drafts::post_key(&old_id), &old_text);
            }
        }
        let next_draft = drafts::get(self, &drafts::post_key(&space_id)).map(str::to_owned);
        if let Some(c) = &mut self.composer {
            if c.text.text.trim().is_empty()
                && let Some(saved) = next_draft
            {
                c.text = TextEdit::new(&saved);
            }
            c.mode = ComposerMode::New { space_id };
            c.space_picker_open = false;
            c.space_filter = rune::TextEdit::new("");
        }
    }

    pub fn handle_deep_link(&mut self, raw_url: &str, tx: &mut Tx) {
        if link::handle_auth_callback(self, raw_url) {
            return;
        }
        let Some(deep) = share::parse_deep_link(raw_url) else {
            return;
        };
        match deep {
            share::DeepLink::Share(incoming) => {
                self.open_share_composer(incoming);
                tx.focus_when_shown("composer/input", false);
            }
            share::DeepLink::Post(post_id) => {
                self.open_thread(&post_id);
            }
            share::DeepLink::Space(space_id) => {
                self.go(Route::Profile(space_id));
            }
        }
    }

    pub fn submit_composer(&mut self) {
        let Some(c) = &mut self.composer else { return };
        if !c.can_submit() {
            return;
        }
        let text = c.text.text.trim().to_owned();
        let widgets = match &c.widget {
            Some(draft) => match draft.to_definition() {
                Ok(def) => vec![def],
                Err(msg) => {
                    c.error = Some(msg);
                    return;
                }
            },
            None => Vec::new(),
        };
        let has_attachments = c.has_attachable_items();
        if text.is_empty() && widgets.is_empty() && !has_attachments {
            c.error = Some("Write something to post.".into());
            return;
        }
        c.error = None;
        let mode = c.mode.clone();
        if self.net.is_some() {
            match mode {
                ComposerMode::New { space_id } => {
                    if c
                        .attachments
                        .iter()
                        .any(|a| matches!(a.status, composer::UploadStatus::Failed(_)))
                    {
                        c.error = Some("Remove the file that couldn’t be added, then post.".into());
                        return;
                    }
                    // Files leave the device only now. The composer closes at once and the
                    // timeline shows the rest.
                    let files = std::mem::take(&mut c.attachments);
                    c.text = TextEdit::new("");
                    for file in &files {
                        composer::cleanup_attachment_preview(self, file);
                    }
                    drafts::clear(self, &drafts::post_key(&space_id));
                    self.close_modal();
                    if files.is_empty() {
                        link::create_post(
                            self,
                            text,
                            Some(space_id),
                            None,
                            Vec::new(),
                            widgets,
                            false,
                        );
                    } else {
                        link::uploads::create_post(self, text, space_id, widgets, files);
                    }
                }
                ComposerMode::Edit { post_id, revision } => {
                    c.busy = true;
                    link::update_post(self, &post_id, revision, &text);
                }
            }
        } else {
            // Sample mode: apply locally so the demo is genuinely interactive.
            let sample_attachments: Vec<(
                String,
                String,
                usize,
                Option<Vec<u8>>,
                Option<String>,
            )> = c
                .attachments
                .iter_mut()
                .filter(|a| a.is_attachable())
                .map(|a| {
                    let bytes = a.source.as_ref().map(|(_, b)| b.clone());
                    let vid_url = a.video_preview_url.take();
                    a.temp_file = None;
                    (a.name.clone(), a.mime.clone(), a.size, bytes, vid_url)
                })
                .collect();
            match mode {
                ComposerMode::New { space_id } => {
                    self.sample_create_post(text, &space_id, None, widgets);
                    drafts::clear(self, &drafts::post_key(&space_id));
                    if let Some(c) = &mut self.composer {
                        c.text = TextEdit::new("");
                    }
                    if !sample_attachments.is_empty() {
                        if let Some(feed) = &mut self.feed
                            && let Some(post) = feed.posts.first_mut()
                        {
                            for (i, (name, mime, size, bytes, vid_url)) in
                                sample_attachments.into_iter().enumerate()
                            {
                                let is_img = mime.starts_with("image/");
                                let is_vid = mime.starts_with("video/");
                                let url = if is_img
                                    && let Some(bytes) = bytes
                                {
                                    let encoded = encode_base64(&bytes);
                                    format!("data:{mime};base64,{encoded}")
                                } else if is_vid {
                                    vid_url.unwrap_or_default()
                                } else {
                                    String::new()
                                };
                                post.artifacts.push(Artifact {
                                    id: format!("att_local_{}_{i}", self.sample_seq),
                                    name,
                                    kind: if is_img {
                                        "image"
                                    } else if is_vid {
                                        "video"
                                    } else {
                                        "file"
                                    }
                                    .into(),
                                    url,
                                    mime_type: Some(mime),
                                    size: Some(size as u64),
                                    width: None,
                                    height: None,
                                    placeholder: None,
                                    presentation: None,
                                    poster: None,
                                    link_url: None,
                                    native_widget: None,
                                });
                            }
                        }
                        photos::want(self);
                    }
                }
                ComposerMode::Edit { post_id, .. } => {
                    if let Some(feed) = &mut self.feed
                        && let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id)
                    {
                        post.text = text;
                        post.edited_at = Some("2026-01-12T16:00:00.000Z".into());
                        post.revision += 1;
                    }
                }
            }
            self.close_modal();
        }
    }

    /// Starts over with the text of a post whose files are gone.
    pub fn rewrite_submission(&mut self, id: &str) {
        let Some(item) = self.submissions().iter().find(|item| item.id == id) else {
            return;
        };
        let (text, space) = (item.draft().to_owned(), item.destination.clone());
        self.open_share_composer(share::IncomingShare {
            text: Some(text),
            space,
            ..Default::default()
        });
        if self.composer.is_some() {
            self.dismiss_failed(id);
        }
    }

    pub fn open_inline_reply(&mut self, parent_id: &str) {
        link::note_interaction(self);
        let saved = drafts::get(self, &drafts::reply_key(parent_id)).map(str::to_owned);
        match &mut self.reply {
            Some(r) if r.parent_id == parent_id => r.open = true,
            _ => {
                let mut r = InlineReplyState::closed(parent_id.to_owned());
                if let Some(text) = saved {
                    r.text = TextEdit::new(&text);
                }
                r.open = true;
                self.reply = Some(r);
            }
        }
        if self.workspace_tags.is_empty() && self.net.is_some() {
            link::load_tags(self);
        }
    }

    pub fn submit_inline_reply(&mut self) {
        let Some(r) = &mut self.reply else { return };
        let text = r.text.text.trim().to_owned();
        if r.busy || text.is_empty() {
            return;
        }
        let parent_id = r.parent_id.clone();
        r.error = None;
        let draft_key = drafts::reply_key(&parent_id);
        if self.net.is_some() {
            r.busy = true;
            drafts::clear(self, &draft_key);
            link::create_post(
                self,
                text,
                None,
                Some(parent_id),
                Vec::new(),
                Vec::new(),
                true,
            );
        } else {
            let space_id = self
                .feed
                .as_ref()
                .and_then(|f| f.post(&parent_id))
                .map(|p| p.destination.id.clone())
                .unwrap_or_else(|| "home".into());
            self.sample_create_post(text, &space_id, Some(parent_id), Vec::new());
            drafts::clear(self, &draft_key);
            if let Some(r) = &mut self.reply {
                r.open = false;
                r.text = TextEdit::new("");
            }
        }
    }

    pub fn delete_post(&mut self, post_id: &str) {
        if self.net.is_some() {
            link::delete_post(self, post_id);
        } else if let Some(feed) = &mut self.feed {
            feed.posts
                .retain(|p| p.id != post_id && p.parent_id.as_deref() != Some(post_id));
            if matches!(&self.route, Route::Thread(tid) if tid == post_id) {
                self.go_back();
            }
        }
    }

    pub fn move_post(&mut self, post_id: &str, destination_id: &str) {
        if self.net.is_some() {
            link::move_post(self, post_id, destination_id);
        } else if let Some(feed) = &mut self.feed
            && let Some(dest) = feed.actor(destination_id).cloned()
        {
            for p in &mut feed.posts {
                if p.id == post_id || p.root_id == post_id {
                    p.destination = dest.clone();
                }
            }
        }
    }

    pub fn sync_share_context(&self) {
        if self.link == Link::Sample {
            return;
        }
        #[cfg(target_os = "ios")]
        self.services.sync_destinations(self.net.as_ref().and_then(|net| {
            Some(share::destinations(
                self.feed.as_ref()?,
                Some(&net.server.origin),
                Some(net.client.id()?),
                &self.recent,
            ))
        }));
        let Some(dir) = &self.share_dir else { return };
        let Some(feed) = &self.feed else { return };
        let (origin, token, workspace_id) = match &self.net {
            Some(net) => (
                Some(net.server.origin.as_str()),
                net.server.token.as_deref(),
                net.client.id(),
            ),
            None => (None, None, None),
        };
        share::write_share_context(dir, feed, origin, token, workspace_id, &self.recent);
    }

    pub fn drain_share_outbox(&mut self) -> bool {
        let Some(dir) = self.share_dir.clone() else {
            return false;
        };
        if self.feed.is_none() {
            return false;
        }
        let queued = share::drain_outbox(&dir);
        if queued.is_empty() {
            return false;
        }
        let count = queued.len();
        for item in queued {
            let space_id = self
                .feed
                .as_ref()
                .and_then(|f| f.actor(&item.space_id).map(|a| a.id.clone()))
                .or_else(|| self.feed.as_ref().map(|f| f.home_id.clone()))
                .unwrap_or_else(|| "home".into());
            if self.net.is_some() {
                if item.files.is_empty() {
                    link::create_post(
                        self,
                        item.text,
                        Some(space_id),
                        None,
                        Vec::new(),
                        Vec::new(),
                        false,
                    );
                } else {
                    // Open pre-filled composer to upload & finish any offline-queued files.
                    self.open_share_composer(share::IncomingShare {
                        title: None,
                        text: Some(item.text),
                        url: None,
                        space: Some(space_id),
                        files: item.files,
                    });
                }
            } else {
                self.sample_create_post_with_files(item.text, &space_id, item.files);
            }
        }
        if self.net.is_none() {
            let label = if count == 1 {
                "Shared post added.".to_owned()
            } else {
                format!("{count} shared posts added.")
            };
            self.show_notice(label);
        }
        true
    }

    fn poll_outbox(&mut self) -> bool {
        if self.share_dir.is_none() || self.feed.is_none() || self.link == Link::Connecting {
            return false;
        }
        let now = link::now_ms();
        if now.saturating_sub(self.outbox_checked_ms) >= 1500 {
            self.outbox_checked_ms = now;
            return self.drain_share_outbox();
        }
        false
    }

    fn sample_create_post_with_files(
        &mut self,
        text: String,
        space_id: &str,
        files: Vec<share::SharedFile>,
    ) {
        self.sample_create_post(text, space_id, None, Vec::new());
        let Some(feed) = &mut self.feed else { return };
        let Some(post) = feed.posts.first_mut() else {
            return;
        };
        for (i, file) in files.into_iter().enumerate() {
            let is_img = file.mime_type.starts_with("image/");
            let url = if is_img {
                let encoded = encode_base64(&file.bytes);
                format!("data:{};base64,{encoded}", file.mime_type)
            } else {
                String::new()
            };
            post.artifacts.push(Artifact {
                id: format!("att_share_{}_{i}", self.sample_seq),
                name: file.name,
                kind: if is_img { "image" } else { "file" }.into(),
                url,
                mime_type: Some(file.mime_type),
                size: Some(file.bytes.len() as u64),
                width: None,
                height: None,
                placeholder: None,
                presentation: None,
                poster: None,
                link_url: None,
                native_widget: None,
            });
        }
        photos::want(self);
    }

    /// Build the same interactive artifact for local posts, sample replies and pending writes.
    pub fn local_widget(wid: String, viewer_id: &str, def: WidgetDefinition) -> Artifact {
        Artifact {
            id: wid.clone(),
            name: def.default_title().to_owned(),
            kind: "native_widget".into(),
            url: String::new(),
            mime_type: None,
            size: None,
            width: None,
            height: None,
            placeholder: None,
            presentation: None,
            poster: None,
            link_url: None,
            native_widget: Some(Widget {
                artifact_id: wid,
                version_id: "1".into(),
                viewer_principal_id: Some(viewer_id.to_owned()),
                definition: def,
                can_participate: true,
                can_edit: true,
                can_add: true,
                can_decide: true,
                own_response: serde_json::Value::Null,
                own_responses: Vec::new(),
                counts: Some(BTreeMap::new()),
                response_count: 0,
                participants: Vec::new(),
                completed: BTreeMap::new(),
                completed_by: BTreeMap::new(),
                approvers: Vec::new(),
                decision: None,
                own_answers: BTreeMap::new(),
                responses: Some(Vec::new()),
            }),
        }
    }

    /// A local render model only. Live timelines receive their posts from Zo.
    fn local_post(
        feed: &FeedState,
        id: String,
        text: String,
        space_id: &str,
        parent_id: Option<String>,
        widgets: Vec<WidgetDefinition>,
        created_at: String,
    ) -> Post {
        let destination = feed
            .actor(space_id)
            .cloned()
            .unwrap_or_else(|| feed.me.clone());
        let root_id = parent_id
            .as_deref()
            .and_then(|pid| feed.post(pid).map(|p| p.root_id.clone()))
            .unwrap_or_else(|| id.clone());
        let artifacts = widgets.into_iter().enumerate().map(|(i, def)| {
            Self::local_widget(format!("wdg_local_{id}_{i}"), &feed.me.id, def)
        }).collect();
        Post {
            id: id.clone(),
            client_id: None,
            author: feed.me.clone(),
            destination,
            text,
            created_at,
            edited_at: None,
            root_id,
            parent_id: parent_id.clone(),
            revision: 1,
            liked: false,
            likes: 0,
            replies: 0,
            artifacts,
            references: Vec::new(),
            tags: Vec::new(),
            workspace_tags: Vec::new(),
            work_state: None,
            agent_replies: Vec::new(),
            via: None,
            can: PostCan {
                edit: true,
                delete: true,
                r#move: parent_id.is_none(),
            },
        }
    }

    fn sample_create_post(
        &mut self,
        text: String,
        space_id: &str,
        parent_id: Option<String>,
        widgets: Vec<WidgetDefinition>,
    ) {
        self.sample_seq += 1;
        let id = format!("post_local_{}", self.sample_seq);
        let created_at = self.sample_timestamp();
        let Some(feed) = &mut self.feed else { return };
        let post = Self::local_post(
            feed,
            id.clone(),
            text,
            space_id,
            parent_id.clone(),
            widgets,
            created_at,
        );
        if let Some(pid) = &parent_id {
            if let Some(parent) = feed.posts.iter_mut().find(|p| p.id == *pid) {
                parent.replies += 1;
            }
            if *pid != post.root_id
                && let Some(root) = feed.posts.iter_mut().find(|p| p.id == post.root_id)
            {
                root.replies += 1;
            }
        }
        feed.note_activity(&post);
        feed.posts.insert(0, post);
        if let Some(pid) = parent_id.as_deref()
            && let Some(thread) = &mut self.loaded_thread
            && thread.root.id == pid
        {
            thread.root.replies += 1;
            if let Some(created) = feed.posts.first().cloned() {
                thread.replies.push(created);
            }
        }
        self.services.sample_post(self, &id);
        if matches!(&self.route, Route::Channel(_)) && self.mac_channels.supported {
            self.mac_channels.refresh_sync();
            mac_channels::start_permissions_poller(self);
        }
    }

    // -----------------------------------------------------------------------
    // Likes & notifications
    // -----------------------------------------------------------------------

    pub fn is_liked(&self, post: &Post) -> bool {
        self.liked.get(&post.id).copied().unwrap_or(post.liked)
    }

    pub fn likes(&self, post: &Post) -> u32 {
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
        link::note_interaction(self);
        let post = self
            .loaded_thread
            .as_ref()
            .and_then(|t| {
                std::iter::once(&t.root)
                    .chain(&t.replies)
                    .find(|p| p.id == post_id)
            })
            .or_else(|| self.post(post_id));
        let Some(post) = post else { return };
        let now = !self.is_liked(post);
        self.liked.insert(post_id.to_owned(), now);
        link::like(self, post_id, now);
    }

    pub fn open_likes(&mut self, post_id: &str) {
        self.close_popovers();
        self.likes_page = None;
        self.likes_error = None;
        self.modal = Some(Modal::Likes {
            post_id: post_id.to_owned(),
        });
        link::load_likes(self, post_id);
    }

    pub fn unread_notifications(&self, feed: &FeedState) -> usize {
        feed.notifications
            .iter()
            .filter(|n| !n.read && !self.read_notifications.contains(&n.id))
            .count()
    }

    pub fn mark_notification_read(&mut self, notification_id: Option<&str>) {
        if let Some(id) = notification_id {
            self.read_notifications.insert(id.to_owned());
        } else if let Some(feed) = &self.feed {
            for n in &feed.notifications {
                self.read_notifications.insert(n.id.clone());
            }
        }
        // `cloud.notification.read` already dispatches a quiet seen push to other devices.
        link::mark_notification_read(self, notification_id);
    }

    pub fn space_notification_level<'a>(&'a self, feed: &'a FeedState, space_id: &str) -> &'a str {
        self.space_notif_overrides
            .get(space_id)
            .map(String::as_str)
            .unwrap_or_else(|| feed.space_notification_level(space_id))
    }

    pub fn set_space_notification_level(&mut self, actor_id: &str, level: &str) {
        self.space_notif_overrides
            .insert(actor_id.to_owned(), level.to_owned());
        link::set_space_notification_level(self, actor_id, level);
    }

    // -----------------------------------------------------------------------
    // All 6 widget interactions
    // -----------------------------------------------------------------------

    pub fn widget_input(&self, key: &str) -> &TextEdit {
        self.widget_inputs.get(key).unwrap_or(&self.empty_edit)
    }

    pub fn widget_input_mut(&mut self, key: &str) -> &mut TextEdit {
        self.widget_inputs
            .entry(key.to_owned())
            .or_insert_with(|| TextEdit::new(""))
    }

    pub fn take_widget_input(&mut self, key: &str) -> String {
        let val = self
            .widget_inputs
            .get(key)
            .map(|e| e.text.trim().to_owned())
            .unwrap_or_default();
        if let Some(edit) = self.widget_inputs.get_mut(key) {
            *edit = TextEdit::new("");
        }
        val
    }

    pub fn seed_form_inputs_from_posts(&mut self, posts: &[Post]) {
        for post in posts {
            for w in post.widgets() {
                if matches!(w.definition, WidgetDefinition::Form { .. }) {
                    for (fid, ans) in &w.own_answers {
                        let key = format!("form:{}:{fid}", w.artifact_id);
                        self.widget_inputs
                            .entry(key)
                            .or_insert_with(|| TextEdit::new(ans));
                    }
                }
            }
        }
    }

    pub fn toggle_vote(&mut self, widget_id: &str, choice: &str, own: Option<String>) {
        let again = own.as_deref() == Some(choice);
        let next = (!again).then(|| choice.to_owned());
        self.votes.insert(widget_id.to_owned(), next.clone());
        let wid = widget_id.to_owned();
        link::widget_respond(
            self,
            widget_id,
            json!({ "operation": "vote", "choiceId": next }),
            move |s| {
                s.votes.remove(&wid);
            },
        );
    }

    pub fn toggle_multi_choice(&mut self, widget_id: &str, choice: &str, mut current: Vec<String>) {
        if let Some(pos) = current.iter().position(|c| c == choice) {
            current.remove(pos);
        } else {
            current.push(choice.to_owned());
        }
        self.widget_multi
            .insert(widget_id.to_owned(), current.clone());
        let wid = widget_id.to_owned();
        link::widget_respond(
            self,
            widget_id,
            json!({ "operation": "choose", "choiceIds": current }),
            move |s| {
                s.widget_multi.remove(&wid);
            },
        );
    }

    pub fn toggle_rsvp(&mut self, widget_id: &str, response: &str, own: Option<String>) {
        let again = own.as_deref() == Some(response);
        let next = (!again).then(|| response.to_owned());
        self.votes.insert(widget_id.to_owned(), next.clone());
        let wid = widget_id.to_owned();
        link::widget_respond(
            self,
            widget_id,
            json!({ "operation": "rsvp", "response": next }),
            move |s| {
                s.votes.remove(&wid);
            },
        );
    }

    pub fn toggle_checklist_item(&mut self, widget_id: &str, item_id: &str, completed: bool) {
        let key = (widget_id.to_owned(), item_id.to_owned());
        self.widget_checks.insert(key.clone(), completed);
        link::widget_respond(
            self,
            widget_id,
            json!({ "operation": "check", "itemId": item_id, "completed": completed }),
            move |s| {
                s.widget_checks.remove(&key);
            },
        );
    }

    pub fn submit_checklist_add(&mut self, widget_id: &str, input_key: &str) {
        let label = self.take_widget_input(input_key);
        if label.is_empty() {
            return;
        }
        self.sample_seq += 1;
        let item_id = format!("item_{}_{}", link::now_ms(), self.sample_seq);
        if self.net.is_some() {
            link::widget_respond(
                self,
                widget_id,
                json!({ "operation": "add", "itemId": item_id, "label": label }),
                |_| {},
            );
        } else if let Some(feed) = &mut self.feed {
            for post in &mut feed.posts {
                for a in &mut post.artifacts {
                    if let Some(w) = &mut a.native_widget
                        && w.artifact_id == widget_id
                        && let WidgetDefinition::Checklist { items, .. } = &mut w.definition
                    {
                        items.push(feed_model::ChecklistItem {
                            id: item_id.clone(),
                            label: label.clone(),
                            archived: false,
                            added_by: Some(feed.me.id.clone()),
                        });
                    }
                }
            }
        }
    }

    pub fn decide_approval(&mut self, widget_id: &str, decision: Option<&str>, note: String) {
        if self.net.is_some() {
            link::widget_respond(
                self,
                widget_id,
                json!({ "operation": "decide", "decision": decision, "note": note }),
                |_| {},
            );
            return;
        }
        if let Some(feed) = &mut self.feed {
            let by = feed_model::Participant {
                principal_id: feed.me.id.clone(),
                name: feed.me.name.clone(),
                avatar_url: feed.me.avatar_url.clone(),
                response: serde_json::Value::Null,
            };
            for post in &mut feed.posts {
                for a in &mut post.artifacts {
                    if let Some(w) = &mut a.native_widget
                        && w.artifact_id == widget_id
                    {
                        w.decision = decision.map(|val| feed_model::ApprovalDecision {
                            value: val.to_owned(),
                            by: by.clone(),
                            note: note.clone(),
                            at: "2026-01-12T16:00:00.000Z".into(),
                        });
                    }
                }
            }
        }
    }

    pub fn submit_form(&mut self, widget_id: &str, answers: BTreeMap<String, String>) {
        if self.net.is_some() {
            link::widget_respond(
                self,
                widget_id,
                json!({ "operation": "submit", "answers": answers }),
                |_| {},
            );
            return;
        }
        if let Some(feed) = &mut self.feed {
            let me_id = feed.me.id.clone();
            let me_name = feed.me.name.clone();
            let me_avatar = feed.me.avatar_url.clone();
            for post in &mut feed.posts {
                for a in &mut post.artifacts {
                    if let Some(w) = &mut a.native_widget
                        && w.artifact_id == widget_id
                    {
                        let had = !w.own_answers.is_empty();
                        let has = !answers.is_empty();
                        w.own_answers = answers.clone();
                        if has && !had {
                            w.response_count += 1;
                        } else if !has && had {
                            w.response_count = w.response_count.saturating_sub(1);
                        }
                        if let Some(list) = &mut w.responses {
                            list.retain(|r| r.principal_id != me_id);
                            if has {
                                list.insert(
                                    0,
                                    feed_model::FormResponse {
                                        principal_id: me_id.clone(),
                                        name: me_name.clone(),
                                        avatar_url: me_avatar.clone(),
                                        answers: answers.clone(),
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }
        if answers.is_empty() {
            let prefix = format!("form:{widget_id}:");
            for (k, edit) in &mut self.widget_inputs {
                if k.starts_with(&prefix) {
                    *edit = TextEdit::new("");
                }
            }
        }
    }

    pub fn update_widget(
        &mut self,
        artifact_id: &str,
        version_id: &str,
        definition: WidgetDefinition,
    ) {
        if self.net.is_some() {
            link::widget_update(self, artifact_id, version_id, &definition);
            return;
        }
        if let Some(feed) = &mut self.feed {
            for post in &mut feed.posts {
                for a in &mut post.artifacts {
                    if let Some(w) = &mut a.native_widget
                        && w.artifact_id == artifact_id
                    {
                        w.definition = definition.clone();
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------
    // Space & Topic editors
    // -----------------------------------------------------------------------

    pub fn submit_space_editor(&mut self) {
        let Some(Modal::SpaceEditor(ed)) = &mut self.modal else {
            return;
        };
        let name = ed.name.text.trim().to_owned();
        if name.is_empty() {
            ed.error = Some("Give the Space a name.".into());
            return;
        }
        let description = ed.description.text.trim().to_owned();
        let links: Vec<String> = ed
            .links
            .text
            .split_whitespace()
            .map(|l| {
                if l.starts_with("https://") || l.starts_with("http://") {
                    l.to_owned()
                } else {
                    format!("https://{l}")
                }
            })
            .collect();
        if links.len() > 6 {
            ed.error = Some("A Space can feature up to six links.".into());
            return;
        }
        let archived = ed.archived;
        let space_id = ed.space_id.clone();
        ed.error = None;
        if self.net.is_some() {
            ed.busy = true;
            link::save_space(self, space_id, name, description, links, archived);
        } else {
            self.sample_seq += 1;
            if let Some(feed) = &mut self.feed {
                if let Some(id) = space_id {
                    if let Some(sp) = feed.actors.iter_mut().find(|a| a.id == id) {
                        sp.name = name;
                        sp.bio = description;
                        sp.links = links;
                        sp.archived = archived;
                    }
                    self.close_modal();
                } else {
                    let id = format!("spc_local_{}", self.sample_seq);
                    feed.actors.push(Actor {
                        id: id.clone(),
                        kind: ActorKind::Space,
                        name,
                        handle: id.clone(),
                        bio: description,
                        avatar_url: None,
                        emoji: Some("✨".into()),
                        home: false,
                        archived: false,
                        parent_id: None,
                        can_post: true,
                        can_manage: true,
                        owner_id: Some(feed.me.id.clone()),
                        verified: false,
                        links,
                        resources: Vec::new(),
                        agent_runtime: None,
                        agent_location: None,
                        connected_now: false,
                    });
                    self.close_modal();
                    self.go(Route::Profile(id));
                }
            }
        }
    }

    pub fn submit_delete_space(&mut self) {
        let Some(Modal::SpaceEditor(ed)) = &mut self.modal else {
            return;
        };
        let Some(space_id) = ed.space_id.clone() else {
            return;
        };
        if self.net.is_some() {
            ed.busy = true;
            link::delete_space(self, &space_id);
        } else {
            if let Some(feed) = &mut self.feed {
                feed.actors.retain(|a| a.id != space_id);
            }
            self.close_modal();
            self.go(Route::Spaces);
        }
    }

    pub fn open_topic_editor(&mut self, topic: Option<Topic>) {
        self.modal = Some(Modal::TopicEditor(Box::new(match topic {
            Some(t) => TopicEditorState::edit_topic(&t),
            None => TopicEditorState::new_topic(),
        })));
        if self.net.is_some() {
            link::load_tags(self);
        }
    }

    pub fn submit_topic_editor(&mut self) {
        let Some(Modal::TopicEditor(ed)) = &mut self.modal else {
            return;
        };
        let name = ed.name.text.trim().to_owned();
        if name.is_empty() || ed.chosen_tags.is_empty() {
            ed.error = Some("Give the Topic a name and choose at least one tag.".into());
            return;
        }
        let topic_id = ed.topic_id.clone();
        let tags = ed.chosen_tags.clone();
        ed.error = None;
        if self.net.is_some() {
            ed.busy = true;
            link::save_topic(self, topic_id, name, tags);
        } else {
            self.sample_seq += 1;
            if let Some(feed) = &mut self.feed {
                if let Some(tid) = topic_id {
                    if let Some(tp) = feed.topics.iter_mut().find(|t| t.id == tid) {
                        tp.name = name.clone();
                        tp.tag_ids = tags.clone();
                        tp.tags = tags;
                    }
                } else {
                    feed.topics.push(Topic {
                        id: format!("top_local_{}", self.sample_seq),
                        name: name.clone(),
                        tag_ids: tags.clone(),
                        tags,
                    });
                }
            }
            self.active_topic = Some(name);
            self.close_modal();
        }
    }

    pub fn submit_delete_topic(&mut self, topic_id: &str) {
        if self.net.is_some() {
            if let Some(Modal::TopicEditor(ed)) = &mut self.modal {
                ed.busy = true;
            }
            link::delete_topic(self, topic_id);
        } else {
            if let Some(feed) = &mut self.feed {
                feed.topics.retain(|t| t.id != topic_id);
            }
            self.active_topic = None;
            self.close_modal();
        }
    }

    pub fn open_space_people(&mut self, space_id: &str, space_name: &str, can_change: bool) {
        self.close_popovers();
        self.space_access = None;
        self.space_access_error = None;
        self.modal = Some(Modal::SpacePeople {
            space_id: space_id.to_owned(),
            space_name: space_name.to_owned(),
            can_change,
            picker: None,
        });
        if self.net.is_some() {
            link::load_space_access(self, space_id);
        } else if let Some(feed) = &self.feed {
            let people: Vec<AccessPerson> = feed
                .actors
                .iter()
                .filter(|a| matches!(a.kind, ActorKind::Person | ActorKind::Agent))
                .map(|a| AccessPerson {
                    id: a.id.clone(),
                    name: a.name.clone(),
                    avatar_url: a.avatar_url.clone(),
                    kind: match a.kind {
                        ActorKind::Agent => "agent".into(),
                        _ => "person".into(),
                    },
                    status: "active".into(),
                })
                .collect();
            let mut relationships = Vec::new();
            for (idx, p) in people.iter().enumerate() {
                if p.id == feed.me.id {
                    relationships.push(AccessRelationship {
                        space_id: space_id.to_owned(),
                        person_id: p.id.clone(),
                        role: "editor".into(),
                        inherited_from: vec!["owner".into()],
                    });
                } else if idx < 3 {
                    relationships.push(AccessRelationship {
                        space_id: space_id.to_owned(),
                        person_id: p.id.clone(),
                        role: "editor".into(),
                        inherited_from: Vec::new(),
                    });
                } else if idx == 3 {
                    relationships.push(AccessRelationship {
                        space_id: space_id.to_owned(),
                        person_id: p.id.clone(),
                        role: "viewer".into(),
                        inherited_from: Vec::new(),
                    });
                }
            }
            self.space_access = Some(SpaceAccessGraph {
                people,
                relationships,
            });
        }
    }

    pub fn set_space_access(
        &mut self,
        space_id: &str,
        actor_id: &str,
        role: Option<&str>,
        reload_actor: Option<String>,
    ) {
        if self.net.is_some() {
            link::set_space_access(
                self,
                space_id.to_owned(),
                actor_id.to_owned(),
                role,
                reload_actor,
            );
            return;
        }
        // Sample mode: update local graph or actor places directly.
        if let Some(graph) = &mut self.space_access {
            graph
                .relationships
                .retain(|r| !(r.space_id == space_id && r.person_id == actor_id));
            if let Some(role) = role {
                graph.relationships.push(AccessRelationship {
                    space_id: space_id.to_owned(),
                    person_id: actor_id.to_owned(),
                    role: role.to_owned(),
                    inherited_from: Vec::new(),
                });
            }
        }
        if let Some(places) = &mut self.actor_access
            && let Some(sp) = places.spaces.iter_mut().find(|p| p.space_id == space_id)
        {
            sp.role = role.map(str::to_owned);
            sp.listed = role.map(str::to_owned);
        }
    }

    pub fn open_connect_agent(&mut self) {
        self.close_popovers();
        self.modal = Some(Modal::ConnectAgent(Box::new(
            modals::ConnectAgentState::new(),
        )));
        photos::want(self);
    }

    pub fn submit_connect_agent(&mut self) {
        let Some(Modal::ConnectAgent(st)) = &mut self.modal else {
            return;
        };
        if st.busy {
            return;
        }
        if st.spaces.selected.as_ref().is_some_and(Vec::is_empty) {
            st.error = Some("Choose at least one Space.".into());
            return;
        }
        let runtime = st.runtime;
        let name = {
            let trimmed = st.name.text.trim();
            if trimmed.is_empty() {
                runtime.default_name().to_owned()
            } else {
                trimmed.to_owned()
            }
        };
        st.error = None;
        if self.net.is_some() {
            st.busy = true;
            let contained = runtime.is_local() && !st.owner_access;
            let spaces = st.spaces.clone();
            link::create_local_agent(self, name, runtime.wire().to_owned(), contained, spaces);
        } else {
            let handle = name
                .to_lowercase()
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                .collect::<String>();
            st.created = Some(modals::CreatedAgentSetup {
                name,
                handle,
                runtime,
                contained: runtime.is_local() && !st.owner_access,
                token: "zfagent_example_demo_token_00000000".into(),
                endpoint: Some("https://zo-feed-sample.example.test".into()),
                mcp_url: Some("https://zo-feed-sample.example.test/mcp".into()),
                copied: false,
            });
        }
    }

    pub fn open_setup_channel(&mut self) {
        self.close_popovers();
        self.mac_channels.show_cli_fallback = false;
        if self.mac_channels.supported {
            self.mac_channels.refresh_sync();
            mac_channels::start_permissions_poller(self);
        }
        let default_agent = self
            .feed
            .as_ref()
            .and_then(|f| f.agents.first().map(|a| a.id.clone()))
            .unwrap_or_default();
        self.modal = Some(Modal::SetupChannel(Box::new(
            modals::SetupChannelState::new(default_agent),
        )));
    }

    pub fn open_edit_channel(&mut self, channel_id: &str) {
        self.close_popovers();
        let Some(ch) = self
            .feed
            .as_ref()
            .and_then(|f| f.channels.iter().find(|c| c.id == channel_id))
            .cloned()
        else {
            return;
        };
        self.modal = Some(Modal::SetupChannel(Box::new(
            modals::SetupChannelState::edit_channel(&ch),
        )));
    }

    pub fn submit_setup_channel(&mut self) {
        let Some(Modal::SetupChannel(st)) = &mut self.modal else {
            return;
        };
        if st.busy {
            return;
        }
        let editing_id = st.channel_id.clone();
        let kind = st.kind;
        let name = {
            let trimmed = st.name.text.trim();
            if trimmed.is_empty() {
                kind.label().to_owned()
            } else {
                trimmed.to_owned()
            }
        };
        let raw_tag = st.trigger_tag.text.trim();
        let trigger_tag = if raw_tag.is_empty() {
            feed_client::DEFAULT_CHANNEL_TRIGGER.to_owned()
        } else if raw_tag.starts_with('@') || raw_tag.starts_with('#') {
            raw_tag.to_owned()
        } else {
            format!("@{raw_tag}")
        };
        let agent_id = st.agent_id.clone();
        if agent_id.is_empty() {
            st.error = Some("Choose an agent for this tag.".into());
            return;
        }
        let fallback_agent_id = st.fallback_agent_id.clone();
        let slack_bot_token = {
            let v = st.slack_bot_token.text.trim();
            (!v.is_empty()).then(|| v.to_owned())
        };
        let slack_signing_secret = {
            let v = st.slack_signing_secret.text.trim();
            (!v.is_empty()).then(|| v.to_owned())
        };
        st.error = None;
        if let Some(cid) = editing_id {
            if self.net.is_some() {
                st.busy = true;
                link::update_channel(self, cid, trigger_tag, agent_id, fallback_agent_id);
            } else {
                let agent_name = self
                    .feed
                    .as_ref()
                    .and_then(|f| f.agents.iter().find(|a| a.id == agent_id))
                    .map(|a| a.name.clone())
                    .unwrap_or_else(|| "Agent".into());
                let fallback_agent_name = fallback_agent_id.as_deref().and_then(|fid| {
                    self.feed
                        .as_ref()
                        .and_then(|f| f.agents.iter().find(|a| a.id == fid))
                        .map(|a| a.name.clone())
                });
                if let Some(feed) = &mut self.feed
                    && let Some(ch) = feed.channels.iter_mut().find(|c| c.id == cid)
                {
                    ch.trigger_tag = trigger_tag;
                    ch.agent_id = agent_id;
                    ch.agent_name = agent_name;
                    ch.fallback_agent_id = fallback_agent_id;
                    ch.fallback_agent_name = fallback_agent_name;
                }
                self.close_modal();
                self.show_notice("Channel updated.");
            }
            return;
        }
        if self.net.is_some() {
            st.busy = true;
            link::create_channel(
                self,
                kind,
                name,
                trigger_tag,
                agent_id,
                fallback_agent_id,
                slack_bot_token,
                slack_signing_secret,
            );
        } else {
            let agent_name = self
                .feed
                .as_ref()
                .and_then(|f| f.agents.iter().find(|a| a.id == agent_id))
                .map(|a| a.name.clone())
                .unwrap_or_else(|| "Agent".into());
            let fallback_agent_name = fallback_agent_id.as_deref().and_then(|fid| {
                self.feed
                    .as_ref()
                    .and_then(|f| f.agents.iter().find(|a| a.id == fid))
                    .map(|a| a.name.clone())
            });
            self.sample_seq += 1;
            let id = format!("chn_local_{}", self.sample_seq);
            if let Some(feed) = &mut self.feed {
                feed.channels.push(feed_model::ChannelSummary {
                    id: id.clone(),
                    kind: kind.wire().into(),
                    name: name.clone(),
                    trigger_tag: trigger_tag.clone(),
                    agent_id,
                    agent_name: agent_name.clone(),
                    fallback_agent_id,
                    fallback_agent_name: fallback_agent_name.clone(),
                    dm_without_tag: true,
                    paused: false,
                    host_name: None,
                    connected_now: false,
                    status: "setup".into(),
                    last_seen_at: None,
                    chat_count: 0,
                    team_name: None,
                    whatsapp_qr: None,
                });
            }
            if let Some(Modal::SetupChannel(st)) = &mut self.modal {
                st.created = Some(modals::CreatedChannelSetup {
                    id: id.clone(),
                    kind,
                    name,
                    trigger_tag,
                    agent_name,
                    fallback_agent_name,
                    token: "zfchan_example_demo_token_00000000".into(),
                    endpoint: Some("https://zo-feed-sample.example.test".into()),
                    slack_events_url: Some(format!(
                        "https://zo-feed-sample.example.test/channels/slack/events?channel={id}"
                    )),
                    copied: false,
                });
            }
        }
    }

    pub fn toggle_channel_paused(&mut self, channel_id: &str) {
        let next_paused = self
            .feed
            .as_ref()
            .and_then(|f| f.channels.iter().find(|c| c.id == channel_id))
            .map(|c| !c.paused)
            .unwrap_or(false);
        if let Some(feed) = &mut self.feed
            && let Some(ch) = feed.channels.iter_mut().find(|c| c.id == channel_id)
        {
            ch.paused = next_paused;
            ch.status = if next_paused {
                "paused".into()
            } else if ch.connected_now {
                "connected".into()
            } else {
                "setup".into()
            };
        }
        if next_paused {
            mac_channels::stop_local_relay(self, channel_id);
        }
        if self.net.is_some() {
            link::toggle_channel_paused(self, channel_id, next_paused);
        }
    }

    pub fn delete_channel(&mut self, channel_id: &str) {
        mac_channels::stop_local_relay(self, channel_id);
        if let Some(feed) = &mut self.feed {
            feed.channels.retain(|c| c.id != channel_id);
            feed.channel_chats.retain(|c| c.channel_id != channel_id);
            feed.channel_notifications
                .retain(|n| n.channel_id != channel_id);
        }
        if matches!(&self.route, Route::Channel(id) if id == channel_id) {
            self.go(Route::Feed);
        }
        if self.net.is_some() {
            link::delete_channel(self, channel_id);
        }
    }

    pub fn toggle_channel_notification(&mut self, id: &str) {
        let next_enabled = self
            .feed
            .as_ref()
            .and_then(|f| f.channel_notifications.iter().find(|n| n.id == id))
            .map(|n| !n.enabled)
            .unwrap_or(true);
        if let Some(feed) = &mut self.feed
            && let Some(notif) = feed.channel_notifications.iter_mut().find(|n| n.id == id)
        {
            notif.enabled = next_enabled;
        }
        if self.net.is_some() {
            link::toggle_channel_notification(self, id, next_enabled);
        }
    }

    pub fn start_created_channel_locally(
        &mut self,
        channel_id: &str,
        endpoint: Option<&str>,
        token: &str,
        kind: &str,
    ) {
        if self.net.is_none() {
            // Demo / sample workspace simulation.
            if kind == "whatsapp" {
                self.mac_channels.relays.insert(
                    channel_id.to_owned(),
                    mac_channels::LocalRelayStatus::QrReady(
                        "2@demo-whatsapp-qr-example-payload-0001".into(),
                    ),
                );
            } else {
                self.mac_channels.relays.insert(
                    channel_id.to_owned(),
                    mac_channels::LocalRelayStatus::Connected { account: None },
                );
            }
            return;
        }
        mac_channels::start_local_relay(self, channel_id, endpoint, Some(token), kind);
    }

    pub fn connect_channel_on_this_mac(&mut self, channel_id: &str, kind: &str) {
        if self.net.is_none() {
            self.start_created_channel_locally(channel_id, None, "", kind);
            return;
        }
        link::connect_channel_on_this_mac(self, channel_id, kind);
    }

    pub fn stop_channel_on_this_mac(&mut self, channel_id: &str) {
        mac_channels::stop_local_relay(self, channel_id);
        self.show_notice("Stopped local relay on this Mac.");
    }

    pub fn open_full_disk_access(&mut self) {
        mac_channels::open_full_disk_access();
        mac_channels::start_permissions_poller(self);
    }

    pub fn open_automation_settings(&mut self) {
        mac_channels::open_automation_settings();
    }

    pub fn reveal_app_in_finder(&mut self) {
        mac_channels::reveal_app_in_finder(self);
    }

    pub fn request_messages_automation(&mut self) {
        if self.net.is_none() {
            self.mac_channels.messages_automation = mac_channels::AutomationStatus::Granted;
            return;
        }
        mac_channels::request_messages_automation(self);
    }

    pub fn relaunch_mac_app(&mut self) {
        mac_channels::relaunch_app(self);
    }

    pub fn open_link_channel_contact(
        &mut self,
        contact_id: &str,
        contact_name: &str,
        contact_detail: &str,
    ) {
        if !self.feed.as_ref().is_some_and(|f| f.is_owner) {
            return;
        }
        self.close_popovers();
        self.modal = Some(Modal::LinkChannelContact {
            contact_id: contact_id.to_owned(),
            contact_name: contact_name.to_owned(),
            contact_detail: contact_detail.to_owned(),
        });
    }

    pub fn link_channel_contact(&mut self, contact_id: &str, person_id: Option<&str>) {
        if !self.feed.as_ref().is_some_and(|f| f.is_owner) {
            return;
        }
        if let Some(feed) = &mut self.feed {
            let person_name = person_id.and_then(|pid| feed.actor(pid).map(|a| a.name.clone()));
            if let Some(contact) = feed
                .channel_contacts
                .iter_mut()
                .find(|c| c.id == contact_id)
            {
                contact.linked_person_id = person_id.map(str::to_owned);
                contact.linked_person_name = person_name;
            }
        }
        if self.net.is_some() {
            link::link_channel_contact(self, contact_id, person_id);
        }
    }

    pub fn open_actor_spaces(&mut self, actor_id: &str, actor_name: &str, is_agent: bool) {
        self.close_popovers();
        self.actor_access = None;
        self.actor_access_error = None;
        self.modal = Some(Modal::ActorSpaces {
            actor_id: actor_id.to_owned(),
            actor_name: actor_name.to_owned(),
            is_agent,
            picker: None,
        });
        if self.net.is_some() {
            link::load_actor_access(self, actor_id);
        } else if let Some(feed) = &self.feed {
            let owner = actor_id == feed.me.id;
            let spaces = feed
                .spaces()
                .into_iter()
                .enumerate()
                .map(|(i, sp)| {
                    let role = if owner || i < 2 {
                        Some("editor".into())
                    } else if i == 2 {
                        Some("viewer".into())
                    } else {
                        None
                    };
                    ActorSpacePlace {
                        space_id: sp.id.clone(),
                        name: sp.name.clone(),
                        role: role.clone(),
                        listed: if owner { None } else { role },
                        maker: false,
                        may_change: !owner,
                    }
                })
                .collect();
            self.actor_access = Some(ActorAccess {
                owner,
                everywhere: None,
                may_change_everywhere: !owner,
                spaces,
            });
        }
    }

    pub fn set_actor_everywhere(&mut self, actor_id: &str, role: Option<&str>) {
        if self.net.is_some() {
            link::set_actor_everywhere(self, actor_id.to_owned(), role);
            return;
        }
        if let Some(places) = &mut self.actor_access {
            places.everywhere = role.map(str::to_owned);
        }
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
    cx.press_cursor(rune::Cursor::Pointer);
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
        if let Some(id) = first_space_named(s, "Draft") {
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
            s.open_thread(&id);
        }
    }),
    ("activity", |s| s.go(Route::Activity)),
    ("spaces", |s| s.go(Route::Spaces)),
    ("contacts", |s| s.go(Route::Contacts)),
    ("sidebar", |s| s.sidebar_open = true),
    ("sidebar-light", |s| {
        s.appearance = Appearance::Light;
        s.sidebar_open = true;
    }),
    ("composer", |s| s.open_new_composer(None)),
    ("composer-spaces", |s| {
        s.open_new_composer(None);
        if let Some(c) = &mut s.composer {
            c.space_picker_open = true;
        }
    }),
    ("feed-menu", |s| {
        s.route = Route::Feed;
        s.feed_menu_open = true;
    }),
    ("desktop-sidebar", |s| {
        s.sidebar_open = true;
        s.hovered_nav = Some("nav/new".into());
    }),
    ("desktop-sidebar-light", |s| {
        s.appearance = Appearance::Light;
        s.sidebar_open = true;
        s.hovered_nav = Some("nav/new".into());
    }),
    ("desktop-settings", |s| {
        s.route = Route::Settings;
    }),
    ("share", |s| {
        s.appearance = Appearance::Light;
        s.open_share_composer(share::IncomingShare {
            title: Some("Design system notes".into()),
            text: Some("Great reference for our spring motion timing:".into()),
            url: Some("https://example.test/motion".into()),
            space: None,
            files: vec![share::SharedFile {
                name: "screenshot.png".into(),
                mime_type: "image/png".into(),
                bytes: vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a],
            }],
        });
    }),
    ("space-people", |s| {
        if let Some(id) = first_space_named(s, "Draft") {
            s.go(Route::Profile(id.clone()));
            s.open_space_people(&id, "Draft", true);
        }
    }),
    ("space-editor", |s| {
        if let Some(id) = first_space_named(s, "Draft") {
            s.go(Route::Profile(id.clone()));
            if let Some(space) = s.feed.as_ref().and_then(|f| f.actor(&id)).cloned() {
                s.modal = Some(Modal::SpaceEditor(Box::new(
                    modals::SpaceEditorState::edit_space(&space, true),
                )));
            }
        }
    }),
    ("post-menu", |s| {
        let id = s
            .feed
            .as_ref()
            .and_then(|f| f.threads(None).first().map(|p| p.id.clone()));
        s.post_menu = id;
    }),
    ("widgets", seed_widgets_showcase),
    ("widgets-light", |s| {
        s.appearance = Appearance::Light;
        seed_widgets_showcase(s);
    }),
    ("widgets-dark", |s| {
        s.appearance = Appearance::Dark;
        seed_widgets_showcase(s);
    }),
    ("all-widgets", seed_widgets_showcase),
    ("signed-out", |s| {
        s.feed = None;
        s.link = Link::SignedOut { problem: None };
    }),
    ("deck", |s| {
        if let Some(draft) = first_space_named(s, "Draft") {
            s.add_feed_column(0, FeedColumn::Profile(draft));
        }
        if let Some(pronto) = first_space_named(s, "Pronto") {
            s.add_feed_column(1, FeedColumn::Profile(pronto));
        }
    }),
    ("deck-picker", |s| {
        s.add_column_menu = Some(0);
    }),
    ("link-previews", seed_link_previews_showcase),
    ("channels", seed_channels_showcase),
    ("channel-setup", |s| {
        seed_channels_showcase(s);
        s.open_setup_channel();
    }),
    ("contacts-channels", |s| {
        seed_channels_showcase(s);
        s.go(Route::Contacts);
    }),
    ("link-contact-modal", |s| {
        seed_channels_showcase(s);
        s.go(Route::Contacts);
        s.open_link_channel_contact(
            "cct_sam",
            "Sam Okafor",
            "iMessage · +1 (555) 555-0101 · sam@example.test",
        );
    }),
    ("channel-posts", |s| {
        seed_channels_showcase(s);
        if let Some(feed) = &mut s.feed {
            if let Some(p) = feed.posts.get_mut(0) {
                p.via = Some(feed_model::PostVia {
                    kind: "channel".into(),
                    label: Some("iMessage".into()),
                    channel_kind: Some("imessage".into()),
                    ..Default::default()
                });
            }
            if let Some(p) = feed.posts.get_mut(1) {
                p.via = Some(feed_model::PostVia {
                    kind: "channel".into(),
                    label: Some("WhatsApp".into()),
                    channel_kind: Some("whatsapp".into()),
                    ..Default::default()
                });
            }
            if let Some(p) = feed.posts.get_mut(2) {
                p.via = Some(feed_model::PostVia {
                    kind: "channel".into(),
                    label: Some("Slack".into()),
                    channel_kind: Some("slack".into()),
                    ..Default::default()
                });
            }
        }
        s.go(Route::Feed);
        s.sidebar_open = true;
    }),
    ("remote-sign-in", |s| {
        s.feed = None;
        s.link = Link::RemoteSignIn {
            url: "https://feed.example.test/api/auth/native?mode=copy&state=sample_state_0123456789&challenge=sample_challenge_012345678901234567890123456".into(),
            copied: false,
            busy: false,
            error: None,
        };
    }),
    ("channel-imessage-mac", |s| {
        seed_channels_showcase(s);
        s.mac_channels.supported = true;
        s.mac_channels.helper_ready = true;
        s.mac_channels.app_bundle_path = Some(format!("/Applications/{}.app", s.layout.name));
        s.mac_channels.full_disk_access = false;
        s.mac_channels.messages_automation = mac_channels::AutomationStatus::Unknown;
        s.open_setup_channel();
        if let Some(Modal::SetupChannel(st)) = &mut s.modal {
            st.created = Some(modals::CreatedChannelSetup {
                id: "chn_imessage".into(),
                kind: modals::ChannelKind::IMessage,
                name: "iMessage".into(),
                trigger_tag: "@cloud".into(),
                agent_name: "Codex".into(),
                fallback_agent_name: Some("Claude".into()),
                token: "zfchan_example_demo_token_00000000".into(),
                endpoint: Some("https://zo-feed-sample.example.test".into()),
                slack_events_url: None,
                copied: false,
            });
        }
    }),
    ("channel-whatsapp-qr", |s| {
        seed_channels_showcase(s);
        s.mac_channels.supported = true;
        s.mac_channels.helper_ready = true;
        s.mac_channels.relays.insert(
            "chn_whatsapp".into(),
            mac_channels::LocalRelayStatus::QrReady(
                "2@example-whatsapp-pairing-code-0001,sample-key-0002,sample-id-0003".into(),
            ),
        );
        s.open_setup_channel();
        if let Some(Modal::SetupChannel(st)) = &mut s.modal {
            st.created = Some(modals::CreatedChannelSetup {
                id: "chn_whatsapp".into(),
                kind: modals::ChannelKind::WhatsApp,
                name: "WhatsApp".into(),
                trigger_tag: "@cloud".into(),
                agent_name: "Codex".into(),
                fallback_agent_name: None,
                token: "zfchan_example_demo_token_00000000".into(),
                endpoint: Some("https://zo-feed-sample.example.test".into()),
                slack_events_url: None,
                copied: false,
            });
        }
    }),
    ("native-app", |s| {
        seed_channels_showcase(s);
        s.modal = s.services.downloads().map(Modal::Client);
    }),
    ("worst", seed_worst_showcase),
];

/// Adversarial stress scene: widest names, 5-digit counts, long unbreakable tokens, author run,
/// deep collapsed reply stack, and a missing image backed by a ThumbHash placeholder.
fn seed_worst_showcase(s: &mut State) {
    let Some(feed) = &mut s.feed else { return };
    let home = feed
        .actor(&feed.home_id)
        .cloned()
        .unwrap_or_else(|| feed.me.clone());
    let wide_author = Actor {
        id: "usr_worst_wide".into(),
        kind: ActorKind::Person,
        name: "🚀 Maximilian-Bartholomew Kensington".into(),
        handle: "max_kensington_super_long_handle".into(),
        bio: "Synthetic stress-test profile for layout verification.".into(),
        avatar_url: None,
        emoji: Some("🚀".into()),
        home: false,
        archived: false,
        parent_id: None,
        can_post: true,
        can_manage: false,
        owner_id: None,
        verified: true,
        links: Vec::new(),
        resources: Vec::new(),
        agent_runtime: None,
        agent_location: None,
        connected_now: false,
    };
    feed.actors.push(wide_author.clone());

    // Build a real compact ThumbHash placeholder (`th:...`) from a warm gradient swatch.
    let mut swatch = vec![0u8; 16 * 16 * 4];
    for y in 0..16usize {
        for x in 0..16usize {
            let i = (y * 16 + x) * 4;
            swatch[i] = (40 + x * 12) as u8;
            swatch[i + 1] = (90 + y * 9) as u8;
            swatch[i + 2] = 190;
            swatch[i + 3] = 255;
        }
    }
    let placeholder = thumbhash::encode_rgba(16, 16, &swatch);

    let unbreakable = format!(
        "https://example.test/{}",
        "segment0123456789".repeat(7)
    );
    let long_body = format!(
        "Worst-case layout stress post verifying typography, line wrapping, 5-digit metrics, and \
         unbreakable tokens.\n\n{}\n\n{}",
        unbreakable,
        "Repeated prose paragraph testing multi-line truncation and vertical rhythm across narrow phone widths and wide desktop columns. "
            .repeat(6)
    );

    let make_post = |id: &str,
                     root: &str,
                     parent: Option<&str>,
                     author: &Actor,
                     text: String,
                     created_at: &str,
                     likes: u32,
                     replies: u32,
                     artifacts: Vec<Artifact>| Post {
        id: id.into(),
        client_id: None,
        author: author.clone(),
        destination: home.clone(),
        text,
        created_at: created_at.into(),
        edited_at: Some(created_at.into()),
        root_id: root.into(),
        parent_id: parent.map(str::to_owned),
        revision: 2,
        liked: true,
        likes,
        replies,
        artifacts,
        references: Vec::new(),
        tags: Vec::new(),
        workspace_tags: Vec::new(),
        work_state: None,
        agent_replies: Vec::new(),
        via: None,
        can: PostCan {
            edit: false,
            delete: false,
            r#move: false,
        },
    };

    // 1. Wide author + 5-digit counts + unbreakable token + ThumbHash fallback on missing image + author run + collapsed stack.
    let missing_img = Artifact {
        id: "att_worst_missing".into(),
        name: "missing-preview-with-thumbhash.png".into(),
        kind: "file".into(),
        url: "/artifacts/nonexistent-worst-case.png".into(),
        mime_type: Some("image/png".into()),
        size: Some(420_000),
        width: Some(1600.0),
        height: Some(900.0),
        placeholder,
        presentation: None,
        poster: None,
        link_url: None,
        native_widget: None,
    };
    let root = make_post(
        "post_worst_root",
        "post_worst_root",
        None,
        &wide_author,
        long_body,
        "2026-01-12T15:50:00.000Z",
        12345,
        9876,
        vec![missing_img],
    );
    let run_1 = make_post(
        "post_worst_run_1",
        "post_worst_root",
        Some("post_worst_root"),
        &wide_author,
        "Second beat in an author run — merges under one header without repeating the avatar.".into(),
        "2026-01-12T15:51:00.000Z",
        42,
        0,
        Vec::new(),
    );
    let run_2 = make_post(
        "post_worst_run_2",
        "post_worst_root",
        Some("post_worst_run_1"),
        &wide_author,
        "Third beat in the same author run.".into(),
        "2026-01-12T15:52:00.000Z",
        18,
        0,
        Vec::new(),
    );

    let others: Vec<Actor> = feed
        .actors
        .iter()
        .filter(|a| a.kind == ActorKind::Person && a.id != wide_author.id)
        .take(3)
        .cloned()
        .collect();
    let actor_at = |i: usize| -> Actor {
        others
            .get(i % others.len().max(1))
            .cloned()
            .unwrap_or_else(|| feed.me.clone())
    };
    let r1 = make_post(
        "post_worst_r1",
        "post_worst_root",
        Some("post_worst_run_2"),
        &actor_at(0),
        "First reply in the deep stack.".into(),
        "2026-01-12T15:53:00.000Z",
        5,
        1,
        Vec::new(),
    );
    let r2 = make_post(
        "post_worst_r2",
        "post_worst_root",
        Some("post_worst_r1"),
        &actor_at(1),
        "Second reply (gets collapsed behind the face pile).".into(),
        "2026-01-12T15:54:00.000Z",
        3,
        1,
        Vec::new(),
    );
    let r3 = make_post(
        "post_worst_r3",
        "post_worst_root",
        Some("post_worst_r2"),
        &actor_at(2),
        "Immediate parent of the newest reply — stays visible for context.".into(),
        "2026-01-12T15:55:00.000Z",
        11,
        1,
        Vec::new(),
    );
    let r4 = make_post(
        "post_worst_r4",
        "post_worst_root",
        Some("post_worst_r3"),
        &actor_at(0),
        "Newest reply at the bottom of the collapsed conversation stack.".into(),
        "2026-01-12T15:56:00.000Z",
        19,
        0,
        Vec::new(),
    );

    let batch = vec![root, run_1, run_2, r1, r2, r3, r4];
    feed.posts.splice(0..0, batch);
}

fn seed_channels_showcase(s: &mut State) {
    let space_id = first_space_named(s, "Draft")
        .or_else(|| s.feed.as_ref().map(|f| f.home_id.clone()))
        .unwrap_or_else(|| "home".into());
    let agent_id = s
        .feed
        .as_ref()
        .and_then(|f| f.agents.first().map(|a| a.id.clone()))
        .unwrap_or_else(|| "agt_codex".into());
    let agent_name = s
        .feed
        .as_ref()
        .and_then(|f| f.agents.first().map(|a| a.name.clone()))
        .unwrap_or_else(|| "Codex".into());
    let fallback_id = s
        .feed
        .as_ref()
        .and_then(|f| f.agents.get(1).map(|a| a.id.clone()));
    let fallback_name = s
        .feed
        .as_ref()
        .and_then(|f| f.agents.get(1).map(|a| a.name.clone()));
    if let Some(feed) = &mut s.feed {
        feed.is_owner = true;
        let me_id = feed.me.id.clone();
        let me_name = feed.me.name.clone();
        let other_member = feed
            .actors
            .iter()
            .find(|a| a.kind == feed_model::ActorKind::Person && a.id != me_id)
            .map(|a| (a.id.clone(), a.name.clone()));
        let owner_contact = feed_model::ChannelContactSummary {
            id: "cct_owner".into(),
            channel_kind: "imessage".into(),
            handle: "+15550100".into(),
            display_name: me_name.clone(),
            first_name: me_name.split_whitespace().next().map(str::to_owned),
            last_name: None,
            phone: Some("+1 (555) 555-0100".into()),
            email: Some("alex@example.test".into()),
            avatar_url: None,
            linked_person_id: Some(me_id),
            linked_person_name: Some(me_name),
        };
        let guest_a = feed_model::ChannelContactSummary {
            id: "cct_sam".into(),
            channel_kind: "imessage".into(),
            handle: "+15550101".into(),
            display_name: "Sam Okafor".into(),
            first_name: Some("Sam".into()),
            last_name: Some("Okafor".into()),
            phone: Some("+1 (555) 555-0101".into()),
            email: Some("sam@example.test".into()),
            avatar_url: None,
            linked_person_id: None,
            linked_person_name: None,
        };
        let guest_b = feed_model::ChannelContactSummary {
            id: "cct_jo".into(),
            channel_kind: "imessage".into(),
            handle: "+15550102".into(),
            display_name: other_member
                .as_ref()
                .map(|(_, n)| n.clone())
                .unwrap_or_else(|| "Jo Lindqvist".into()),
            first_name: Some("Jo".into()),
            last_name: Some("Lindqvist".into()),
            phone: Some("+1 (555) 555-0102".into()),
            email: None,
            avatar_url: None,
            linked_person_id: other_member.as_ref().map(|(id, _)| id.clone()),
            linked_person_name: other_member.as_ref().map(|(_, n)| n.clone()),
        };
        feed.channels = vec![
            feed_model::ChannelSummary {
                id: "chn_imessage".into(),
                kind: "imessage".into(),
                name: "iMessage".into(),
                trigger_tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                agent_id: agent_id.clone(),
                agent_name: agent_name.clone(),
                fallback_agent_id: fallback_id.clone(),
                fallback_agent_name: fallback_name.clone(),
                dm_without_tag: true,
                paused: false,
                host_name: Some("studio-mini.local".into()),
                connected_now: true,
                status: "connected".into(),
                last_seen_at: Some("2026-01-12T16:00:00.000Z".into()),
                chat_count: 1,
                team_name: None,
                whatsapp_qr: None,
            },
            feed_model::ChannelSummary {
                id: "chn_whatsapp".into(),
                kind: "whatsapp".into(),
                name: "WhatsApp".into(),
                trigger_tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                agent_id: agent_id.clone(),
                agent_name: agent_name.clone(),
                fallback_agent_id: None,
                fallback_agent_name: None,
                dm_without_tag: true,
                paused: false,
                host_name: None,
                connected_now: false,
                status: "setup".into(),
                last_seen_at: None,
                chat_count: 0,
                team_name: None,
                whatsapp_qr: None,
            },
            feed_model::ChannelSummary {
                id: "chn_slack".into(),
                kind: "slack".into(),
                name: "Slack".into(),
                trigger_tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                agent_id,
                agent_name,
                fallback_agent_id: fallback_id,
                fallback_agent_name: fallback_name,
                dm_without_tag: true,
                paused: false,
                host_name: None,
                connected_now: true,
                status: "connected".into(),
                last_seen_at: Some("2026-01-12T16:00:00.000Z".into()),
                chat_count: 1,
                team_name: Some("Studio Four".into()),
                whatsapp_qr: None,
            },
        ];
        feed.channel_chats = vec![feed_model::ChannelChatSummary {
            id: "cch_pickem".into(),
            channel_id: "chn_imessage".into(),
            channel_kind: "imessage".into(),
            external_chat_id: "iMessage;+;chat_sample_01".into(),
            title: "Sunday Pick'em Group".into(),
            is_group: true,
            space_id: space_id.clone(),
            space_name: "Draft".into(),
            space_handle: "draft".into(),
            has_guests: true,
            notify_enabled: true,
            participants: vec![guest_a.clone(), guest_b.clone()],
            last_message_at: Some("2026-01-12T15:55:00.000Z".into()),
        }];
        feed.channel_notifications = vec![
            feed_model::ChannelNotificationSummary {
                id: "cnt_wed_picks".into(),
                channel_id: "chn_imessage".into(),
                channel_kind: "imessage".into(),
                channel_name: "iMessage".into(),
                trigger_tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                chat_id: Some("cch_pickem".into()),
                chat_title: Some("Sunday Pick'em Group".into()),
                space_id: Some(space_id.clone()),
                space_name: Some("Draft".into()),
                space_handle: Some("draft".into()),
                tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                title: "Wednesday picks reminder".into(),
                schedule_label: "Wednesdays · 9:00 AM ET".into(),
                description: "Reminds everyone in the group chat to get their weekly picks in."
                    .into(),
                enabled: true,
                source_kind: Some("zo_schedule".into()),
                source_id: None,
                last_sent_at: None,
            },
            feed_model::ChannelNotificationSummary {
                id: "cnt_gameday_nudge".into(),
                channel_id: "chn_imessage".into(),
                channel_kind: "imessage".into(),
                channel_name: "iMessage".into(),
                trigger_tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                chat_id: Some("cch_pickem".into()),
                chat_title: Some("Sunday Pick'em Group".into()),
                space_id: Some(space_id),
                space_name: Some("Draft".into()),
                space_handle: Some("draft".into()),
                tag: feed_client::DEFAULT_CHANNEL_TRIGGER.into(),
                title: "Game-day missing picks callout".into(),
                schedule_label: "First game day · before kickoff".into(),
                description: "Checks who hasn't submitted picks yet and calls them out by name."
                    .into(),
                enabled: true,
                source_kind: Some("zo_schedule".into()),
                source_id: None,
                last_sent_at: None,
            },
        ];
        feed.channel_contacts = vec![owner_contact, guest_a, guest_b];
    }
    s.go(Route::Channel("chn_imessage".into()));
    s.sidebar_open = true;
}

fn seed_link_previews_showcase(s: &mut State) {
    let Some(home) = s.feed.as_ref().map(|f| f.home_id.clone()) else {
        return;
    };
    let design = first_space_named(s, "Draft").unwrap_or_else(|| home.clone());
    if let Some(feed) = &mut s.feed {
        feed.posts.clear();
    }

    // 4. Inline link whose site refuses previews -> compact clickable link pill, text cleanly stripped.
    let pill_url = "https://private-docs.example.test/roadmap/q3";
    s.sample_create_post(
        format!("Take a look at the Q3 notes {pill_url}."),
        &design,
        None,
        Vec::new(),
    );
    s.link_previews.insert(
        pill_url.into(),
        LinkPreviewState::Ready(feed_client::LinkPreview {
            url: pill_url.into(),
            title: "private-docs.example.test".into(),
            site_name: Some("private-docs.example.test".into()),
            unavailable: true,
            ..Default::default()
        }),
    );

    // 3. X post with commentary and Markdown link preserved.
    let x_url = "https://x.com/alex_rivera/status/1900000000000000001";
    s.sample_create_post(
        format!(
            "Good breakdown — also see [our design guide](https://example.test/guide)\n\n{x_url}"
        ),
        &design,
        None,
        Vec::new(),
    );
    s.link_previews.insert(
        x_url.into(),
        LinkPreviewState::Ready(feed_client::LinkPreview {
            url: x_url.into(),
            title: "Post by Alex Rivera".into(),
            description: Some(
                "Spent the morning rebuilding our feed layout engine from scratch. Sub-millisecond layout passes and crisp Open Graph cards everywhere."
                    .into(),
            ),
            site_name: Some("X".into()),
            kind: Some("post".into()),
            author: Some("Alex Rivera".into()),
            author_handle: Some("@alex_rivera".into()),
            published_at: Some("Dec 9, 2026".into()),
            action_label: Some("View post".into()),
            ..Default::default()
        }),
    );

    // 2. Article link with OG cover image, title, and description.
    let article_url = "https://design-journal.example.test/articles/spatial-cards";
    s.sample_create_post(
        format!("Worth reading before we finalize the card spacing:\n{article_url}"),
        &home,
        None,
        Vec::new(),
    );
    s.link_previews.insert(
        article_url.into(),
        LinkPreviewState::Ready(feed_client::LinkPreview {
            url: article_url.into(),
            title: "Designing Tactile Cards for High-Density Feeds".into(),
            description: Some(
                "How hairline borders, clean aspect ratios, and automatic Open Graph previews keep links readable without cluttering the stream."
                    .into(),
            ),
            image: Some("/agent-icons/muse.png".into()),
            site_name: Some("Design Journal".into()),
            ..Default::default()
        }),
    );

    // 1. Solo YouTube video link (URL completely replaced by video OG card + centered play button).
    let yt_url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    s.sample_create_post(yt_url.into(), &home, None, Vec::new());
    s.link_previews.insert(
        yt_url.into(),
        LinkPreviewState::Ready(feed_client::LinkPreview {
            url: yt_url.into(),
            title: "Inside the New Studio Rendering Engine — Full Walkthrough".into(),
            image: Some("/agent-icons/gemini.png".into()),
            site_name: Some("YouTube".into()),
            kind: Some("video".into()),
            author: Some("Studio Talks".into()),
            action_label: Some("Watch video".into()),
            ..Default::default()
        }),
    );
}

fn seed_widgets_showcase(s: &mut State) {
    let Some(home) = s.feed.as_ref().map(|f| f.home_id.clone()) else {
        return;
    };
    let design = first_space_named(s, "Draft").unwrap_or_else(|| home.clone());
    let launch = first_space_named(s, "Pronto").unwrap_or_else(|| home.clone());

    let sam = |resp: serde_json::Value| feed_model::Participant {
        principal_id: "usr_sam".into(),
        name: "Sam Okafor".into(),
        avatar_url: Some("/demo-avatars/sam.jpg".into()),
        response: resp,
    };
    let jo = |resp: serde_json::Value| feed_model::Participant {
        principal_id: "usr_tessa".into(),
        name: "Tessa Lindqvist".into(),
        avatar_url: Some("/demo-avatars/tessa.jpg".into()),
        response: resp,
    };

    if let Some(feed) = &mut s.feed {
        feed.posts.clear();
    }

    // 5. Form ("Questions")
    s.sample_create_post(
        "5 · Form — short & long answers, live submit/update, and expandable responses.".into(),
        &design,
        None,
        vec![WidgetDefinition::Form {
            title: "Weekly demo check-in".into(),
            fields: vec![
                feed_model::FormField {
                    id: "f1".into(),
                    label: "What shipped this week?".into(),
                    kind: "short".into(),
                    required: true,
                },
                feed_model::FormField {
                    id: "f2".into(),
                    label: "Anything blocked or needing review?".into(),
                    kind: "long".into(),
                    required: false,
                },
            ],
            answers: "everyone".into(),
            closes_at: None,
            closed: false,
        }],
    );
    if let Some(feed) = &mut s.feed
        && let Some(w) = feed.posts[0]
            .artifacts
            .first_mut()
            .and_then(|a| a.native_widget.as_mut())
    {
        w.response_count = 2;
        w.responses = Some(vec![
            feed_model::FormResponse {
                principal_id: "usr_sam".into(),
                name: "Sam Okafor".into(),
                avatar_url: None,
                answers: BTreeMap::from([
                    (
                        "f1".into(),
                        "Floating glass bar & iOS Share Extension".into(),
                    ),
                    (
                        "f2".into(),
                        "Need final spacing review on Event cards".into(),
                    ),
                ]),
            },
            feed_model::FormResponse {
                principal_id: "usr_jo".into(),
                name: "Jo Lindqvist".into(),
                avatar_url: None,
                answers: BTreeMap::from([(
                    "f1".into(),
                    "Updated dark-mode contrast tokens".into(),
                )]),
            },
        ]);
    }

    // 4. Approval
    s.sample_create_post(
        "4 · Approval — add an optional note, Approve or Decline, or Take back.".into(),
        &launch,
        None,
        vec![WidgetDefinition::Approval {
            title: "Ship native widgets v1.0 to production".into(),
            details: "All five native widget surfaces verified across macOS, iOS, and Web.".into(),
            closes_at: None,
            closed: false,
        }],
    );

    // 3. Event
    s.sample_create_post(
        "3 · Event — calendar badge, location, named guest list, and Yes / No / Maybe.".into(),
        &design,
        None,
        vec![WidgetDefinition::Event {
            title: "Design review".into(),
            description: "Walk through native widget polish and motion details.".into(),
            starts_at: "2026-01-14T18:00:00.000Z".into(),
            time_zone: "UTC".into(),
            ends_at: Some("2026-01-14T19:00:00.000Z".into()),
            location: "Studio Room B".into(),
            link: Some("https://example.test/meet".into()),
            canceled: false,
            closed: false,
            guest_list: "named".into(),
        }],
    );
    if let Some(feed) = &mut s.feed
        && let Some(w) = feed.posts[0]
            .artifacts
            .first_mut()
            .and_then(|a| a.native_widget.as_mut())
    {
        w.counts = Some(BTreeMap::from([("going".into(), 2), ("maybe".into(), 1)]));
        w.participants = vec![sam(json!("going")), jo(json!("going"))];
    }

    // 2. Checklist
    s.sample_create_post(
        "2 · Checklist — shared tasks with attribution avatars and inline item adding.".into(),
        &launch,
        None,
        vec![WidgetDefinition::Checklist {
            title: "Pre-launch checks".into(),
            mode: "shared".into(),
            adding: "anyone".into(),
            items: vec![
                feed_model::ChecklistItem {
                    id: "c1".into(),
                    label: "Verify dark & light contrast".into(),
                    archived: false,
                    added_by: None,
                },
                feed_model::ChecklistItem {
                    id: "c2".into(),
                    label: "Test inline iOS Share Extension".into(),
                    archived: false,
                    added_by: None,
                },
                feed_model::ChecklistItem {
                    id: "c3".into(),
                    label: "Ship production release".into(),
                    archived: false,
                    added_by: None,
                },
            ],
        }],
    );
    if let Some(feed) = &mut s.feed
        && let Some(w) = feed.posts[0]
            .artifacts
            .first_mut()
            .and_then(|a| a.native_widget.as_mut())
    {
        w.completed.insert("c1".into(), true);
        w.completed_by
            .insert("c1".into(), sam(serde_json::Value::Null));
    }

    // 1. Poll (single choice + multi-select)
    s.sample_create_post(
        "1 · Poll — single choice with full-width result bars and voter avatars.".into(),
        &home,
        None,
        vec![WidgetDefinition::Poll {
            title: "Which widget should we polish first?".into(),
            choices: vec![
                feed_model::Choice {
                    id: "p1".into(),
                    label: "Poll & result bars".into(),
                },
                feed_model::Choice {
                    id: "p2".into(),
                    label: "Event RSVP card".into(),
                },
                feed_model::Choice {
                    id: "p3".into(),
                    label: "Approval & Schedule".into(),
                },
            ],
            multiple: false,
            closed: false,
            closes_at: None,
            results: "always".into(),
            voters: Some("named".into()),
        }],
    );
    if let Some(feed) = &mut s.feed
        && let Some(w) = feed.posts[0]
            .artifacts
            .first_mut()
            .and_then(|a| a.native_widget.as_mut())
    {
        w.own_response = json!("p2");
        w.response_count = 3;
        w.counts = Some(BTreeMap::from([
            ("p1".into(), 1),
            ("p2".into(), 2),
            ("p3".into(), 0),
        ]));
        w.participants = vec![
            sam(json!("p1")),
            jo(json!("p2")),
            feed_model::Participant {
                principal_id: feed.me.id.clone(),
                name: feed.me.name.clone(),
                avatar_url: None,
                response: json!("p2"),
            },
        ];
    }
}

/// Where a platform's app finds its workspace.
#[derive(Clone, Debug, Default)]
pub struct Config {
    /// The gateway origin: `https://…` on the Mac, `""` (the page's own) in the browser.
    /// None shows the made-up sample workspace.
    pub origin: Option<String>,
    /// Optional shared App Group directory (iOS) for inline Share Extension context & outbox.
    pub share_dir: Option<std::path::PathBuf>,
    /// Optional initial appearance (e.g. from `?theme=light` / `?theme=dark` in the landing preview).
    pub appearance: Appearance,
}

fn spec(title: &'static str) -> AppSpec<State> {
    AppSpec {
        scenes: SCENES,
        min_size: Some((360.0, 480.0)),
        setup: Some(|s: &mut State, waker| {
            s.videos.waker = Some(waker.clone());
            s.images = Some(ImageCache::new(waker));
            photos::want(s);
            s.services.sync(s);
            desktop_notify::sync(s);
        }),
        poll: Some(|s: &mut State, _, _: &mut Tx| {
            s.services.sync(s);
            desktop_notify::sync(s);
            photos::poll(s) | s.poll_outbox() | video::poll(s)
        }),
        ..AppSpec::new(title, (1280.0, 860.0), State::sample, view)
    }
}

/// Launch the host with its built-in timeline.
pub fn run(config: Config) {
    run_client::<Feed>(config);
}

/// Run a custom front end on the same platform host, including headless Rune scenes.
pub fn run_client<C: ClientView>(config: Config) {
    run_layout(config, Layout::of::<C>());
}

/// Launch a dedicated client with its own title and sample data.
pub fn run_layout(config: Config, layout: Layout) {
    run_named(config, layout, layout.name());
}

/// Keep product branding independent of the stable view name.
pub fn run_named(config: Config, layout: Layout, title: &'static str) {
    launch(
        config,
        spec(title),
        Layout {
            name: title,
            ..layout
        },
    );
}

fn launch(config: Config, spec: AppSpec<State>, layout: Layout) {
    let mut app = App::new(spec)
        .standard_menus()
        .on_focus(link::focus)
        .on_visibility(link::visibility)
        .on_key_capture(shell::handle_key);
    for (id, title, menu, chord, action) in [
        (
            "new-post",
            "New Post",
            "File",
            "cmd+n",
            shell::open_new_post as fn(&mut State, &mut Tx),
        ),
        ("search", "Search", "Edit", "cmd+k", shell::open_search),
        ("refresh", "Refresh", "View", "cmd+r", shell::refresh_feed),
        ("settings", "Settings…", "", "cmd+,", shell::toggle_settings),
        ("go-feed", "Feed", "View", "cmd+1", |s, _| {
            if s.feed.is_some() && s.modal.is_none() {
                s.select_topic(None);
                s.go(Route::Feed);
            }
        }),
        ("go-spaces", "Spaces", "View", "cmd+2", |s, _| {
            if s.feed.is_some() && s.modal.is_none() {
                s.go(Route::Spaces);
            }
        }),
        ("go-activity", "Activity", "View", "cmd+3", |s, _| {
            if s.feed.is_some() && s.modal.is_none() {
                s.go(Route::Activity);
            }
        }),
        ("go-contacts", "Contacts", "View", "cmd+4", |s, _| {
            if s.feed.is_some() && s.modal.is_none() {
                s.go(Route::Contacts);
            }
        }),
        ("go-profile", "Profile", "View", "cmd+5", |s, _| {
            if s.modal.is_none()
                && let Some(me_id) = s.feed.as_ref().map(|f| f.me.id.clone())
            {
                s.go(Route::Profile(me_id));
            }
        }),
    ] {
        let mut item = rune::MenuItem::new(title, action).id(id);
        if let Ok(shortcut) = chord.parse() {
            item = item.key_equivalent(shortcut).keys_first();
        }
        if !menu.is_empty() {
            item = item.menu(menu);
        }
        app = app.menu_item(item);
    }
    let handle = app.handle();
    let origin = config.origin.filter(|_| !rune::is_headless());
    let share_dir = config.share_dir.filter(|_| !rune::is_headless());
    let appearance = config.appearance;
    let live = origin.is_some();
    let init_handle = handle.clone();
    app.init(move || {
        let mut s = match origin {
            Some(origin) => State::live(layout, link::Net::new(init_handle, origin)),
            None => State {
                handle: Some(init_handle),
                ..State::sample_with(layout)
            },
        };
        if live && s.services.local_channels() && !rune::is_headless() {
            s.mac_channels = mac_channels::MacChannelHost::init();
        }
        if live {
            s.share_dir = share_dir;
        }
        if appearance != Appearance::System {
            s.appearance = appearance;
        }
        s
    })
    .on_open_url(|s, url, tx| s.handle_deep_link(url, tx))
    .on_ready(move |_| {
        handle.update(move |s, _| {
            s.services.ready(s);
            if live {
                link::start(s);
            } else {
                link::notify_web_ready();
            }
        });
    })
    .run();
}

/// Milliseconds since 1970 as an ISO-8601 UTC string, without pulling in a date crate.
fn format_iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's `civil_from_days`: years start in March, so leap days come last.
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let doe = shifted.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let (hour, minute, second) = (rem / 3600, rem % 3600 / 60, rem % 60);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.000Z")
}

fn encode_base64(bytes: &[u8]) -> String {
    use base64::{Engine, engine::general_purpose::STANDARD};
    STANDARD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_posts_carry_the_actual_date() {
        assert_eq!(format_iso(SAMPLE_NOW_MS), "2026-01-12T16:00:00.000Z");
        assert_eq!(format_iso(951_782_400_000), "2000-02-29T00:00:00.000Z");
        for ms in [0, 1_798_513_126_000, 1_835_481_599_000, 4_107_542_400_000] {
            assert_eq!(model::parse_iso_ms(&format_iso(ms)), Some(ms));
        }
    }

    #[test]
    fn live_clients_start_without_demo_records_or_cached_previews() {
        let app = rune::App::new(spec("Example"));
        let net = link::Net::new(app.handle(), "https://feed.example.test".into());
        let s = State::live(Layout::of::<Feed>(), net);
        assert_eq!(s.link, Link::Connecting);
        assert!(s.feed.is_none());
        assert!(s.link_previews.is_empty());
        assert_eq!(s.origin(), Some("https://feed.example.test"));
    }

    #[test]
    fn external_agent_space_choices_require_a_selection() {
        let mut s = State::sample();
        let space = s.feed.as_ref().unwrap().spaces()[0].id.clone();
        s.open_connect_agent();
        let mut rt = rune::Runtime::new(s, crate::view, (640., 950.), rune::Env::new(false, 2.));
        rt.frame(1. / 60.);
        rt.click("connect-agent/rt/muse");
        assert!(matches!(&rt.state.modal, Some(Modal::ConnectAgent(st))
            if st.spaces.selected.is_none() && !st.spaces.viewer));
        rt.click("connect-agent/all");
        rt.click("connect-agent/submit");
        assert!(matches!(&rt.state.modal, Some(Modal::ConnectAgent(st))
            if st.created.is_none() && st.error.is_some()));
        rt.click("connect-agent/viewer");
        let [x, y, w, h] = rt.presented("connect-agent/viewer").unwrap().0;
        rt.pointer_move(x + w / 2., y + h / 2.);
        rt.wheel(x + w / 2., y + h / 2., -160.);
        for _ in 0..8 {
            rt.frame(1. / 60.);
        }
        rt.click(&format!("connect-agent/space/{space}"));
        rt.click("connect-agent/submit");
        let Some(Modal::ConnectAgent(st)) = &rt.state.modal else {
            panic!("setup")
        };
        assert!(st.created.is_some() && st.spaces.viewer);
        assert_eq!(st.spaces.selected.as_deref(), Some([space].as_slice()));
    }

    #[test]
    fn local_setup_defaults_to_owner_and_allows_contained_access() {
        let mut s = State::sample();
        s.open_connect_agent();
        let mut rt = rune::Runtime::new(s, crate::view, (390., 844.), rune::Env::new(false, 2.));
        rt.frame(1. / 60.);
        rt.click("connect-agent/rt/codex");
        assert!(matches!(&rt.state.modal, Some(Modal::ConnectAgent(st)) if st.owner_access));
        rt.click("connect-agent/owner");
        rt.click("connect-agent/submit");
        let Some(Modal::ConnectAgent(st)) = &rt.state.modal else {
            panic!("setup")
        };
        let setup = st.created.as_ref().unwrap();
        assert!(
            setup
                .instructions("https://example.test")
                .contains("--runtime codex --access contained")
        );
    }

    #[test]
    fn live_arrivals_wait_for_the_reader_and_respect_later_removals() {
        let mut s = State::sample();
        s.set_feed_scroll_y(210.0);
        let old = s.feed.clone().unwrap();
        let mut fresh = old.clone();
        for key in ["first","second"] {
            let mut post = old.posts[0].clone();
            post.id=key.into();
            post.author.id="someone-else".into();
            fresh.posts.insert(0,post);
        }
        let mut previous = fresh.clone();
        s.buffer_arrivals(&mut previous);
        assert_eq!(previous.posts[0].id,old.posts[0].id);
        assert_eq!(s.pending_new_posts.len(),2);
        s.feed=Some(previous);
        fresh.posts.remove(0);
        fresh.posts[0].text = "Edited".into();
        s.buffer_arrivals(&mut fresh);
        assert_eq!(s.pending_new_posts.len(),1);
        s.feed=Some(fresh);
        s.flush_pending_new_posts(None,None);
        assert_eq!(s.feed.as_ref().unwrap().posts[0].text,"Edited");
    }

    #[test]
    fn a_long_feed_mounts_the_visible_rows_and_can_reveal_a_distant_post() {
        let mut s = State::sample();
        s.images = Some(ImageCache::new(std::sync::Arc::new(|| {})));
        let feed = s.feed.as_mut().unwrap();
        let template = feed.threads(None)[0].clone();
        feed.posts = (0..150).map(|i| {
            let mut p = template.clone();
            p.id = format!("row-{i}");
            p.root_id = p.id.clone();
            p.parent_id = None;
            p.artifacts = vec![serde_json::from_value(serde_json::json!({
                "id": format!("photo-{i}"), "url": format!("/sample/{i}.jpg"), "mimeType": "image/jpeg"
            })).unwrap()];
            p.text = format!("Example {i}");
            p
        }).collect();
        let mut rt = rune::Runtime::new(s, view, (1280.0, 720.0), rune::Env::new(false, 2.0));
        for _ in 0..4 {
            rt.frame(1.0 / 60.0);
        }
        assert!(rt.presented("post/row-0").is_some());
        assert!(rt.presented("post/row-125").is_none());
        assert!(rt.state.photos_asked.contains("/sample/0.jpg"));
        assert!(!rt.state.photos_asked.contains("/sample/125.jpg"));
        rt.update(|_, tx| tx.scroll_into_view_in("panel/scroll", "feed-row/row-125"));
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        assert!(rt.presented("post/row-125").is_some());
        assert!(rt.state.photos_asked.contains("/sample/125.jpg"));
        assert!(rt.presented("post/row-0").is_none());
        let before = rt.presented("post/row-125").unwrap().0[1];
        rt.update(|s, _| {
            let feed = s.feed.as_mut().unwrap();
            let mut newer = feed.posts[0].clone();
            newer.id = "newer".into();
            newer.root_id = newer.id.clone();
            feed.posts.insert(0, newer);
        });
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        let after = rt.presented("post/row-125").unwrap().0[1];
        assert!((after - before).abs() < 2.0, "Post moved from {before} to {after}");
    }

    #[test]
    fn multi_column_deck_opens_dedups_and_closes_back_to_one() {
        let mut s = State::sample();
        let draft = first_space_named(&s, "Draft").expect("sample Draft space");
        let pronto = first_space_named(&s, "Pronto").expect("sample Pronto space");

        assert!(s.extra_columns.is_empty());
        assert_eq!(s.primary_column(), Some(FeedColumn::Latest));

        // Open Draft right next to Latest.
        s.add_column_menu = Some(0);
        assert!(s.any_popover_open());
        let draft_key = s.add_feed_column(0, FeedColumn::Profile(draft.clone()));
        assert!(!s.any_popover_open());
        assert_eq!(s.extra_columns.len(), 1);
        assert_eq!(s.extra_columns[0].kind, FeedColumn::Profile(draft.clone()));

        // Re-selecting Draft does not duplicate it.
        let dup_key = s.add_feed_column(0, FeedColumn::Profile(draft.clone()));
        assert_eq!(dup_key, draft_key);
        assert_eq!(s.extra_columns.len(), 1);

        // Open Pronto right next to Draft (index 1).
        s.add_feed_column(1, FeedColumn::Profile(pronto.clone()));
        assert_eq!(s.extra_columns.len(), 2);
        assert_eq!(s.extra_columns[1].kind, FeedColumn::Profile(pronto.clone()));

        // Closing the primary column (0) promotes Draft into primary.
        s.close_column(0);
        assert_eq!(s.route, Route::Profile(draft));
        assert_eq!(s.extra_columns.len(), 1);
        assert_eq!(s.extra_columns[0].kind, FeedColumn::Profile(pronto));

        // Closing the remaining extra column brings us back to a single feed.
        s.close_column(1);
        assert!(s.extra_columns.is_empty());

        // Attempting to close the last remaining feed is a no-op.
        let route_before = s.route.clone();
        s.close_column(0);
        assert_eq!(s.route, route_before);
        assert!(s.extra_columns.is_empty());
    }

    #[test]
    fn keyboard_inset_lifts_status_phone_modals_and_wide_screens() {
        let vp = (402.0, 874.0);
        let kb = 336.0;
        let kb_top = vp.1 - kb;

        // 1. Status / Remote sign-in screen ("Finish signing in") moves up above the keyboard.
        let mut s = State::sample();
        s.feed = None;
        s.link = Link::RemoteSignIn {
            url: "https://feed.example.test/auth/native?mode=copy".into(),
            copied: false,
            busy: false,
            error: Some("Paste the approval code from your browser first.".into()),
        };
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.frame(1.0 / 60.0);
        let (cx, cy) = rt
            .find("status/remote/code")
            .expect("approval code input visible");
        rt.pointer_down(cx, cy);
        rt.pointer_up(cx, cy);
        rt.frame(1.0 / 60.0);
        let code_before = rt.presented("status/remote/code").expect("code input").0;
        rt.set_keyboard_inset(kb);
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        let scroll_rect = rt.presented("status/scroll").expect("status scroll").0;
        let code_after = rt.presented("status/remote/code").expect("code input").0;
        assert!(
            scroll_rect[1] + scroll_rect[3] <= kb_top,
            "status scroll viewport must end above keyboard: rect={scroll_rect:?} kb_top={kb_top}"
        );
        assert!(
            code_after[1] < code_before[1] && code_after[1] + code_after[3] <= kb_top,
            "focused approval code input must move above keyboard: before={code_before:?} after={code_after:?} kb_top={kb_top}"
        );

        // 2. Phone screens shrink scroll viewport above keyboard and hide floating tab bar.
        let mut s = State::sample();
        s.go(Route::Search);
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.frame(1.0 / 60.0);
        assert!(
            rt.presented("phone/tabs-wrap").is_some(),
            "floating tab bar visible when keyboard closed"
        );
        rt.set_keyboard_inset(kb);
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        let page_rect = rt.presented("page/Search").expect("phone page scroll").0;
        assert!(
            page_rect[1] + page_rect[3] <= kb_top + 0.5,
            "phone scroll viewport must end above keyboard: rect={page_rect:?} kb_top={kb_top}"
        );
        assert!(
            rt.presented("phone/tabs-wrap").is_none(),
            "floating tab bar should hide while software keyboard is open"
        );

        // 3. Modals (Composer phone sheet & SpaceEditor dialog) stay strictly above keyboard.
        let mut s = State::sample();
        s.open_new_composer(None);
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.set_keyboard_inset(kb);
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        let sheet = rt.presented("modal/card").expect("composer sheet").0;
        assert!(
            sheet[0] == 0.0 && sheet[2] == vp.0 && (sheet[1] + sheet[3] - vp.1).abs() < 0.5,
            "composer is a full page: {sheet:?}"
        );
        for key in ["composer/page", "composer/bar", "composer/submit"] {
            let r = rt.presented(key).expect(key).0;
            assert!(
                r[1] + r[3] <= kb_top + 0.5,
                "{key} must sit above the keyboard: {r:?} kb_top={kb_top}"
            );
        }

        let mut s = State::sample();
        s.modal = Some(Modal::SpaceEditor(Box::new(
            modals::SpaceEditorState::new_space(),
        )));
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.set_keyboard_inset(kb);
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        let card = rt.presented("modal/card").expect("space editor dialog").0;
        assert!(
            card[1] + card[3] <= kb_top,
            "dialog modal must sit above keyboard: card={card:?} kb_top={kb_top}"
        );

        // 4. Wide (iPad) panel shrinks scroll area above software keyboard too.
        let ipad_vp = (1024.0, 768.0);
        let ipad_kb = 320.0;
        let mut s = State::sample();
        s.go(Route::Search);
        let mut rt = rune::Runtime::new(s, view, ipad_vp, rune::Env::new(false, 2.0));
        rt.set_keyboard_inset(ipad_kb);
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        let panel_rect = rt.presented("panel/Search").expect("wide panel").0;
        assert!(
            panel_rect[1] + panel_rect[3] <= ipad_vp.1,
            "wide panel stays within viewport: {panel_rect:?}"
        );
    }

    #[test]
    fn phone_left_edge_swipe_opens_menu_and_native_hides_download_item() {
        let vp = (402.0, 874.0);
        let s = State::sample();
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.frame(1.0 / 60.0);
        assert!(!rt.state.sidebar_open);

        // Touch swipe right from left edge opens the mobile sidebar.
        rt.touch(1, rune::TouchPhase::Started, 10.0, 420.0, 0.0);
        rt.frame(1.0 / 60.0);
        rt.touch(1, rune::TouchPhase::Moved, 40.0, 420.0, 0.016);
        rt.frame(1.0 / 60.0);
        rt.touch(1, rune::TouchPhase::Moved, 130.0, 420.0, 0.032);
        rt.frame(1.0 / 60.0);
        assert!(
            rt.state.sidebar_drag.is_some(),
            "edge drag tracks finger live before release"
        );
        rt.touch(1, rune::TouchPhase::Ended, 140.0, 420.0, 0.048);
        rt.frame(1.0 / 60.0);
        assert!(
            rt.state.sidebar_open,
            "left-edge swipe past threshold must open mobile menu"
        );
        assert!(rt.state.sidebar_drag.is_none());

        // Native builds hide the "Native app" download item in the phone sidebar.
        assert!(
            rt.presented("phone-nav/native-app").is_none(),
            "native iOS/desktop builds must not show Native app download row in phone sidebar"
        );

        // Native builds also hide it in the desktop sidebar & Settings page.
        let mut ds = State::sample();
        ds.sidebar_open = true;
        ds.route = Route::Settings;
        let mut drt = rune::Runtime::new(ds, view, (1280.0, 800.0), rune::Env::new(false, 2.0));
        drt.frame(1.0 / 60.0);
        assert!(
            drt.presented("nav/settings/native-app").is_none(),
            "native desktop builds must not show Native app download item in desktop sidebar"
        );
        assert!(
            drt.presented("settings/native-app").is_none(),
            "native desktop builds must not show Native app download item on Settings page"
        );
    }

    /// A slow swipe in from the left edge to `x`, then a lift.
    fn edge_swipe(rt: &mut rune::Runtime<State>, id: u64, t: f64, x: f32) {
        rt.touch(id, rune::TouchPhase::Started, 8.0, 420.0, t);
        rt.frame(1.0 / 60.0);
        for step in 1..=4 {
            let px = 8.0 + (x - 8.0) * step as f32 / 4.0;
            rt.touch(id, rune::TouchPhase::Moved, px, 420.0, t + step as f64 * 0.03);
            rt.frame(1.0 / 60.0);
        }
        rt.touch(id, rune::TouchPhase::Ended, x, 420.0, t + 0.15);
        rt.frame(1.0 / 60.0);
    }

    #[test]
    fn phone_edge_swipe_goes_back_and_only_opens_the_menu_on_main_pages() {
        let vp = (402.0, 874.0);
        let mut s = State::sample();
        let feed = s.feed.as_ref().unwrap();
        let (space, post) = (feed.home_id.clone(), feed.posts[0].id.clone());
        s.go(Route::Spaces);
        s.go(Route::Profile(space.clone()));
        s.go(Route::Thread(post));
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.frame(1.0 / 60.0);

        // The page follows the finger, with the one below it drawn underneath.
        rt.touch(1, rune::TouchPhase::Started, 8.0, 420.0, 0.0);
        rt.frame(1.0 / 60.0);
        for (i, x) in [40.0, 90.0, 158.0].into_iter().enumerate() {
            rt.touch(1, rune::TouchPhase::Moved, x, 420.0, 0.02 * (i + 1) as f64);
            rt.frame(1.0 / 60.0);
        }
        let dx = rt.state.page_drag.expect("the page tracks the finger");
        assert!((dx - 150.0).abs() < 1.0, "{dx}");
        assert_eq!(rt.presented("phone/layer/2").unwrap().0[0], dx);
        assert!(rt.presented("phone/layer/1").is_some());
        assert!(rt.state.sidebar_drag.is_none() && !rt.state.sidebar_open);
        rt.touch(1, rune::TouchPhase::Ended, 158.0, 420.0, 0.1);
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state.route, Route::Profile(space));
        assert!(rt.state.page_drag.is_none() && !rt.state.sidebar_open);

        // Letting go early stays put.
        edge_swipe(&mut rt, 2, 1.0, 60.0);
        assert!(matches!(rt.state.route, Route::Profile(_)));
        edge_swipe(&mut rt, 3, 2.0, 200.0);
        assert_eq!(rt.state.route, Route::Spaces);
        assert!(!rt.state.sidebar_open, "going back never opens the menu");

        // A main page opens the menu.
        edge_swipe(&mut rt, 4, 3.0, 200.0);
        assert!(rt.state.sidebar_open);

        // Pages opened from the menu go back to the feed.
        for (i, route) in [Route::Settings, Route::Contacts].into_iter().enumerate() {
            rt.update(|s, _| s.go(route));
            for _ in 0..30 {
                rt.frame(1.0 / 60.0);
            }
            assert!(rt.presented("back").is_some() && rt.presented("menu").is_none());
            edge_swipe(&mut rt, 5 + i as u64, 4.0 + i as f64, 200.0);
            assert_eq!(rt.state.route, Route::Feed);
            assert!(!rt.state.sidebar_open);
        }

        // Nothing moves beneath an open sheet.
        rt.update(|s, _| s.open_new_composer(None));
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        edge_swipe(&mut rt, 9, 9.0, 200.0);
        assert!(rt.state.composer.is_some());
        assert!(!rt.state.sidebar_open && rt.state.sidebar_drag.is_none());
    }

    #[test]
    fn phone_composer_keeps_the_keyboard_and_the_draft() {
        fn tap(rt: &mut rune::Runtime<State>, x: f32, y: f32, t: f64) {
            rt.touch(1, rune::TouchPhase::Started, x, y, t);
            rt.frame(1.0 / 60.0);
            rt.touch(1, rune::TouchPhase::Ended, x, y, t + 0.05);
            for _ in 0..30 {
                rt.frame(1.0 / 60.0);
            }
        }
        fn center(rt: &rune::Runtime<State>, key: &str) -> (f32, f32) {
            let r = rt.presented(key).unwrap_or_else(|| panic!("{key}")).0;
            (r[0] + r[2] / 2.0, r[1] + r[3] / 2.0)
        }
        let typing = |rt: &rune::Runtime<State>, after: &str| {
            let c = rt.state.composer.as_ref().expect(after);
            assert!(c.text.focused, "typing stops after {after}");
        };

        let s = State::sample();
        let mut rt = rune::Runtime::new(s, view, (402.0, 874.0), rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        rt.frame(1.0 / 60.0);
        rt.update(shell::open_new_post);
        rt.set_keyboard_inset(336.0);
        for _ in 0..60 {
            rt.frame(1.0 / 60.0);
        }
        typing(&rt, "opening");
        let mut t = 0.0;
        let mut at = |rt: &mut rune::Runtime<State>, x: f32, y: f32| {
            t += 1.0;
            tap(rt, x, y, t);
        };

        // The empty page, the title bar and the space beside Post.
        for (name, y) in [("the page", 440.0), ("the title bar", 90.0), ("the bar", 512.0)] {
            at(&mut rt, 201.0, y);
            typing(&rt, name);
        }
        for key in ["composer/add-poll", "composer/add-list", "composer/add-list"] {
            let (x, y) = center(&rt, key);
            at(&mut rt, x, y);
            typing(&rt, key);
        }
        assert!(rt.state.composer.as_ref().unwrap().widget.is_none());
        let (x, y) = center(&rt, "composer/tag-person");
        at(&mut rt, x, y);
        typing(&rt, "composer/tag-person");
        assert_eq!(rt.state.composer.as_ref().unwrap().text.text, "@");
        rt.update(|s, _| {
            let c = s.composer.as_mut().unwrap();
            c.text.anchor = 0;
            c.text.focus = 1;
            c.text.insert("");
        });
        rt.frame(1.0 / 60.0);

        // The Space picker opens over the page, closes from its ×, and picks a Space.
        let open = |rt: &rune::Runtime<State>| rt.presented("composer/space-picker").is_some();
        let (chip_x, chip_y) = center(&rt, "composer/space-btn");
        at(&mut rt, chip_x, chip_y);
        assert!(open(&rt));
        typing(&rt, "opening the Space picker");
        let card = rt.presented("composer/space-picker").unwrap().0;
        assert!(card[2] > 370.0 && card[1] + card[3] <= 874.0 - 336.0, "{card:?}");
        let (x, y) = center(&rt, "composer/space-close");
        at(&mut rt, x, y);
        assert!(!open(&rt));
        typing(&rt, "closing the Space picker");
        at(&mut rt, chip_x, chip_y);
        let other = {
            let feed = rt.state.feed.as_ref().unwrap();
            let spaces = feed.writable_spaces();
            spaces.iter().find(|sp| sp.id != feed.home_id).unwrap().id.clone()
        };
        let (x, y) = center(&rt, &format!("composer/sp/{other}"));
        at(&mut rt, x, y);
        assert!(!open(&rt));
        typing(&rt, "picking a Space");
        assert!(matches!(
            &rt.state.composer.as_ref().unwrap().mode,
            composer::ComposerMode::New { space_id } if *space_id == other
        ));

        // A tap beside the sheet only closes a draft with nothing in it.
        rt.update(|s, _| s.composer.as_mut().unwrap().text.text = "Hello".into());
        rt.frame(1.0 / 60.0);
        at(&mut rt, 201.0, 30.0);
        assert!(rt.state.composer.is_some(), "a draft survives a stray tap");
        rt.update(|s, _| s.composer.as_mut().unwrap().text.text.clear());
        rt.frame(1.0 / 60.0);
        at(&mut rt, 201.0, 30.0);
        assert!(rt.state.composer.is_none());
    }

    #[test]
    fn composer_spaces_stay_put_while_the_feed_moves() {
        fn ids(spaces: Vec<&feed_model::Actor>) -> Vec<String> {
            spaces.into_iter().map(|sp| sp.id.clone()).collect()
        }
        let mut s = State::sample();
        s.open_new_composer(None);
        let before = ids(s.feed.as_ref().unwrap().writable_spaces());
        assert!(before.len() > 2);
        // Someone posts in the Space at the end of the list.
        let feed = s.feed.as_mut().unwrap();
        let last = feed.actor(before.last().unwrap()).unwrap().clone();
        let mut post = feed.posts[0].clone();
        post.id = "post-newest".into();
        post.created_at = "2999-01-01T00:00:00Z".into();
        post.destination = last;
        feed.note_activity(&post);
        feed.posts.insert(0, post);
        let feed = s.feed.as_ref().unwrap();
        assert_ne!(ids(feed.writable_spaces()), before, "the feed's own order moves");
        assert_eq!(ids(s.composer.as_ref().unwrap().spaces(feed)), before);
    }

    #[test]
    fn phone_menu_closes_on_right_tap_and_left_swipe() {
        let vp = (402.0, 874.0);
        let mut s = State::sample();
        s.sidebar_open = true;
        let mut rt = rune::Runtime::new(s, view, vp, rune::Env::new(false, 3.0));
        rt.set_safe_area([62.0, 0.0, 34.0, 0.0]);
        // Settle the opening spring so the drawer sits at x = 0.
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        assert!(rt.state.sidebar_open);

        // 1. Touch tap to the right of the drawer (drawer_w <= 296 on 402pt width) closes it.
        rt.touch(1, rune::TouchPhase::Started, 360.0, 420.0, 0.0);
        rt.frame(1.0 / 60.0);
        rt.touch(1, rune::TouchPhase::Ended, 360.0, 420.0, 0.05);
        rt.frame(1.0 / 60.0);
        assert!(
            !rt.state.sidebar_open,
            "tapping to the right of the mobile menu bar must close it"
        );

        // 2. Mouse click to the right of the drawer also closes it (mobile web parity).
        rt.update(|s, _| s.sidebar_open = true);
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        rt.pointer_down(360.0, 420.0);
        rt.pointer_up(360.0, 420.0);
        rt.frame(1.0 / 60.0);
        assert!(
            !rt.state.sidebar_open,
            "clicking to the right of the mobile menu bar must close it"
        );

        // 3. Touch swipe left on the menu bar tracks drag and closes it.
        rt.update(|s, _| s.sidebar_open = true);
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        rt.touch(2, rune::TouchPhase::Started, 200.0, 420.0, 0.0);
        rt.frame(1.0 / 60.0);
        rt.touch(2, rune::TouchPhase::Moved, 160.0, 420.0, 0.016);
        rt.frame(1.0 / 60.0);
        rt.touch(2, rune::TouchPhase::Moved, 80.0, 420.0, 0.032);
        rt.frame(1.0 / 60.0);
        assert!(
            rt.state.sidebar_drag.is_some(),
            "swiping left on the menu bar must track live drag"
        );
        rt.touch(2, rune::TouchPhase::Ended, 60.0, 420.0, 0.048);
        rt.frame(1.0 / 60.0);
        assert!(
            !rt.state.sidebar_open,
            "swiping left past threshold on the menu bar must close it"
        );

        // 4. Touch swipe left starting to the right of the menu bar tracks drag and closes it.
        rt.update(|s, _| s.sidebar_open = true);
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        rt.touch(3, rune::TouchPhase::Started, 360.0, 420.0, 0.0);
        rt.frame(1.0 / 60.0);
        rt.touch(3, rune::TouchPhase::Moved, 320.0, 420.0, 0.016);
        rt.frame(1.0 / 60.0);
        rt.touch(3, rune::TouchPhase::Moved, 230.0, 420.0, 0.032);
        rt.frame(1.0 / 60.0);
        assert!(
            rt.state.sidebar_drag.is_some(),
            "swiping left from the right strip must claim drag and track live"
        );
        rt.touch(3, rune::TouchPhase::Ended, 210.0, 420.0, 0.048);
        rt.frame(1.0 / 60.0);
        assert!(
            !rt.state.sidebar_open,
            "swiping left past threshold from the right strip must close the menu"
        );

        // 5. Touch tap inside empty top padding of the menu bar keeps it open.
        rt.update(|s, _| s.sidebar_open = true);
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        rt.touch(4, rune::TouchPhase::Started, 150.0, 30.0, 0.0);
        rt.frame(1.0 / 60.0);
        rt.touch(4, rune::TouchPhase::Ended, 150.0, 30.0, 0.05);
        rt.frame(1.0 / 60.0);
        assert!(
            rt.state.sidebar_open,
            "tapping empty space inside the menu bar must keep it open"
        );
    }

    #[test]
    fn inline_video_and_gallery_lightbox_work_natively() {
        assert_eq!(video::format_time(0.0), "0:00");
        assert_eq!(video::format_time(14.8), "0:14");
        assert_eq!(video::format_time(65.0), "1:05");
        assert_eq!(video::format_time(3723.0), "1:02:03");

        let mut s = State::sample();
        // Inject a synthetic post with 3 images + 2 videos into the sample feed.
        let feed = s.feed.as_mut().expect("sample feed");
        let mut post = feed.posts[0].clone();
        post.id = "media-test-post".into();
        post.text = "Media gallery test".into();
        post.references.clear();
        post.artifacts = vec![
            feed_model::Artifact {
                id: "img-1".into(),
                name: "One.jpg".into(),
                kind: "file".into(),
                url: "https://example.test/one.jpg".into(),
                mime_type: Some("image/jpeg".into()),
                size: Some(120_000),
                width: Some(1200.0),
                height: Some(900.0),
                placeholder: None,
                presentation: None,
                poster: None,
                link_url: None,
                native_widget: None,
            },
            feed_model::Artifact {
                id: "img-2".into(),
                name: "Two.jpg".into(),
                kind: "file".into(),
                url: "https://example.test/two.jpg".into(),
                mime_type: Some("image/jpeg".into()),
                size: Some(95_000),
                width: Some(800.0),
                height: Some(1000.0),
                placeholder: None,
                presentation: None,
                poster: None,
                link_url: None,
                native_widget: None,
            },
            feed_model::Artifact {
                id: "img-3".into(),
                name: "Three.jpg".into(),
                kind: "file".into(),
                url: "https://example.test/three.jpg".into(),
                mime_type: Some("image/jpeg".into()),
                size: Some(88_000),
                width: Some(1000.0),
                height: Some(1000.0),
                placeholder: None,
                presentation: None,
                poster: None,
                link_url: None,
                native_widget: None,
            },
            feed_model::Artifact {
                id: "vid-1".into(),
                name: "ClipA.mp4".into(),
                kind: "file".into(),
                url: "https://example.test/a.mp4".into(),
                mime_type: Some("video/mp4".into()),
                size: Some(2_400_000),
                width: Some(1920.0),
                height: Some(1080.0),
                placeholder: None,
                presentation: None,
                poster: None,
                link_url: None,
                native_widget: None,
            },
            feed_model::Artifact {
                id: "vid-2".into(),
                name: "ClipB.mp4".into(),
                kind: "file".into(),
                url: "https://example.test/b.mp4".into(),
                mime_type: Some("video/mp4".into()),
                size: Some(1_800_000),
                width: Some(1080.0),
                height: Some(1920.0),
                placeholder: None,
                presentation: None,
                poster: None,
                link_url: None,
                native_widget: None,
            },
        ];
        feed.posts.insert(0, post);

        let mut rt = rune::Runtime::new(s, view, (402.0, 1500.0), rune::Env::new(false, 3.0));
        rt.frame(1.0 / 60.0);

        // Both inline image tiles and inline video cards are rendered (not generic file rows).
        assert!(rt.presented("att/img-1").is_some());
        assert!(rt.presented("att/img-2").is_some());
        assert!(rt.presented("att/img-3").is_some());
        assert!(rt.presented("att/video/vid-1").is_some());
        assert!(rt.presented("att/video/vid-2").is_some());

        // Posts show a Share icon next to Reply (replacing the old direct download icon).
        assert!(rt.presented("post/media-test-post/share").is_some());
        assert!(rt.presented("post/media-test-post/download").is_none());

        // Clicking the Share icon opens Modal::SharePost with Download, View in Zo, and Copy post link.
        rt.click("post/media-test-post/share");
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state.route, Route::Feed);
        assert!(matches!(
            &rt.state.modal,
            Some(Modal::SharePost { post_id }) if post_id == "media-test-post"
        ));
        assert!(rt.presented("share-post/download").is_some());
        assert!(rt.presented("share-post/view-in-zo").is_some());
        assert!(rt.presented("share-post/copy-post-link").is_some());

        // Clicking Copy post link copies the post link and closes the Share modal.
        rt.click("share-post/copy-post-link");
        rt.frame(1.0 / 60.0);
        assert!(rt.state.modal.is_none());
        assert_eq!(rt.state.notice.as_deref(), Some("Post link copied."));

        // Opening Share on a post containing an external link also exposes a Share link action.
        rt.update(|s, _| {
            if let Some(feed) = &mut s.feed
                && let Some(p) = feed.posts.iter_mut().find(|p| p.id == "media-test-post")
            {
                p.text = "Check https://example.test/demo for details.".into();
            }
            s.modal = Some(Modal::SharePost {
                post_id: "media-test-post".into(),
            });
        });
        rt.frame(1.0 / 60.0);
        assert!(rt.presented("share-post/link/0").is_some());
        assert!(rt.presented("share-post/link/0/open").is_some());
        rt.update(|s, _| s.close_modal());
        rt.frame(1.0 / 60.0);

        // Clicking an image opens Modal::Media gallery at that exact index (0..5 items) with a download button.
        rt.click("att/img-2");
        rt.frame(1.0 / 60.0);
        assert!(rt.presented("lightbox/download").is_some());
        match &rt.state.modal {
            Some(Modal::Media { items, index }) => {
                assert_eq!(items.len(), 5);
                assert_eq!(*index, 1);
            }
            _ => panic!("expected Modal::Media gallery"),
        }
        assert!(rt.update_if(|s, _| modals::step_media_lightbox(s, 1)));
        rt.frame(1.0 / 60.0);
        assert!(matches!(rt.state.modal, Some(Modal::Media { index: 2, .. })));
        rt.update(|s, _| s.close_modal());
        rt.frame(1.0 / 60.0);

        // Playing ClipA engages controls; playing ClipB pauses ClipA (single active video).
        rt.update(|s, _| video::play(s, "https://example.test/a.mp4"));
        rt.frame(1.0 / 60.0);
        assert_eq!(
            rt.state.videos.active_url(),
            Some("https://example.test/a.mp4")
        );
        assert!(rt.state.videos.is_engaged("https://example.test/a.mp4"));
        assert!(rt.presented("video/play/https://example.test/a.mp4").is_some());
        assert!(rt.presented("video/mute/https://example.test/a.mp4").is_some());
        assert!(rt.presented("video/expand/https://example.test/a.mp4").is_some());

        rt.update(|s, _| video::toggle_mute(s, "https://example.test/a.mp4"));
        assert!(rt.state.videos.get("https://example.test/a.mp4").unwrap().muted());

        rt.update(|s, _| video::play(s, "https://example.test/b.mp4"));
        assert_eq!(
            rt.state.videos.active_url(),
            Some("https://example.test/b.mp4")
        );
        assert!(
            !rt.state
                .videos
                .get("https://example.test/a.mp4")
                .unwrap()
                .is_playing()
        );
    }

    #[test]
    fn settings_support_appearance_without_client_services() {
        let mut s = State::sample();
        s.sidebar_open = true;
        let mut rt = rune::Runtime::new(s, view, (1280.0, 860.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);

        // Clicking Settings in the desktop sidebar navigates to Route::Settings.
        assert!(rt.presented("nav/settings").is_some());
        assert!(rt.presented("nav/update").is_none());
        rt.click("nav/settings");
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state.route, Route::Settings);
        assert!(rt.presented("screen/settings").is_some());
        assert!(rt.presented("settings/update").is_none());

        // Switching Appearance updates state directly.
        rt.click("settings/dark");
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state.appearance, Appearance::Dark);
        rt.click("settings/light");
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state.appearance, Appearance::Light);

        assert!(rt.presented("settings/icon/light").is_none());
        assert!(rt.presented("settings/native-app").is_none());
        assert!(!rt.state.mac_channels.supported);

        // Mobile sidebar also routes cleanly to Route::Settings.
        let mut ps = State::sample();
        ps.sidebar_open = true;
        let mut prt = rune::Runtime::new(ps, view, (402.0, 874.0), rune::Env::new(false, 3.0));
        for _ in 0..30 {
            prt.frame(1.0 / 60.0);
        }
        assert!(prt.presented("phone-nav/settings").is_some());
        prt.click("phone-nav/settings");
        prt.frame(1.0 / 60.0);
        assert_eq!(prt.state.route, Route::Settings);
        assert!(!prt.state.sidebar_open);
        assert!(prt.presented("screen/settings").is_some());
    }

    #[test]
    fn custom_notifications_render_in_channel_and_space_and_tag_views() {
        let mut s = State::sample();
        seed_channels_showcase(&mut s);
        let mut rt = rune::Runtime::new(s, view, (1200.0, 900.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);

        // Channel detail screen shows the Custom notifications section and cards.
        assert!(rt.presented("custom-notifications/section").is_some());
        assert!(rt.presented("custom-notif/cnt_wed_picks").is_some());
        assert!(rt.presented("custom-notif/cnt_gameday_nudge").is_some());

        // Clicking Active/Paused toggles enabled state cleanly.
        assert!(
            rt.state
                .feed
                .as_ref()
                .unwrap()
                .channel_notifications
                .iter()
                .find(|n| n.id == "cnt_wed_picks")
                .unwrap()
                .enabled
        );
        rt.click("custom-notif/cnt_wed_picks/toggle");
        rt.frame(1.0 / 60.0);
        assert!(
            !rt.state
                .feed
                .as_ref()
                .unwrap()
                .channel_notifications
                .iter()
                .find(|n| n.id == "cnt_wed_picks")
                .unwrap()
                .enabled
        );

        // Navigating to the bound Space shows the header bell icon + badge, not an inline section.
        let space_id = rt
            .state
            .feed
            .as_ref()
            .unwrap()
            .channel_notifications[0]
            .space_id
            .clone()
            .unwrap();
        rt.update(move |s, _| s.go(Route::Profile(space_id)));
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        assert!(rt.presented("space/notif-btn").is_some());
        assert!(rt.presented("space/notif-btn/badge").is_some());
        assert!(rt.presented("custom-notifications/section").is_none());
        #[cfg(target_os = "macos")]
        let feed_bounds = rt.presented("panel/scroll").unwrap().0;
        rt.click("space/notif-btn");
        rt.frame(1.0 / 60.0);
        assert!(rt.presented("custom-notifications/section").is_some());
        assert!(rt.presented("custom-notif/cnt_wed_picks").is_some());
        #[cfg(target_os = "macos")]
        assert_eq!(rt.presented("panel/scroll").unwrap().0, feed_bounds);

        // Navigating to a matching Topic/Tag also shows the header bell icon + badge, opening on click.
        rt.update(|s, _| {
            if let Some(feed) = &mut s.feed {
                feed.topics.push(feed_model::Topic {
                    id: "top_draft".into(),
                    name: "Draft".into(),
                    tags: vec!["draft".into()],
                    tag_ids: vec![],
                });
            }
            s.go(Route::Feed);
            s.active_topic = Some("Draft".into());
        });
        for _ in 0..30 {
            rt.frame(1.0 / 60.0);
        }
        assert!(rt.presented("topic/notif-btn").is_some());
        assert!(rt.presented("topic/notif-btn/badge").is_some());
        assert!(rt.presented("custom-notifications/section").is_none());
        rt.click("topic/notif-btn");
        rt.frame(1.0 / 60.0);
        assert!(rt.presented("custom-notifications/section").is_some());
        assert!(rt.presented("custom-notif/cnt_wed_picks").is_some());
        #[cfg(target_os = "macos")]
        {
            let [bx, by, bw, bh] = rt.presented("topic/notif-btn").unwrap().0;
            let [x, y, w, _] = rt.presented("topic-notif/list").unwrap().0;
            assert!(y >= by + bh);
            assert!((x + w - bx - bw).abs() < 1.0);
            rt.click("custom-notif/cnt_wed_picks/toggle");
            rt.frame(1.0 / 60.0);
            assert!(rt.state.space_notif_open);
            let notifications = &rt.state.feed.as_ref().unwrap().channel_notifications;
            assert!(notifications.iter().any(|n| n.id == "cnt_wed_picks" && n.enabled));
            rt.pointer_down(x - 5.0, y);
            rt.pointer_up(x - 5.0, y);
            rt.frame(1.0 / 60.0);
            assert!(!rt.state.space_notif_open);
            rt.set_viewport((380.0, 480.0), 2.0);
            for _ in 0..30 {
                rt.frame(1.0 / 60.0);
            }
            assert!(rt.presented("topic-notif/list").is_none());
            let feed_bounds = rt.presented("page/scroll").unwrap().0;
            rt.click("topic/notif-btn");
            rt.frame(1.0 / 60.0);
            assert_eq!(rt.presented("page/scroll").unwrap().0, feed_bounds);
            let [x, y, w, h] = rt.presented("topic-notif/list").unwrap().0;
            assert!(x >= 0.0 && x + w <= 380.0 && y + h <= 480.0);
        }
    }

    #[test]
    fn wheel_outside_feed_scrolls_nearest_column() {
        let center = |r: [f32; 4]| (r[0] + r[2] * 0.5, r[1] + r[3] * 0.5);
        let do_wheel = |rt: &mut rune::Runtime<State>, x: f32, y: f32, dy: f32| {
            rt.pointer_move(x, y);
            rt.wheel(x, y, dy);
            for _ in 0..8 {
                rt.frame(1.0 / 60.0);
            }
        };

        // 1. Single-feed desktop layout: scrolling in the left gutter, right gutter, over
        //    Recently used, or over the column header all scroll the main feed.
        let s = State::sample();
        let mut rt = rune::Runtime::new(s, view, (1440.0, 860.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);

        let (col_rect, _) = rt.presented("column").expect("primary column presented");
        assert!(col_rect[0] > 140.0, "expected left gutter to left of column");
        assert!(
            col_rect[0] + col_rect[2] < 1300.0,
            "expected space to right of column"
        );

        let y0 = rt.state.feed_scroll_y();
        assert!(y0 <= 1.0);

        // Left gutter (between 68pt rail and column)
        do_wheel(&mut rt, col_rect[0] - 40.0, 420.0, -120.0);
        let y_after_left = rt.state.feed_scroll_y();
        assert!(
            y_after_left > y0 + 20.0,
            "left gutter wheel should scroll single feed (before={y0}, after={y_after_left})"
        );

        // Far right gutter (right of Recently used)
        do_wheel(&mut rt, 1425.0, 420.0, -120.0);
        let y_after_right = rt.state.feed_scroll_y();
        assert!(
            y_after_right > y_after_left + 20.0,
            "right gutter wheel should scroll single feed (before={y_after_left}, after={y_after_right})"
        );

        // Over the Recently used card
        let (recent_rect, _) = rt.presented("recent").expect("Recently used presented");
        let (rx, ry) = center(recent_rect);
        do_wheel(&mut rt, rx, ry, -120.0);
        let y_after_recent = rt.state.feed_scroll_y();
        assert!(
            y_after_recent > y_after_right + 20.0,
            "wheel over Recently used should scroll single feed (before={y_after_right}, after={y_after_recent})"
        );

        // Over the feed header
        let (header_rect, _) = rt.presented("header").expect("header presented");
        let (hx, hy) = center(header_rect);
        do_wheel(&mut rt, hx, hy, -120.0);
        let y_after_header = rt.state.feed_scroll_y();
        assert!(
            y_after_header > y_after_recent + 20.0,
            "wheel over header should scroll single feed (before={y_after_recent}, after={y_after_header})"
        );

        // 2. Two-feed deck layout: left gutter scrolls Feed 1, right gutter scrolls Feed 2,
        //    and each half of the gap scrolls its adjacent feed without cross-bleeding.
        let mut s2 = State::sample();
        s2.extra_columns.push(DeckColumn {
            id: 99,
            kind: FeedColumn::Latest,
        });
        let extra_id = s2.extra_columns[0].id;
        let extra_content_key = format!("deck/extra/{extra_id}/content");
        let extra_header_key = format!("deck/extra/{extra_id}/header");
        let mut rt2 = rune::Runtime::new(s2, view, (1600.0, 860.0), rune::Env::new(false, 2.0));
        rt2.frame(1.0 / 60.0);

        let (pad_left, _) = rt2.presented("deck/pad-left").expect("pad-left presented");
        let (pad_right, _) = rt2.presented("deck/pad-right").expect("pad-right presented");
        let (gap_left, _) = rt2.presented("deck/gap/0/left").expect("gap-left presented");
        let (gap_right, _) = rt2.presented("deck/gap/0/right").expect("gap-right presented");
        let extra_y = |rt: &rune::Runtime<State>| {
            rt.presented(&extra_content_key)
                .expect("extra content presented")
                .0[1]
        };

        let f1_0 = rt2.state.feed_scroll_y();
        let f2_0 = extra_y(&rt2);

        // Scroll in left gutter -> only Feed 1 moves.
        do_wheel(&mut rt2, center(pad_left).0, 420.0, -140.0);
        let f1_1 = rt2.state.feed_scroll_y();
        let f2_1 = extra_y(&rt2);
        assert!(
            f1_1 > f1_0 + 20.0,
            "left gutter in deck should scroll Feed 1 (before={f1_0}, after={f1_1})"
        );
        assert!(
            (f2_1 - f2_0).abs() < 1.0,
            "left gutter in deck must not scroll Feed 2 (before={f2_0}, after={f2_1})"
        );

        // Scroll UP past the top of Feed 2 (from right gutter) -> must NOT scroll Feed 1!
        do_wheel(&mut rt2, center(pad_right).0, 420.0, 140.0);
        let f1_after_f2_top = rt2.state.feed_scroll_y();
        assert!(
            (f1_after_f2_top - f1_1).abs() < 1.0,
            "scrolling past top of Feed 2 must not bleed into Feed 1 (before={f1_1}, after={f1_after_f2_top})"
        );

        // Scroll DOWN in right gutter -> only Feed 2 moves.
        do_wheel(&mut rt2, center(pad_right).0, 420.0, -140.0);
        let f1_2 = rt2.state.feed_scroll_y();
        let f2_2 = extra_y(&rt2);
        assert!(
            f2_2 < f2_1 - 20.0,
            "right gutter in deck should scroll Feed 2 (before={f2_1}, after={f2_2})"
        );
        assert!(
            (f1_2 - f1_1).abs() < 1.0,
            "right gutter in deck must not scroll Feed 1 (before={f1_1}, after={f1_2})"
        );

        // Scroll in left half of center gap -> only Feed 1 moves.
        do_wheel(&mut rt2, center(gap_left).0, 420.0, -120.0);
        let f1_3 = rt2.state.feed_scroll_y();
        let f2_3 = extra_y(&rt2);
        assert!(
            f1_3 > f1_2 + 20.0,
            "left half of gap should scroll Feed 1 (before={f1_2}, after={f1_3})"
        );
        assert!(
            (f2_3 - f2_2).abs() < 1.0,
            "left half of gap must not scroll Feed 2 (before={f2_2}, after={f2_3})"
        );

        // Scroll in right half of center gap -> only Feed 2 moves.
        do_wheel(&mut rt2, center(gap_right).0, 460.0, -120.0);
        let f1_4 = rt2.state.feed_scroll_y();
        let f2_4 = extra_y(&rt2);
        assert!(
            f2_4 < f2_3 - 20.0,
            "right half of gap should scroll Feed 2 (before={f2_3}, after={f2_4})"
        );
        assert!(
            (f1_4 - f1_3).abs() < 1.0,
            "right half of gap must not scroll Feed 1 (before={f1_3}, after={f1_4})"
        );

        // Scroll over Feed 2's header -> only Feed 2 moves.
        let (h2, _) = rt2
            .presented(&extra_header_key)
            .expect("Feed 2 header presented");
        let (h2x, h2y) = center(h2);
        do_wheel(&mut rt2, h2x, h2y, -120.0);
        let f1_5 = rt2.state.feed_scroll_y();
        let f2_5 = extra_y(&rt2);
        assert!(
            f2_5 < f2_4 - 20.0,
            "wheel over Feed 2 header should scroll Feed 2 (before={f2_4}, after={f2_5})"
        );
        assert!(
            (f1_5 - f1_4).abs() < 1.0,
            "wheel over Feed 2 header must not scroll Feed 1 (before={f1_4}, after={f1_5})"
        );
    }
}
