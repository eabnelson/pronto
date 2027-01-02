//! How Zo Feed's apps reach a workspace: through the Zo Feed web app, which signs people in
//! with Zo and forwards each action to the workspace's own server as them.
//!
//! In the browser the page is served by that web app, so requests go to the same origin and
//! carry its sign-in cookie. The Mac app signs in through the browser ([`sign_in`]) and sends
//! the token it gets back as `Authorization: Bearer`; when the web app renews the Zo sign-in
//! inside it, the reply carries the new token ([`Reply::token`]) and the app keeps that one.
//!
//! [`send`] runs one request off the UI thread (a worker thread natively, `fetch` in the
//! browser) and hands the reply to a callback, which lands it in the app's state.

#![forbid(unsafe_code)]

use serde::Deserialize;
use serde_json::{Value, json};

#[cfg(not(target_arch = "wasm32"))]
pub mod sign_in;
mod transport;

#[cfg(not(target_arch = "wasm32"))]
pub use transport::{fetch_bytes, fetch_bytes_with_server, fetch_media_with_server};
pub use transport::{put_bytes, send};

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
    /// Optional HTTP `Server-Timing` header forwarded from the gateway and Zo server.
    pub server_timing: Option<String>,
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
            Problem::Unreachable(why) => write!(f, "The Cloud can't be reached ({why})."),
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

pub const WEB_SIGN_IN: &str = "/api/auth/start?next=/";

pub fn sign_out_request() -> Request {
    Request {
        method: "POST",
        path: "/api/auth/sign-out".into(),
        body: Some("{}".into()),
    }
}

pub fn session_request() -> Request {
    Request {
        method: "GET",
        path: "/api/session".into(),
        body: None,
    }
}

/// Rediscover adapters after an owner has finished installing one.
pub fn refresh_session_request() -> Request {
    Request {
        path: "/api/session?refresh=1".into(),
        ..session_request()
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
    request_with_versions(workspace, action, input, known_digest, None)
}

pub fn request_with_versions(
    workspace: &str,
    action: &str,
    input: Value,
    known_digest: Option<&str>,
    versions: Option<&[Value]>,
) -> Request {
    page_request(workspace, action, input, known_digest, versions, None)
}

pub fn page_request(
    workspace: &str,
    action: &str,
    input: Value,
    known_digest: Option<&str>,
    versions: Option<&[Value]>,
    directory: Option<&str>,
) -> Request {
    let mut body = json!({ "studioId": workspace, "actionId": action, "input": input });
    if let Some(directory) = directory {
        body["knownDirectory"] = json!(directory);
    }
    if let Some(versions) = versions {
        body["knownPosts"] = json!(versions);
    }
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
    if reply.status == 401 {
        return Err(Problem::SignedOut);
    }
    let Ok(envelope) = serde_json::from_str::<Envelope>(&reply.body) else {
        return Err(Problem::Unreachable(format!("HTTP {}", reply.status)));
    };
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
