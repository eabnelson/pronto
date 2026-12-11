//! The feed as a workspace server sends it (`cloud.bootstrap` and the reads after it), shared by
//! every Zo Feed client. Only what the clients draw is kept; fields the server adds later are
//! ignored, so an older client keeps reading a newer server.

#![forbid(unsafe_code)]

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Deserializer, Serialize};

/// Treats an explicit JSON `null` the same as an omitted field (`T::default()`).
/// Older or newer workspace servers often emit `null` for empty maps, arrays or strings.
fn null_default<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

mod time;

pub use time::{calendar_badge, format_event_time, parse_iso_ms, relative_time};

/// What `cloud.bootstrap` / `studio.state.read` answers: who is signed in, the Spaces, people,
/// Agents and Topics they can see, and the newest Posts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedState {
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTag {
    pub id: String,
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub token: String,
    #[serde(default, deserialize_with = "null_default")]
    pub posts: u32,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ActorKind {
    Person,
    Agent,
    Space,
    App,
    #[serde(other)]
    Other,
}

/// A Zo resource referenced by a Space's Posts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceResource {
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub resource_type: String,
    #[serde(default, deserialize_with = "null_default")]
    pub label: String,
    #[serde(default)]
    pub href: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
}

/// A person, an Agent, an App or a Space: anything with a name, a handle and a picture.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Actor {
    pub id: String,
    pub kind: ActorKind,
    pub name: String,
    #[serde(default, deserialize_with = "null_default")]
    pub handle: String,
    #[serde(default, deserialize_with = "null_default")]
    pub bio: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    /// A Space's emoji.
    #[serde(default)]
    pub emoji: Option<String>,
    /// The Space a Post goes to when no other is chosen.
    #[serde(default, deserialize_with = "null_default")]
    pub home: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub archived: bool,
    /// A Space inside another Space.
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub can_post: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_manage: bool,
    #[serde(default)]
    pub owner_id: Option<String>,
    /// Zo vouches for who this is: a person's account, an agent their workspace runs.
    #[serde(default, deserialize_with = "null_default")]
    pub verified: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub links: Vec<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub resources: Vec<SpaceResource>,
    #[serde(default)]
    pub agent_runtime: Option<String>,
    #[serde(default)]
    pub agent_location: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub connected_now: bool,
}

impl Actor {
    pub fn is_space(&self) -> bool {
        self.kind == ActorKind::Space
    }

    pub fn is_agent(&self) -> bool {
        self.kind == ActorKind::Agent
    }

    pub fn is_app(&self) -> bool {
        self.kind == ActorKind::App
    }

    /// One or two letters for an avatar with no picture.
    pub fn initials(&self) -> String {
        let mut words = self
            .name
            .split_whitespace()
            .filter_map(|w| w.chars().next());
        let first = words.next();
        let last = words.next_back();
        [first, last]
            .into_iter()
            .flatten()
            .flat_map(char::to_uppercase)
            .collect()
    }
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
pub struct ResourceStatus {
    pub label: String,
    #[serde(default)]
    pub tone: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reference {
    pub kind: String,
    pub id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub label: String,
    #[serde(default)]
    pub resource_type: Option<String>,
    #[serde(default)]
    pub href: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default, deserialize_with = "null_default")]
    pub items: Vec<String>,
    #[serde(default)]
    pub status: Option<ResourceStatus>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default = "default_true")]
    pub available: bool,
}

fn default_true() -> bool {
    true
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
        if via.kind != "channel"
            && via.kind != "channel_recap"
            && !via.kind.starts_with("channel:")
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

#[derive(Debug, Clone, Deserialize)]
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
pub struct ApprovalDecision {
    /// "approved" or "declined".
    pub value: String,
    pub by: Participant,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormResponse {
    pub principal_id: String,
    pub name: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub answers: BTreeMap<String, String>,
}

/// A poll, list, event, approval, find-a-time or set of questions, as the reader sees it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Widget {
    pub artifact_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub version_id: String,
    #[serde(default)]
    pub viewer_principal_id: Option<String>,
    pub definition: WidgetDefinition,
    #[serde(default, deserialize_with = "null_default")]
    pub can_participate: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_edit: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_add: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_decide: bool,
    /// The reader's own answer, shaped by the widget's type.
    #[serde(default)]
    pub own_response: serde_json::Value,
    /// Multiple picks (multi-select poll or find-a-time).
    #[serde(default, deserialize_with = "null_default")]
    pub own_responses: Vec<String>,
    /// Answers per choice or item (`None` when hidden until voting).
    #[serde(default)]
    pub counts: Option<BTreeMap<String, u32>>,
    #[serde(default, deserialize_with = "null_default")]
    pub response_count: u32,
    #[serde(default, deserialize_with = "null_default")]
    pub participants: Vec<Participant>,
    /// Checklist ticks.
    #[serde(default, deserialize_with = "null_default")]
    pub completed: BTreeMap<String, bool>,
    #[serde(default, deserialize_with = "null_default")]
    pub completed_by: BTreeMap<String, Participant>,
    /// Approval state.
    #[serde(default, deserialize_with = "null_default")]
    pub approvers: Vec<Participant>,
    #[serde(default)]
    pub decision: Option<ApprovalDecision>,
    /// Form state.
    #[serde(default, deserialize_with = "null_default")]
    pub own_answers: BTreeMap<String, String>,
    #[serde(default)]
    pub responses: Option<Vec<FormResponse>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Participant {
    pub principal_id: String,
    pub name: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub response: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleSlot {
    pub id: String,
    pub starts_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ends_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormField {
    pub id: String,
    pub label: String,
    /// "short" or "long".
    #[serde(default = "default_short")]
    pub kind: String,
    #[serde(default)]
    pub required: bool,
}

fn default_short() -> String {
    "short".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum WidgetDefinition {
    #[serde(rename_all = "camelCase")]
    Poll {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        choices: Vec<Choice>,
        #[serde(default, deserialize_with = "null_default")]
        multiple: bool,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
        #[serde(default)]
        closes_at: Option<String>,
        /// "always" or "after_voting".
        #[serde(default, deserialize_with = "null_default")]
        results: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        voters: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Checklist {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        /// "shared" or "personal".
        #[serde(default, deserialize_with = "null_default")]
        mode: String,
        /// "author" or "anyone".
        #[serde(default, deserialize_with = "null_default")]
        adding: String,
        #[serde(default, deserialize_with = "null_default")]
        items: Vec<ChecklistItem>,
    },
    #[serde(rename_all = "camelCase")]
    Event {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        description: String,
        starts_at: String,
        #[serde(default, deserialize_with = "null_default")]
        time_zone: String,
        #[serde(default)]
        ends_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        location: String,
        #[serde(default)]
        link: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        canceled: bool,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
        #[serde(default, deserialize_with = "null_default")]
        guest_list: String,
    },
    #[serde(rename_all = "camelCase")]
    Approval {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        details: String,
        #[serde(default)]
        closes_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
    },
    #[serde(rename_all = "camelCase")]
    Schedule {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        time_zone: String,
        #[serde(default, deserialize_with = "null_default")]
        slots: Vec<ScheduleSlot>,
        #[serde(default)]
        chosen: Option<String>,
        #[serde(default)]
        closes_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
        #[serde(default, deserialize_with = "null_default")]
        voters: String,
    },
    #[serde(rename_all = "camelCase")]
    Form {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        fields: Vec<FormField>,
        /// "everyone" or "author".
        #[serde(default, deserialize_with = "null_default")]
        answers: String,
        #[serde(default)]
        closes_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
    },
    /// A kind this client doesn't draw yet.
    #[serde(other)]
    Other,
}

impl WidgetDefinition {
    pub fn default_title(&self) -> &str {
        match self {
            WidgetDefinition::Poll { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Poll { .. } => "Poll",
            WidgetDefinition::Checklist { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Checklist { .. } => "List",
            WidgetDefinition::Event { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Event { .. } => "Event",
            WidgetDefinition::Approval { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Approval { .. } => "Approval",
            WidgetDefinition::Schedule { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Schedule { .. } => "Find a time",
            WidgetDefinition::Form { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Form { .. } => "Questions",
            WidgetDefinition::Other => "Widget",
        }
    }

    pub fn is_closed(&self, now_ms: i64) -> bool {
        let deadline_passed = |at: &Option<String>| {
            at.as_deref()
                .and_then(parse_iso_ms)
                .is_some_and(|ms| ms <= now_ms)
        };
        match self {
            WidgetDefinition::Poll {
                closed, closes_at, ..
            } => *closed || deadline_passed(closes_at),
            WidgetDefinition::Checklist { .. } => false,
            WidgetDefinition::Event {
                canceled, closed, ..
            } => *canceled || *closed,
            WidgetDefinition::Approval {
                closed, closes_at, ..
            } => *closed || deadline_passed(closes_at),
            WidgetDefinition::Schedule {
                chosen,
                closed,
                closes_at,
                ..
            } => chosen.is_some() || *closed || deadline_passed(closes_at),
            WidgetDefinition::Form {
                closed, closes_at, ..
            } => *closed || deadline_passed(closes_at),
            WidgetDefinition::Other => false,
        }
    }

    pub fn closes_at(&self) -> Option<&str> {
        match self {
            WidgetDefinition::Poll { closes_at, .. }
            | WidgetDefinition::Approval { closes_at, .. }
            | WidgetDefinition::Schedule { closes_at, .. }
            | WidgetDefinition::Form { closes_at, .. } => closes_at.as_deref(),
            _ => None,
        }
    }

    pub fn with_closed(&self) -> Option<WidgetDefinition> {
        let mut next = self.clone();
        match &mut next {
            WidgetDefinition::Poll { closed, .. }
            | WidgetDefinition::Event { closed, .. }
            | WidgetDefinition::Approval { closed, .. }
            | WidgetDefinition::Schedule { closed, .. }
            | WidgetDefinition::Form { closed, .. } => {
                *closed = true;
                Some(next)
            }
            WidgetDefinition::Checklist { .. } | WidgetDefinition::Other => None,
        }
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadData {
    pub post: Post,
    pub root: Post,
    #[serde(default)]
    pub replies: Vec<Post>,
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
        serde_json::from_str(json)
    }

    /// The Spaces in the sidebar: Home first, then by name, archived ones left out.
    pub fn spaces(&self) -> Vec<&Actor> {
        let mut spaces: Vec<&Actor> = self
            .actors
            .iter()
            .filter(|a| a.is_space() && !a.archived)
            .collect();
        spaces.sort_by(|a, b| {
            b.home
                .cmp(&a.home)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        spaces
    }

    /// Spaces this person can post into, Home first.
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
        self.listed(|p| p.author.id == actor)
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
            .filter(|p| p.author.id == actor && !p.is_reply())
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
        posts.sort_by(|a, b| a.created_at.cmp(&b.created_at));
        posts
    }

    pub fn unread_notifications(&self) -> usize {
        self.notifications.iter().filter(|n| !n.read).count()
    }
}

/// The sample feed (`fixtures/sample-feed.json`, written by apps/server/scripts/sample-feed.ts):
/// a made-up workspace for the demo, previews and screenshots.
pub const SAMPLE_FEED: &str = include_str!("../fixtures/sample-feed.json");
/// "Now" in the sample feed, so its times read the same on every run.
pub const SAMPLE_NOW_MS: i64 = 1_768_233_600_000;

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../fixtures/sample-feed.json");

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
                "Draft",
                "Onedo",
                "Open Caption",
                "Pronto",
                "Research",
                "Savor"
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
}
