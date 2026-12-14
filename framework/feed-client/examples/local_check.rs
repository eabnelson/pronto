//! Runs the Mac app's whole path against a local Zo Feed (`ZO_FEED_LOCAL=1`), whose sign-in
//! needs no Zo approval: sign in through the loopback listener, read the session and the feed
//! with the token, and like the newest Post.
//!
//! `cargo run -p feed-client --example local_check -- http://127.0.0.1:3100`
//!
//! It keeps the token in memory only. Don't seed the Mac app's Keychain item by hand: an
//! unsigned build reading an item it didn't write asks for the login keychain's password.

#![allow(clippy::expect_used)]

use std::sync::mpsc;

use feed_client::sign_in::SignIn;
use feed_client::{Reply, Request, Server};

fn send(server: &Server, request: Request) -> Reply {
    let (tx, rx) = mpsc::channel();
    feed_client::send(server, request, move |r| {
        tx.send(r).ok();
    });
    rx.recv().expect("an answer").expect("a reply")
}

fn main() {
    let origin = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "http://127.0.0.1:3100".into());
    let sign_in = SignIn::start(&origin).expect("listening");
    // Stands in for the browser: the local server sends it straight on to the listener.
    let url = sign_in.url.clone();
    std::thread::spawn(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .max_redirects(5)
            .build()
            .into();
        agent.get(&url).call().ok();
    });
    let token = sign_in.finish(&origin).expect("a token");
    println!("signed in: token of {} bytes", token.len());
    let server = Server {
        origin,
        token: Some(token),
    };

    let session = feed_client::parse_session(&send(&server, feed_client::session_request()))
        .expect("a session");
    println!("session: {:?}", session.person.as_ref().map(|p| &p.name));
    let workspace = session
        .workspaces
        .iter()
        .find(|w| w.ready)
        .expect("a ready workspace")
        .id
        .clone();

    let reply = send(&server, feed_client::feed_request(&workspace, None));
    let (state, digest) = feed_client::parse_feed(&reply).expect("a feed");
    let state = state.expect("a first read has data");
    println!(
        "feed: {} — {} Posts, {} actors",
        state.studio_name,
        state.posts.len(),
        state.actors.len()
    );
    let again = send(
        &server,
        feed_client::feed_request(&workspace, digest.as_deref()),
    );
    println!(
        "read again with its digest: unchanged = {}",
        feed_client::parse_feed(&again).expect("a feed").0.is_none()
    );

    if let Some(post) = state.posts.first() {
        let reply = send(
            &server,
            feed_client::like_request(&workspace, &post.id, !post.liked),
        );
        println!(
            "like: {:?}",
            feed_client::parse_answer(&reply).map(|_| "ok")
        );
        let (after, _) =
            feed_client::parse_feed(&send(&server, feed_client::feed_request(&workspace, None)))
                .expect("a feed");
        let after = after.expect("data");
        let now = after.post(&post.id).expect("the Post");
        println!(
            "liked: {} → {} ({} likes)",
            post.liked, now.liked, now.likes
        );
    }
}
