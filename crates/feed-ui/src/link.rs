//! The app's link to a real workspace: signing in, reading the feed, and sending likes and
//! votes. Every request runs off the UI thread through `feed_client`; its answer comes back
//! through the app's handle and lands here, on the UI thread.
//!
//! The sample workspace has no link: likes and votes stay on the screen.

use feed_client::{Problem, Reply, Server, Session};
use rune::{AppHandle, Tx};

use crate::State;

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
    /// Signed in, but no approved workspace has Zo Feed set up.
    NotSetUp,
    /// Reading the workspace; the feed refreshes on its own.
    Live,
    /// The last read failed. What was read before stays on screen.
    Offline(String),
}

/// How often an open feed asks whether anything changed. The answer is a few bytes when
/// nothing did.
const REFRESH: std::time::Duration = std::time::Duration::from_secs(15);

/// Talking to the Zo Feed web app.
pub struct Net {
    pub handle: AppHandle<State>,
    pub server: Server,
    pub session: Option<Session>,
    pub workspace: Option<String>,
    digest: Option<String>,
    /// Bumped by each feed read, so an older answer never replaces a newer one.
    seq: u64,
    /// Bumped each time a refresh is scheduled, so only the latest one runs.
    timer: u64,
    /// Likes and votes sent and not answered yet; their marks stay until a read after them.
    pending_actions: usize,
}

impl Net {
    pub fn new(handle: AppHandle<State>, origin: String) -> Net {
        Net {
            handle,
            server: Server {
                origin,
                token: None,
            },
            session: None,
            workspace: None,
            digest: None,
            seq: 0,
            timer: 0,
            pending_actions: 0,
        }
    }
}

/// Where the Mac keeps its token: one Keychain item per Zo Feed address.
#[cfg(not(target_arch = "wasm32"))]
fn keychain_service(origin: &str) -> String {
    format!("Zo Feed ({origin})")
}

/// Starts the link: the saved token, then who is signed in, then the feed.
pub fn start(s: &mut State) {
    let Some(net) = &s.net else { return };
    s.link = Link::Connecting;
    #[cfg(not(target_arch = "wasm32"))]
    {
        let handle = net.handle.clone();
        let service = keychain_service(&net.server.origin);
        // The Keychain can block (an unlock prompt), so it is read off the UI thread.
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

fn read_session(s: &mut State) {
    let Some(net) = &s.net else { return };
    let handle = net.handle.clone();
    feed_client::send(&net.server, feed_client::session_request(), move |reply| {
        handle.update(move |s, tx| on_session(s, reply, tx));
    });
}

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
    // The workspace chosen before, if it is still there; else the first with Zo Feed.
    let ready = |id: &str| session.workspaces.iter().any(|w| w.id == id && w.ready);
    let chosen = net.workspace.clone().filter(|id| ready(id)).or_else(|| {
        session
            .workspaces
            .iter()
            .find(|w| w.ready)
            .map(|w| w.id.clone())
    });
    net.session = Some(session);
    net.workspace = chosen.clone();
    if chosen.is_none() {
        s.link = Link::NotSetUp;
        return;
    }
    tx.instant();
    read_feed(s);
}

/// Reads the feed now: the first read, a refresh, or a read after a like or a vote.
pub fn read_feed(s: &mut State) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    net.seq += 1;
    let seq = net.seq;
    let handle = net.handle.clone();
    let request = feed_client::feed_request(&workspace, net.digest.as_deref());
    feed_client::send(&net.server, request, move |reply| {
        handle.update_if(move |s, tx| {
            if s.net.as_ref().is_none_or(|n| n.seq != seq) {
                return false;
            }
            on_feed(s, reply, tx);
            true
        });
    });
}

fn on_feed(s: &mut State, reply: Result<Reply, String>, tx: &mut Tx) {
    let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
        keep_renewed_token(s, &reply);
        feed_client::parse_feed(&reply)
    });
    match result {
        Ok((state, digest)) => {
            let first = s.feed.is_none() || s.link != Link::Live;
            if let Some(net) = &mut s.net {
                net.digest = digest;
                if net.pending_actions == 0 {
                    // The server's answer now includes every like and vote made here.
                    s.liked.clear();
                    s.votes.clear();
                }
            }
            if let Some(state) = state {
                s.feed = Some(state);
                crate::photos::want(s);
            }
            s.now_ms = now_ms();
            s.link = Link::Live;
            if first {
                tx.instant();
            }
        }
        Err(problem) => offline(s, &problem),
    }
    schedule_refresh(s);
}

fn schedule_refresh(s: &mut State) {
    let Some(net) = &mut s.net else { return };
    net.timer += 1;
    let (timer, handle) = (net.timer, net.handle.clone());
    let wait = rune::task::spawn_after("zo-feed-refresh", REFRESH, move || {
        handle.update_if(move |s, _| {
            if s.net.as_ref().is_none_or(|n| n.timer != timer)
                || !matches!(s.link, Link::Live | Link::Offline(_))
            {
                return false;
            }
            read_feed(s);
            false
        });
    });
    if let Err(e) = wait {
        eprintln!("zo-feed: couldn't schedule a refresh: {e}");
    }
}

fn offline(s: &mut State, problem: &Problem) {
    match problem {
        Problem::SignedOut => signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into())),
        other => s.link = Link::Offline(other.to_string()),
    }
}

fn signed_out(s: &mut State, problem: Option<String>) {
    if let Some(net) = &mut s.net {
        net.session = None;
        net.digest = None;
        net.timer += 1;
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
    s.link = Link::SignedOut { problem };
}

/// The web app renewed the Zo sign-in inside the token: keep the new one, here and in the
/// Keychain, since the old one stops working.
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
/// In the browser: the web app's own sign-in, which returns to this page.
pub fn sign_in(s: &mut State, tx: &mut Tx) {
    let Some(net) = &s.net else { return };
    #[cfg(target_arch = "wasm32")]
    {
        let _ = net;
        tx.open_url_same_tab("/api/auth/start").ok();
    }
    #[cfg(not(target_arch = "wasm32"))]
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

/// Sends a like or an unlike. The heart already shows it; a refusal takes it back.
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

/// Sends a vote, or takes one back. The poll already shows it; a refusal takes it back.
pub fn vote(s: &mut State, widget_id: &str, choice: Option<&str>) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.workspace.clone() else {
        return;
    };
    let request = feed_client::vote_request(&workspace, widget_id, choice);
    send_action(net, request, {
        let widget_id = widget_id.to_owned();
        move |s: &mut State| {
            s.votes.remove(&widget_id);
        }
    });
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
                Ok(_) => read_feed(s),
                Err(Problem::SignedOut) => {
                    signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()))
                }
                Err(problem) => {
                    undo(s);
                    s.notice = Some(problem.to_string());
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
