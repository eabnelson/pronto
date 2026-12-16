//! Workspace data shared by clients, independent of the feed or Rune.
#![forbid(unsafe_code)]

use serde::{Deserialize, Deserializer};

/// Treats an explicit JSON `null` the same as an omitted field (`T::default()`).
/// Older or newer workspace servers often emit `null` for empty maps, arrays or strings.
pub fn null_default<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

mod time;

pub use time::{calendar_badge, format_event_time, parse_iso_ms, relative_time};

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
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default = "default_true")]
    pub available: bool,
}

pub fn default_true() -> bool {
    true
}
