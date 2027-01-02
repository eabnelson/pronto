//! The feed as a workspace server sends it (`cloud.bootstrap` and the reads after it), shared by
//! every Zo Feed client. Only what the clients draw is kept; fields the server adds later are
//! ignored, so an older client keeps reading a newer server.

#![forbid(unsafe_code)]

use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use zo_model::{default_true, null_default};

pub mod protocol;
pub use feed_widgets::*;
pub use zo_model::{
    Actor, ActorKind, Reference, ResourceStatus, SpaceResource, WorkspaceTag, calendar_badge,
    format_event_time, parse_iso_ms, relative_time,
};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Typing {
    pub space_id: String,
    pub names: Vec<String>,
}

/// What `cloud.bootstrap` / `studio.state.read` answers: who is signed in, the Spaces, people,
/// Agents and Topics they can see, and the newest Posts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedState {
    /// This page was drawn before Zo confirmed the agent directory or resource previews.
    #[serde(default)]
    pub previews_pending: bool,
    #[serde(default)]
    pub space_activity: Option<HashMap<String, i64>>,
    #[serde(default)]
    pub protocol: protocol::Protocol,
    #[serde(default)]
    pub typing: Option<Typing>,
    pub studio_id: String,
    pub studio_name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub is_owner: bool,
    pub me: Actor,
    #[serde(default, deserialize_with = "null_default")]
    pub home_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub actors: Vec<Actor>,
    #[serde(default, deserialize_with = "null_default")]
    pub agents: Vec<Actor>,
    #[serde(default, deserialize_with = "null_default")]
    pub notifications: Vec<Notification>,
    #[serde(default)]
    pub notification_settings: Option<NotificationSettings>,
    #[serde(default, deserialize_with = "null_default")]
    pub posts: Vec<Post>,
    /// The Posts that replies in `posts` answer, when they aren't in `posts` themselves.
    #[serde(default, deserialize_with = "null_default")]
    pub post_parents: Vec<Post>,
    #[serde(default)]
    pub next_cursor: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub topics: Vec<Topic>,
    #[serde(default, deserialize_with = "null_default")]
    pub channels: Vec<ChannelSummary>,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_chats: Vec<ChannelChatSummary>,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_contacts: Vec<ChannelContactSummary>,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_notifications: Vec<ChannelNotificationSummary>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelSummary {
    pub id: String,
    /// `"imessage"`, `"whatsapp"`, or `"slack"`.
    pub kind: String,
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub trigger_tag: String,
    #[serde(default, deserialize_with = "null_default")]
    pub agent_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub agent_name: String,
    #[serde(default)]
    pub fallback_agent_id: Option<String>,
    #[serde(default)]
    pub fallback_agent_name: Option<String>,
    #[serde(default)]
    pub dm_without_tag: bool,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub host_name: Option<String>,
    #[serde(default)]
    pub connected_now: bool,
    /// `"connected"`, `"offline"`, `"paused"`, or `"setup"`.
    #[serde(default, deserialize_with = "null_default")]
    pub status: String,
    #[serde(default)]
    pub last_seen_at: Option<String>,
    #[serde(default)]
    pub chat_count: u32,
    #[serde(default)]
    pub team_name: Option<String>,
    #[serde(default)]
    pub whatsapp_qr: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelChatSummary {
    pub id: String,
    pub channel_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_kind: String,
    #[serde(default, deserialize_with = "null_default")]
    pub external_chat_id: String,
    pub title: String,
    #[serde(default)]
    pub is_group: bool,
    pub space_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub space_name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub space_handle: String,
    #[serde(default)]
    pub has_guests: bool,
    #[serde(default)]
    pub notify_enabled: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub participants: Vec<ChannelContactSummary>,
    #[serde(default)]
    pub last_message_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelNotificationSummary {
    pub id: String,
    pub channel_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_kind: String,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub trigger_tag: String,
    #[serde(default)]
    pub chat_id: Option<String>,
    #[serde(default)]
    pub chat_title: Option<String>,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub space_name: Option<String>,
    #[serde(default)]
    pub space_handle: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub tag: String,
    #[serde(default, deserialize_with = "null_default")]
    pub title: String,
    #[serde(default, deserialize_with = "null_default")]
    pub schedule_label: String,
    #[serde(default, deserialize_with = "null_default")]
    pub description: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub source_kind: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub last_sent_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelContactSummary {
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub channel_kind: String,
    #[serde(default, deserialize_with = "null_default")]
    pub handle: String,
    pub display_name: String,
    #[serde(default)]
    pub first_name: Option<String>,
    #[serde(default)]
    pub last_name: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub linked_person_id: Option<String>,
    #[serde(default)]
    pub linked_person_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Topic {
    pub id: String,
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub tag_ids: Vec<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSettings {
    #[serde(default, deserialize_with = "null_default")]
    pub spaces: Vec<SpaceNotificationSetting>,
    #[serde(default, deserialize_with = "null_default")]
    pub kinds: Vec<NotificationKindSetting>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceNotificationSetting {
    pub actor_id: String,
    /// "all", "default", or "off".
    pub level: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationKindSetting {
    pub kind: String,
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct PostCan {
    #[serde(default)]
    pub edit: bool,
    #[serde(default)]
    pub delete: bool,
    #[serde(default)]
    pub r#move: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostTag {
    pub handle: String,
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostWorkspaceTag {
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub name: String,
    #[serde(default)]
    pub token: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentReply {
    pub agent_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub state: String,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostVia {
    #[serde(default, deserialize_with = "null_default")]
    pub kind: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub channel_kind: Option<String>,
    pub session_model: Option<String>,
    pub replied_at: Option<String>,
    pub activity: Option<ActivitySource>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySource {
    pub source_id: String,
    pub revision: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    pub id: String,
    #[serde(default)]
    pub client_id: Option<String>,
    pub author: Actor,
    /// The Space it was posted to.
    pub destination: Actor,
    /// Markdown.
    #[serde(default, deserialize_with = "null_default")]
    pub text: String,
    pub created_at: String,
    /// When the text last changed, if it did.
    #[serde(default)]
    pub edited_at: Option<String>,
    pub root_id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default = "default_revision")]
    pub revision: u32,
    #[serde(default, deserialize_with = "null_default")]
    pub liked: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub likes: u32,
    #[serde(default, deserialize_with = "null_default")]
    pub replies: u32,
    #[serde(default, deserialize_with = "null_default")]
    pub artifacts: Vec<Artifact>,
    #[serde(default, deserialize_with = "null_default")]
    pub references: Vec<Reference>,
    #[serde(default, deserialize_with = "null_default")]
    pub tags: Vec<PostTag>,
    #[serde(default, deserialize_with = "null_default")]
    pub workspace_tags: Vec<PostWorkspaceTag>,
    /// Zo replies are collected on reads while an agent is working.
    #[serde(default)]
    pub work_state: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub agent_replies: Vec<AgentReply>,
    #[serde(default)]
    pub via: Option<PostVia>,
    #[serde(default, deserialize_with = "null_default")]
    pub can: PostCan,
}

fn default_revision() -> u32 {
    1
}

impl Post {
    /// Credit is valid only for the imported snapshot. A new edit belongs
    /// to its publisher, even when a previous client left the metadata intact.
    pub fn activity_source(&self) -> Option<&str> {
        let via = self.via.as_ref()?;
        let source = via.activity.as_ref()?;
        (via.kind == "zo_activity"
            && source.revision == self.revision
            && self.edited_at.is_none()
            && !self.is_reply())
            .then_some(source.source_id.as_str())
    }

    pub fn contributor<'a>(&'a self, feed: Option<&'a FeedState>) -> &'a Actor {
        self.activity_source()
            .and_then(|id| feed?.actor(id))
            .filter(|a| !a.is_space())
            .unwrap_or(&self.author)
    }

    pub fn activity_function(&self) -> Option<&Reference> {
        let id = self.activity_source()?;
        self.resources()
            .find(|r| r.id == id && r.resource_type.as_deref() == Some("function"))
    }

    pub fn byline<'a>(&'a self, feed: Option<&'a FeedState>) -> &'a str {
        self.activity_function()
            .map_or_else(|| self.contributor(feed).name.as_str(), |r| r.label.as_str())
    }

    pub fn agent_response(&self) -> Option<&PostVia> {
        self.via
            .as_ref()
            .filter(|via| via.kind == "agent" && self.author.is_agent() && self.edited_at.is_none())
    }

    pub fn is_reply(&self) -> bool {
        self.parent_id.is_some()
    }

    /// The widgets under the text, in order.
    pub fn widgets(&self) -> impl Iterator<Item = &Widget> {
        self.artifacts
            .iter()
            .filter_map(|a| a.native_widget.as_ref())
    }

    /// Photos, videos and files attached to the Post.
    pub fn attachments(&self) -> impl Iterator<Item = &Artifact> {
        self.artifacts.iter().filter(|a| a.native_widget.is_none())
    }

    /// Zo resources this Post points at that the reader can see.
    pub fn resources(&self) -> impl Iterator<Item = &Reference> {
        self.references
            .iter()
            .filter(|r| r.kind == "resource" && r.available)
    }

    /// Agents tagged in this Post that could not reply.
    pub fn failed_agent_replies(&self) -> impl Iterator<Item = &AgentReply> {
        self.agent_replies.iter().filter(|r| r.state == "failed")
    }

    /// If this Post originated from an external messaging channel (`imessage`, `whatsapp`, `slack`).
    pub fn channel_kind(&self) -> Option<&'static str> {
        let via = self.via.as_ref()?;
        if via.kind != "channel" && via.kind != "channel_recap" && !via.kind.starts_with("channel:")
        {
            return None;
        }
        let classify = |raw: &str| -> Option<&'static str> {
            let low = raw.trim().to_lowercase();
            if low.contains("imessage") || low.contains("messages") {
                Some("imessage")
            } else if low.contains("whatsapp") {
                Some("whatsapp")
            } else if low.contains("slack") {
                Some("slack")
            } else {
                None
            }
        };
        if let Some(kind) = via.channel_kind.as_deref().and_then(classify) {
            return Some(kind);
        }
        if let Some(kind) = classify(&via.kind) {
            return Some(kind);
        }
        if let Some(label) = via.label.as_deref().and_then(classify) {
            return Some(label);
        }
        for wt in &self.workspace_tags {
            if let Some(k) = classify(&wt.name) {
                return Some(k);
            }
        }
        None
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPresentation {
    #[serde(default)]
    pub width: Option<f32>,
    #[serde(default)]
    pub height: Option<f32>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub kind: String,
    #[serde(default, deserialize_with = "null_default")]
    pub url: String,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub width: Option<f32>,
    #[serde(default)]
    pub height: Option<f32>,
    #[serde(default)]
    pub presentation: Option<MediaPresentation>,
    #[serde(default)]
    pub placeholder: Option<String>,
    #[serde(default)]
    pub poster: Option<String>,
    #[serde(default)]
    pub link_url: Option<String>,
    #[serde(default)]
    pub native_widget: Option<Widget>,
}

impl Artifact {
    pub fn is_image(&self) -> bool {
        self.mime_type
            .as_deref()
            .is_some_and(|m| m.starts_with("image/"))
    }

    pub fn is_video(&self) -> bool {
        self.mime_type
            .as_deref()
            .is_some_and(|m| m.starts_with("video/"))
    }

    pub fn dimensions(&self) -> Option<(f32, f32)> {
        let w = self
            .presentation
            .as_ref()
            .and_then(|p| p.width)
            .or(self.width)?;
        let h = self
            .presentation
            .as_ref()
            .and_then(|p| p.height)
            .or(self.height)?;
        (w > 0.0 && h > 0.0).then_some((w, h))
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: String,
    pub kind: String,
    #[serde(default, deserialize_with = "null_default")]
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub body_mentions: Option<Vec<(usize, usize)>>,
    #[serde(default)]
    pub actor: Option<Actor>,
    #[serde(default)]
    pub visual_actor: Option<Actor>,
    #[serde(default)]
    pub space_name: Option<String>,
    #[serde(default)]
    pub space_actor_id: Option<String>,
    #[serde(default)]
    pub post_id: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub read: bool,
    pub created_at: String,
}

impl Notification {
    /// Cached notifications and older adapters may still use the original wording.
    pub fn display_title(&self) -> String {
        if self.kind == "post.reply"
            && let Some(who) = self.title.strip_suffix(" replied to your post")
        {
            return format!("{who} replied to you");
        }
        self.title.clone()
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadData {
    pub post: Post,
    pub root: Post,
    #[serde(default)]
    pub replies: Vec<Post>,
}

/// A feed-level conversation stack for one root post.
#[derive(Debug, Clone)]
pub struct ConversationStack<'a> {
    /// Consecutive oldest self-replies by the root author, rendered as continuations under one header.
    pub run: Vec<&'a Post>,
    /// 0–2 non-run replies previewed inline below the root/run (oldest first).
    pub replies: Vec<&'a Post>,
    /// Count of non-run replies collapsed behind the inline preview.
    pub behind_count: usize,
    /// Distinct participants from collapsed replies (newest first, up to 4) for the face pile.
    pub behind_actors: Vec<&'a Actor>,
}

impl ConversationStack<'_> {
    pub fn has_inline_replies(&self) -> bool {
        !self.replies.is_empty()
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LikeActor {
    pub key: String,
    pub name: String,
    #[serde(default)]
    pub actor_id: Option<String>,
    #[serde(default)]
    pub handle: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LikesPage {
    #[serde(default)]
    pub actors: Vec<LikeActor>,
    #[serde(default)]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub kind: String,
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub label: String,
    #[serde(default)]
    pub handle: Option<String>,
    #[serde(default)]
    pub actor_kind: Option<String>,
    #[serde(default)]
    pub resource_type: Option<String>,
    #[serde(default)]
    pub href: Option<String>,
}

/// Who is in a Space (`studio.space.access.read`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceAccessGraph {
    #[serde(default, deserialize_with = "null_default")]
    pub people: Vec<AccessPerson>,
    #[serde(default, deserialize_with = "null_default")]
    pub relationships: Vec<AccessRelationship>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessPerson {
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub kind: String,
    #[serde(default, deserialize_with = "null_default")]
    pub status: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRelationship {
    pub person_id: String,
    pub space_id: String,
    /// "collaborator" (editor) or "viewer".
    #[serde(default, deserialize_with = "null_default")]
    pub role: String,
    #[serde(default, deserialize_with = "null_default")]
    pub inherited_from: Vec<String>,
}

/// What one person or agent can edit and view across Spaces (`studio.access.read`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActorAccess {
    #[serde(default, deserialize_with = "null_default")]
    pub owner: bool,
    #[serde(default)]
    pub everywhere: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub may_change_everywhere: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub spaces: Vec<ActorSpacePlace>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActorSpacePlace {
    pub space_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub name: String,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub listed: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub maker: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub may_change: bool,
}

impl FeedState {
    pub fn from_json(json: &str) -> Result<Self, serde_json::Error> {
        let mut feed: Self = serde_json::from_str(json)?;
        feed.infer_space_activity(None);
        Ok(feed)
    }

    /// Earlier adapters only include the current page. Remember activity already
    /// seen in other Spaces when changing scopes, without retaining their posts.
    pub fn infer_space_activity(&mut self, previous: Option<&Self>) {
        if self.space_activity.is_some() {
            return;
        }
        let mut activity = HashMap::new();
        if let Some(old) = previous
            .filter(|f| f.studio_id == self.studio_id && f.me.id == self.me.id)
            .and_then(|f| f.space_activity.as_ref())
        {
            for space in self.actors.iter().filter(|a| a.is_space() && !a.archived) {
                if let Some(&at) = old.get(&space.id) {
                    activity.insert(space.id.clone(), at);
                }
            }
        }
        for post in &self.posts {
            Self::record_activity(&mut activity, &post.destination.id, &post.created_at);
        }
        for notification in &self.notifications {
            if matches!(notification.kind.as_str(), "post.created" | "post.reply" | "post.mention")
                && let Some(space) = &notification.space_actor_id
            {
                Self::record_activity(&mut activity, space, &notification.created_at);
            }
        }
        self.space_activity = Some(activity);
    }

    fn record_activity(activity: &mut HashMap<String, i64>, space: &str, created: &str) {
        if let Some(at) = parse_iso_ms(created) {
            let last = activity.entry(space.to_owned()).or_default();
            *last = (*last).max(at);
        }
    }

    pub fn note_activity(&mut self, post: &Post) {
        Self::record_activity(self.space_activity.get_or_insert_default(), &post.destination.id, &post.created_at);
    }

    /// Latest message or reply first. Break ties by Home, then name.
    pub fn spaces(&self) -> Vec<&Actor> {
        let mut spaces: Vec<&Actor> = self
            .actors
            .iter()
            .filter(|a| a.is_space() && !a.archived)
            .collect();
        let latest = |space: &Actor| self.space_activity.as_ref().and_then(|m| m.get(&space.id));
        spaces.sort_by(|a, b| {
            latest(b).cmp(&latest(a))
                .then_with(|| b.home.cmp(&a.home))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                .then_with(|| a.id.cmp(&b.id))
        });
        spaces
    }

    /// Spaces this person can post into, in activity order.
    pub fn writable_spaces(&self) -> Vec<&Actor> {
        self.spaces().into_iter().filter(|s| s.can_post).collect()
    }

    /// App actors in the workspace, by name.
    pub fn apps(&self) -> Vec<&Actor> {
        let mut apps: Vec<&Actor> = self
            .actors
            .iter()
            .filter(|a| a.is_app() && !a.archived)
            .collect();
        apps.sort_by_key(|a| a.name.to_lowercase());
        apps
    }

    pub fn can_manage_space(&self, space: &Actor) -> bool {
        space.is_space()
            && (self.is_owner
                || space.can_manage
                || space.owner_id.as_deref() == Some(self.me.id.as_str()))
    }

    pub fn space_notification_level(&self, space_id: &str) -> &str {
        self.notification_settings
            .as_ref()
            .and_then(|s| s.spaces.iter().find(|item| item.actor_id == space_id))
            .map_or("default", |item| item.level.as_str())
    }

    pub fn actor(&self, id: &str) -> Option<&Actor> {
        self.actors
            .iter()
            .chain(&self.agents)
            .chain(std::iter::once(&self.me))
            .find(|a| a.id == id)
    }

    pub fn actor_by_handle(&self, handle: &str) -> Option<&Actor> {
        let needle = handle.trim_start_matches('@').to_lowercase();
        self.actors
            .iter()
            .chain(&self.agents)
            .chain(std::iter::once(&self.me))
            .find(|a| !a.handle.is_empty() && a.handle.to_lowercase() == needle)
    }

    pub fn post(&self, id: &str) -> Option<&Post> {
        self.posts
            .iter()
            .chain(&self.post_parents)
            .find(|p| p.id == id)
    }

    /// What a feed lists, in the server's order: every Post, except a reply whose thread is
    /// listed too (it shows in that thread). In one Space, or everywhere.
    pub fn threads(&self, space: Option<&str>) -> Vec<&Post> {
        self.listed(|p| space.is_none_or(|s| p.destination.id == s))
    }

    /// Posts matching a Topic (used for sample data; live workspaces filter on the server).
    pub fn threads_in_topic(&self, topic: &Topic) -> Vec<&Post> {
        let tag_ids: Vec<&str> = topic.tag_ids.iter().map(String::as_str).collect();
        let tag_names: Vec<String> = topic.tags.iter().map(|t| t.to_lowercase()).collect();
        let hashtags: Vec<_> = tag_names.iter().map(|name| format!("#{name}")).collect();
        self.listed(|p| {
            p.workspace_tags.iter().any(|t| {
                tag_ids.contains(&t.id.as_str())
                    || tag_names.contains(&t.name.to_lowercase())
                    || t.token
                        .as_deref()
                        .is_some_and(|tok| tag_names.contains(&tok.to_lowercase()))
            }) || {
                let text = p.text.to_lowercase();
                hashtags.iter().any(|tag| text.contains(tag))
            }
        })
    }

    /// What a person or an agent posted, as a feed lists it.
    pub fn posts_by(&self, actor: &str) -> Vec<&Post> {
        self.listed(|p| p.contributor(Some(self)).id == actor)
    }

    /// Only replies authored by an actor.
    pub fn replies_by(&self, actor: &str) -> Vec<&Post> {
        self.posts
            .iter()
            .filter(|p| p.author.id == actor && p.is_reply())
            .collect()
    }

    /// Only root posts authored by an actor.
    pub fn root_posts_by(&self, actor: &str) -> Vec<&Post> {
        self.posts
            .iter()
            .filter(|p| !p.is_reply() && p.contributor(Some(self)).id == actor)
            .collect()
    }

    fn listed(&self, keep: impl Fn(&Post) -> bool) -> Vec<&Post> {
        let mut shown: Vec<&Post> = self.posts.iter().filter(|p| keep(p)).collect();
        // A reply stands alone when its root is outside this filter or page.
        let roots: HashSet<_> = shown
            .iter()
            .filter(|p| !p.is_reply())
            .map(|p| p.id.as_str())
            .collect();
        shown.retain(|p| !p.is_reply() || !roots.contains(p.root_id.as_str()));
        shown
    }

    /// The people in the workspace, then its agents, by name.
    pub fn contacts(&self) -> Vec<&Actor> {
        let mut people: Vec<&Actor> = self
            .actors
            .iter()
            .filter(|a| a.kind == ActorKind::Person)
            .collect();
        people.sort_by_key(|a| a.name.to_lowercase());
        let mut agents: Vec<&Actor> = self.agents.iter().collect();
        agents.sort_by_key(|a| a.name.to_lowercase());
        people.extend(agents);
        people
    }

    /// All replies in a conversation (root_id == post_id), oldest first.
    pub fn replies(&self, root_id: &str) -> Vec<&Post> {
        let mut posts: Vec<&Post> = self
            .posts
            .iter()
            .filter(|p| p.root_id == root_id && p.id != root_id)
            .collect();
        posts.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
        posts
    }

    /// Groups a root post's visible replies into a feed conversation stack:
    /// consecutive self-replies by the root author collapse into `run`; 1–2 other replies
    /// display oldest-first; >2 show the newest reply (plus its immediate parent when replying
    /// to another reply) with the remaining replies summarized in `behind_*`.
    pub fn conversation_stack<'a>(&'a self, root: &'a Post) -> ConversationStack<'a> {
        const MAX_RUN: usize = 20;
        const MAX_BEHIND_ACTORS: usize = 4;

        let all = self.replies(&root.id);
        let mut run = Vec::new();
        let mut run_ids = HashSet::new();
        let mut tail_id = root.id.as_str();
        let root_contributor = root.contributor(Some(self)).id.as_str();
        while run.len() < MAX_RUN {
            let next = all.iter().copied().find(|r| {
                !run_ids.contains(r.id.as_str())
                    && r.contributor(Some(self)).id == root_contributor
                    && r.parent_id.as_deref().unwrap_or(&r.root_id) == tail_id
            });
            let Some(next) = next else { break };
            run.push(next);
            run_ids.insert(next.id.as_str());
            tail_id = next.id.as_str();
        }

        let others: Vec<&Post> = all
            .into_iter()
            .filter(|r| !run_ids.contains(r.id.as_str()))
            .collect();

        let replies: Vec<&Post> = if others.len() <= 2 {
            others.clone()
        } else {
            let newest = *others.last().unwrap();
            let parent = newest
                .parent_id
                .as_deref()
                .filter(|pid| *pid != root.id && !run_ids.contains(*pid))
                .and_then(|pid| {
                    others
                        .iter()
                        .copied()
                        .find(|r| r.id == pid)
                        .or_else(|| self.post(pid))
                });
            match parent {
                Some(p) if p.id != newest.id => vec![p, newest],
                _ => vec![newest],
            }
        };

        let shown_ids: HashSet<&str> = replies.iter().map(|r| r.id.as_str()).collect();
        let hidden: Vec<&Post> = others
            .into_iter()
            .filter(|r| !shown_ids.contains(r.id.as_str()))
            .collect();
        let mut behind_actors: Vec<&Actor> = Vec::new();
        for reply in hidden.iter().rev() {
            let actor = reply.contributor(Some(self));
            if !behind_actors.iter().any(|a| a.id == actor.id) {
                behind_actors.push(actor);
                if behind_actors.len() >= MAX_BEHIND_ACTORS {
                    break;
                }
            }
        }
        // Account for replies beyond the loaded feed slice when server count is higher.
        let loaded_non_run = hidden.len() + replies.len();
        let server_non_run = (root.replies as usize).saturating_sub(run.len());
        let behind_count = hidden.len().max(server_non_run.saturating_sub(replies.len()));
        if behind_count > 0 && behind_actors.is_empty() && loaded_non_run > 0 {
            for reply in replies.iter().rev() {
                let actor = reply.contributor(Some(self));
                if !behind_actors.iter().any(|a| a.id == actor.id) {
                    behind_actors.push(actor);
                    if behind_actors.len() >= MAX_BEHIND_ACTORS {
                        break;
                    }
                }
            }
        }

        ConversationStack {
            run,
            replies,
            behind_count,
            behind_actors,
        }
    }

    pub fn unread_notifications(&self) -> usize {
        self.notifications.iter().filter(|n| !n.read).count()
    }
}

/// The sample feed (`fixtures/sample-feed.json`, written by adapter/server/scripts/sample-feed.ts):
/// a made-up workspace for the demo, previews and screenshots.
pub const SAMPLE_FEED: &str = include_str!("../fixtures/sample-feed.json");
/// "Now" in the sample feed, so its times read the same on every run.
pub const SAMPLE_NOW_MS: i64 = 1_768_233_600_000;

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../fixtures/sample-feed.json");

    #[test]
    fn scoped_pages_preserve_space_order_until_a_new_reply_or_authoritative_refresh() {
        let previous = FeedState::from_json(SAMPLE).unwrap();
        let mut scoped = previous.clone();
        scoped.space_activity = None;
        scoped.notifications.clear();
        scoped.posts.clear();
        scoped.infer_space_activity(Some(&previous));
        assert_eq!(scoped.space_activity, previous.space_activity);
        let mut reply = previous.posts.iter().find(|p| p.is_reply()).unwrap().clone();
        reply.destination = previous.spaces().pop().unwrap().clone();
        reply.created_at = "2030-01-01T00:00:00Z".into();
        scoped.note_activity(&reply);
        assert_eq!(scoped.spaces()[0].id, reply.destination.id);
        scoped.space_activity = Some(HashMap::new());
        scoped.infer_space_activity(Some(&previous));
        assert!(scoped.space_activity.unwrap().is_empty());
    }

    #[test]
    fn reads_the_sample_feed_a_server_sent() {
        let feed = FeedState::from_json(SAMPLE).unwrap();
        assert_eq!(feed.studio_name, "Studio Four");
        assert_eq!(feed.me.name, "Alex Rivera");
        let spaces: Vec<&str> = feed.spaces().iter().map(|s| s.name.as_str()).collect();
        assert_eq!(
            spaces,
            [
                "Home",
                "Research",
                "Draft",
                "Open Caption",
                "Pronto",
                "Savor",
                "Onedo"
            ]
        );
        let agents: Vec<&str> = feed.agents.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(agents.len(), 4);
        let threads = feed.threads(None);
        assert_eq!(threads.len(), 14, "replies are left out of the feed");
        let draft_post = threads
            .iter()
            .find(|p| p.text.contains("tab bar detail"))
            .unwrap();
        assert_eq!(draft_post.replies, 2);
        assert_eq!(feed.replies(&draft_post.id).len(), 2);
        assert_eq!(feed.topics.len(), 5);
        assert_eq!(feed.channel_notifications.len(), 4);
    }

    #[test]
    fn reads_a_poll_and_its_answers() {
        let feed = FeedState::from_json(SAMPLE).unwrap();
        let poll = feed
            .posts
            .iter()
            .flat_map(|p| p.widgets())
            .find(|w| {
                matches!(
                    &w.definition,
                    WidgetDefinition::Poll { title, .. } if title == "Draft 1.4 tab bar priority"
                )
            })
            .unwrap();
        let WidgetDefinition::Poll { title, choices, .. } = &poll.definition else {
            panic!("a poll")
        };
        assert_eq!(title, "Draft 1.4 tab bar priority");
        assert_eq!(choices.len(), 3);
        assert_eq!(poll.counts.as_ref().and_then(|c| c.get("glass")), Some(&3));
        assert_eq!(poll.own_response, serde_json::json!("glass"));
    }

    #[test]
    fn reads_all_six_widget_definitions() {
        let cases = [
            r#"{"type":"poll","title":"Q","choices":[{"id":"a","label":"A"},{"id":"b","label":"B"}]}"#,
            r#"{"type":"checklist","title":"Tasks","mode":"shared","adding":"anyone","items":[{"id":"1","label":"Ship"}]}"#,
            r#"{"type":"event","title":"Demo","startsAt":"2026-12-11T18:00:00-05:00","timeZone":"America/New_York","location":"Room A"}"#,
            r#"{"type":"approval","title":"Deploy?","details":"Ready to roll out"}"#,
            r#"{"type":"schedule","title":"Sync","timeZone":"UTC","slots":[{"id":"s1","startsAt":"2026-12-11T14:00:00Z"},{"id":"s2","startsAt":"2026-12-11T16:00:00Z"}]}"#,
            r#"{"type":"form","title":"Feedback","fields":[{"id":"f1","label":"Notes","kind":"long","required":true}]}"#,
        ];
        for raw in cases {
            let def: WidgetDefinition = serde_json::from_str(raw).unwrap();
            assert!(!matches!(def, WidgetDefinition::Other), "failed for {raw}");
        }
        let unknown: WidgetDefinition =
            serde_json::from_str(r#"{"type":"hologram","title":"Later"}"#).unwrap();
        assert!(matches!(unknown, WidgetDefinition::Other));
    }

    #[test]
    fn formats_event_times() {
        assert_eq!(
            calendar_badge("2026-12-11T18:00:00-05:00"),
            Some(("Dec", 11))
        );
        assert_eq!(
            format_event_time(
                "2026-12-11T18:00:00-05:00",
                Some("2026-12-11T19:00:00-05:00")
            ),
            "Fri, Dec 11, 6:00 – 7:00 PM"
        );
    }

    #[test]
    fn tolerates_explicit_nulls_from_server() {
        let raw = r#"{
            "studioId": "wsp_1",
            "studioName": "Test",
            "isOwner": null,
            "me": { "id": "u1", "kind": "person", "name": "Alex", "bio": null, "links": null, "resources": null },
            "homeId": "home",
            "actors": null,
            "agents": null,
            "notifications": [
                { "id": "n1", "kind": "post.mention", "title": "Mentioned", "actor": null, "read": null, "createdAt": "2026-01-01T00:00:00Z" }
            ],
            "posts": [
                {
                    "id": "p1",
                    "author": { "id": "u1", "kind": "person", "name": "Alex" },
                    "destination": { "id": "home", "kind": "space", "name": "Home" },
                    "text": "Checklist",
                    "createdAt": "2026-01-01T00:00:00Z",
                    "rootId": "p1",
                    "artifacts": [
                        {
                            "id": "w1",
                            "name": null,
                            "url": null,
                            "nativeWidget": {
                                "artifactId": "w1",
                                "versionId": null,
                                "definition": { "type": "checklist", "title": "Todo", "items": [{"id": "i1", "label": "One"}] },
                                "counts": null,
                                "completed": null,
                                "completedBy": null,
                                "participants": null,
                                "ownResponses": null
                            }
                        }
                    ]
                }
            ],
            "topics": null
        }"#;
        let state = FeedState::from_json(raw).unwrap();
        assert_eq!(state.posts.len(), 1);
        assert!(state.posts[0].widgets().next().unwrap().counts.is_none());
        assert!(state.notifications[0].actor.is_none());
    }

    #[test]
    fn initials() {
        let feed = FeedState::from_json(SAMPLE).unwrap();
        assert_eq!(feed.me.initials(), "AR");
    }

    #[test]
    fn conversation_stack_merges_author_runs_and_keeps_parent_context() {
        let mut feed = FeedState::from_json(SAMPLE).expect("sample");
        let base = feed.posts[0].clone();
        let other = feed
            .actors
            .iter()
            .find(|a| a.kind == ActorKind::Person && a.id != base.author.id)
            .cloned()
            .unwrap_or_else(|| feed.me.clone());
        let mk = |id: &str, parent: Option<&str>, author: &Actor, at: &str| {
            let mut p = base.clone();
            p.id = id.into();
            p.root_id = "c_root".into();
            p.parent_id = parent.map(str::to_owned);
            p.author = author.clone();
            p.created_at = at.into();
            p
        };
        let root = mk("c_root", None, &base.author, "2026-01-01T00:00:00Z");
        feed.posts = vec![
            root.clone(),
            mk("c_run", Some("c_root"), &base.author, "2026-01-01T00:01:00Z"),
            mk("c_r1", Some("c_run"), &other, "2026-01-01T00:02:00Z"),
            mk("c_r2", Some("c_r1"), &base.author, "2026-01-01T00:03:00Z"),
            mk("c_r3", Some("c_r2"), &other, "2026-01-01T00:04:00Z"),
            mk("c_r4", Some("c_r3"), &base.author, "2026-01-01T00:05:00Z"),
        ];
        let stack = feed.conversation_stack(&root);
        assert_eq!(stack.run.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), vec!["c_run"]);
        assert_eq!(
            stack.replies.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            vec!["c_r3", "c_r4"]
        );
        assert_eq!(stack.behind_count, 2);
        assert_eq!(stack.behind_actors.len(), 2);
    }
}
