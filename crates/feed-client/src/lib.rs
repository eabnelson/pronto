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

use feed_model::{
    ActorAccess, FeedState, LikesPage, SearchHit, SpaceAccessGraph, ThreadData, WidgetDefinition,
    WorkspaceTag,
};
use serde::Deserialize;
use serde_json::{Value, json};

pub mod live;
#[cfg(not(target_arch = "wasm32"))]
pub mod sign_in;
pub mod snapshot;
mod transport;

#[cfg(not(target_arch = "wasm32"))]
pub use transport::{fetch_bytes, fetch_bytes_with_server};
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
            Problem::Unreachable(why) => write!(f, "Pronto can't be reached ({why})."),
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
    request_with_versions(workspace, action, input, known_digest, None)
}

fn request_with_versions(
    workspace: &str,
    action: &str,
    input: Value,
    known_digest: Option<&str>,
    versions: Option<&[Value]>,
) -> Request {
    let mut body = json!({ "studioId": workspace, "actionId": action, "input": input });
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
    feed_request_with(workspace, None, None, known_digest)
}

/// Feed read with optional Topic filter and pagination cursor (`before`).
pub fn feed_request_with(
    workspace: &str,
    topic: Option<&str>,
    before: Option<&str>,
    known_digest: Option<&str>,
) -> Request {
    page_request(workspace, topic, before, known_digest, None)
}

pub fn page_request(
    workspace: &str,
    topic: Option<&str>,
    before: Option<&str>,
    known_digest: Option<&str>,
    versions: Option<&[Value]>,
) -> Request {
    let mut input = json!({ "mode": "latest", "postFilter": "all", "includeDeleted": true });
    if let Some(topic) = topic {
        input["topic"] = json!(topic);
    }
    if let Some(before) = before {
        input["before"] = json!(before);
    }
    request_with_versions(
        workspace,
        "studio.state.read",
        input,
        known_digest,
        versions,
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

/// Read one Post with its entire conversation thread.
pub fn thread_request(workspace: &str, post_id: &str, known_digest: Option<&str>) -> Request {
    action_request(
        workspace,
        "studio.post.thread.read",
        json!({ "postId": post_id }),
        known_digest,
    )
}

pub fn parse_thread(reply: &Reply) -> Result<(Option<ThreadData>, Option<String>), Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, digest } => serde_json::from_value(data)
            .map(|thread| (Some(thread), digest))
            .map_err(|e| Problem::Refused(format!("Couldn't read that thread: {e}"))),
        Answer::Unchanged { digest } => Ok((None, digest)),
    }
}

/// One key per submission, reused if the first attempt loses its response.
pub fn new_client_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Create a new Post or reply, optionally with attached files and native widgets.
pub fn create_post_request(
    workspace: &str,
    client_id: &str,
    text: &str,
    destination_id: Option<&str>,
    parent_id: Option<&str>,
    artifact_ids: &[String],
    widgets: &[WidgetDefinition],
) -> Request {
    let mut input = json!({ "text": text, "clientId": client_id });
    if let Some(dest) = destination_id {
        input["destinationId"] = json!(dest);
    }
    if let Some(parent) = parent_id {
        input["parentId"] = json!(parent);
    }
    if !artifact_ids.is_empty() {
        input["artifactIds"] = json!(artifact_ids);
    }
    if !widgets.is_empty() {
        input["widgets"] = json!(widgets);
    }
    action_request(workspace, "studio.post.create", input, None)
}

/// Reserve an upload slot for one file headed to a Space.
pub fn upload_prepare_request(
    workspace: &str,
    space_id: &str,
    size: usize,
    mime_type: &str,
) -> Request {
    action_request(
        workspace,
        "artifact.upload.prepare",
        json!({
            "resourceId": space_id,
            "payload": { "size": size, "mimeType": mime_type }
        }),
        None,
    )
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedUpload {
    pub upload_intent_id: String,
    pub upload_url: String,
}

pub fn parse_upload_prepare(reply: &Reply) -> Result<PreparedUpload, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => serde_json::from_value(data)
            .map_err(|e| Problem::Refused(format!("Couldn't start upload: {e}"))),
        Answer::Unchanged { .. } => Err(Problem::Refused("Couldn't start upload.".into())),
    }
}

/// Finalize a file upload after PUTting its bytes.
pub fn upload_complete_request(
    workspace: &str,
    space_id: &str,
    upload_intent_id: &str,
    name: &str,
) -> Request {
    action_request(
        workspace,
        "artifact.upload.complete",
        json!({
            "resourceId": space_id,
            "payload": {
                "uploadIntentId": upload_intent_id,
                "name": name,
                "kind": "uploaded_file"
            }
        }),
        None,
    )
}

pub fn parse_upload_complete(reply: &Reply) -> Result<String, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => data
            .get("artifactId")
            .or_else(|| data.get("id"))
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| Problem::Refused("Upload finished without an artifact id.".into())),
        Answer::Unchanged { .. } => Err(Problem::Refused("Upload didn't complete.".into())),
    }
}

/// Edit an existing Post's text.
pub fn update_post_request(workspace: &str, post_id: &str, revision: u32, text: &str) -> Request {
    action_request(
        workspace,
        "studio.post.update",
        json!({ "postId": post_id, "revision": revision, "text": text }),
        None,
    )
}

/// Delete a Post and its replies.
pub fn delete_post_request(workspace: &str, post_id: &str) -> Request {
    action_request(
        workspace,
        "studio.post.delete",
        json!({ "postId": post_id }),
        None,
    )
}

/// Move a root Post to another Space.
pub fn move_post_request(workspace: &str, post_id: &str, destination_id: &str) -> Request {
    action_request(
        workspace,
        "studio.post.move",
        json!({ "postId": post_id, "destinationId": destination_id }),
        None,
    )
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

/// Who liked a Post.
pub fn likes_request(workspace: &str, post_id: &str, after: Option<&str>) -> Request {
    let mut input = json!({ "postId": post_id });
    if let Some(cursor) = after {
        input["after"] = json!(cursor);
    }
    action_request(workspace, "studio.post.likes.read", input, None)
}

pub fn parse_likes(reply: &Reply) -> Result<LikesPage, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => serde_json::from_value(data)
            .map_err(|e| Problem::Refused(format!("Couldn't read likes: {e}"))),
        Answer::Unchanged { .. } => Ok(LikesPage {
            actors: Vec::new(),
            next_cursor: None,
        }),
    }
}

/// Vote in a poll, or take the vote back (`None`).
pub fn vote_request(workspace: &str, widget_id: &str, choice: Option<&str>) -> Request {
    widget_respond_request(
        workspace,
        widget_id,
        json!({ "operation": "vote", "choiceId": choice }),
    )
}

/// Answer any native widget (`vote`, `choose`, `check`, `add`, `rsvp`, `decide`, `submit`).
pub fn widget_respond_request(workspace: &str, widget_id: &str, mutation: Value) -> Request {
    action_request(
        workspace,
        "studio.widget.respond",
        json!({ "widgetId": widget_id, "mutation": mutation }),
        None,
    )
}

/// Update a widget's definition (e.g. close responses or pick a schedule time).
pub fn widget_update_request(
    workspace: &str,
    artifact_id: &str,
    base_version_id: &str,
    definition: &WidgetDefinition,
) -> Request {
    action_request(
        workspace,
        "studio.widget.update",
        json!({
            "artifactId": artifact_id,
            "baseVersionId": base_version_id,
            "definition": definition,
        }),
        None,
    )
}

/// Mark one notification read, or all notifications when `notification_id` is `None`.
pub fn notification_read_request(workspace: &str, notification_id: Option<&str>) -> Request {
    let input = match notification_id {
        Some(id) => json!({ "notificationId": id }),
        None => json!({}),
    };
    action_request(workspace, "studio.notification.read", input, None)
}

/// Set a Space's notification level: `"all"`, `"default"`, or `"off"`.
pub fn space_notification_level_request(workspace: &str, actor_id: &str, level: &str) -> Request {
    action_request(
        workspace,
        "studio.notification.settings.update",
        json!({ "actorId": actor_id, "level": level }),
        None,
    )
}

/// Create a new Space.
pub fn create_space_request(
    workspace: &str,
    name: &str,
    description: &str,
    links: &[String],
) -> Request {
    action_request(
        workspace,
        "studio.space.create",
        json!({ "name": name, "description": description, "links": links }),
        None,
    )
}

/// Update an existing Space.
pub fn update_space_request(
    workspace: &str,
    actor_id: &str,
    name: &str,
    description: &str,
    links: &[String],
    archived: bool,
) -> Request {
    action_request(
        workspace,
        "studio.space.update",
        json!({
            "actorId": actor_id,
            "name": name,
            "description": description,
            "links": links,
            "archived": archived,
        }),
        None,
    )
}

/// Delete a Space (owner/manager only, non-Home).
pub fn delete_space_request(workspace: &str, actor_id: &str) -> Request {
    action_request(
        workspace,
        "studio.space.delete",
        json!({ "actorId": actor_id }),
        None,
    )
}

/// List workspace tags (Zo's own tags, most used first).
pub fn tag_list_request(workspace: &str) -> Request {
    action_request(workspace, "studio.tag.list", json!({}), None)
}

pub fn parse_tags(reply: &Reply) -> Result<Vec<WorkspaceTag>, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => {
            let tags = data
                .get("tags")
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new()));
            serde_json::from_value(tags)
                .map_err(|e| Problem::Refused(format!("Couldn't read workspace tags: {e}")))
        }
        Answer::Unchanged { .. } => Ok(Vec::new()),
    }
}

/// Create or update a Topic.
pub fn topic_save_request(
    workspace: &str,
    topic_id: Option<&str>,
    name: &str,
    tags: &[String],
) -> Request {
    let mut input = json!({ "name": name, "tags": tags });
    if let Some(id) = topic_id {
        input["topicId"] = json!(id);
    }
    action_request(workspace, "studio.topic.save", input, None)
}

/// Delete a Topic.
pub fn topic_delete_request(workspace: &str, topic_id: &str) -> Request {
    action_request(
        workspace,
        "studio.topic.delete",
        json!({ "topicId": topic_id }),
        None,
    )
}

/// Search Spaces, people, agents, Posts and Zo resources on the server.
pub fn reference_search_request(workspace: &str, query: &str) -> Request {
    action_request(
        workspace,
        "studio.reference.search",
        json!({ "query": query }),
        None,
    )
}

pub fn parse_search(reply: &Reply) -> Result<Vec<SearchHit>, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => {
            let items = data
                .get("results")
                .or_else(|| data.get("references"))
                .cloned()
                .unwrap_or(data);
            Ok(serde_json::from_value(items).unwrap_or_default())
        }
        Answer::Unchanged { .. } => Ok(Vec::new()),
    }
}

/// Read who is in a Space (Editors & Viewers).
pub fn space_access_read_request(workspace: &str, space_id: &str) -> Request {
    action_request(
        workspace,
        "studio.space.access.read",
        json!({ "actorId": space_id }),
        None,
    )
}

pub fn parse_space_access(reply: &Reply) -> Result<SpaceAccessGraph, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => {
            let graph = data.get("graph").cloned().unwrap_or(data);
            serde_json::from_value(graph)
                .map_err(|e| Problem::Refused(format!("Couldn't read who is in this Space: {e}")))
        }
        Answer::Unchanged { .. } => Ok(SpaceAccessGraph::default()),
    }
}

/// Set a person or agent's role in a Space (`Some("editor")`, `Some("viewer")`, or `None` to remove).
pub fn space_access_set_request(
    workspace: &str,
    space_id: &str,
    actor_id: &str,
    role: Option<&str>,
) -> Request {
    action_request(
        workspace,
        "studio.space.access.set",
        json!({ "spaceId": space_id, "actorId": actor_id, "role": role }),
        None,
    )
}

/// Read which Spaces one person or agent edits and views.
pub fn actor_access_read_request(workspace: &str, actor_id: &str) -> Request {
    action_request(
        workspace,
        "studio.access.read",
        json!({ "actorId": actor_id }),
        None,
    )
}

pub fn parse_actor_access(reply: &Reply) -> Result<ActorAccess, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => serde_json::from_value(data)
            .map_err(|e| Problem::Refused(format!("Couldn't read their Spaces: {e}"))),
        Answer::Unchanged { .. } => Ok(ActorAccess::default()),
    }
}

/// Set a person or agent's everywhere role (`Some("editor")`, `Some("viewer")`, or `None`).
pub fn actor_access_everywhere_set_request(
    workspace: &str,
    actor_id: &str,
    role: Option<&str>,
) -> Request {
    action_request(
        workspace,
        "studio.access.everywhere.set",
        json!({ "actorId": actor_id, "role": role }),
        None,
    )
}

/// One-time setup details returned when creating a local or external MCP agent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CreatedLocalAgent {
    pub id: String,
    pub name: String,
    pub handle: String,
    pub runtime: String,
    pub token: String,
    pub endpoint: Option<String>,
    pub mcp_url: Option<String>,
}

/// Register a local or external MCP agent (workspace owners only).
pub fn create_local_agent_request(workspace: &str, name: &str, runtime: &str) -> Request {
    action_request(
        workspace,
        "cloud.local_agent.create",
        json!({
            "name": name,
            "runtime": runtime,
            "everywhereRole": "editor",
        }),
        None,
    )
}

pub fn parse_created_local_agent(reply: &Reply) -> Result<CreatedLocalAgent, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => {
            let agent = data.get("agent").unwrap_or(&data);
            let id = agent
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            let name = agent
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            let handle = agent
                .get("handle")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            let runtime = agent
                .get("runtime")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            let token = data
                .get("token")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            if token.is_empty() {
                return Err(Problem::Refused(
                    "The server did not return a setup token for this agent.".into(),
                ));
            }
            let endpoint = data
                .get("endpoint")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            let mcp_url = data
                .get("mcpUrl")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            Ok(CreatedLocalAgent {
                id,
                name,
                handle,
                runtime,
                token,
                endpoint,
                mcp_url,
            })
        }
        Answer::Unchanged { .. } => Err(Problem::Refused("Could not create agent.".into())),
    }
}

/// One-time token and endpoint returned when creating a messaging channel (`cloud.channel.create`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CreatedChannel {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub trigger_tag: String,
    pub agent_name: String,
    pub fallback_agent_name: Option<String>,
    pub token: String,
    pub endpoint: Option<String>,
    pub slack_events_url: Option<String>,
}

#[allow(clippy::too_many_arguments)]
pub fn create_channel_request(
    workspace: &str,
    kind: &str,
    name: &str,
    trigger_tag: &str,
    agent_id: &str,
    fallback_agent_id: Option<&str>,
    slack_bot_token: Option<&str>,
    slack_signing_secret: Option<&str>,
) -> Request {
    let mut payload = serde_json::Map::new();
    payload.insert("kind".into(), json!(kind));
    if !name.is_empty() {
        payload.insert("name".into(), json!(name));
    }
    payload.insert("triggerTag".into(), json!(trigger_tag));
    payload.insert("agentId".into(), json!(agent_id));
    if let Some(fb) = fallback_agent_id.filter(|s| !s.is_empty()) {
        payload.insert("fallbackAgentId".into(), json!(fb));
    }
    if let Some(tok) = slack_bot_token.filter(|s| !s.is_empty()) {
        payload.insert("slackBotToken".into(), json!(tok));
    }
    if let Some(sec) = slack_signing_secret.filter(|s| !s.is_empty()) {
        payload.insert("slackSigningSecret".into(), json!(sec));
    }
    action_request(
        workspace,
        "cloud.channel.create",
        Value::Object(payload),
        None,
    )
}

pub fn parse_created_channel(reply: &Reply) -> Result<CreatedChannel, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => {
            let ch = data.get("channel").unwrap_or(&data);
            let token = data
                .get("token")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            if token.is_empty() {
                return Err(Problem::Refused(
                    "The server did not return a setup token for this channel.".into(),
                ));
            }
            Ok(CreatedChannel {
                id: ch
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                kind: ch
                    .get("kind")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                name: ch
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                trigger_tag: ch
                    .get("triggerTag")
                    .and_then(Value::as_str)
                    .unwrap_or("@pronto")
                    .to_owned(),
                agent_name: ch
                    .get("agentName")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                fallback_agent_name: ch
                    .get("fallbackAgentName")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
                token,
                endpoint: data
                    .get("endpoint")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
                slack_events_url: data
                    .get("slackEventsUrl")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
            })
        }
        Answer::Unchanged { .. } => Err(Problem::Refused("Could not create channel.".into())),
    }
}

pub fn update_channel_request(
    workspace: &str,
    channel_id: &str,
    paused: Option<bool>,
    trigger_tag: Option<&str>,
    agent_id: Option<&str>,
    fallback_agent_id: Option<Option<&str>>,
) -> Request {
    let mut payload = serde_json::Map::new();
    payload.insert("channelId".into(), json!(channel_id));
    if let Some(p) = paused {
        payload.insert("paused".into(), json!(p));
    }
    if let Some(t) = trigger_tag {
        payload.insert("triggerTag".into(), json!(t));
    }
    if let Some(a) = agent_id {
        payload.insert("agentId".into(), json!(a));
    }
    if let Some(fb) = fallback_agent_id {
        payload.insert("fallbackAgentId".into(), json!(fb));
    }
    action_request(
        workspace,
        "cloud.channel.update",
        Value::Object(payload),
        None,
    )
}

pub fn delete_channel_request(workspace: &str, channel_id: &str) -> Request {
    action_request(
        workspace,
        "cloud.channel.delete",
        json!({ "channelId": channel_id }),
        None,
    )
}

#[derive(Debug, Clone)]
pub struct RotatedChannelToken {
    pub channel_id: String,
    pub token: String,
    pub endpoint: Option<String>,
}

pub fn rotate_channel_token_request(workspace: &str, channel_id: &str) -> Request {
    action_request(
        workspace,
        "cloud.channel.rotate_token",
        json!({ "channelId": channel_id }),
        None,
    )
}

pub fn parse_rotated_channel_token(reply: &Reply) -> Result<RotatedChannelToken, Problem> {
    match parse_answer(reply)? {
        Answer::Data { data, .. } => {
            let token = data
                .get("token")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            if token.is_empty() {
                return Err(Problem::Refused(
                    "The server did not return a channel token.".into(),
                ));
            }
            Ok(RotatedChannelToken {
                channel_id: data
                    .get("channelId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                token,
                endpoint: data
                    .get("endpoint")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
            })
        }
        Answer::Unchanged { .. } => Err(Problem::Refused("Could not rotate channel token.".into())),
    }
}

pub fn link_channel_contact_request(
    workspace: &str,
    contact_id: &str,
    person_id: Option<&str>,
) -> Request {
    action_request(
        workspace,
        "cloud.channel.contact.link",
        json!({ "contactId": contact_id, "personId": person_id }),
        None,
    )
}

pub fn toggle_channel_notification_request(workspace: &str, id: &str, enabled: bool) -> Request {
    action_request(
        workspace,
        "cloud.channel.notification.toggle",
        json!({ "id": id, "enabled": enabled }),
        None,
    )
}

/// Open Graph / oEmbed metadata returned by `POST /api/studio/link-preview`.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub site_name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub author_handle: Option<String>,
    #[serde(default)]
    pub author_avatar: Option<String>,
    #[serde(default)]
    pub media_kind: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub quote_author: Option<String>,
    #[serde(default)]
    pub quote_text: Option<String>,
    #[serde(default)]
    pub action_label: Option<String>,
    #[serde(default)]
    pub unavailable: bool,
}

/// Request Open Graph metadata for a public link shown in a Post.
pub fn link_preview_request(url: &str) -> Request {
    Request {
        method: "POST",
        path: "/api/studio/link-preview".into(),
        body: Some(json!({ "url": url }).to_string()),
    }
}

pub fn parse_link_preview(reply: &Reply) -> Result<LinkPreview, Problem> {
    if reply.status == 401 {
        return Err(Problem::SignedOut);
    }
    if !(200..300).contains(&reply.status) {
        return Err(Problem::Refused(format!(
            "Link preview returned HTTP {}.",
            reply.status
        )));
    }
    serde_json::from_str(&reply.body)
        .map_err(|e| Problem::Refused(format!("Couldn't read link preview: {e}")))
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

    #[test]
    fn reads_created_local_agent() {
        let body = json!({
            "ok": true,
            "value": {
                "status": "ok",
                "data": {
                    "agent": { "id": "ext_1", "name": "Muse", "handle": "muse", "runtime": "muse" },
                    "token": "zfagent_example123",
                    "endpoint": "https://zo-feed-sample.example.test",
                    "mcpUrl": "https://zo-feed-sample.example.test/mcp"
                }
            }
        });
        let created = parse_created_local_agent(&reply(200, &body.to_string())).unwrap();
        assert_eq!(created.name, "Muse");
        assert_eq!(created.handle, "muse");
        assert_eq!(created.token, "zfagent_example123");
        assert_eq!(
            created.mcp_url.as_deref(),
            Some("https://zo-feed-sample.example.test/mcp")
        );
    }

    #[test]
    fn reads_link_preview_metadata() {
        let preview = parse_link_preview(&reply(
            200,
            r#"{"url":"https://example.test/post","title":"Example Post","description":"A short summary.","siteName":"Example","kind":"video","author":"Alex","image":"data:image/png;base64,AAAA"}"#,
        ))
        .unwrap();
        assert_eq!(preview.title, "Example Post");
        assert_eq!(preview.site_name.as_deref(), Some("Example"));
        assert_eq!(preview.kind.as_deref(), Some("video"));
        assert_eq!(preview.image.as_deref(), Some("data:image/png;base64,AAAA"));
        assert!(!preview.unavailable);

        let x_preview = parse_link_preview(&reply(
            200,
            r#"{"url":"https://x.com/alex_rivera/status/123","title":"Post by Alex Rivera","description":"Shipped it","siteName":"X","kind":"post","author":"Alex Rivera","authorHandle":"@alex_rivera","authorAvatar":"data:image/jpeg;base64,BBBB","mediaKind":"video","publishedAt":"Mar 10, 2026","quoteAuthor":"Sam @sam","quoteText":"Context"}"#,
        ))
        .unwrap();
        assert_eq!(x_preview.author_handle.as_deref(), Some("@alex_rivera"));
        assert_eq!(
            x_preview.author_avatar.as_deref(),
            Some("data:image/jpeg;base64,BBBB")
        );
        assert_eq!(x_preview.media_kind.as_deref(), Some("video"));
        assert_eq!(x_preview.published_at.as_deref(), Some("Mar 10, 2026"));
        assert_eq!(x_preview.quote_author.as_deref(), Some("Sam @sam"));
        assert_eq!(x_preview.quote_text.as_deref(), Some("Context"));
    }
}
