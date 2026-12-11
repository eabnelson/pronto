//! The app's link to a real workspace: signing in, switching workspaces, reading the feed and
//! threads, composing/editing/deleting/moving Posts, answering widgets, managing Spaces and
//! Topics, and searching. Every request runs off the UI thread through `feed_client`; its answer
//! comes back through the app's handle and lands here, on the UI thread.
//!
//! The sample workspace has no link: mutations update the local in-memory state directly so the
//! full experience works offline too.

use feed_client::snapshot::{Cache, Page};
use feed_client::{Problem, Reply, Server, Session, live};
use feed_model::WidgetDefinition;
use rune::{AppHandle, Tx};
use serde_json::Value;

use crate::modals::Modal;
use crate::{Route, State};

/// Where the link stands. One state for the whole flow, so each screen shows exactly one thing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Link {
    /// The made-up workspace, with nothing to reach.
    Sample,
    /// Reading who is signed in and the feed for the first time.
    Connecting,
    /// Nobody is signed in here, or the sign-in ended. `problem` says why, when there is a why.
    SignedOut { problem: Option<String> },
    /// The browser is open on Zo's approval page (Mac).
    SigningIn,
    /// Cross-device sign-in: user opens the URL on another machine/phone and pastes the approval code.
    RemoteSignIn {
        url: String,
        copied: bool,
        busy: bool,
        error: Option<String>,
    },
    /// Signed in, but no approved workspace has Zo Feed set up.
    NotSetUp,
    /// Reading the workspace; the feed refreshes on its own.
    Live,
    /// The last read failed. What was read before stays on screen.
    Offline(String),
}

const FALLBACK_MS: i64 = 15_000;
const RECONCILE_MS: i64 = 60_000;
const AGENT_MS: i64 = 3_000;
const BURST_MS: i64 = 120;

#[derive(Default)]
struct Updates {
    stream: Option<live::Stream>,
    connected: bool,
    reading: bool,
    dirty: bool,
    burst: Option<i64>,
    next: Option<i64>,
    thread: Option<String>,
    thread_dirty: bool,
}

impl Updates {
    // Keep the periodic timer alive through bursts. On native platforms
    // each scheduled wake holds a sleeping worker until its deadline.
    fn timer(&mut self, delay: i64) -> &mut Option<i64> {
        if delay == BURST_MS {
            &mut self.burst
        } else {
            &mut self.next
        }
    }

    fn schedule(&mut self, now: i64, delay: i64) -> Option<i64> {
        if self.reading {
            self.dirty |= delay == BURST_MS;
            return None;
        }
        let due = now + delay;
        let slot = self.timer(delay);
        if slot.is_some_and(|next| next <= due) {
            return None;
        }
        *slot = Some(due);
        Some(due)
    }
}

/// Talking to the Zo Feed web app.
pub struct Net {
    pub(crate) submissions: Vec<Submission>,
    pub handle: AppHandle<State>,
    pub server: Server,
    pub session: Option<Session>,
    pub workspace: Option<String>,
    digest: Option<String>,
    page: Page,
    fresh_at: i64,
    thread_digest: Option<String>,
    updates: Updates,
    /// Invalidates callbacks from an earlier workspace or sign-in.
    pub(crate) generation: u64,
    /// Bumped by each feed read, so an older answer never replaces a newer one.
    seq: u64,
    /// Bumped by each thread read.
    thread_seq: u64,
    /// Bumped by each server search.
    search_seq: u64,
    /// Optimistic actions in flight; local overrides stay until a read after them completes.
    pending_actions: usize,
    #[cfg(not(target_arch = "wasm32"))]
    remote_sign_in: Option<feed_client::sign_in::RemoteSignIn>,
}

impl Net {
    pub fn new(handle: AppHandle<State>, origin: String) -> Net {
        Net {
            submissions: Vec::new(),
            handle,
            server: Server {
                origin,
                token: None,
            },
            session: None,
            workspace: None,
            digest: None,
            page: Page::default(),
            fresh_at: 0,
            thread_digest: None,
            updates: Updates::default(),
            generation: 0,
            seq: 0,
            thread_seq: 0,
            search_seq: 0,
            pending_actions: 0,
            #[cfg(not(target_arch = "wasm32"))]
            remote_sign_in: None,
        }
    }

    fn reset_workspace(&mut self, id: Option<String>) {
        self.workspace = id;
        self.submissions.clear();
        self.generation += 1;
        self.seq += 1;
        self.thread_seq += 1;
        self.digest = None;
        self.page = Page::default();
        self.fresh_at = 0;
        self.thread_digest = None;
        self.updates = Updates::default();
    }

    fn cache(&self) -> Option<Cache> {
        Cache::new(
            &self.server,
            self.session.as_ref()?,
            self.workspace.as_deref()?,
        )
    }
}

/// Where the Mac keeps its token: one Keychain item per Zo Feed address.
#[cfg(not(target_arch = "wasm32"))]
fn keychain_service(origin: &str) -> String {
    format!("Zo Feed ({origin})")
}

/// Starts the link: the saved token, then who is signed in, then the feed.
pub fn start(s: &mut State) {
    crate::mac_channels::maybe_auto_start_relays_from_env(s);
    crate::app_update::check_for_updates(s);
    let Some(net) = &s.net else { return };
    s.link = Link::Connecting;
    #[cfg(not(target_arch = "wasm32"))]
    {
        let handle = net.handle.clone();
        let service = keychain_service(&net.server.origin);
        std::thread::spawn(move || {
            let token = rune::credentials::Credentials::system()
                .read(&service)
                .ok()
                .flatten()
                .and_then(|c| String::from_utf8(c.secret().to_vec()).ok());
            handle.update(move |s, _| {
                let Some(net) = &mut s.net else { return };
                match token {
                    Some(token) => {
                        net.server.token = Some(token);
                        read_session(s);
                    }
                    None => s.link = Link::SignedOut { problem: None },
                }
            });
        });
    }
    #[cfg(target_arch = "wasm32")]
    {
        let _ = net;
        read_session(s);
    }
}

/// Switches to another ready workspace in the current session.
pub fn switch_workspace(s: &mut State, workspace_id: String) {
    let Some(net) = &mut s.net else { return };
    if net.workspace.as_deref() == Some(workspace_id.as_str()) {
        return;
    }
    net.reset_workspace(Some(workspace_id));
    s.feed = None;
    s.loading_more = false;
    s.thread_loading = false;
    s.active_topic = None;
    s.loaded_thread = None;
    s.workspace_tags.clear();
    s.recent.clear();
    s.route = Route::Feed;
    s.back.clear();
    s.extra_columns.clear();
    s.add_column_menu = None;
    s.settings_open = false;
    s.workspace_menu_open = false;
    s.link = Link::Connecting;
    listen(net, false);
    clear_media(s);
    read_feed(s);
    load_tags(s);
}

fn read_session(s: &mut State) {
    let Some(net) = &s.net else { return };
    let handle = net.handle.clone();
    feed_client::send(&net.server, feed_client::session_request(), move |reply| {
        handle.update(move |s, tx| on_session(s, reply, tx));
    });
}

/// Tells the browser's startup splash (`index.html`) that the first real screen
/// (feed, sign-in, setup, or offline) is ready to paint so it can zoom and fade out once.
#[cfg(target_arch = "wasm32")]
pub fn notify_web_ready() {
    let global = js_sys::global();
    if let Ok(val) = js_sys::Reflect::get(&global, &js_sys::JsString::from("__prontoReady"))
        && val.is_function()
    {
        let func = js_sys::Function::from(val);
        let _ = func.call0(&global);
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn notify_web_ready() {}

fn on_session(s: &mut State, reply: Result<Reply, String>, tx: &mut Tx) {
    let reply = match reply {
        Ok(reply) => reply,
        Err(why) => return offline(s, &Problem::Unreachable(why)),
    };
    keep_renewed_token(s, &reply);
    let session = match feed_client::parse_session(&reply) {
        Ok(session) => session,
        Err(problem) => return offline(s, &problem),
    };
    let Some(net) = &mut s.net else { return };
    if !session.signed_in {
        return signed_out(s, None);
    }
    let ready = |id: &str| session.workspaces.iter().any(|w| w.id == id && w.ready);
    let chosen = net.workspace.clone().filter(|id| ready(id)).or_else(|| {
        session
            .workspaces
            .iter()
            .find(|w| w.ready)
            .map(|w| w.id.clone())
    });
    net.session = Some(session);
    net.reset_workspace(chosen.clone());
    if chosen.is_none() {
        s.link = Link::NotSetUp;
        notify_web_ready();
        return;
    }
    tx.instant();
    listen(net, false);
    if let Some(cache) = net.cache() {
        let generation = net.generation;
        let handle = net.handle.clone();
        cache.load(now_ms(), move |feed| {
            handle.update_if(move |s, tx| {
                if s.feed.is_some()
                    || s.link != Link::Connecting
                    || s.net
                        .as_ref()
                        .is_none_or(|net| net.generation != generation)
                    || s.active_topic.is_some()
                {
                    return false;
                }
                s.feed = Some(feed);
                tx.instant();
                notify_web_ready();
                true
            });
        });
    }
    read_feed(s);
    load_tags(s);
}

/// Drops the cached digest so the next read forces a full fetch (e.g. when changing Topic).
pub fn reset_digest(s: &mut State) {
    if let Some(net) = &mut s.net {
        net.digest = None;
    }
}

/// Reads the feed now: the first read, a refresh, or a read after a mutation.
pub fn read_feed(s: &mut State) {
    let topic = if s.extra_columns.is_empty() {
        s.active_topic.clone()
    } else {
        None
    };
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    net.seq += 1;
    net.updates.reading = true;
    net.updates.dirty = false;
    net.updates.burst = None;
    let seq = net.seq;
    let handle = net.handle.clone();
    // Zo can change a referenced resource without changing any feed rows.
    let refresh_resources = now_ms() - net.fresh_at >= RECONCILE_MS
        && s.feed.as_ref().is_some_and(|feed| {
            feed.posts
                .iter()
                .chain(&feed.post_parents)
                .any(|p| p.references.iter().any(|r| r.kind == "resource"))
                || feed.actors.iter().any(|a| !a.resources.is_empty())
        });
    if refresh_resources {
        net.digest = None;
        net.page = Page::default();
    }
    let request = feed_client::page_request(
        &workspace,
        topic.as_deref(),
        None,
        net.digest.as_deref(),
        Some(net.page.versions()),
    );
    feed_client::send(&net.server, request, move |reply| {
        handle.update_if(move |s, tx| {
            let Some(net) = s.net.as_mut().filter(|n| n.seq == seq) else {
                return false;
            };
            net.updates.reading = false;
            on_feed(s, reply, topic.is_none(), tx);
            true
        });
    });
}

fn on_feed(s: &mut State, reply: Result<Reply, String>, latest: bool, tx: &mut Tx) {
    let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
        keep_renewed_token(s, &reply);
        let net = s.net.as_mut().ok_or(Problem::SignedOut)?;
        if matches!(reply.status, 403 | 404) {
            Cache::clear();
            s.feed = None;
            s.loaded_thread = None;
            net.page = Page::default();
            net.digest = None;
        }
        let full = net.page.versions().is_empty();
        let result = net.page.apply(&reply);
        if result.is_err() && !full && reply.status == 200 {
            net.page = Page::default();
            net.digest = None;
            net.updates.dirty = true;
        }
        if full && result.is_ok() {
            net.fresh_at = now_ms();
        }
        result
    });
    match result {
        Ok((state, digest)) => {
            let first = s.feed.is_none() || s.link != Link::Live;
            if let Some(net) = &mut s.net {
                net.digest = digest;
                // Keep an inline reply in place until its thread, which may
                // arrive after the main feed, has caught up.
                net.submissions.retain(|item| {
                    if item.parent.is_some()
                        && matches!(s.route, Route::Thread(_))
                        && net.updates.thread.is_some()
                    {
                        return true;
                    }
                    !item.accepted
                        && !state.as_ref().is_some_and(|feed| {
                            feed.posts
                                .iter()
                                .any(|p| p.client_id.as_deref() == Some(&item.id))
                        })
                });
                if net.pending_actions == 0 {
                    s.liked.clear();
                    s.votes.clear();
                    s.widget_multi.clear();
                    s.widget_checks.clear();
                }
            }
            if let Some(state) = state {
                if latest
                    && let Some(net) = &s.net
                    && let Some(cache) = net.cache()
                {
                    cache.save(&net.page, now_ms());
                }
                s.seed_form_inputs_from_posts(&state.posts);
                s.feed = Some(state);
                crate::photos::want(s);
                s.sync_share_context();
                s.drain_share_outbox();
                s.flush_pending_share();
                crate::mac_channels::maybe_auto_start_saved_relays(s);
            }
            s.now_ms = now_ms();
            s.link = Link::Live;
            if first {
                tx.instant();
                notify_web_ready();
            }
        }
        Err(problem) => offline(s, &problem),
    }
    let Some(net) = &s.net else { return };
    let delay = if net.updates.dirty {
        BURST_MS
    } else if s.link == Link::Live && waiting_for_agent(s) {
        AGENT_MS
    } else if net.updates.connected && s.link == Link::Live {
        RECONCILE_MS
    } else {
        FALLBACK_MS
    };
    schedule_refresh(s, delay);
}

/// Appends the next page of older Posts using `next_cursor`.
pub fn load_more_posts(s: &mut State) {
    if s.loading_more {
        return;
    }
    let Some(cursor) = s.feed.as_ref().and_then(|f| f.next_cursor.clone()) else {
        return;
    };
    let topic = s.active_topic.clone();
    let Some(net) = &s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.loading_more = true;
    let generation = net.generation;
    let handle = net.handle.clone();
    let request = feed_client::feed_request_with(&workspace, topic.as_deref(), Some(&cursor), None);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            if s.net.as_ref().is_none_or(|n| n.generation != generation) {
                return;
            }
            s.loading_more = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_feed(&reply)
            });
            match result {
                Ok((Some(page), _)) => {
                    s.seed_form_inputs_from_posts(&page.posts);
                    if let Some(feed) = &mut s.feed {
                        for p in page.posts {
                            if !feed.posts.iter().any(|existing| existing.id == p.id) {
                                feed.posts.push(p);
                            }
                        }
                        for p in page.post_parents {
                            if !feed.post_parents.iter().any(|existing| existing.id == p.id) {
                                feed.post_parents.push(p);
                            }
                        }
                        feed.next_cursor = page.next_cursor;
                    }
                    crate::photos::want(s);
                }
                Ok((None, _)) => {}
                Err(problem) => s.notice = Some(problem.to_string()),
            }
        });
    });
}

/// Fetches a full thread (root + up to 500 replies) from the server.
pub fn read_thread(s: &mut State, post_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    if net.updates.thread.as_deref() == Some(post_id) {
        net.updates.thread_dirty = true;
        return;
    }
    net.updates.thread = Some(post_id.to_owned());
    net.updates.thread_dirty = false;
    net.thread_seq += 1;
    let seq = net.thread_seq;
    let handle = net.handle.clone();
    let visible = s
        .loaded_thread
        .as_ref()
        .is_some_and(|thread| thread.post.id == post_id);
    let digest = if visible {
        net.thread_digest.as_deref()
    } else {
        None
    };
    let request = feed_client::thread_request(&workspace, post_id, digest);
    s.thread_loading = !visible;
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let Some(net) = s.net.as_mut().filter(|n| n.thread_seq == seq) else {
                return;
            };
            let requested = net.updates.thread.take();
            let again = std::mem::take(&mut net.updates.thread_dirty);
            s.thread_loading = false;
            let reply_status = reply.as_ref().ok().map(|reply| reply.status);
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_thread(&reply)
            });
            if let Ok((thread, digest)) = result {
                if let Some(net) = &mut s.net {
                    net.thread_digest = digest;
                }
                if let Some(thread) = thread {
                    if let Some(net) = &mut s.net {
                        net.submissions.retain(|item| {
                            let Some(parent) = &item.parent else {
                                return true;
                            };
                            if item.accepted
                                && !again
                                && (*parent == thread.root.id
                                    || thread.replies.iter().any(|p| &p.id == parent))
                            {
                                return false;
                            }
                            !thread
                                .replies
                                .iter()
                                .any(|p| p.client_id.as_deref() == Some(&item.id))
                        });
                    }
                    s.seed_form_inputs_from_posts(std::slice::from_ref(&thread.root));
                    s.seed_form_inputs_from_posts(&thread.replies);
                    s.loaded_thread = Some(thread);
                    crate::photos::want(s);
                    if waiting_for_agent(s) {
                        schedule_refresh(s, AGENT_MS);
                    }
                }
            } else if matches!(reply_status, Some(403 | 404)) {
                s.loaded_thread = None;
            }
            if again
                && let Route::Thread(id) = s.route.clone()
                && requested.as_ref() == Some(&id)
            {
                read_thread(s, &id);
            }
        });
    });
}

fn waiting_for_agent(s: &State) -> bool {
    let running = |post: &feed_model::Post| post.work_state.as_deref() == Some("running");
    s.feed
        .as_ref()
        .is_some_and(|feed| feed.posts.iter().chain(&feed.post_parents).any(running))
        || matches!((&s.route, &s.loaded_thread), (Route::Thread(id), Some(thread))
            if (&thread.post.id == id || &thread.root.id == id)
                && (running(&thread.root) || thread.replies.iter().any(running)))
}

fn listen(net: &mut Net, reconnect: bool) {
    let Some(workspace) = net.workspace.as_deref() else {
        return;
    };
    let generation = net.generation;
    let handle = net.handle.clone();
    net.updates.stream = live::subscribe(&net.server, workspace, move |event| {
        handle.update_if(move |s, _| {
            let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                return false;
            };
            match event {
                live::Event::Opened(token) => {
                    net.updates.connected = true;
                    if let Some(token) = token {
                        net.server.token = Some(token);
                        save_token(net);
                    }
                    // Catch writes during the gap without duplicating the initial feed request.
                    if reconnect {
                        schedule_refresh(s, BURST_MS);
                    }
                }
                live::Event::Changed => schedule_refresh(s, BURST_MS),
                live::Event::Closed => {
                    let was_connected = net.updates.connected;
                    net.updates.connected = false;
                    net.updates.stream = None;
                    let handle = net.handle.clone();
                    let delay = if was_connected { 1 } else { 15 };
                    let _ = rune::task::spawn_after(
                        "zo-feed-reconnect",
                        std::time::Duration::from_secs(delay),
                        move || {
                            handle.update_if(move |s, _| {
                                if let Some(net) =
                                    s.net.as_mut().filter(|n| n.generation == generation)
                                {
                                    listen(net, true);
                                }
                                false
                            });
                        },
                    );
                    schedule_refresh(s, FALLBACK_MS);
                }
            }
            false
        });
    });
}

/// Combine a burst into one read. A hint during a read needs one follow-up,
/// otherwise continuous traffic could keep superseding the response on screen.
fn schedule_refresh(s: &mut State, delay: i64) {
    let Some(net) = &mut s.net else { return };
    if net.workspace.is_none() {
        return;
    }
    let Some(due) = net.updates.schedule(now_ms(), delay) else {
        return;
    };
    let (generation, handle) = (net.generation, net.handle.clone());
    let wait = rune::task::spawn_after(
        "zo-feed-refresh",
        std::time::Duration::from_millis(delay as u64),
        move || {
            handle.update_if(move |s, _| {
                let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                    return false;
                };
                let slot = net.updates.timer(delay);
                if *slot != Some(due) {
                    return false;
                }
                *slot = None;
                if !net.updates.reading && matches!(s.link, Link::Live | Link::Offline(_)) {
                    read_feed(s);
                    if let Route::Thread(id) = s.route.clone() {
                        read_thread(s, &id);
                    }
                }
                false
            });
        },
    );
    if let Err(e) = wait {
        *net.updates.timer(delay) = None;
        eprintln!("zo-feed: couldn't schedule a refresh: {e}");
    }
}

fn offline(s: &mut State, problem: &Problem) {
    match problem {
        Problem::SignedOut => signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into())),
        other => {
            s.link = Link::Offline(other.to_string());
            notify_web_ready();
        }
    }
}

fn signed_out(s: &mut State, problem: Option<String>) {
    Cache::clear();
    if let Some(net) = &mut s.net {
        net.session = None;
        net.reset_workspace(None);
        #[cfg(not(target_arch = "wasm32"))]
        if net.server.token.take().is_some() {
            let service = keychain_service(&net.server.origin);
            std::thread::spawn(move || {
                rune::credentials::Credentials::system()
                    .delete(&service)
                    .ok()
            });
        }
    }
    s.feed = None;
    s.loaded_thread = None;
    s.extra_columns.clear();
    s.add_column_menu = None;
    clear_media(s);
    s.link = Link::SignedOut { problem };
    notify_web_ready();
}

fn clear_media(s: &mut State) {
    s.videos.clear();
    s.photos.clear();
    s.photos_asked.clear();
    s.decoding_photos.clear();
    s.link_previews.clear();
    s.link_preview_queue.clear();
    s.link_previews_in_flight = 0;
}

/// Fetches queued Open Graph link previews up to 4 concurrently (staying comfortably below the
/// server's concurrent preview limit).
pub fn pump_link_previews(s: &mut State) {
    const MAX_IN_FLIGHT: usize = 4;
    while s.link_previews_in_flight < MAX_IN_FLIGHT {
        let Some(url) = s.link_preview_queue.pop_front() else {
            break;
        };
        let Some(net) = &s.net else { break };
        let handle = net.handle.clone();
        let server = net.server.clone();
        let generation = net.generation;
        s.link_previews_in_flight += 1;
        let req = feed_client::link_preview_request(&url);
        feed_client::send(&server, req, move |reply| {
            handle.update(move |s, _| {
                if s.net.as_ref().is_none_or(|net| net.generation != generation) {
                    return;
                }
                s.link_previews_in_flight = s.link_previews_in_flight.saturating_sub(1);
                let parsed = reply.map_err(Problem::Unreachable).and_then(|reply| {
                    keep_renewed_token(s, &reply);
                    feed_client::parse_link_preview(&reply)
                });
                match parsed {
                    Ok(preview) => {
                        for url in [preview.image.as_deref(), preview.author_avatar.as_deref()]
                            .into_iter()
                            .flatten()
                        {
                            crate::photos::request(s, url);
                        }
                        s.link_previews
                            .insert(url, crate::LinkPreviewState::Ready(preview));
                    }
                    Err(_) => {
                        s.link_previews.insert(url, crate::LinkPreviewState::Failed);
                    }
                }
                pump_link_previews(s);
            });
        });
    }
}

fn keep_renewed_token(s: &mut State, reply: &Reply) {
    let (Some(net), Some(token)) = (&mut s.net, &reply.token) else {
        return;
    };
    net.server.token = Some(token.clone());
    save_token(net);
}

#[cfg(not(target_arch = "wasm32"))]
fn save_token(net: &Net) {
    let Some(token) = net.server.token.clone() else {
        return;
    };
    let service = keychain_service(&net.server.origin);
    std::thread::spawn(move || {
        if let Err(e) =
            rune::credentials::Credentials::system().write(&service, "token", token.as_bytes())
        {
            eprintln!("zo-feed: couldn't keep the sign-in in the Keychain: {e:?}");
        }
    });
}

#[cfg(target_arch = "wasm32")]
fn save_token(_: &Net) {}

/// Signs in. On the Mac: opens Zo's approval page in the browser and waits for it to come back.
/// On iOS: opens Safari in stateless approval-code mode so iOS background suspension never drops sign-in.
/// In the browser: the web app's own sign-in, which returns to this page.
pub fn sign_in(s: &mut State, tx: &mut Tx) {
    let Some(net) = &s.net else { return };
    #[cfg(target_arch = "wasm32")]
    {
        let _ = net;
        tx.open_url_same_tab("/api/auth/start?next=/").ok();
    }
    #[cfg(target_os = "ios")]
    {
        let origin = net.server.origin.clone();
        match feed_client::sign_in::RemoteSignIn::start_ios(&origin) {
            Ok(remote) => {
                let url = remote.url.clone();
                if let Some(net) = &mut s.net {
                    net.remote_sign_in = Some(remote);
                }
                s.remote_auth_code = rune::TextEdit::new("");
                if let Err(e) = tx.open_url(&url) {
                    s.link = Link::SignedOut {
                        problem: Some(format!("Couldn't open Safari: {e:?}")),
                    };
                } else {
                    s.link = Link::SigningIn;
                }
            }
            Err(why) => {
                s.link = Link::SignedOut {
                    problem: Some(format!("Couldn't start sign-in: {why}")),
                };
            }
        }
    }
    #[cfg(all(not(target_arch = "wasm32"), not(target_os = "ios")))]
    {
        let origin = net.server.origin.clone();
        let sign_in = match feed_client::sign_in::SignIn::start(&origin) {
            Ok(sign_in) => sign_in,
            Err(why) => {
                s.link = Link::SignedOut {
                    problem: Some(format!("Couldn't start the sign-in: {why}")),
                };
                return;
            }
        };
        if let Err(e) = tx.open_url(&sign_in.url) {
            s.link = Link::SignedOut {
                problem: Some(format!("Couldn't open the browser: {e:?}")),
            };
            return;
        }
        s.link = Link::SigningIn;
        let handle = net.handle.clone();
        std::thread::spawn(move || {
            let result = sign_in.finish(&origin);
            handle.update(move |s, _| {
                if s.link != Link::SigningIn {
                    return;
                }
                match result {
                    Ok(token) => {
                        if let Some(net) = &mut s.net {
                            net.server.token = Some(token);
                            save_token(net);
                        }
                        s.link = Link::Connecting;
                        read_session(s);
                    }
                    Err(problem) => {
                        s.link = Link::SignedOut {
                            problem: Some(problem),
                        }
                    }
                }
            });
        });
    }
}

/// Handles `pronto://auth/callback?code=...&state=...` returned from iOS Safari sign-in.
pub fn handle_auth_callback(s: &mut State, raw_url: &str) -> bool {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let Some(callback) = feed_client::sign_in::parse_auth_callback(raw_url) else {
            return false;
        };
        let Some(net) = &s.net else {
            return true;
        };
        let Some(remote) = net.remote_sign_in.clone() else {
            return true;
        };
        match callback {
            feed_client::sign_in::AuthCallback::Error { state, error } => {
                if !state.is_empty() && state != remote.state() {
                    return true;
                }
                if let Some(net) = &mut s.net {
                    net.remote_sign_in = None;
                }
                let message = match error.as_str() {
                    "cancelled" => "Sign-in was cancelled.".into(),
                    "no_workspace" => "That sign-in has no workspace Pronto can use.".into(),
                    "expired" => "That sign-in expired. Try again.".into(),
                    _ => "Sign-in didn't finish. Try again.".into(),
                };
                s.link = Link::SignedOut {
                    problem: Some(message),
                };
                true
            }
            feed_client::sign_in::AuthCallback::Code { state, code } => {
                if !state.is_empty() && state != remote.state() {
                    return true;
                }
                let origin = net.server.origin.clone();
                let handle = net.handle.clone();
                s.link = Link::Connecting;
                std::thread::spawn(move || {
                    let result = remote.redeem(&origin, &code);
                    handle.update(move |s, _| match result {
                        Ok(token) => {
                            if let Some(net) = &mut s.net {
                                net.remote_sign_in = None;
                                net.server.token = Some(token);
                                save_token(net);
                            }
                            s.remote_auth_code = rune::TextEdit::new("");
                            s.link = Link::Connecting;
                            read_session(s);
                        }
                        Err(why) => {
                            if let Some(net) = &mut s.net {
                                net.remote_sign_in = None;
                            }
                            s.link = Link::SignedOut { problem: Some(why) };
                        }
                    });
                });
                true
            }
        }
    }
    #[cfg(target_arch = "wasm32")]
    {
        let _ = (s, raw_url);
        false
    }
}

/// Re-opens Safari for a pending iOS sign-in if the user switched back before approving.
pub fn reopen_sign_in_browser(s: &mut State, tx: &mut Tx) {
    #[cfg(not(target_arch = "wasm32"))]
    if let Some(url) = s
        .net
        .as_ref()
        .and_then(|n| n.remote_sign_in.as_ref())
        .map(|r| r.url.clone())
    {
        tx.open_url(&url).ok();
    }
    #[cfg(target_arch = "wasm32")]
    let _ = (s, tx);
}

/// Starts cross-device sign-in: generates a PKCE-bound URL to open on another machine/phone.
pub fn start_remote_sign_in(s: &mut State) {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let origin = s
            .net
            .as_ref()
            .map(|n| n.server.origin.clone())
            .unwrap_or_else(|| "https://pronto.ooo".into());
        match feed_client::sign_in::RemoteSignIn::start(&origin) {
            Ok(remote) => {
                let url = remote.url.clone();
                if let Some(net) = &mut s.net {
                    net.remote_sign_in = Some(remote);
                }
                s.remote_auth_code = rune::TextEdit::new("");
                s.link = Link::RemoteSignIn {
                    url,
                    copied: false,
                    busy: false,
                    error: None,
                };
            }
            Err(why) => {
                s.link = Link::SignedOut {
                    problem: Some(format!("Couldn't start remote sign-in: {why}")),
                };
            }
        }
    }
    #[cfg(target_arch = "wasm32")]
    let _ = s;
}

/// Redeems the pasted approval code using the pending cross-device PKCE verifier.
pub fn submit_remote_sign_in(s: &mut State) {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let code = s.remote_auth_code.text.trim().to_owned();
        if code.is_empty() {
            if let Link::RemoteSignIn { error, .. } = &mut s.link {
                *error = Some("Paste the approval code from your browser first.".into());
            }
            return;
        }
        let Some(net) = &s.net else { return };
        let Some(remote) = net.remote_sign_in.clone() else {
            s.link = Link::SignedOut {
                problem: Some("Start remote sign-in again to get a fresh link.".into()),
            };
            return;
        };
        let origin = net.server.origin.clone();
        let handle = net.handle.clone();
        if let Link::RemoteSignIn { busy, error, .. } = &mut s.link {
            if *busy {
                return;
            }
            *busy = true;
            *error = None;
        }
        std::thread::spawn(move || {
            let result = remote.redeem(&origin, &code);
            handle.update(move |s, _| match result {
                Ok(token) => {
                    if let Some(net) = &mut s.net {
                        net.remote_sign_in = None;
                        net.server.token = Some(token);
                        save_token(net);
                    }
                    s.remote_auth_code = rune::TextEdit::new("");
                    s.link = Link::Connecting;
                    read_session(s);
                }
                Err(why) => {
                    if let Link::RemoteSignIn { busy, error, .. } = &mut s.link {
                        *busy = false;
                        *error = Some(why);
                    }
                }
            });
        });
    }
    #[cfg(target_arch = "wasm32")]
    let _ = s;
}

pub fn cancel_remote_sign_in(s: &mut State) {
    #[cfg(not(target_arch = "wasm32"))]
    if let Some(net) = &mut s.net {
        net.remote_sign_in = None;
    }
    s.remote_auth_code = rune::TextEdit::new("");
    s.link = Link::SignedOut { problem: None };
}

/// Ends this app's sign-in: at Zo too, so the token can't be used again.
pub fn sign_out(s: &mut State) {
    let Some(net) = &s.net else { return };
    let request = feed_client::Request {
        method: "POST",
        path: "/api/auth/sign-out".into(),
        body: Some("{}".into()),
    };
    feed_client::send(&net.server, request, |_| {});
    signed_out(s, None);
}

// ---------------------------------------------------------------------------
// Mutations & reads
// ---------------------------------------------------------------------------

pub fn like(s: &mut State, post_id: &str, active: bool) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::like_request(&workspace, post_id, active);
    send_action(net, request, {
        let post_id = post_id.to_owned();
        move |s: &mut State| {
            s.liked.remove(&post_id);
        }
    });
}

pub fn load_likes(s: &mut State, post_id: &str) {
    let Some(net) = &s.net else {
        s.likes_loading = false;
        s.likes_page = Some(feed_model::LikesPage {
            actors: Vec::new(),
            next_cursor: None,
        });
        return;
    };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.likes_loading = true;
    s.likes_error = None;
    let handle = net.handle.clone();
    let request = feed_client::likes_request(&workspace, post_id, None);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            s.likes_loading = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_likes(&reply)
            });
            match result {
                Ok(page) => s.likes_page = Some(page),
                Err(problem) => s.likes_error = Some(problem.to_string()),
            }
        });
    });
}

/// A local card stays separate from the authorized page and its digest.
/// Retrying resends the same request, including the server's idempotency key.
pub(crate) struct Submission {
    pub id: String,
    pub text: String,
    pub destination: Option<String>,
    pub parent: Option<String>,
    pub error: Option<String>,
    pub accepted: bool,
    request: feed_client::Request,
}

pub fn create_post(
    s: &mut State,
    text: String,
    destination_id: Option<String>,
    parent_id: Option<String>,
    artifact_ids: Vec<String>,
    widgets: Vec<WidgetDefinition>,
    is_reply: bool,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.as_deref() else {
        return;
    };
    let id = feed_client::new_client_id();
    let request = feed_client::create_post_request(
        workspace,
        &id,
        &text,
        destination_id.as_deref(),
        parent_id.as_deref(),
        &artifact_ids,
        &widgets,
    );
    let mut preview = text;
    for widget in &widgets {
        if !preview.is_empty() {
            preview.push('\n');
        }
        preview.push_str(widget.default_title());
    }
    if !artifact_ids.is_empty() {
        if !preview.is_empty() {
            preview.push('\n');
        }
        preview.push_str(&format!("Attached files · {}", artifact_ids.len()));
    }
    net.submissions.push(Submission {
        id: id.clone(),
        text: preview,
        destination: destination_id,
        parent: parent_id,
        request,
        accepted: false,
        error: None,
    });
    if is_reply {
        s.reply = None;
    } else if s.composer.as_ref().is_some_and(|c| c.busy) {
        s.close_modal();
    }
    send_submission(s, &id);
}

pub(crate) fn send_submission(s: &mut State, id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(item) = net.submissions.iter_mut().find(|p| p.id == id) else {
        return;
    };
    item.error = None;
    let id = id.to_owned();
    let generation = net.generation;
    let handle = net.handle.clone();
    feed_client::send(&net.server, item.request.clone(), move |reply| {
        handle.update(move |s, _| {
            if s.net
                .as_ref()
                .is_none_or(|net| net.generation != generation)
            {
                return;
            }
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            let Some(item) = s
                .net
                .as_mut()
                .and_then(|net| net.submissions.iter_mut().find(|p| p.id == id))
            else {
                return; // The server's live update arrived first.
            };
            match result {
                Ok(_) => {
                    item.accepted = true;
                    read_feed(s);
                    if let Route::Thread(tid) = s.route.clone() {
                        read_thread(s, &tid);
                    }
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    item.error = Some(problem.to_string());
                    s.show_notice("Couldn't post. Retry from the feed.");
                }
            }
        });
    });
}

pub fn update_post(s: &mut State, post_id: &str, revision: u32, text: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::update_post_request(&workspace, post_id, revision, text);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    s.close_modal();
                    reset_digest(s);
                    read_feed(s);
                    if let Route::Thread(tid) = s.route.clone() {
                        read_thread(s, &tid);
                    }
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(c) = &mut s.composer {
                        c.busy = false;
                        c.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn delete_post(s: &mut State, post_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let pid = post_id.to_owned();
    let handle = net.handle.clone();
    let request = feed_client::delete_post_request(&workspace, post_id);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    if matches!(&s.route, Route::Thread(tid) if tid == &pid) {
                        s.go_back();
                    }
                    reset_digest(s);
                    read_feed(s);
                    if let Route::Thread(tid) = s.route.clone() {
                        read_thread(s, &tid);
                    }
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => s.notice = Some(problem.to_string()),
            }
        });
    });
}

pub fn move_post(s: &mut State, post_id: &str, destination_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::move_post_request(&workspace, post_id, destination_id);
    send_action(net, request, |_| {});
}

pub fn widget_respond(
    s: &mut State,
    widget_id: &str,
    mutation: Value,
    undo: impl FnOnce(&mut State) + Send + 'static,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::widget_respond_request(&workspace, widget_id, mutation);
    send_action(net, request, undo);
}

pub fn widget_update(
    s: &mut State,
    artifact_id: &str,
    version_id: &str,
    definition: &WidgetDefinition,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request =
        feed_client::widget_update_request(&workspace, artifact_id, version_id, definition);
    send_action(net, request, |_| {});
}

pub fn mark_notification_read(s: &mut State, notification_id: Option<&str>) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::notification_read_request(&workspace, notification_id);
    send_action(net, request, |_| {});
}

pub fn set_space_notification_level(s: &mut State, actor_id: &str, level: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::space_notification_level_request(&workspace, actor_id, level);
    send_action(net, request, |_| {});
}

pub fn save_space(
    s: &mut State,
    space_id: Option<String>,
    name: String,
    description: String,
    links: Vec<String>,
    archived: bool,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = match &space_id {
        Some(id) => {
            feed_client::update_space_request(&workspace, id, &name, &description, &links, archived)
        }
        None => feed_client::create_space_request(&workspace, &name, &description, &links),
    };
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(answer) => {
                    let created_id = match answer {
                        feed_client::Answer::Data { data, .. } => {
                            data.get("id").and_then(Value::as_str).map(str::to_owned)
                        }
                        _ => None,
                    };
                    s.close_modal();
                    reset_digest(s);
                    read_feed(s);
                    if let Some(id) = created_id.or(space_id) {
                        s.go(Route::Profile(id));
                    }
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::SpaceEditor(ed)) = &mut s.modal {
                        ed.busy = false;
                        ed.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn delete_space(s: &mut State, space_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::delete_space_request(&workspace, space_id);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    s.close_modal();
                    s.go(Route::Spaces);
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::SpaceEditor(ed)) = &mut s.modal {
                        ed.busy = false;
                        ed.confirm_delete = false;
                        ed.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn load_tags(s: &mut State) {
    let Some(net) = &s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.workspace_tags_loading = true;
    let handle = net.handle.clone();
    let request = feed_client::tag_list_request(&workspace);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            s.workspace_tags_loading = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_tags(&reply)
            });
            if let Ok(tags) = result {
                s.workspace_tags = tags;
            }
        });
    });
}

pub fn save_topic(s: &mut State, topic_id: Option<String>, name: String, tags: Vec<String>) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::topic_save_request(&workspace, topic_id.as_deref(), &name, &tags);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    s.close_modal();
                    s.active_topic = Some(name);
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::TopicEditor(ed)) = &mut s.modal {
                        ed.busy = false;
                        ed.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn delete_topic(s: &mut State, topic_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::topic_delete_request(&workspace, topic_id);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    s.close_modal();
                    s.active_topic = None;
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::TopicEditor(ed)) = &mut s.modal {
                        ed.busy = false;
                        ed.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn search_server(s: &mut State, query: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    net.search_seq += 1;
    let seq = net.search_seq;
    let handle = net.handle.clone();
    let request = feed_client::reference_search_request(&workspace, query);
    s.search_loading = true;
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            if s.net.as_ref().is_none_or(|n| n.search_seq != seq) {
                return;
            }
            s.search_loading = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_search(&reply)
            });
            if let Ok(hits) = result {
                s.search_hits = hits;
            }
        });
    });
}

// ---------------------------------------------------------------------------
// Space People & Actor Spaces access management
// ---------------------------------------------------------------------------

pub fn load_space_access(s: &mut State, space_id: &str) {
    let Some(net) = &s.net else {
        s.space_access_loading = false;
        return;
    };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.space_access_loading = true;
    s.space_access_error = None;
    let handle = net.handle.clone();
    let request = feed_client::space_access_read_request(&workspace, space_id);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            s.space_access_loading = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_space_access(&reply)
            });
            match result {
                Ok(graph) => s.space_access = Some(graph),
                Err(problem) => s.space_access_error = Some(problem.to_string()),
            }
        });
    });
}

pub fn set_space_access(
    s: &mut State,
    space_id: String,
    actor_id: String,
    role: Option<&str>,
    reload_actor: Option<String>,
) {
    let Some(net) = &s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.access_busy = true;
    let handle = net.handle.clone();
    let request = feed_client::space_access_set_request(&workspace, &space_id, &actor_id, role);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            s.access_busy = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    if let Some(aid) = &reload_actor {
                        load_actor_access(s, aid);
                    } else {
                        load_space_access(s, &space_id);
                    }
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => s.show_notice(problem.to_string()),
            }
        });
    });
}

pub fn load_actor_access(s: &mut State, actor_id: &str) {
    let Some(net) = &s.net else {
        s.actor_access_loading = false;
        return;
    };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.actor_access_loading = true;
    s.actor_access_error = None;
    let handle = net.handle.clone();
    let request = feed_client::actor_access_read_request(&workspace, actor_id);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            s.actor_access_loading = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_actor_access(&reply)
            });
            match result {
                Ok(access) => s.actor_access = Some(access),
                Err(problem) => s.actor_access_error = Some(problem.to_string()),
            }
        });
    });
}

pub fn set_actor_everywhere(s: &mut State, actor_id: String, role: Option<&str>) {
    let Some(net) = &s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.access_busy = true;
    let handle = net.handle.clone();
    let request = feed_client::actor_access_everywhere_set_request(&workspace, &actor_id, role);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            s.access_busy = false;
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    load_actor_access(s, &actor_id);
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => s.show_notice(problem.to_string()),
            }
        });
    });
}

// ---------------------------------------------------------------------------
// File & photo uploads (prepare -> PUT bytes -> complete)
// ---------------------------------------------------------------------------

pub fn upload_attachment(
    s: &mut State,
    local_id: u64,
    space_id: String,
    name: String,
    mime_type: String,
    bytes: Vec<u8>,
) {
    let Some(net) = &s.net else {
        // Sample mode: mark immediately ready with a local id.
        if let Some(c) = &mut s.composer
            && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
        {
            att.status = crate::composer::UploadStatus::Ready(format!("att_local_{local_id}"));
        }
        s.continue_composer_submit();
        return;
    };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    if bytes.is_empty() {
        set_attachment_error(s, local_id, "That file is empty.".into());
        return;
    }
    if bytes.len() > 50 * 1024 * 1024 {
        set_attachment_error(s, local_id, "Choose files smaller than 50 MB.".into());
        return;
    }
    let handle = net.handle.clone();
    let req = feed_client::upload_prepare_request(&workspace, &space_id, bytes.len(), &mime_type);
    feed_client::send(&net.server, req, move |reply| {
        handle.update(move |s, _| {
            let prepared = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_upload_prepare(&reply)
            });
            let prepared = match prepared {
                Ok(p) => p,
                Err(problem) => {
                    set_attachment_error(s, local_id, problem.to_string());
                    return;
                }
            };
            let Some(net) = &s.net else { return };
            let handle2 = net.handle.clone();
            let intent_id = prepared.upload_intent_id.clone();
            feed_client::put_bytes(&net.server, &prepared.upload_url, bytes, move |res| {
                handle2.update(move |s, _| {
                    match res {
                        Ok(Some(tok)) => {
                            if let Some(net) = &mut s.net {
                                net.server.token = Some(tok);
                                save_token(net);
                            }
                        }
                        Ok(None) => {}
                        Err(why) => {
                            set_attachment_error(s, local_id, why);
                            return;
                        }
                    }
                    let Some(net) = &s.net else { return };
                    let handle3 = net.handle.clone();
                    let complete_req = feed_client::upload_complete_request(
                        &workspace, &space_id, &intent_id, &name,
                    );
                    feed_client::send(&net.server, complete_req, move |reply| {
                        handle3.update(move |s, _| {
                            let done = reply.map_err(Problem::Unreachable).and_then(|reply| {
                                keep_renewed_token(s, &reply);
                                feed_client::parse_upload_complete(&reply)
                            });
                            match done {
                                Ok(artifact_id) => {
                                    if let Some(c) = &mut s.composer
                                        && let Some(att) =
                                            c.attachments.iter_mut().find(|a| a.id == local_id)
                                    {
                                        att.status =
                                            crate::composer::UploadStatus::Ready(artifact_id);
                                    }
                                    s.continue_composer_submit();
                                }
                                Err(problem) => {
                                    set_attachment_error(s, local_id, problem.to_string());
                                }
                            }
                        });
                    });
                });
            });
        });
    });
}

fn set_attachment_error(s: &mut State, local_id: u64, message: String) {
    if let Some(c) = &mut s.composer
        && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
    {
        att.status = crate::composer::UploadStatus::Failed(message);
    }
    s.continue_composer_submit();
}

/// Auto-clears a toast after 3.5 seconds if no newer toast replaced it.
pub fn schedule_notice_clear(s: &State, seq: u64) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let _ = rune::task::spawn_after(
        "zo-feed-toast",
        std::time::Duration::from_millis(3500),
        move || {
            handle.update_if(move |s, _| {
                if s.notice_seq == seq && s.notice.is_some() {
                    s.notice = None;
                    true
                } else {
                    false
                }
            });
        },
    );
}

fn send_action(
    net: &mut Net,
    request: feed_client::Request,
    undo: impl FnOnce(&mut State) + Send + 'static,
) {
    net.pending_actions += 1;
    let handle = net.handle.clone();
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            if let Some(net) = &mut s.net {
                net.pending_actions = net.pending_actions.saturating_sub(1);
            }
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    reset_digest(s);
                    read_feed(s);
                    if let Route::Thread(tid) = s.route.clone() {
                        read_thread(s, &tid);
                    }
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    undo(s);
                    s.show_notice(problem.to_string());
                }
            }
        });
    });
}

pub fn create_local_agent(s: &mut State, name: String, runtime: String) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::create_local_agent_request(&workspace, &name, &runtime);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_created_local_agent(&reply)
            });
            match result {
                Ok(created) => {
                    if let Some(Modal::ConnectAgent(st)) = &mut s.modal {
                        st.busy = false;
                        st.error = None;
                        st.created = Some(crate::modals::CreatedAgentSetup {
                            name: created.name,
                            handle: created.handle,
                            runtime: st.runtime,
                            token: created.token,
                            endpoint: created.endpoint,
                            mcp_url: created.mcp_url,
                            copied: false,
                        });
                    }
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::ConnectAgent(st)) = &mut s.modal {
                        st.busy = false;
                        st.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

#[allow(clippy::too_many_arguments)]
pub fn create_channel(
    s: &mut State,
    kind: crate::modals::ChannelKind,
    name: String,
    trigger_tag: String,
    agent_id: String,
    fallback_agent_id: Option<String>,
    slack_bot_token: Option<String>,
    slack_signing_secret: Option<String>,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::create_channel_request(
        &workspace,
        kind.wire(),
        &name,
        &trigger_tag,
        &agent_id,
        fallback_agent_id.as_deref(),
        slack_bot_token.as_deref(),
        slack_signing_secret.as_deref(),
    );
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_created_channel(&reply)
            });
            match result {
                Ok(created) => {
                    let created_id = created.id.clone();
                    let created_token = created.token.clone();
                    let created_endpoint = created.endpoint.clone();
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                        st.busy = false;
                        st.error = None;
                        st.created = Some(crate::modals::CreatedChannelSetup {
                            id: created.id,
                            kind,
                            name: created.name,
                            trigger_tag: created.trigger_tag,
                            agent_name: created.agent_name,
                            fallback_agent_name: created.fallback_agent_name,
                            token: created.token,
                            endpoint: created.endpoint,
                            slack_events_url: created.slack_events_url,
                            copied: false,
                        });
                    }
                    if s.mac_channels.supported {
                        s.mac_channels.refresh_sync();
                        crate::mac_channels::start_permissions_poller(s);
                        match kind {
                            crate::modals::ChannelKind::WhatsApp => {
                                crate::mac_channels::start_local_relay(
                                    s,
                                    &created_id,
                                    created_endpoint.as_deref(),
                                    Some(&created_token),
                                    "whatsapp",
                                );
                            }
                            crate::modals::ChannelKind::IMessage
                                if s.mac_channels.full_disk_access =>
                            {
                                crate::mac_channels::start_local_relay(
                                    s,
                                    &created_id,
                                    created_endpoint.as_deref(),
                                    Some(&created_token),
                                    "imessage",
                                );
                            }
                            _ => {}
                        }
                    }
                    reset_digest(s);
                    read_feed(s);
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                        st.busy = false;
                        st.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn update_channel(
    s: &mut State,
    channel_id: String,
    trigger_tag: String,
    agent_id: String,
    fallback_agent_id: Option<String>,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let handle = net.handle.clone();
    let request = feed_client::update_channel_request(
        &workspace,
        &channel_id,
        None,
        Some(&trigger_tag),
        Some(&agent_id),
        Some(fallback_agent_id.as_deref()),
    );
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_answer(&reply)
            });
            match result {
                Ok(_) => {
                    s.close_modal();
                    reset_digest(s);
                    read_feed(s);
                    s.show_notice("Channel updated.");
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                        st.busy = false;
                        st.error = Some(problem.to_string());
                    }
                }
            }
        });
    });
}

pub fn toggle_channel_paused(s: &mut State, channel_id: &str, paused: bool) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request =
        feed_client::update_channel_request(&workspace, channel_id, Some(paused), None, None, None);
    send_action(net, request, |_| {});
}

pub fn delete_channel(s: &mut State, channel_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::delete_channel_request(&workspace, channel_id);
    send_action(net, request, |_| {});
}

pub fn toggle_channel_notification(s: &mut State, id: &str, enabled: bool) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::toggle_channel_notification_request(&workspace, id, enabled);
    send_action(net, request, |_| {});
}

pub fn link_channel_contact(s: &mut State, contact_id: &str, person_id: Option<&str>) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::link_channel_contact_request(&workspace, contact_id, person_id);
    send_action(net, request, |_| {});
}

/// Connects an existing channel directly on this Mac: reuses any locally saved token, or
/// rotates the channel token via the workspace server and immediately starts the bundled relay.
pub fn connect_channel_on_this_mac(s: &mut State, channel_id: &str, kind: &str) {
    s.mac_channels.refresh_sync();
    if kind == "imessage" && !s.mac_channels.full_disk_access {
        s.mac_channels.relays.insert(
            channel_id.to_owned(),
            crate::mac_channels::LocalRelayStatus::Error(
                "Grant Full Disk Access to Pronto first, then click Connect on this Mac.".into(),
            ),
        );
        return;
    }
    if s.mac_channels.saved_channel_ids.contains(channel_id) {
        crate::mac_channels::start_local_relay(s, channel_id, None, None, kind);
        return;
    }
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    s.mac_channels.relays.insert(
        channel_id.to_owned(),
        crate::mac_channels::LocalRelayStatus::Starting,
    );
    let handle = net.handle.clone();
    let cid = channel_id.to_owned();
    let kind_owned = kind.to_owned();
    let request = feed_client::rotate_channel_token_request(&workspace, channel_id);
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_rotated_channel_token(&reply)
            });
            match result {
                Ok(rotated) => {
                    crate::mac_channels::start_local_relay(
                        s,
                        &cid,
                        rotated.endpoint.as_deref(),
                        Some(&rotated.token),
                        &kind_owned,
                    );
                }
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    s.mac_channels.relays.insert(
                        cid,
                        crate::mac_channels::LocalRelayStatus::Error(problem.to_string()),
                    );
                }
            }
        });
    });
}

pub fn now_ms() -> i64 {
    #[cfg(target_arch = "wasm32")]
    {
        js_sys_now()
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64)
    }
}

#[cfg(target_arch = "wasm32")]
fn js_sys_now() -> i64 {
    js_sys::Date::now() as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_confirmation_replaces_a_pending_card_even_before_the_write_returns() {
        let app = rune::App::new(crate::spec());
        let mut net = Net::new(app.handle(), "https://app.example.test".into());
        let id = feed_client::new_client_id();
        let request = feed_client::create_post_request("sample", &id, "Example", None, None, &[], &[]);
        net.submissions.push(Submission {
            id: id.clone(),
            text: "Example".into(),
            destination: None,
            parent: None,
            error: None,
            accepted: false,
            request,
        });
        let mut s = State::sample();
        s.feed.as_mut().unwrap().posts.clear();
        s.net = Some(net);
        let mut rt = rune::Runtime::new(s, crate::view, (1280.0, 720.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);
        let sending = format!("sending/{id}");
        assert!(rt.presented(&sending).is_some());
        let mut data: Value = serde_json::from_str(feed_model::SAMPLE_FEED).unwrap();
        let mut post = data["posts"][0].clone();
        post["clientId"] = serde_json::json!(id);
        post["text"] = serde_json::json!("Example");
        post["parentId"] = Value::Null;
        post["rootId"] = post["id"].clone();
        data["posts"] = serde_json::json!([post]);
        let reply = Reply {
            status: 200,
            token: None,
            body: serde_json::json!({"ok":true,"value":{"data":data}}).to_string(),
        };
        rt.update(move |s, tx| on_feed(s, Ok(reply), true, tx));
        rt.frame(1.0 / 60.0);
        assert!(rt.state.net.as_ref().unwrap().submissions.is_empty());
        assert!(rt.presented(&sending).is_none());
        assert_eq!(rt.state.feed.as_ref().unwrap().posts.len(), 1);
    }

    #[test]
    fn bursts_share_a_refresh_and_keep_the_idle_check() {
        let mut updates = Updates::default();
        assert_eq!(updates.schedule(0, RECONCILE_MS), Some(RECONCILE_MS));
        assert_eq!(updates.schedule(10, BURST_MS), Some(10 + BURST_MS));
        assert_eq!(updates.schedule(20, BURST_MS), None);
        assert_eq!(updates.next, Some(RECONCILE_MS));
        updates.reading = true;
        updates.burst = None;
        assert_eq!(updates.schedule(200, BURST_MS), None);
        assert_eq!(updates.schedule(250, BURST_MS), None);
        assert!(updates.dirty);
        updates.reading = false;
        assert_eq!(updates.schedule(300, BURST_MS), Some(300 + BURST_MS));
        assert_eq!(updates.schedule(310, AGENT_MS), Some(310 + AGENT_MS));
    }
}
