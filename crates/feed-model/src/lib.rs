//! The feed as a workspace server sends it (`cloud.bootstrap` and the reads after it), shared by
//! every Zo Feed client. Only what the clients draw is kept; fields the server adds later are
//! ignored, so an older client keeps reading a newer server.

#![forbid(unsafe_code)]

use std::collections::BTreeMap;

use serde::Deserialize;

mod time;

pub use time::{parse_iso_ms, relative_time};

/// What `cloud.bootstrap` answers: who is signed in, the Spaces, people and Agents they can see,
/// and the newest Posts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedState {
    pub studio_id: String,
    pub studio_name: String,
    #[serde(default)]
    pub is_owner: bool,
    pub me: Actor,
    pub home_id: String,
    #[serde(default)]
    pub actors: Vec<Actor>,
    #[serde(default)]
    pub agents: Vec<Actor>,
    #[serde(default)]
    pub notifications: Vec<Notification>,
    #[serde(default)]
    pub posts: Vec<Post>,
    /// The Posts that replies in `posts` answer, when they aren't in `posts` themselves.
    #[serde(default)]
    pub post_parents: Vec<Post>,
    #[serde(default)]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ActorKind {
    Person,
    Agent,
    Space,
    #[serde(other)]
    Other,
}

/// A person, an Agent or a Space: anything with a name, a handle and a picture.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Actor {
    pub id: String,
    pub kind: ActorKind,
    pub name: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default)]
    pub bio: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    /// A Space's emoji.
    #[serde(default)]
    pub emoji: Option<String>,
    /// The Space a Post goes to when no other is chosen.
    #[serde(default)]
    pub home: bool,
    #[serde(default)]
    pub archived: bool,
    /// A Space inside another Space.
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub can_post: bool,
    /// Zo vouches for who this is: a person's account, an agent their workspace runs.
    #[serde(default)]
    pub verified: bool,
}

impl Actor {
    pub fn is_space(&self) -> bool {
        self.kind == ActorKind::Space
    }

    pub fn is_agent(&self) -> bool {
        self.kind == ActorKind::Agent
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
pub struct Post {
    pub id: String,
    pub author: Actor,
    /// The Space it was posted to.
    pub destination: Actor,
    /// Markdown.
    pub text: String,
    pub created_at: String,
    /// When the text last changed, if it did.
    #[serde(default)]
    pub edited_at: Option<String>,
    pub root_id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub liked: bool,
    #[serde(default)]
    pub likes: u32,
    #[serde(default)]
    pub replies: u32,
    #[serde(default)]
    pub artifacts: Vec<Artifact>,
    #[serde(default)]
    pub can: PostCan,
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
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub width: Option<f32>,
    #[serde(default)]
    pub height: Option<f32>,
    #[serde(default)]
    pub native_widget: Option<Widget>,
}

/// A poll, list, event, approval, find-a-time or set of questions, as the reader sees it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Widget {
    pub artifact_id: String,
    pub definition: WidgetDefinition,
    #[serde(default)]
    pub can_participate: bool,
    #[serde(default)]
    pub can_edit: bool,
    /// The reader's own answer, shaped by the widget's type.
    #[serde(default)]
    pub own_response: serde_json::Value,
    /// Answers per choice or item.
    #[serde(default)]
    pub counts: BTreeMap<String, u32>,
    #[serde(default)]
    pub response_count: u32,
    #[serde(default)]
    pub participants: Vec<Participant>,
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

#[derive(Debug, Clone, Deserialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum WidgetDefinition {
    #[serde(rename_all = "camelCase")]
    Poll {
        title: String,
        choices: Vec<Choice>,
        #[serde(default)]
        multiple: bool,
        #[serde(default)]
        closed: bool,
        /// "always" or "after_voting".
        #[serde(default)]
        results: String,
    },
    /// A kind this client doesn't draw yet: shown as its title with a link to the web app.
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    pub actor: Actor,
    #[serde(default)]
    pub space_name: Option<String>,
    #[serde(default)]
    pub post_id: Option<String>,
    #[serde(default)]
    pub read: bool,
    pub created_at: String,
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

    pub fn actor(&self, id: &str) -> Option<&Actor> {
        self.actors
            .iter()
            .chain(&self.agents)
            .chain(std::iter::once(&self.me))
            .find(|a| a.id == id)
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

    /// What a person or an agent posted, as a feed lists it.
    pub fn posts_by(&self, actor: &str) -> Vec<&Post> {
        self.listed(|p| p.author.id == actor)
    }

    fn listed(&self, keep: impl Fn(&Post) -> bool) -> Vec<&Post> {
        let shown: Vec<&Post> = self.posts.iter().filter(|p| keep(p)).collect();
        shown
            .iter()
            .copied()
            .filter(|p| !p.is_reply() || !shown.iter().any(|root| root.id == p.root_id))
            .collect()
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

    /// The replies to a Post that are loaded, oldest first.
    pub fn replies(&self, post_id: &str) -> Vec<&Post> {
        let mut posts: Vec<&Post> = self
            .posts
            .iter()
            .filter(|p| p.parent_id.as_deref() == Some(post_id))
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
        assert_eq!(feed.me.name, "Alex Rivera");
        let spaces: Vec<&str> = feed.spaces().iter().map(|s| s.name.as_str()).collect();
        assert_eq!(spaces, ["Home", "Design", "Launch"]);
        let threads = feed.threads(None);
        assert_eq!(threads.len(), 4, "replies are left out of the feed");
        let kickoff = threads
            .iter()
            .find(|p| p.text.starts_with("Kickoff"))
            .unwrap();
        assert_eq!(kickoff.replies, 2);
        assert_eq!(feed.replies(&kickoff.id).len(), 2);
    }

    #[test]
    fn reads_a_poll_and_its_answers() {
        let feed = FeedState::from_json(SAMPLE).unwrap();
        let poll = feed.posts.iter().flat_map(|p| p.widgets()).next().unwrap();
        let WidgetDefinition::Poll { title, choices, .. } = &poll.definition else {
            panic!("a poll")
        };
        assert_eq!(title, "Launch review day");
        assert_eq!(choices.len(), 3);
        assert_eq!(poll.counts.get("wed"), Some(&2));
        assert_eq!(poll.own_response, serde_json::json!("thu"));
    }

    #[test]
    fn a_widget_kind_it_does_not_know_still_reads() {
        let w: WidgetDefinition =
            serde_json::from_str(r#"{"type":"hologram","title":"Later"}"#).unwrap();
        assert!(matches!(w, WidgetDefinition::Other));
    }

    #[test]
    fn initials() {
        let feed = FeedState::from_json(SAMPLE).unwrap();
        assert_eq!(feed.me.initials(), "AR");
    }
}
