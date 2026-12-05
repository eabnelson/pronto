//! How Zo Feed's apps reach a workspace: through the Zo Feed web app, which signs people in
//! with Zo and forwards each action to the workspace's own server as them.
//!
//! In the browser the page is served by that web app, so requests go to the same origin and
//! carry its sign-in cookie. The Mac app signs in through the browser ([`sign_in`]) and sends
//! the token it gets back as `Authorization: Bearer`; when the web app renews the Zo sign-in
//! inside it, the reply carries the new token ([`Reply::token`]) and the app keeps that one.
//!
//! [`send`] runs one request off the UI thread (a pooled thread natively, `fetch` in the
//! browser) and hands the reply to a callback, which lands it in the app's state.

#![forbid(unsafe_code)]

use feed_model::FeedState;
use serde::Deserialize;
use serde_json::{Value, json};

#[cfg(not(target_arch = "wasm32"))]
pub mod sign_in;
mod transport;

#[cfg(not(target_arch = "wasm32"))]
pub use transport::fetch_bytes;
pub use transport::send;

/// The header the web app answers with when it renewed the app's token.
pub const TOKEN_HEADER: &str = "x-zo-feed-token";

/// Where the web app is (`https://…`, no trailing slash; empty in the browser, for the page's
/// own origin) and how to say who is asking.
#[derive(Clone, Debug, Default)]
pub struct Server {
    pub origin: String,
    /// The Mac or iPhone app's token; none in the browser, which sends its cookie.
    pub token: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Request {
    pub method: &'static str,
    pub path: String,
    pub body: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Reply {
    pub status: u16,
    pub body: String,
    /// A renewed token, to keep in place of the one sent.
    pub token: Option<String>,
}

/// Why a request got no usable answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// No answer: offline, the web app is down, or it sent something that isn't its JSON.
    Unreachable(String),
    /// The sign-in ended or was never made.
    SignedOut,
    /// The workspace's server refused, with its message.
    Refused(String),
}

impl std::fmt::Display for Problem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Problem::Unreachable(why) => write!(f, "Zo Feed can't be reached ({why})."),
            Problem::SignedOut => f.write_str("Sign in with Zo again."),
            Problem::Refused(message) => f.write_str(message),
        }
    }
}

/// Who is signed in and which of their workspaces have Zo Feed.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub signed_in: bool,
    #[serde(default)]
    pub person: Option<Person>,
    #[serde(default)]
    pub workspaces: Vec<Workspace>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Person {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    /// Zo Feed is set up there.
    #[serde(default)]
    pub ready: bool,
    /// The person owns it, so can set Zo Feed up.
    #[serde(default)]
    pub owner: bool,
}

pub fn session_request() -> Request {
    Request {
        method: "GET",
        path: "/api/session".into(),
        body: None,
    }
}

pub fn parse_session(reply: &Reply) -> Result<Session, Problem> {
    if reply.status == 401 {
        return Err(Problem::SignedOut);
    }
    serde_json::from_str(&reply.body)
        .map_err(|_| Problem::Unreachable(format!("HTTP {}", reply.status)))
}

/// One action in a workspace, as the web app's screens send it.
pub fn action_request(
    workspace: &str,
    action: &str,
    input: Value,
    known_digest: Option<&str>,
) -> Request {
    let mut body = json!({ "studioId": workspace, "actionId": action, "input": input });
    if let Some(digest) = known_digest {
        body["knownDigest"] = json!(digest);
    }
    Request {
        method: "POST",
        path: "/api/studio/actions".into(),
        body: Some(body.to_string()),
    }
}

/// An action's answer: its data, and the digest that lets the next read say "unchanged".
#[derive(Clone, Debug, PartialEq)]
pub enum Answer {
    Data { data: Value, digest: Option<String> },
    Unchanged { digest: Option<String> },
}

pub fn parse_answer(reply: &Reply) -> Result<Answer, Problem> {
    #[derive(Deserialize)]
    struct Envelope {
        #[serde(default)]
        ok: bool,
        #[serde(default)]
        unchanged: bool,
        digest: Option<String>,
        value: Option<Value>,
        error: Option<Value>,
        message: Option<String>,
    }
    let Ok(envelope) = serde_json::from_str::<Envelope>(&reply.body) else {
        return Err(Problem::Unreachable(format!("HTTP {}", reply.status)));
    };
    if reply.status == 401 {
        return Err(Problem::SignedOut);
    }
    if !envelope.ok {
        let message = match envelope.error {
            Some(Value::String(s)) => Some(s),
            Some(Value::Object(o)) => o
                .get("message")
                .or_else(|| o.get("code"))
                .and_then(Value::as_str)
                .map(str::to_owned),
            _ => None,
        };
        let message = message
            .or(envelope.message)
            .unwrap_or_else(|| "That didn't work.".into());
        return Err(if message.contains("Sign in") {
            Problem::SignedOut
        } else {
            Problem::Refused(message)
        });
    }
    if envelope.unchanged {
        return Ok(Answer::Unchanged {
            digest: envelope.digest,
        });
    }
    let data = envelope
        .value
        .and_then(|mut v| v.get_mut("data").map(Value::take))
        .unwrap_or(Value::Null);
    Ok(Answer::Data {
        data,
        digest: envelope.digest,
    })
}

/// What the feed screens read: everything, newest first, as the web app's Latest feed asks.
pub fn feed_request(workspace: &str, known_digest: Option<&str>) -> Request {
    action_request(
        workspace,
        "studio.state.read",
        json!({ "mode": "latest", "postFilter": "all", "includeDeleted": true }),
        known_digest,
    )
}

/// A feed read's answer: the new state, or `None` when nothing changed since `known_digest`.
pub fn parse_feed(reply: &Reply) -> Result<(Option<FeedState>, Option<String>), Problem> {
    match parse_answer(reply)? {
        Answer::Unchanged { digest } => Ok((None, digest)),
        Answer::Data { data, digest } => serde_json::from_value(data)
            .map(|state| (Some(state), digest))
            .map_err(|e| {
                Problem::Refused(format!(
                    "The feed came back in a shape this app can't read: {e}"
                ))
            }),
    }
}

/// Like or unlike a Post.
pub fn like_request(workspace: &str, post_id: &str, active: bool) -> Request {
    action_request(
        workspace,
        "studio.post.react",
        json!({ "postId": post_id, "kind": "like", "active": active }),
        None,
    )
}

/// Vote in a poll, or take the vote back (`None`).
pub fn vote_request(workspace: &str, widget_id: &str, choice: Option<&str>) -> Request {
    action_request(
        workspace,
        "studio.widget.respond",
        json!({ "widgetId": widget_id, "mutation": { "operation": "vote", "choiceId": choice } }),
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(status: u16, body: &str) -> Reply {
        Reply {
            status,
            body: body.into(),
            token: None,
        }
    }

    #[test]
    fn reads_the_feed_envelope() {
        let sample: Value = serde_json::from_str(feed_model::SAMPLE_FEED).unwrap();
        let body =
            json!({ "ok": true, "digest": "d1", "value": { "status": "ok", "data": sample } });
        let (state, digest) = parse_feed(&reply(200, &body.to_string())).unwrap();
        assert_eq!(digest.as_deref(), Some("d1"));
        assert!(!state.unwrap().posts.is_empty());

        let (state, digest) =
            parse_feed(&reply(200, r#"{"ok":true,"unchanged":true,"digest":"d1"}"#)).unwrap();
        assert!(state.is_none());
        assert_eq!(digest.as_deref(), Some("d1"));
    }

    #[test]
    fn says_why_a_request_failed() {
        assert_eq!(
            parse_answer(&reply(
                403,
                r#"{"ok":false,"error":{"code":"forbidden","message":"Only Editors can post here."}}"#
            )),
            Err(Problem::Refused("Only Editors can post here.".into()))
        );
        assert_eq!(
            parse_answer(&reply(
                401,
                r#"{"ok":false,"error":"Sign in with Zo again."}"#
            )),
            Err(Problem::SignedOut)
        );
        assert!(matches!(
            parse_answer(&reply(502, "<html>Bad gateway</html>")),
            Err(Problem::Unreachable(_))
        ));
    }

    #[test]
    fn reads_the_session() {
        let session = parse_session(&reply(
            200,
            r#"{"signedIn":true,"person":{"id":"usr_alex","name":"Alex Rivera"},"workspaces":[{"id":"wsp_sample","name":"Sample workspace","ready":true,"installed":true,"owner":true}]}"#,
        ))
        .unwrap();
        assert!(session.signed_in && session.workspaces[0].ready && session.workspaces[0].owner);
        assert!(
            !parse_session(&reply(200, r#"{"signedIn":false}"#))
                .unwrap()
                .signed_in
        );
    }
}
