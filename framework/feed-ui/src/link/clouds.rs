//! Session-only views. Keep display data separate from live subscriptions, outboxes,
//! drafts and credentials. A return always starts an authoritative read.
use super::{Link, Net, Route, State, now_ms};
use crate::{ActivityFilter, DeckColumn, LinkPreviewState, ProfileTab};
use feed_client::snapshot::LIFETIME_MS;
use feed_model::{FeedState, ThreadData};
use std::collections::{BTreeMap, VecDeque};
use std::mem::take;

const MAX_INACTIVE: usize = 4;
const MAX_PRELOAD: usize = 2;
const PHOTO_PIXELS: u64 = 4 * 1024 * 1024;

#[derive(Default)]
pub(super) struct Clouds {
    entries: VecDeque<Entry>,
    pub(super) confirmed: Option<i64>,
    pub(super) warming: bool,
}

struct Entry {
    origin: String,
    saved: i64,
    feed: FeedState,
    view: View,
}

#[derive(Default)]
struct View {
    route: Route,
    back: Vec<Route>,
    topic: Option<String>,
    space: Option<String>,
    profile_tab: ProfileTab,
    profile_filter: Option<String>,
    activity_filter: ActivityFilter,
    recent: Vec<String>,
    columns: Vec<DeckColumn>,
    thread: Option<ThreadData>,
    scroll: f32,
    photos: BTreeMap<String, rune::Image>,
    previews: BTreeMap<String, LinkPreviewState>,
}

fn ready(net: &Net, id: &str) -> Option<String> {
    let session = net.session.as_ref()?;
    if !session.signed_in || !session.workspaces.iter().any(|w| w.ready && w.id == id) {
        return None;
    }
    Some(session.person.as_ref()?.id.clone())
}

fn fresh(entry: &Entry, now: i64) -> bool {
    (0..LIFETIME_MS).contains(&now.saturating_sub(entry.saved))
}

impl Clouds {
    pub(super) fn forget(&mut self, id: &str) {
        self.entries.retain(|e| e.feed.studio_id != id);
    }

    fn put(&mut self, entry: Entry) {
        self.forget(&entry.feed.studio_id);
        self.entries.push_front(entry);
        self.entries.truncate(MAX_INACTIVE);
    }
}

/// Move the old view out before resetting the live reader. Take the destination
/// first so that parking the old view can't evict the one we're opening.
pub(super) fn switch(s: &mut State, target: &str, now: i64, tx: &mut rune::Tx) -> bool {
    let scroll = s.feed_scroll_y();
    let Some(net) = &mut s.net else { return false };
    let Some(reader) = ready(net, target) else {
        return false;
    };
    if net.client.id() == Some(target) {
        return false;
    }
    let clouds = &mut net.clouds;
    clouds
        .entries
        .retain(|e| fresh(e, now) && e.origin == net.server.origin && e.feed.me.id == reader);
    let next = clouds
        .entries
        .iter()
        .position(|e| e.feed.studio_id == target)
        .and_then(|i| clouds.entries.remove(i));
    if let (Some(feed), Some(saved)) = (s.feed.take(), clouds.confirmed.take())
        && feed.me.id == reader
        && Some(feed.studio_id.as_str()) == net.client.id()
        && (0..LIFETIME_MS).contains(&now.saturating_sub(saved))
    {
        let mut photos = take(&mut s.photos);
        let mut remaining = PHOTO_PIXELS;
        photos.retain(|url, image| {
            if url.starts_with("pending:") || !image.is_ready() {
                return false;
            }
            let Some([w, h]) = image.size() else {
                return false;
            };
            let pixels = u64::from(w) * u64::from(h);
            if pixels > remaining {
                return false;
            }
            remaining -= pixels;
            true
        });
        let mut previews = take(&mut s.link_previews);
        previews.retain(|_, preview| matches!(preview, LinkPreviewState::Ready(_)));
        clouds.put(Entry {
            origin: net.server.origin.clone(),
            saved,
            feed,
            view: View {
                route: take(&mut s.route),
                back: take(&mut s.back),
                topic: s.active_topic.take(),
                space: s.selected_space.take(),
                profile_tab: s.profile_tab,
                profile_filter: s.profile_filter.take(),
                activity_filter: s.activity_filter,
                recent: take(&mut s.recent),
                columns: take(&mut s.extra_columns),
                thread: s.loaded_thread.take(),
                scroll,
                photos,
                previews,
            },
        });
    }
    // Save/close any open composer modal BEFORE switching `net.client.id()` to the next Cloud
    // so Cloud A's draft is never flushed into Cloud B's DraftStore.
    s.close_modal();
    let Some(net) = &mut s.net else {
        return false;
    };
    net.reset_workspace(Some(target.to_owned()));
    net.clouds.warming = false;
    net.clouds.confirmed = next.as_ref().map(|entry| entry.saved);
    let view = if let Some(entry) = next {
        s.feed = Some(entry.feed);
        entry.view
    } else {
        View::default()
    };
    reset_view(s);
    s.route = view.route;
    s.back = view.back;
    s.active_topic = view.topic;
    s.selected_space = view.space;
    s.profile_tab = view.profile_tab;
    s.profile_filter = view.profile_filter;
    s.activity_filter = view.activity_filter;
    s.recent = view.recent;
    s.extra_columns = view.columns;
    if matches!(s.route, Route::Thread(_)) {
        s.loaded_thread = view.thread;
    }
    s.photos = view.photos;
    s.photos_asked.extend(s.photos.keys().cloned());
    s.link_previews = view.previews;
    s.set_feed_scroll_y(view.scroll);
    tx.instant();
    tx.scroll_to_y("panel/scroll", view.scroll);
    tx.scroll_to_y("page/scroll", view.scroll);
    let topic = s.active_topic.as_deref().filter(|_| !s.uses_deck());
    let scope = s.layout.page.scope(s.selected_space.as_deref(), topic);
    if let (Some(net), Some(feed)) = (&mut s.net, &s.feed) {
        net.client.resume_view(scope, feed);
    }
    s.link = Link::Connecting;
    true
}

pub(super) fn reset_view(s: &mut State) {
    s.close_modal();
    s.close_popovers();
    s.profile_filter = None;
    s.sidebar_open = false;
    s.sidebar_drag = None;
    s.page_drag = None;
    s.pending_new_posts.clear();
    s.loading_more = false;
    s.thread_loading = false;
    s.active_topic = None;
    s.selected_space = None;
    s.drafts.clear();
    s.quick_message = Default::default();
    s.reply = None;
    s.loaded_thread = None;
    s.workspace_tags.clear();
    s.workspace_tags_loading = false;
    s.recent.clear();
    s.route = Route::Feed;
    s.back.clear();
    s.extra_columns.clear();
    s.liked.clear();
    s.votes.clear();
    s.widget_multi.clear();
    s.widget_checks.clear();
    s.widget_expanded.clear();
    s.widget_inputs.clear();
    s.read_notifications.clear();
    s.space_notif_overrides.clear();
    s.expanded.clear();
    s.search = Default::default();
    s.search_hits.clear();
    s.search_loading = false;
    s.spaces_filter = Default::default();
    s.contacts_filter = Default::default();
    s.likes_page = None;
    s.likes_error = None;
    s.likes_loading = false;
    s.space_access = None;
    s.actor_access = None;
    s.space_access_loading = false;
    s.actor_access_loading = false;
    s.space_access_error = None;
    s.actor_access_error = None;
    s.access_busy = false;
    s.notice = None;
    s.feed_scroll_y = Default::default();
    super::clear_media(s);
}

/// Warm at most two other ready Clouds, sequentially, after the foreground
/// reader has settled. Never open streams or run setup for an inactive Cloud.
pub(super) fn warm(s: &mut State) {
    if s.layout.page != crate::HomePage::Latest {
        return;
    }
    let Some(net) = &mut s.net else { return };
    let now = now_ms();
    net.clouds.entries.retain(|entry| fresh(entry, now));
    if net.clouds.warming {
        return;
    }
    let ids = candidates(net);
    net.clouds.warming = true;
    schedule(net, ids);
}

fn candidates(net: &Net) -> VecDeque<String> {
    let Some(session) = &net.session else {
        return VecDeque::new();
    };
    session
        .workspaces
        .iter()
        .filter(|w| {
            w.ready
                && Some(w.id.as_str()) != net.client.id()
                && !net.clouds.entries.iter().any(|e| e.feed.studio_id == w.id)
        })
        .take(MAX_PRELOAD.min(MAX_INACTIVE - net.clouds.entries.len()))
        .map(|w| w.id.clone())
        .collect()
}

fn schedule(net: &Net, mut ids: VecDeque<String>) {
    let Some(id) = ids.pop_front() else { return };
    let generation = net.generation;
    let handle = net.handle.clone();
    let _ = rune::task::spawn_after(
        "feed-preload",
        std::time::Duration::from_secs(3),
        move || {
            handle.update_if(move |s, _| {
                let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                    return false;
                };
                if s.link != Link::Live
                    || net.pending_actions != 0
                    || s.loading_more
                    || s.thread_loading
                    || s.composer.is_some()
                    || s.reply.is_some()
                    || net.client.updates.is_reading()
                    || s.feed.as_ref().is_none_or(|f| f.previews_pending)
                {
                    net.clouds.warming = false;
                    return false;
                }
                let Some(reader) = ready(net, &id) else {
                    return false;
                };
                let handle = net.handle.clone();
                let request = feed_client::feed_first(feed_client::feed_request(&id, None), true);
                feed_client::send(&net.server, request, move |reply| {
                    handle.update_if(move |s, _| {
                        let Some(net) = s.net.as_mut().filter(|n| n.generation == generation)
                        else {
                            return false;
                        };
                        if ready(net, &id).as_ref() != Some(&reader) {
                            return false;
                        }
                        if reply
                            .as_ref()
                            .is_ok_and(|r| matches!(r.status, 401 | 403 | 404))
                            && let Some(session) = &net.session
                            && let Some(cache) =
                                feed_client::snapshot::Cache::new(&net.server, session, &id)
                        {
                            cache.remove();
                        }
                        if let Ok(reply) = reply
                            && let Ok((Some(mut feed), _)) = feed_client::parse_feed(&reply)
                            && feed.studio_id == id
                            && feed.me.id == reader
                        {
                            feed.infer_space_activity(None);
                            net.clouds.put(Entry {
                                origin: net.server.origin.clone(),
                                saved: now_ms(),
                                feed,
                                view: View::default(),
                            });
                        }
                        schedule(net, ids);
                        false
                    });
                });
                false
            });
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn active() -> State {
        let app = rune::App::new(crate::spec("Feed"));
        let mut net = Net::new(app.handle(), "https://feed.example.test".into());
        net.session = Some(
            serde_json::from_value(json!({
                "signedIn":true, "person":{"id":"usr_alex","name":"Alex Rivera"},
                "workspaces":[{"id":"wsp_local","name":"Launch","ready":true},
                    {"id":"wsp_second","name":"Design","ready":true},
                    {"id":"wsp_off","name":"Waiting","ready":false}]
            }))
            .unwrap(),
        );
        net.reset_workspace(Some("wsp_local".into()));
        net.clouds.confirmed = Some(100);
        let mut s = State::sample();
        s.net = Some(net);
        s
    }

    #[test]
    fn switching_back_restores_only_that_readers_view_before_network() {
        let mut s = active();
        let mut tx = rune::Tx::default();
        let old = s
            .net
            .as_mut()
            .unwrap()
            .client
            .read(feed_client::Scope::Latest, None, 100)
            .unwrap()
            .0;
        let count = s.feed.as_ref().unwrap().posts.len();
        s.route = Route::Profile("home".into());
        s.select_profile_tab(ProfileTab::Resources, Some("task"));
        s.profile_filter_open = true;
        s.back = vec![Route::Feed];
        s.recent = vec!["home".into()];
        s.active_topic = Some("Design".into());
        s.set_feed_scroll_y(275.);
        s.liked.insert("p".into(), true);
        s.search = rune::TextEdit::new("first cloud");
        s.link_previews
            .insert("waiting".into(), LinkPreviewState::Loading);
        assert!(!switch(&mut s, "wsp_off", 101, &mut tx));
        assert!(switch(&mut s, "wsp_second", 102, &mut tx));
        assert!(s.feed.is_none() && s.liked.is_empty() && s.link_previews.is_empty());
        assert!(s.search.text.is_empty() && s.back.is_empty());
        assert!(s.profile_filter.is_none() && !s.profile_filter_open);
        assert_eq!(s.feed_scroll_y(), 0.);
        assert_eq!(s.route, Route::Feed);
        let mut other = State::sample().feed.unwrap();
        other.studio_id = "wsp_second".into();
        other.posts.clear();
        s.feed = Some(other);
        s.net.as_mut().unwrap().clouds.confirmed = Some(103);
        s.route = Route::Activity;
        s.set_feed_scroll_y(99.);
        assert!(switch(&mut s, "wsp_local", 104, &mut tx));
        assert!(!s.net.as_ref().unwrap().client.is_current(old));
        assert_eq!(s.feed.as_ref().unwrap().posts.len(), count);
        assert_eq!(s.feed_scroll_y(), 275.);
        assert_eq!(s.route, Route::Profile("home".into()));
        assert_eq!(s.profile_tab, ProfileTab::Resources);
        assert_eq!(s.profile_filter.as_deref(), Some("task"));
        assert!(!s.profile_filter_open);
        assert_eq!(s.active_topic.as_deref(), Some("Design"));
        assert_eq!(s.recent, ["home"]);
        assert_eq!(s.back, [Route::Feed]);
        assert!(!s.link_previews.is_empty() && !s.link_previews.contains_key("waiting"));
        assert!(switch(&mut s, "wsp_second", 105, &mut tx));
        assert_eq!(s.route, Route::Activity);
        assert!(s.feed.as_ref().unwrap().posts.is_empty());
        assert_eq!(s.feed_scroll_y(), 99.);
    }

    #[test]
    fn expired_or_differently_scoped_views_are_never_drawn() {
        for case in ["expired", "account", "origin"] {
            let mut s = active();
            let mut tx = rune::Tx::default();
            assert!(switch(&mut s, "wsp_second", 101, &mut tx));
            let net = s.net.as_mut().unwrap();
            let now = match case {
                "expired" => 100 + LIFETIME_MS,
                "account" => {
                    net.session.as_mut().unwrap().person.as_mut().unwrap().id = "usr_sam".into();
                    102
                }
                _ => {
                    net.server.origin = "https://other.example.test".into();
                    102
                }
            };
            assert!(switch(&mut s, "wsp_local", now, &mut tx));
            assert!(s.feed.is_none() && s.link_previews.is_empty());
        }
    }

    #[test]
    fn preloads_are_bounded_and_leave_visited_clouds_alone() {
        let mut s = active();
        let net = s.net.as_mut().unwrap();
        assert_eq!(candidates(net), ["wsp_second"]);
        let session = net.session.as_mut().unwrap();
        for i in 0..6 {
            session.workspaces.push(feed_client::Workspace {
                id: format!("extra_{i}"),
                name: "Example".into(),
                ready: true,
                owner: false,
            });
        }
        assert_eq!(candidates(net), ["wsp_second", "extra_0"]);
        for i in 0..MAX_INACTIVE {
            let mut feed = s.feed.clone().unwrap();
            feed.studio_id = format!("extra_{i}");
            net.clouds.put(Entry {
                origin: net.server.origin.clone(),
                saved: 100,
                feed,
                view: View::default(),
            });
            if i == 0 {
                assert_eq!(candidates(net), ["wsp_second", "extra_1"]);
            }
        }
        assert!(candidates(net).is_empty());
        assert!(switch(&mut s, "extra_0", 102, &mut rune::Tx::default()));
        assert_eq!(s.feed.unwrap().studio_id, "extra_0");
    }

    #[test]
    fn a_cached_switch_restores_the_actual_viewport_on_phone_and_desktop() {
        for size in [(390., 780.), (1440., 850.)] {
            let mut s = active();
            let mut other = s.feed.clone().unwrap();
            other.studio_id = "wsp_second".into();
            let mut net = s.net.take().unwrap();
            net.clouds.put(Entry {
                origin: net.server.origin.clone(),
                saved: 100,
                feed: other,
                view: View {
                    scroll: 155.,
                    ..Default::default()
                },
            });
            let mut rt = rune::Runtime::new(s, crate::view, size, rune::Env::new(false, 2.));
            rt.frame(1. / 60.);
            rt.update(move |s, tx| {
                s.net = Some(net);
                assert!(switch(s, "wsp_second", 101, tx));
                s.net = None;
                s.link = Link::Sample;
            });
            for _ in 0..3 {
                rt.frame(1. / 60.);
            }
            assert!(
                (rt.state.feed_scroll_y() - 155.).abs() < 2.,
                "{size:?} {}",
                rt.state.feed_scroll_y()
            );
            rt.pointer_move(size.0 / 2., 370.);
            rt.wheel(size.0 / 2., 370., -50.);
            for _ in 0..8 {
                rt.frame(1. / 60.);
            }
            assert!(
                rt.state.feed_scroll_y() > 160.,
                "{size:?} {}",
                rt.state.feed_scroll_y()
            );
        }
    }
}
