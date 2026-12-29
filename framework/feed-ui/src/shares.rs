//! Posts the iPhone share sheet is still sending.
//!
//! The sheet closes before its upload ends, and iOS can cut the rest short. It keeps a note of
//! each post in the shared Keychain, so the timeline shows the post finishing, and a post that
//! was cut off turns into one the person can retry instead of disappearing.
use crate::State;
use serde::{Deserialize, Serialize};

/// The sheet renews its note with every piece it sends, and no piece may take longer than this.
const SILENT_MS: i64 = 120_000;

/// Written by `PendingShare` in `ShareGateway.swift`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Share {
    id: String,
    origin: String,
    workspace_id: String,
    space_id: String,
    text: String,
    files: usize,
    /// Every file's id, or none until all of them are in the Cloud.
    artifacts: Vec<String>,
    failed: bool,
    updated_at: i64,
}

/// Shows this Cloud's shares and returns the ids the app now looks after, plus whether the
/// sheet is still sending any.
fn apply(s: &mut State, shares: Vec<Share>, now: i64) -> (Vec<String>, bool) {
    let mut taken = Vec::new();
    let mut sending = false;
    for share in shares {
        let Some(net) = &mut s.net else { break };
        if share.origin != net.server.origin || net.client.id() != Some(&share.workspace_id) {
            continue;
        }
        let arrived = |post: &feed_model::Post| post.client_id.as_deref() == Some(&share.id);
        if s.feed
            .as_ref()
            .is_some_and(|feed| feed.posts.iter().any(arrived))
        {
            taken.push(share.id);
            continue;
        }
        let over = share.failed || now.saturating_sub(share.updated_at) > SILENT_MS;
        let waiting = share.files.saturating_sub(share.artifacts.len());
        let error = over.then(|| {
            if waiting > 0 {
                "The files didn’t finish uploading. Share them again to post this."
            } else {
                "Delivery unconfirmed. Retry to check or send."
            }
            .to_owned()
        });
        let shown = net.client.adopt(
            &share.id,
            &share.space_id,
            share.text,
            share.artifacts,
            waiting,
            error,
        );
        if over {
            taken.push(share.id);
        } else {
            sending = true;
            if shown {
                crate::link::show_shared(s, &share.id, &share.space_id);
            }
        }
    }
    if !taken.is_empty()
        && let Some(net) = &mut s.net
    {
        crate::outbox::save(net);
    }
    (taken, sending)
}

#[cfg(target_os = "ios")]
const SERVICE: &str = "Zo Feed (pending shares)";

#[cfg(target_os = "ios")]
fn read() -> Vec<Share> {
    rune::credentials::Credentials::system()
        .read(SERVICE)
        .ok()
        .flatten()
        .and_then(|item| serde_json::from_slice(item.secret()).ok())
        .unwrap_or_default()
}

/// Looks for shares now, and again every two seconds while the sheet is sending one.
#[cfg(target_os = "ios")]
pub(crate) fn check(s: &mut State) {
    let Some(net) = &mut s.net else { return };
    if net.client.id().is_none() || std::mem::replace(&mut net.checking_shares, true) {
        return;
    }
    let (generation, handle) = (net.generation, net.handle.clone());
    crate::outbox::run(move || {
        let shares = read();
        handle.update_if(move |s, _| {
            let Some(net) = &mut s.net else { return false };
            net.checking_shares = false;
            if net.generation != generation || shares.is_empty() || s.feed.is_none() {
                return false;
            }
            let (taken, sending) = apply(s, shares, crate::link::now_ms());
            if !taken.is_empty()
                && let Some(net) = &s.net
            {
                // After the save queued by `apply`, so the post is never in neither place.
                crate::outbox::once_saved(net, move || {
                    forget(|share| taken.contains(&share.id));
                });
            }
            if sending && let Some(net) = &s.net {
                let handle = net.handle.clone();
                let _ = rune::task::spawn_after(
                    "zo-feed-shares",
                    std::time::Duration::from_secs(2),
                    move || {
                        handle.update_if(|s, _| {
                            check(s);
                            false
                        });
                    },
                );
            }
            true
        });
    });
}

#[cfg(target_os = "ios")]
fn forget(done: impl Fn(&Share) -> bool) {
    let store = rune::credentials::Credentials::system();
    let mut shares = read();
    shares.retain(|share| !done(share));
    let _ = if shares.is_empty() {
        store.delete(SERVICE)
    } else {
        let bytes = serde_json::to_vec(&shares).unwrap_or_default();
        store.write(SERVICE, "posts", &bytes)
    };
}

/// Signing out also forgets what the sheet was sending. The sheet never writes it back.
#[cfg(target_os = "ios")]
pub(crate) fn clear() {
    crate::outbox::run(|| forget(|_| true));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::link::Net;
    use serde_json::json;

    fn share(id: &str, files: usize, updated_at: i64) -> Share {
        // The same bytes the Swift encoder writes.
        serde_json::from_value(json!({
            "id": id, "origin": "https://app.example.test", "workspaceId": "sample",
            "spaceId": "home", "text": "Example", "files": files, "artifacts": [],
            "failed": false, "updatedAt": updated_at,
        }))
        .unwrap()
    }

    fn state() -> State {
        let app = rune::App::new(crate::spec("Feed"));
        let mut net = Net::new(app.handle(), "https://app.example.test".into());
        net.client.reset(Some("sample".into()));
        let mut s = State::sample();
        s.feed.as_mut().unwrap().posts.clear();
        s.net = Some(net);
        s
    }

    #[test]
    fn a_share_is_shown_while_it_finishes_and_leaves_once_the_post_arrives() {
        let mut s = state();
        let now = 1_000_000;
        let mut other = share("other", 0, now);
        other.workspace_id = "another".into();
        let shares = vec![share("one", 2, now), other];
        assert_eq!(apply(&mut s, shares, now), (vec![], true));
        assert_eq!(s.submissions().len(), 1);
        assert!(s.submissions()[0].error.is_none());
        assert_eq!(s.sending_label("one"), "Finishing uploads…");
        // The app must not send a post that the sheet is still sending.
        let client = &mut s.net.as_mut().unwrap().client;
        assert!(client.retry("one").is_none());
        client.dismiss_failed("one");
        assert_eq!(s.submissions().len(), 1);
        let mut rt = rune::Runtime::new(s, crate::view, (390.0, 844.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);
        assert!(rt.presented("sending/one").is_some());

        let feed = State::sample().feed.unwrap();
        let mut post = feed.posts[0].clone();
        post.client_id = Some("one".into());
        rt.state.feed.as_mut().unwrap().posts.push(post);
        let (taken, sending) = apply(&mut rt.state, vec![share("one", 2, now)], now);
        assert_eq!((taken, sending), (vec!["one".to_owned()], false));
    }

    #[test]
    fn a_share_that_was_cut_off_can_be_retried_only_with_all_its_files() {
        let mut s = state();
        let now = 1_000_000;
        apply(
            &mut s,
            vec![share("text", 0, now), share("photos", 2, now)],
            now,
        );
        let later = now + SILENT_MS + 1;
        let mut uploaded = share("uploaded", 1, later);
        uploaded.artifacts = vec!["file".into()];
        uploaded.failed = true;
        let shares = vec![share("text", 0, now), share("photos", 2, now), uploaded];
        let (taken, sending) = apply(&mut s, shares, later);
        assert_eq!(taken, ["text", "photos", "uploaded"]);
        assert!(!sending);
        assert!(s.submissions().iter().all(|item| item.error.is_some()));
        let client = &mut s.net.as_mut().unwrap().client;
        assert!(client.retry("photos").is_none());
        for id in ["text", "uploaded"] {
            let body = client.retry(id).unwrap().body.unwrap();
            assert!(body.contains(&format!("\"clientId\":\"{id}\"")));
        }
        s.rewrite_submission("photos");
        assert_eq!(s.composer.as_ref().unwrap().text.text, "Example");
        assert!(s.submissions().iter().all(|item| item.id != "photos"));
    }
}
