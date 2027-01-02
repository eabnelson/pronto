//! The app's link to a real workspace: signing in, switching workspaces, reading the feed and
//! threads, composing/editing/deleting/moving Posts, answering widgets, managing Spaces and
//! Topics, and searching. Every request runs off the UI thread through `feed_client`; its answer
//! comes back through the app's handle and lands here, on the UI thread.
//!
//! The sample workspace has no link: mutations update the local in-memory state directly so the
//! full experience works offline too.

mod clouds;
pub(crate) mod pages;
pub(crate) mod uploads;

use feed_client::snapshot::Cache;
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

use feed_core::{Scope, Ticket, Workspace};
use live::{AGENT_MS, BURST_MS, FALLBACK_MS};

#[cfg(not(target_arch = "wasm32"))]
struct PreflightFeed {
    person_id: String,
    workspace_id: String,
    /// Set once `on_session` confirms `(person_id, workspace_id)` matches and claims the response.
    ticket: Option<Ticket>,
    /// Buffered if the speculative feed HTTP reply wins the race against `GET /api/session`.
    reply: Option<Result<Reply, String>>,
}

/// Talking to the Zo Feed web app.
pub struct Net {
    pub client: Workspace,
    /// The profiles and Spaces on screen, most recent first.
    pub(crate) pages: Vec<pages::Page>,
    clouds: clouds::Clouds,
    pub(crate) recovery: Option<crate::outbox::Recovery>,
    pub(crate) previews: std::collections::HashMap<String, feed_model::Post>,
    /// Posts whose files are still being sent, from any Cloud of this sign-in.
    pub(crate) uploads: std::collections::HashMap<String, uploads::Upload>,
    #[cfg(target_os = "ios")]
    pub(crate) checking_shares: bool,
    pub handle: AppHandle<State>,
    pub server: Server,
    pub session: Option<Session>,
    #[cfg(not(target_arch = "wasm32"))]
    preflight: Option<PreflightFeed>,
    /// Invalidates callbacks from an earlier workspace or sign-in.
    pub(crate) generation: u64,
    /// Bumped by each server search.
    search_seq: u64,
    idle: Idle,
    stream_epoch: u64,
    skip_open_refresh: bool,
    /// Optimistic actions in flight; local overrides stay until a read after them completes.
    pending_actions: usize,
    typing_sent: i64,
    typing_epoch: u64,
    refresh_after_page: bool,
    #[cfg(not(target_arch = "wasm32"))]
    remote_sign_in: Option<feed_client::sign_in::RemoteSignIn>,
}

impl Net {
    pub fn new(handle: AppHandle<State>, origin: String) -> Net {
        Net {
            client: Workspace::default(),
            pages: Vec::new(),
            clouds: Default::default(),
            recovery: None,
            previews: Default::default(),
            uploads: Default::default(),
            #[cfg(target_os = "ios")]
            checking_shares: false,
            handle,
            server: Server {
                origin,
                token: None,
            },
            session: None,
            #[cfg(not(target_arch = "wasm32"))]
            preflight: None,
            generation: 0,
            search_seq: 0,
            idle: Idle::default(),
            stream_epoch: 0,
            skip_open_refresh: false,
            pending_actions: 0,
            typing_sent: 0,
            typing_epoch: 0,
            refresh_after_page: false,
            #[cfg(not(target_arch = "wasm32"))]
            remote_sign_in: None,
        }
    }

    fn reset_workspace(&mut self, id: Option<String>) {
        self.recovery = None;
        #[cfg(not(target_arch = "wasm32"))]
        {
            self.preflight = None;
        }
        if let (Some(session), Some(id)) = (&self.session, &id) {
            self.client.connect(session, Some(id));
        } else {
            self.client.reset(id);
        }
        self.previews.clear();
        self.pages.clear();
        self.generation += 1;
        self.search_seq += 1;
        self.idle.last_feed_read_ms = 0;
        self.skip_open_refresh = false;
        self.pending_actions = 0;
        self.typing_sent = 0;
        self.refresh_after_page = false;
        self.typing_epoch += 1;
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn preflight_workspace_id(&self) -> Option<&str> {
        self.preflight.as_ref().map(|pf| pf.workspace_id.as_str())
    }

    fn cloud_handle(&self) -> CloudHandle {
        CloudHandle {
            handle: self.handle.clone(),
            generation: self.generation,
        }
    }

    fn cache(&self) -> Option<Cache> {
        Cache::new(&self.server, self.session.as_ref()?, self.client.id()?)
    }
}

/// A delayed action must not update the next Cloud, even after switching back.
struct CloudHandle {
    handle: AppHandle<State>,
    generation: u64,
}

impl CloudHandle {
    fn update(self, apply: impl FnOnce(&mut State, &mut Tx) + Send + 'static) {
        let generation = self.generation;
        self.handle.update_if(move |s, tx| {
            if s.net
                .as_ref()
                .is_none_or(|net| net.generation != generation)
            {
                return false;
            }
            apply(s, tx);
            true
        });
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
    let Some(net) = &s.net else { return };
    s.link = Link::Connecting;
    #[cfg(not(target_arch = "wasm32"))]
    {
        let handle = net.handle.clone();
        let origin = net.server.origin.clone();
        let service = keychain_service(&origin);
        let want_snapshot = s.layout.page == crate::HomePage::Latest;
        std::thread::spawn(move || {
            let token = rune::credentials::Credentials::system()
                .read(&service)
                .ok()
                .flatten()
                .and_then(|c| String::from_utf8(c.secret().to_vec()).ok());
            let hinted = token.as_ref().and_then(|tok| {
                let server = Server {
                    origin: origin.clone(),
                    token: Some(tok.clone()),
                };
                Cache::load_last_cloud_and_page(&server, now_ms())
            });
            handle.update(move |s, tx| {
                let Some(net) = &mut s.net else { return };
                match token {
                    Some(token) => {
                        net.server.token = Some(token);
                        read_session(s);
                        if let Some((person_id, workspace_id, cached_feed)) = hinted {
                            if want_snapshot
                                && s.feed.is_none()
                                && s.active_topic.is_none()
                                && let Some(mut feed) = cached_feed
                            {
                                feed.infer_space_activity(None);
                                s.feed = Some(feed);
                                s.diagnostics.note_snapshot_painted(now_ms());
                                crate::photos::want(s);
                                tx.instant();
                            }
                            if want_snapshot && s.active_topic.is_none() {
                                start_preflight_feed(s, person_id, workspace_id);
                            }
                        }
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
pub fn switch_workspace(s: &mut State, workspace_id: &str, tx: &mut Tx) {
    if select_workspace(s, workspace_id, tx)
        && let Route::Thread(id) = s.route.clone()
    {
        read_thread(s, &id);
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn forget_background_view(s: &mut State, id: &str) {
    let Some(net) = &mut s.net else { return };
    net.clouds.forget(id);
    if let Some(session) = &net.session
        && let Some(cache) = Cache::new(&net.server, session, id)
    {
        cache.remove();
    }
}

/// A banner opens its own destination instead of refreshing a previously cached thread.
pub(crate) fn select_workspace(s: &mut State, workspace_id: &str, tx: &mut Tx) -> bool {
    if !clouds::switch(s, workspace_id, now_ms(), tx) {
        return false;
    }
    s.diagnostics.note_cloud_switch_start(now_ms());
    #[cfg(target_os = "ios")]
    s.services.sync_destinations(None);
    open_workspace(s);
    true
}

pub fn recheck_setup(s: &mut State) {
    if s.link == Link::NotSetUp && s.net.is_some() {
        s.link = Link::Connecting;
        request_session(s, feed_client::refresh_session_request());
    }
}

fn read_session(s: &mut State) {
    request_session(s, feed_client::session_request());
}

#[cfg(not(target_arch = "wasm32"))]
fn start_preflight_feed(s: &mut State, person_id: String, workspace_id: String) {
    let Some(net) = &mut s.net else { return };
    let server = net.server.clone();
    let handle = net.handle.clone();
    let request = feed_client::feed_first(feed_client::feed_request(&workspace_id, None), false);
    net.preflight = Some(PreflightFeed {
        person_id,
        workspace_id: workspace_id.clone(),
        ticket: None,
        reply: None,
    });
    s.diagnostics.note_feed_read_start(now_ms());
    feed_client::send(&server, request, move |reply| {
        handle.update_if(move |s, tx| {
            let claimed = {
                let Some(net) = &mut s.net else { return false };
                let Some(pf) = net.preflight.as_mut() else {
                    return false;
                };
                if pf.workspace_id != workspace_id {
                    return false;
                }
                if let Some(ticket) = pf.ticket {
                    net.preflight = None;
                    Some(ticket)
                } else {
                    pf.reply = Some(reply);
                    return false;
                }
            };
            if let Some(ticket) = claimed {
                if !s.net.as_ref().is_some_and(|n| n.client.is_current(ticket)) {
                    return false;
                }
                on_feed(s, reply, ticket, tx);
                return true;
            }
            false
        });
    });
}

fn request_session(s: &mut State, request: feed_client::Request) {
    let Some(net) = &s.net else { return };
    let handle = net.cloud_handle();
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, tx| on_session(s, reply, tx));
    });
}

/// Tells the browser's startup splash (`index.html`) that the first real screen
/// (feed, sign-in, setup, or offline) is ready to paint so it can zoom and fade out once.
#[cfg(target_arch = "wasm32")]
pub fn notify_web_ready() {
    let global = js_sys::global();
    if let Ok(val) = js_sys::Reflect::get(&global, &js_sys::JsString::from("__zoClientReady"))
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
    let was_initial = net.session.is_none();
    if !was_initial {
        // Re-authorizing can change the reader or remove a previously ready Cloud.
        net.clouds = Default::default();
        s.feed = None;
        clouds::reset_view(s);
    }
    let Some(net) = &mut s.net else { return };
    let preferred = net.client.id().map(str::to_owned);
    #[cfg(not(target_arch = "wasm32"))]
    let preferred = preferred.or_else(|| {
        let pf = net.preflight.as_ref()?;
        let same_person = session
            .person
            .as_ref()
            .is_some_and(|p| p.id == pf.person_id);
        let ready = session
            .workspaces
            .iter()
            .any(|w| w.ready && w.id == pf.workspace_id);
        (same_person && ready).then(|| pf.workspace_id.clone())
    });
    let chosen = net
        .client
        .connect(&session, preferred.as_deref())
        .map(str::to_owned);
    #[cfg(not(target_arch = "wasm32"))]
    let matched_preflight = {
        let matched = net.preflight.as_ref().is_some_and(|pf| {
            chosen.as_deref() == Some(pf.workspace_id.as_str())
                && session
                    .person
                    .as_ref()
                    .is_some_and(|p| p.id == pf.person_id)
        });
        if !matched {
            net.preflight = None;
            if s.link == Link::Connecting {
                s.feed = None;
            }
        }
        matched
    };
    #[cfg(target_arch = "wasm32")]
    let matched_preflight = false;
    net.session = Some(session);
    net.pages.clear();
    if !(was_initial && matched_preflight) {
        net.generation += 1;
    }
    net.search_seq += 1;
    net.pending_actions = 0;
    if !(was_initial && matched_preflight) {
        clear_media(s);
    }
    if chosen.is_none() {
        crate::desktop_notify::disconnect(s);
        #[cfg(target_os = "ios")]
        s.services.sync_destinations(None);
        s.link = Link::NotSetUp;
        notify_web_ready();
        return;
    }
    tx.instant();
    open_workspace(s);
    #[cfg(not(target_arch = "wasm32"))]
    finish_preflight_feed(s, tx);
    crate::desktop_notify::resume_click(s, tx);
}

#[cfg(not(target_arch = "wasm32"))]
fn finish_preflight_feed(s: &mut State, tx: &mut Tx) {
    let ready = {
        let Some(net) = &mut s.net else { return };
        let Some(pf) = net.preflight.as_mut() else {
            return;
        };
        if pf.ticket.is_none() {
            // `open_workspace -> read_feed` did not claim this preflight (e.g. a Topic was
            // selected before session arrived). Drop it now so a stale preflight can never stall
            // a later `read_feed`.
            net.preflight = None;
            None
        } else if let (Some(ticket), Some(reply)) = (pf.ticket, pf.reply.take()) {
            net.preflight = None;
            Some((ticket, reply))
        } else {
            None
        }
    };
    if let Some((ticket, reply)) = ready
        && s.net.as_ref().is_some_and(|n| n.client.is_current(ticket))
    {
        on_feed(s, reply, ticket, tx);
    }
}

fn open_workspace(s: &mut State) {
    crate::drafts::open_workspace(s);
    let Some(net) = &mut s.net else { return };
    #[cfg(not(target_arch = "wasm32"))]
    if let (Some(session), Some(workspace_id)) = (&net.session, net.client.id())
        && let Some(person) = &session.person
    {
        Cache::save_last_cloud(&net.server, &person.id, workspace_id);
    }
    net.idle.last_interaction_ms = now_ms();
    crate::outbox::open(net, s.layout.name());
    if let Some(active) = crate::desktop_notify::is_active() {
        net.idle.blurred = !active;
        net.idle.transition(now_ms());
    }
    listen(net);
    if s.feed.is_none()
        && s.layout.page == crate::HomePage::Latest
        && let Some(cache) = net.cache()
    {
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
                let mut feed = feed;
                feed.infer_space_activity(None);
                s.feed = Some(feed);
                s.diagnostics.note_snapshot_painted(now_ms());
                tx.instant();
                notify_web_ready();
                true
            });
        });
    }
    if s.feed.is_some() {
        crate::photos::want(s);
    }
    read_feed(s);
    load_tags(s);
    crate::desktop_notify::watch_workspaces(s);
}

/// Drops the cached digest so the next read forces a full fetch (e.g. when changing Topic).
pub fn reset_digest(s: &mut State) {
    if let Some(net) = &mut s.net {
        net.client.invalidate();
        for page in &mut net.pages {
            page.invalidate();
        }
    }
}

/// Reads the feed now: the first read, a refresh, or a read after a mutation.
pub fn read_feed(s: &mut State) {
    let topic = s.active_topic.as_deref().filter(|_| !s.uses_deck());
    let scope = s.layout.page.scope(s.selected_space.as_deref(), topic);
    let Some(net) = &mut s.net else { return };
    if net.client.scope() != &scope {
        net.refresh_after_page = false;
        s.pending_new_posts.clear();
        if let Some(feed) = &mut s.feed {
            feed.next_cursor = None;
        }
    } else if s.loading_more {
        net.refresh_after_page = true;
        return;
    }
    let Some((ticket, request)) = net.client.read(scope, s.feed.as_ref(), now_ms()) else {
        return;
    };
    #[cfg(not(target_arch = "wasm32"))]
    if s.active_topic.is_none()
        && s.layout.page == crate::HomePage::Latest
        && let Some(pf) = net.preflight.as_mut()
        && net.client.id() == Some(pf.workspace_id.as_str())
        && pf.ticket.is_none()
    {
        // Attach this read ticket to the speculative feed fetch already in flight from cold start.
        pf.ticket = Some(ticket);
        return;
    }
    let request = if s.feed.is_none() {
        feed_client::feed_first(request, false)
    } else {
        request
    };
    let handle = net.handle.clone();
    let server = net.server.clone();
    s.diagnostics.note_feed_read_start(now_ms());
    feed_client::send(&server, request, move |reply| {
        handle.update_if(move |s, tx| {
            if !s.net.as_ref().is_some_and(|n| n.client.is_current(ticket)) {
                return false;
            }
            on_feed(s, reply, ticket, tx);
            true
        });
    });
}

fn on_feed(s: &mut State, reply: Result<Reply, String>, ticket: Ticket, tx: &mut Tx) {
    if let Ok(reply) = &reply {
        keep_renewed_token(s, reply);
        if matches!(reply.status, 403 | 404) {
            if let Some(net) = &mut s.net {
                net.clouds.confirmed = None;
                net.pages.clear();
                if let Some(cache) = net.cache() {
                    cache.remove();
                }
            }
            clouds::reset_view(s);
            #[cfg(target_os = "ios")]
            s.services.sync_destinations(None);
            s.feed = None;
            if matches!(
                s.net.as_ref().map(|net| net.client.scope()),
                Some(Scope::Space(_))
            ) {
                s.link = Link::Connecting;
                read_feed(s);
                return;
            }
            if let Some(id) = s.net.as_ref().and_then(|n| n.client.id()) {
                s.desktop_notify.deny(id);
            }
        }
    }
    let server_timing = reply.as_ref().ok().and_then(|r| r.server_timing.clone());
    let Some(net) = &mut s.net else { return };
    let result = net.client.apply(
        ticket,
        reply.as_ref().map_err(Clone::clone),
        now_ms(),
        matches!(s.route, Route::Thread(_)),
    );
    s.prune_previews();
    match result {
        Ok(state) => {
            let now = now_ms();
            s.diagnostics
                .note_feed_read_done(now, server_timing.as_deref());
            let first = s.feed.is_none() || s.link != Link::Live;
            if let Some(net) = &mut s.net {
                net.clouds.confirmed = Some(now);
                net.idle.last_feed_read_ms = now;
            }
            if let Some(mut state) = state {
                state.infer_space_activity(s.feed.as_ref());
                s.buffer_arrivals(&mut state);
                if state.typing.is_some() {
                    expire_typing(s);
                }
                if !state.previews_pending
                    && let Some(net) = &s.net
                    && let Some(session) = &net.session
                {
                    net.client.save(&net.server, session, now_ms());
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
            crate::desktop_notify::sync(s);
            crate::push::sync(s);
            if let Some(net) = &s.net {
                for id in net.client.queued_ids() {
                    send_submission(s, &id);
                }
            }
            if s.choose_initial_space() {
                read_feed(s);
            }
            #[cfg(target_os = "ios")]
            crate::shares::check(s);
            pages::sync(s);
            pages::settle(s);
            if s.feed.as_ref().is_some_and(|feed| !feed.previews_pending) {
                clouds::warm(s);
            }
            if first {
                tx.instant();
                notify_web_ready();
            }
        }
        Err(problem) => offline(s, &problem),
    }
    let Some(net) = &s.net else { return };
    let mut delay = net
        .client
        .updates
        .delay(s.link == Link::Live, waiting_for_agent(s));
    if net.idle.is_touch_idle(now_ms())
        && !waiting_for_agent(s)
        && !net.client.submissions().iter().any(|item| item.queued)
    {
        delay = delay.max(TOUCH_IDLE_POLL_MS);
    }
    let delay = if net.client.submissions().iter().any(|item| item.queued) {
        delay.min(2_000)
    } else {
        delay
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
    let Some(net) = &s.net else { return };
    let Some((ticket, request)) = net.client.older(&cursor) else {
        return;
    };
    s.loading_more = true;
    let generation = net.generation;
    let handle = net.handle.clone();
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            if s.net.as_ref().is_none_or(|n| n.generation != generation) {
                return;
            }
            s.loading_more = false;
            if s.net
                .as_mut()
                .is_some_and(|n| std::mem::take(&mut n.refresh_after_page))
            {
                schedule_refresh(s, BURST_MS);
            }
            if !s.net.as_ref().is_some_and(|n| n.client.is_current(ticket)) {
                return;
            }
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                feed_client::parse_feed(&reply)
            });
            match result {
                Ok((Some(page), _)) => {
                    s.seed_form_inputs_from_posts(&page.posts);
                    if let (Some(net), Some(feed)) = (&mut s.net, &mut s.feed) {
                        net.client.append(ticket, feed, page);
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
    let handle = net.handle.clone();
    let visible = s
        .loaded_thread
        .as_ref()
        .is_some_and(|thread| thread.post.id == post_id);
    let Some((ticket, request)) = net.client.read_thread(post_id, visible) else {
        return;
    };
    s.thread_loading = !visible;
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let Some((requested, again)) =
                s.net.as_mut().and_then(|n| n.client.finish_thread(ticket))
            else {
                return;
            };
            s.thread_loading = false;
            let reply_status = reply.as_ref().ok().map(|r| r.status);
            let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
                keep_renewed_token(s, &reply);
                s.net
                    .as_mut()
                    .ok_or(Problem::SignedOut)?
                    .client
                    .apply_thread(requested.clone(), &reply, again)
            });
            if let Ok(thread) = result {
                s.prune_previews();
                if let Some(thread) = thread {
                    s.seed_form_inputs_from_posts(std::slice::from_ref(&thread.root));
                    s.seed_form_inputs_from_posts(&thread.replies);
                    if let Some(feed) = &mut s.feed {
                        feed.note_activity(thread.replies.last().unwrap_or(&thread.root));
                    }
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
                && requested == id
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
        .into_iter()
        .chain(s.net.iter().flat_map(|net| &net.pages).filter_map(|p| p.feed.as_ref()))
        .any(|feed| feed.posts.iter().chain(&feed.post_parents).any(running))
        || matches!((&s.route, &s.loaded_thread), (Route::Thread(id), Some(thread))
            if (&thread.post.id == id || &thread.root.id == id)
                && (running(&thread.root) || thread.replies.iter().any(running)))
}

pub(crate) fn until_next_hour(now: i64) -> i64 {
    3_600_000 - now.rem_euclid(3_600_000)
}

/// How long the foreground window can go untouched before polling backs off.
const TOUCH_IDLE_MS: i64 = 5 * 60 * 1000;
/// Foreground polling interval while untouched beyond `TOUCH_IDLE_MS`.
const TOUCH_IDLE_POLL_MS: i64 = 120_000;
/// Focus flicks shorter than this skip an immediate redundant refresh when the feed is fresh.
const TRANSIENT_BLUR_MS: i64 = 3_000;
const FRESH_FEED_MS: i64 = 10_000;

#[derive(Default)]
struct Idle {
    blurred: bool,
    hidden: bool,
    next_check: Option<i64>,
    blurred_at: Option<i64>,
    last_interaction_ms: i64,
    last_feed_read_ms: i64,
}

impl Idle {
    // Focus and visibility can arrive in either order.
    fn transition(&mut self, now: i64) -> Option<bool> {
        let idle = self.blurred || self.hidden;
        if idle == self.next_check.is_some() {
            return None;
        }
        if idle {
            self.blurred_at = Some(now);
            self.next_check = Some(now + until_next_hour(now));
            Some(false)
        } else {
            let transient = self
                .blurred_at
                .take()
                .is_some_and(|at| (0..TRANSIENT_BLUR_MS).contains(&now.saturating_sub(at)))
                && self.last_feed_read_ms > 0
                && now.saturating_sub(self.last_feed_read_ms) < FRESH_FEED_MS;
            self.next_check = None;
            Some(!transient)
        }
    }

    fn is_touch_idle(&self, now: i64) -> bool {
        self.next_check.is_none()
            && self.last_interaction_ms > 0
            && now.saturating_sub(self.last_interaction_ms) >= TOUCH_IDLE_MS
    }

    fn defer(&mut self, now: i64) -> Option<i64> {
        let due = self.next_check?;
        if now >= due {
            self.next_check = Some(now + until_next_hour(now));
            return None;
        }
        // Reuse the ordinary timer and bound the lifetime of stale native tasks.
        Some((due - now).min(live::RECONCILE_MS))
    }
}

/// Records a real user interaction (navigation, keystroke, like, compose) and immediately wakes
/// touch-idle polling if the window had been sitting untouched.
pub(crate) fn note_interaction(s: &mut State) {
    let now = now_ms();
    let was_touch_idle = if let Some(net) = &mut s.net {
        let idle = net.idle.is_touch_idle(now);
        net.idle.last_interaction_ms = now;
        idle
    } else {
        false
    };
    if was_touch_idle && matches!(s.link, Link::Live | Link::Offline(_)) {
        schedule_refresh(s, BURST_MS);
    }
}

pub(crate) fn focus(s: &mut State, focused: bool, _: &mut Tx) {
    if let Some(net) = &mut s.net {
        net.idle.blurred = !focused;
        if focused {
            net.idle.last_interaction_ms = now_ms();
        }
        sync_activity(s);
    }
}

pub(crate) fn visibility(s: &mut State, visible: bool, _: &mut Tx) {
    if let Some(net) = &mut s.net {
        net.idle.hidden = !visible;
        if visible {
            net.idle.last_interaction_ms = now_ms();
        }
        sync_activity(s);
    }
}

fn sync_activity(s: &mut State) {
    let Some(net) = &mut s.net else { return };
    let Some(should_refresh) = net.idle.transition(now_ms()) else {
        return;
    };
    if net.client.id().is_none() {
        return;
    }
    if net.idle.next_check.is_some() {
        net.stream_epoch += 1;
        net.client.updates.stream = None;
        net.client.updates.connected = false;
        schedule_refresh(s, live::RECONCILE_MS);
    } else {
        net.skip_open_refresh = !should_refresh;
        listen(net);
        if should_refresh {
            schedule_refresh(s, BURST_MS);
        }
        #[cfg(target_os = "ios")]
        crate::shares::check(s);
    }
}

fn listen(net: &mut Net) {
    if net.idle.next_check.is_some() {
        return;
    }
    net.stream_epoch += 1;
    let epoch = net.stream_epoch;
    let generation = net.generation;
    let handle = net.handle.clone();
    net.client.subscribe(&net.server, move |event| {
        handle.update_if(move |s, _| {
            let Some(net) = s.net.as_mut().filter(|n| n.generation == generation && n.stream_epoch == epoch) else {
                return false;
            };
            match event {
                live::Event::Opened(token) => {
                    net.client.updates.connected = true;
                    if let Some(token) = token {
                        net.server.token = Some(token);
                        save_token(net);
                    }
                    // A write can land after the initial query starts and before the stream is
                    // attached, unless we just returned from a brief (<3s) transient blur.
                    let skip = std::mem::take(&mut net.skip_open_refresh);
                    if !skip {
                        schedule_refresh(s, BURST_MS);
                    }
                }
                live::Event::Changed => schedule_refresh(s, BURST_MS),
                live::Event::Typing => {
                    if matches!(net.client.scope(), Scope::Space(_)) && s.route == Route::Feed {
                        schedule_refresh(s, BURST_MS);
                    }
                }
                live::Event::Closed => {
                    let was_connected = net.client.updates.connected;
                    net.client.updates.connected = false;
                    net.client.updates.stream = None;
                    let handle = net.handle.clone();
                    let delay = if was_connected { 1 } else { 15 };
                    let _ = rune::task::spawn_after(
                        "zo-feed-reconnect",
                        std::time::Duration::from_secs(delay),
                        move || {
                            handle.update_if(move |s, _| {
                                if let Some(net) =
                                    s.net.as_mut().filter(|n| n.generation == generation && n.stream_epoch == epoch)
                                {
                                    listen(net);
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
    if net.client.id().is_none() {
        return;
    }
    let now = now_ms();
    let Some(due) = net.client.updates.schedule(now, delay) else {
        return;
    };
    let (generation, handle) = (net.generation, net.handle.clone());
    let wait = rune::task::spawn_after(
        "zo-feed-refresh",
        std::time::Duration::from_millis((due - now) as u64),
        move || {
            handle.update_if(move |s, _| {
                let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                    return false;
                };
                if net.client.updates.take_wake(delay, due)
                    && matches!(s.link, Link::Live | Link::Offline(_))
                {
                    if net.pending_actions == 0 && !net.client.submissions().iter().any(|item| item.queued)
                        && let Some(later) = net.idle.defer(now_ms()) {
                        schedule_refresh(s, later);
                        return false;
                    }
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
        net.client.updates.take_wake(delay, due);
        eprintln!("zo-feed: couldn't schedule a refresh: {e}");
    }
}

fn offline(s: &mut State, problem: &Problem) {
    match problem {
        Problem::SignedOut => signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into())),
        other => {
            s.diagnostics.note_error(&other.to_string());
            s.link = Link::Offline(other.to_string());
            notify_web_ready();
        }
    }
}

fn signed_out(s: &mut State, problem: Option<String>) {
    crate::desktop_notify::disconnect(s);
    // Unregister push targets while `net.server.token` is still present, then clear Keychain.
    crate::push::clear_on_sign_out(s);
    // Drop open composer before `clouds::reset_view -> close_modal` so signed-out drafts are
    // never saved back into memory or disk.
    s.composer = None;
    clouds::reset_view(s);
    crate::drafts::clear_all(s);
    #[cfg(target_os = "ios")]
    {
        s.services.sync_destinations(None);
        crate::shares::clear();
    }
    Cache::clear();
    feed_client::media_cache::clear_all();
    if let Some(net) = &mut s.net {
        #[cfg(not(target_arch = "wasm32"))]
        {
            net.preflight = None;
        }
        crate::outbox::clear(net, s.layout.name());
        net.session = None;
        net.uploads.clear();
        net.clouds = Default::default();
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
    clear_media(s);
    s.feed = None;
    s.link = Link::SignedOut { problem };
    notify_web_ready();
}

fn clear_media(s: &mut State) {
    s.videos.clear();
    s.photos.clear();
    s.photos_asked.clear();
    s.photo_lru.clear();
    s.thumbhashes.borrow_mut().clear();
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
    // Keep the iOS lock-screen push token mirror and encrypted cold-start last-cloud hint
    // re-keyed under the renewed token so hourly rotation never breaks cold starts or push media.
    crate::push::sync_bearer_token(&net.server.origin, Some(&token));
    if let (Some(session), Some(workspace_id)) = (&net.session, net.client.id())
        && let Some(person) = &session.person
    {
        Cache::save_last_cloud(&net.server, &person.id, workspace_id);
    }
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
        tx.open_url_same_tab(feed_client::WEB_SIGN_IN).ok();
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
                    "no_workspace" => "That sign-in has no available Zo Cloud.".into(),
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
        let Some(origin) = s.origin() else { return };
        match feed_client::sign_in::RemoteSignIn::start(origin) {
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
    let request = feed_client::sign_out_request();
    feed_client::send(&net.server, request, |_| {});
    signed_out(s, None);
}

// ---------------------------------------------------------------------------
// Mutations & reads
// ---------------------------------------------------------------------------

pub fn like(s: &mut State, post_id: &str, active: bool) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.likes_loading = true;
    s.likes_error = None;
    let handle = net.cloud_handle();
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

pub fn typing(s: &mut State) {
    let (Some(net), Some(space), Some(feed)) = (&mut s.net, &s.selected_space, &s.feed) else {
        return;
    };
    let now = now_ms();
    if s.link != Link::Live
        || now - net.typing_sent < 4_000
        || !feed
            .protocol
            .supports(feed_model::protocol::Feature::Typing)
        || !feed.actor(space).is_some_and(|a| a.can_post)
        || !matches!(net.client.scope(), Scope::Space(id) if id == space)
    {
        return;
    }
    let Some(id) = net.client.id() else { return };
    let request = feed_client::action_request(
        id,
        "studio.typing.set",
        serde_json::json!({"spaceId":space}),
        None,
    );
    net.typing_sent = now;
    let generation = net.generation;
    let handle = net.handle.clone();
    feed_client::send(&net.server, request, move |reply| {
        if let Ok(reply) = reply
            && reply.token.is_some()
        {
            handle.update_if(move |s, _| {
                if s.net.as_ref().is_some_and(|n| n.generation == generation) {
                    keep_renewed_token(s, &reply);
                }
                false
            });
        }
    });
}

fn expire_typing(s: &mut State) {
    let Some(net) = &mut s.net else { return };
    net.typing_epoch += 1;
    let epoch = net.typing_epoch;
    let handle = net.handle.clone();
    let _ = rune::task::spawn_after(
        "typing-expiry",
        std::time::Duration::from_secs(6),
        move || {
            handle.update_if(move |s, _| {
                if !s.net.as_ref().is_some_and(|n| n.typing_epoch == epoch) {
                    return false;
                }
                s.feed
                    .as_mut()
                    .and_then(|feed| feed.typing.take())
                    .is_some()
            });
        },
    );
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
    let Some(id) = enqueue_post(s, text, destination_id, parent_id, &artifact_ids, widgets) else {
        return;
    };
    if is_reply {
        s.reply = None;
    } else if s.composer.as_ref().is_some_and(|c| c.busy) {
        s.close_modal();
    }
    send_submission(s, &id);
}

fn enqueue_post(
    s: &mut State,
    text: String,
    destination: Option<String>,
    parent: Option<String>,
    files: &[String],
    widgets: Vec<WidgetDefinition>,
) -> Option<String> {
    s.feed.as_ref()?;
    let net = s.net.as_mut()?;
    let id = net.client.enqueue(
        text.clone(),
        destination.clone(),
        parent.clone(),
        files,
        &widgets,
    )?;
    show_preview(s, &id, text, destination.as_deref(), parent, widgets, &[]);
    crate::outbox::save(s.net.as_mut()?);
    Some(id)
}

/// A card for a post the share sheet is sending. Its photos stay with the sheet.
#[cfg(any(target_os = "ios", test))]
pub(crate) fn show_shared(s: &mut State, id: &str, space: &str) {
    let Some(item) = s.submissions().iter().find(|item| item.id == id) else {
        return;
    };
    let text = item.text.clone();
    show_preview(s, id, text, Some(space), None, Vec::new(), &[]);
}

/// The card shown on the timeline until the real post arrives.
fn show_preview(
    s: &mut State,
    id: &str,
    text: String,
    destination: Option<&str>,
    parent: Option<String>,
    widgets: Vec<WidgetDefinition>,
    attachments: &[crate::composer::PendingAttachment],
) {
    if s.net.is_some() {
        // The clock last moved with the feed, which can be hours ago when the app was away.
        s.now_ms = now_ms();
    }
    let now = s.sample_timestamp();
    let replying_in = parent
        .as_deref()
        .and_then(|id| s.post(id))
        .map(|p| p.destination.id.clone());
    let (Some(feed), Some(net)) = (&s.feed, &mut s.net) else {
        return;
    };
    let space = destination
        .or(replying_in.as_deref())
        .unwrap_or(&feed.home_id);
    let mut post = State::local_post(feed, id.to_owned(), text, space, parent, widgets, now);
    // Use the same names and highlights as the composer until Zo resolves the tags.
    for (start, end) in crate::composer::recognized_tag_ranges(&post.text, |_| true, |_| true) {
        let word = &post.text[start + 1..end];
        if post.text.as_bytes()[start] == b'@' {
            if let Some(actor) = feed.actor_by_handle(word) {
                post.tags.push(feed_model::PostTag {
                    id: actor.id.clone(),
                    name: actor.name.clone(),
                    handle: actor.handle.clone(),
                });
            }
        } else if let Some(tag) = s
            .workspace_tags
            .iter()
            .find(|tag| tag.token.eq_ignore_ascii_case(word) || tag.name.eq_ignore_ascii_case(word))
        {
            post.workspace_tags.push(feed_model::PostWorkspaceTag {
                id: tag.id.clone(),
                name: tag.name.clone(),
                token: Some(word.to_owned()),
            });
        }
    }
    for file in attachments {
        let url = format!("pending:{id}/{}", file.id);
        if let Some(image) = &file.preview {
            s.photos.insert(url.clone(), image.clone());
        }
        s.photos_asked.insert(url.clone());
        post.artifacts.push(feed_model::Artifact {
            id: url.clone(),
            name: file.name.clone(),
            kind: "uploaded_file".into(),
            url,
            mime_type: Some(file.mime.clone()),
            size: Some(file.size as u64),
            ..Default::default()
        });
    }
    net.previews.insert(id.to_owned(), post);
}

pub(crate) fn send_submission(s: &mut State, id: &str) {
    let Some(net) = &mut s.net else { return };
    if net.uploads.contains_key(id) {
        return uploads::start(s, id);
    }
    let Some(request) = net.client.retry(id) else {
        return;
    };
    let id = id.to_owned();
    let generation = net.generation;
    let handle = net.handle.clone();
    let work = crate::background::Work::start();
    feed_client::send(&net.server, request, move |reply| {
        drop(work);
        handle.update(move |s, _| {
            if s.net
                .as_ref()
                .is_none_or(|net| net.generation != generation)
            {
                return;
            }
            if let Ok(reply) = &reply {
                keep_renewed_token(s, reply);
            }
            on_submission(s, &id, reply);
        });
    });
}

fn on_submission(s: &mut State, id: &str, reply: Result<Reply, String>) {
    let Some(result) = s.net.as_mut().and_then(|net| {
        net.client
            .complete(id, reply.as_ref().map_err(Clone::clone))
    }) else {
        return;
    };
    match result {
        // The acknowledgment and the live hint usually describe the
        // same write. Share one wake and let an in-flight page finish.
        Ok(()) => {
            if let Some(net) = &mut s.net {
                crate::outbox::save(net);
            }
            schedule_refresh(s, BURST_MS);
        }
        Err(Problem::SignedOut) => {
            signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
        }
        Err(_)
            if s.net.as_ref().is_some_and(|net| {
                net.client
                    .submissions()
                    .iter()
                    .any(|item| item.id == id && item.queued)
            }) =>
        {
            schedule_refresh(s, 2_000);
        }
        Err(_) => {
            s.show_notice("Couldn't post. Select Retry to send again.");
        }
    }
}

pub fn update_post(s: &mut State, post_id: &str, revision: u32, text: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let pid = post_id.to_owned();
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let request =
        feed_client::widget_update_request(&workspace, artifact_id, version_id, definition);
    send_action(net, request, |_| {});
}

pub fn mark_notification_read(s: &mut State, notification_id: Option<&str>) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let request = feed_client::notification_read_request(&workspace, notification_id);
    send_action(net, request, |_| {});
}

pub fn set_space_notification_level(s: &mut State, actor_id: &str, level: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.workspace_tags_loading = true;
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
                    s.selected_space = None;
                    s.quick_message = Default::default();
                    s.drafts.clear();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    net.search_seq += 1;
    let seq = net.search_seq;
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.space_access_loading = true;
    s.space_access_error = None;
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.access_busy = true;
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.actor_access_loading = true;
    s.actor_access_error = None;
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.access_busy = true;
    let handle = net.cloud_handle();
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
    let generation = net.generation;
    let handle = net.handle.clone();
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| {
            let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                return;
            };
            net.pending_actions = net.pending_actions.saturating_sub(1);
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

pub fn create_local_agent(
    s: &mut State,
    name: String,
    runtime: String,
    contained: bool,
    spaces: feed_client::AgentSpaces,
) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
    let request = feed_client::register_agent(&workspace, &name, &runtime, contained, &spaces);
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
                            contained,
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let handle = net.cloud_handle();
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
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let request =
        feed_client::update_channel_request(&workspace, channel_id, Some(paused), None, None, None);
    send_action(net, request, |_| {});
}

pub fn delete_channel(s: &mut State, channel_id: &str) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let request = feed_client::delete_channel_request(&workspace, channel_id);
    send_action(net, request, |_| {});
}

pub fn toggle_channel_notification(s: &mut State, id: &str, enabled: bool) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let request = feed_client::toggle_channel_notification_request(&workspace, id, enabled);
    send_action(net, request, |_| {});
}

pub fn link_channel_contact(s: &mut State, contact_id: &str, person_id: Option<&str>) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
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
                "Grant this app Full Disk Access first, then click Connect on this Mac.".into(),
            ),
        );
        return;
    }
    if s.mac_channels.saved_channel_ids.contains(channel_id) {
        crate::mac_channels::start_local_relay(s, channel_id, None, None, kind);
        return;
    }
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    s.mac_channels.relays.insert(
        channel_id.to_owned(),
        crate::mac_channels::LocalRelayStatus::Starting,
    );
    let handle = net.cloud_handle();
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

#[test]
fn idle_checks_align_and_resume_only_when_visible_and_focused() {
    let mut idle = Idle { blurred: true, ..Idle::default() };
    assert_eq!(idle.transition(3_599_000), Some(false));
    assert_eq!(idle.defer(3_599_500), Some(500));
    assert_eq!(idle.defer(3_600_000), None);
    assert_eq!(idle.next_check, Some(7_200_000));
    idle.hidden = true;
    idle.blurred = false;
    assert_eq!(idle.transition(3_600_100), None);
    idle.hidden = false;
    assert_eq!(idle.transition(3_600_200), Some(true));
    assert_eq!(idle.defer(3_600_200), None);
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

    fn posting_state() -> State {
        let app = rune::App::new(crate::spec("Feed"));
        let mut net = Net::new(app.handle(), "https://app.example.test".into());
        net.reset_workspace(Some("sample".into()));
        let mut s = State::sample();
        s.feed.as_mut().unwrap().posts.clear();
        s.net = Some(net);
        s
    }

    #[test]
    fn pending_photo_survives_retry_and_is_released_on_dismissal() {
        let mut s = posting_state();
        s.images = Some(rune::ImageCache::new(std::sync::Arc::new(|| {})));
        s.open_share_composer(crate::share::IncomingShare {
            files: vec![crate::share::SharedFile {
                name: "photo.png".into(),
                mime_type: "image/png".into(),
                bytes: include_bytes!("../../../adapter/web/public/agent-icons/muse.png").to_vec(),
            }],
            ..Default::default()
        });
        // No session, so the files wait here instead of reaching a network.
        let files = std::mem::take(&mut s.composer.as_mut().unwrap().attachments);
        let id = s
            .net
            .as_mut()
            .unwrap()
            .client
            .enqueue_uploading(String::new(), "home".into(), 1, &[])
            .unwrap();
        show_preview(&mut s, &id, String::new(), Some("home"), None, vec![], &files);
        s.close_modal();
        let client = &mut s.net.as_mut().unwrap().client;
        assert!(client.finish_upload(&id, vec!["file1".into()]));
        let net = s.net.as_mut().unwrap();
        let preview = &net.previews[&id];
        assert!(preview.text.is_empty());
        let url = preview.artifacts[0].url.clone();
        assert!(s.photos.contains_key(&url));
        for _ in 0..2 {
            net.client.retry(&id).unwrap();
            assert!(
                net.client
                    .complete(&id, Err("Offline".into()))
                    .unwrap()
                    .is_err()
            );
            assert!(s.photos.contains_key(&url));
        }
        s.dismiss_failed(&id);
        assert!(!s.photos.contains_key(&url));
        assert!(!s.photos_asked.contains(&url));
        assert!(s.net.as_ref().unwrap().previews.is_empty());
    }

    #[test]
    fn accepted_write_keeps_its_status_until_the_post_is_read() {
        let mut s = posting_state();
        let id = enqueue_post(
            &mut s,
            "Example".into(),
            Some("home".into()),
            None,
            &[],
            vec![],
        )
        .unwrap();
        let client = &mut s.net.as_mut().unwrap().client;
        client.retry(&id).unwrap();
        let reply = Reply {
            status: 200,
            token: None,
            server_timing: None,
            body: serde_json::json!({"ok":true,"value":{}}).to_string(),
        };
        client.complete(&id, Ok(&reply)).unwrap().unwrap();
        let mut rt = rune::Runtime::new(s, crate::view, (390.0, 844.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);
        assert!(rt.presented(&format!("posting/{id}")).is_some());
        assert!(rt.presented(&format!("post/{id}/like")).is_none());
    }

    #[test]
    fn live_confirmation_replaces_a_pending_card_even_before_the_write_returns() {
        let mut s = posting_state();
        let id = enqueue_post(
            &mut s,
            "Example".into(),
            Some("home".into()),
            None,
            &[],
            vec![],
        )
        .unwrap();
        let (ticket, _) = s
            .net
            .as_mut()
            .unwrap()
            .client
            .read(Scope::Latest, None, 0)
            .unwrap();
        let mut rt =
            rune::Runtime::new(s, crate::view, (1280.0, 720.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);
        let sending = format!("sending/{id}");
        let intake = rt.presented("intake").unwrap().0;
        let pending = rt.presented(&sending).unwrap().0;
        assert!(pending[1] >= intake[1] + intake[3] - 1.0);
        let footer = rt.presented(&format!("posting/{id}")).unwrap().0;
        for action in ["like", "reply", "share", "more"] {
            assert!(rt.presented(&format!("post/{id}/{action}")).is_none());
        }
        let mut data: Value = serde_json::from_str(feed_model::SAMPLE_FEED).unwrap();
        data["studioId"] = serde_json::json!("sample");
        let mut post = data["posts"][0].clone();
        let live_id = post["id"].as_str().unwrap().to_owned();
        post["author"] = data["me"].clone();
        post["artifacts"] = serde_json::json!([]);
        post["references"] = serde_json::json!([]);
        post["clientId"] = serde_json::json!(id);
        post["text"] = serde_json::json!("Example");
        post["parentId"] = Value::Null;
        post["rootId"] = post["id"].clone();
        data["posts"] = serde_json::json!([post]);
        let reply = Reply {
            status: 200,
            token: None,
            server_timing: None,
            body: serde_json::json!({"ok":true,"value":{"data":data}}).to_string(),
        };
        rt.update(move |s, tx| on_feed(s, Ok(reply), ticket, tx));
        rt.frame(1.0 / 60.0);
        assert!(
            rt.state
                .net
                .as_ref()
                .unwrap()
                .client
                .submissions()
                .is_empty()
        );
        assert!(rt.presented(&sending).is_none());
        assert!(rt.state.net.as_ref().unwrap().previews.is_empty());
        let first = rt.presented(&format!("post/{live_id}/like")).unwrap().0;
        assert!(
            (footer[1] - first[1]).abs() < 1.0,
            "{footer:?} vs {first:?}"
        );
        for _ in 0..45 {
            rt.frame(1.0 / 60.0);
        }
        for action in ["like", "reply", "share", "more"] {
            assert!(
                rt.presented(&format!("post/{live_id}/{action}")).is_some(),
                "{action}"
            );
        }
        let like = rt.presented(&format!("post/{live_id}/like")).unwrap().0;
        assert!((footer[1] - like[1]).abs() < 1.0, "{footer:?} vs {like:?}");
        assert_eq!(rt.state.feed.as_ref().unwrap().posts.len(), 1);
    }
}
