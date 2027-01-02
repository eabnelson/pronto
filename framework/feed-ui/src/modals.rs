//! Modals and overlays: Composer, Move Post, Delete confirmation, Likes list,
//! Space editor (Create / Edit / Archive / Delete), Topic editor (Create / Edit / Delete),
//! and Media lightbox.

use feed_model::{Actor, FeedState, Topic};
use rune::{
    Color, Curve, Easing, El, ScrollSpec, Spring, SurfaceFit, TextEdit, Transition, col, el, icon,
    row, text, text_input,
};

use crate::avatar::avatar;
use crate::composer;
use crate::{Route, State, Theme, glyphs};

pub struct SpaceEditorState {
    /// `None` when creating a new Space.
    pub space_id: Option<String>,
    pub is_home: bool,
    pub can_delete: bool,
    pub name: TextEdit,
    pub description: TextEdit,
    pub links: TextEdit,
    pub archived: bool,
    pub confirm_delete: bool,
    pub busy: bool,
    pub error: Option<String>,
}

impl SpaceEditorState {
    pub fn new_space() -> Self {
        Self {
            space_id: None,
            is_home: false,
            can_delete: false,
            name: TextEdit::new(""),
            description: TextEdit::new(""),
            links: TextEdit::new(""),
            archived: false,
            confirm_delete: false,
            busy: false,
            error: None,
        }
    }

    pub fn edit_space(space: &Actor, is_owner: bool) -> Self {
        Self {
            space_id: Some(space.id.clone()),
            is_home: space.home,
            can_delete: is_owner && !space.home,
            name: TextEdit::new(&space.name),
            description: TextEdit::new(&space.bio),
            links: TextEdit::new(space.links.join("\n")),
            archived: space.archived,
            confirm_delete: false,
            busy: false,
            error: None,
        }
    }
}

pub struct TopicEditorState {
    /// `None` when creating a new Topic.
    pub topic_id: Option<String>,
    pub name: TextEdit,
    pub filter: TextEdit,
    pub chosen_tags: Vec<String>,
    pub busy: bool,
    pub error: Option<String>,
}

impl TopicEditorState {
    pub fn new_topic() -> Self {
        Self {
            topic_id: None,
            name: TextEdit::new(""),
            filter: TextEdit::new(""),
            chosen_tags: Vec::new(),
            busy: false,
            error: None,
        }
    }

    pub fn edit_topic(topic: &Topic) -> Self {
        Self {
            topic_id: Some(topic.id.clone()),
            name: TextEdit::new(&topic.name),
            filter: TextEdit::new(""),
            chosen_tags: topic.tag_ids.clone(),
            busy: false,
            error: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentRuntime {
    Gemini,
    Claude,
    Codex,
    Muse,
    Custom,
}

impl AgentRuntime {
    pub const ALL: [AgentRuntime; 5] = [
        AgentRuntime::Gemini,
        AgentRuntime::Claude,
        AgentRuntime::Codex,
        AgentRuntime::Muse,
        AgentRuntime::Custom,
    ];

    pub fn wire(self) -> &'static str {
        match self {
            Self::Gemini => "gemini",
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Muse => "muse",
            Self::Custom => "custom",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Gemini => "Gemini (agy)",
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Muse => "Muse",
            Self::Custom => "Custom MCP",
        }
    }

    pub fn is_local(self) -> bool {
        matches!(self, Self::Gemini | Self::Claude | Self::Codex)
    }

    pub fn hint(self) -> &'static str {
        match self {
            Self::Gemini => "Antigravity / Gemini CLI on Mac or Linux",
            Self::Claude => "Claude Code CLI on Mac or Linux",
            Self::Codex => "OpenAI Codex CLI on Mac or Linux",
            Self::Muse => "Connects over MCP and checks on a schedule",
            Self::Custom => "Any Streamable HTTP MCP client",
        }
    }

    pub fn default_name(self) -> &'static str {
        match self {
            Self::Gemini => "Gemini",
            Self::Claude => "Claude",
            Self::Codex => "Codex",
            Self::Muse => "Muse",
            Self::Custom => "Custom Agent",
        }
    }

    pub fn icon_url(self) -> Option<&'static str> {
        match self {
            Self::Gemini => Some("/agent-icons/gemini.png"),
            Self::Claude => Some("/agent-icons/claude.png"),
            Self::Codex => Some("/agent-icons/codex.png"),
            Self::Muse => Some("/agent-icons/muse.png"),
            Self::Custom => None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct CreatedAgentSetup {
    pub contained: bool,
    pub name: String,
    pub handle: String,
    pub runtime: AgentRuntime,
    pub token: String,
    pub endpoint: Option<String>,
    pub mcp_url: Option<String>,
    pub copied: bool,
}

impl CreatedAgentSetup {
    pub fn instructions(&self, app_origin: &str) -> String {
        let origin = app_origin.trim_end_matches('/');
        let endpoint = self
            .endpoint
            .as_deref()
            .unwrap_or("https://zo-feed-<workspace>.zo.site");
        let mcp_url = self
            .mcp_url
            .clone()
            .unwrap_or_else(|| format!("{endpoint}/mcp"));
        match self.runtime {
            AgentRuntime::Muse | AgentRuntime::Custom => {
                let anchor = if self.runtime == AgentRuntime::Muse {
                    "muse"
                } else {
                    "mcp"
                };
                format!(
                    "Connect to this Zo Cloud as {} by following {origin}/agent-setup.md#{anchor}.\n\n\
                     MCP URL: {mcp_url}\n\
                     Authorization header: Bearer {}\n\n\
                     Once connected, call pronto_guide, check pronto_mentions_pending, and set up a recurring 1-minute task to check pronto_mentions_pending and answer any @mentions with pronto_turn_reply.",
                    self.name, self.token
                )
            }
            AgentRuntime::Gemini | AgentRuntime::Claude | AgentRuntime::Codex => {
                let rt = self.runtime.wire();
                let access = if self.contained { "contained" } else { "owner" };
                format!(
                    "Connect {} on your machine with {access} access. Setup guide at {origin}/agent-setup.md#{rt}.\n\n\
                     pronto-agent connect --endpoint {endpoint} --token {} --runtime {rt} --access {access} --install",
                    self.name, self.token
                )
            }
        }
    }
}

pub struct ConnectAgentState {
    pub runtime: AgentRuntime,
    pub owner_access: bool,
    pub spaces: feed_client::AgentSpaces,
    pub name: TextEdit,
    pub busy: bool,
    pub error: Option<String>,
    pub created: Option<CreatedAgentSetup>,
}

impl ConnectAgentState {
    pub fn new() -> Self {
        Self {
            runtime: AgentRuntime::Gemini,
            owner_access: true,
            spaces: Default::default(),
            name: TextEdit::new(AgentRuntime::Gemini.default_name()),
            busy: false,
            error: None,
            created: None,
        }
    }

    pub fn select_runtime(&mut self, next: AgentRuntime) {
        let cur = self.name.text.trim();
        let is_default =
            cur.is_empty() || AgentRuntime::ALL.iter().any(|rt| rt.default_name() == cur);
        self.runtime = next;
        if is_default {
            self.name = TextEdit::new(next.default_name());
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChannelKind {
    IMessage,
    WhatsApp,
    Slack,
}

impl ChannelKind {
    pub const ALL: [ChannelKind; 3] = [
        ChannelKind::IMessage,
        ChannelKind::WhatsApp,
        ChannelKind::Slack,
    ];

    pub fn wire(self) -> &'static str {
        match self {
            ChannelKind::IMessage => "imessage",
            ChannelKind::WhatsApp => "whatsapp",
            ChannelKind::Slack => "slack",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ChannelKind::IMessage => "iMessage",
            ChannelKind::WhatsApp => "WhatsApp",
            ChannelKind::Slack => "Slack",
        }
    }

    pub fn hint(self) -> &'static str {
        match self {
            ChannelKind::IMessage => "macOS Messages · syncs Contacts & group chats",
            ChannelKind::WhatsApp => "Link via QR code · DMs & groups",
            ChannelKind::Slack => "Cloud Events API or Socket Mode · channels & DMs",
        }
    }
}

#[derive(Clone, Debug)]
pub struct CreatedChannelSetup {
    pub id: String,
    pub kind: ChannelKind,
    pub name: String,
    pub trigger_tag: String,
    pub agent_name: String,
    pub fallback_agent_name: Option<String>,
    pub token: String,
    pub endpoint: Option<String>,
    pub slack_events_url: Option<String>,
    pub copied: bool,
}

impl CreatedChannelSetup {
    pub fn instructions(&self) -> String {
        let endpoint = self
            .endpoint
            .as_deref()
            .unwrap_or("<your-workspace-server-url>");
        let fb = self
            .fallback_agent_name
            .as_deref()
            .map(|n| format!(" (fallback: {n})"))
            .unwrap_or_default();
        match self.kind {
            ChannelKind::IMessage => format!(
                "iMessage channel \"{}\" · trigger {} -> {}{fb}\n\n\
                 Run on your Mac (with Full Disk Access + Messages automation):\n\
                 pronto-channel start --endpoint {endpoint} --token {} --install\n\n\
                 Or foreground to test first:\n\
                 pronto-channel start --endpoint {endpoint} --token {}",
                self.name, self.trigger_tag, self.agent_name, self.token, self.token
            ),
            ChannelKind::WhatsApp => format!(
                "WhatsApp channel \"{}\" · trigger {} -> {}{fb}\n\n\
                 Run on your Mac or Zo machine and scan the QR code in WhatsApp -> Linked Devices:\n\
                 pronto-channel start --endpoint {endpoint} --token {}",
                self.name, self.trigger_tag, self.agent_name, self.token
            ),
            ChannelKind::Slack => {
                let events = self.slack_events_url.clone().unwrap_or_else(|| {
                    format!("{endpoint}/channels/slack/events?channel={}", self.id)
                });
                format!(
                    "Slack channel \"{}\" · trigger {} -> {}{fb}\n\n\
                     1. In your Slack App -> Event Subscriptions, set Request URL to:\n\
                     {events}\n\
                     Subscribe to bot events: app_mention, message.channels, message.groups, message.im\n\n\
                     Or run Socket Mode locally:\n\
                     pronto-channel start --endpoint {endpoint} --token {} --slack-app-token xapp-... --slack-bot-token xoxb-...",
                    self.name, self.trigger_tag, self.agent_name, self.token
                )
            }
        }
    }
}

pub struct SetupChannelState {
    pub channel_id: Option<String>,
    pub kind: ChannelKind,
    pub name: TextEdit,
    pub trigger_tag: TextEdit,
    pub agent_id: String,
    pub fallback_agent_id: Option<String>,
    pub slack_bot_token: TextEdit,
    pub slack_signing_secret: TextEdit,
    pub busy: bool,
    pub error: Option<String>,
    pub created: Option<CreatedChannelSetup>,
}

impl SetupChannelState {
    pub fn new(default_agent_id: String) -> Self {
        Self {
            channel_id: None,
            kind: ChannelKind::IMessage,
            name: TextEdit::new(ChannelKind::IMessage.label()),
            trigger_tag: TextEdit::new(feed_client::DEFAULT_CHANNEL_TRIGGER),
            agent_id: default_agent_id,
            fallback_agent_id: None,
            slack_bot_token: TextEdit::new(""),
            slack_signing_secret: TextEdit::new(""),
            busy: false,
            error: None,
            created: None,
        }
    }

    pub fn edit_channel(ch: &feed_model::ChannelSummary) -> Self {
        let kind = match ch.kind.as_str() {
            "whatsapp" => ChannelKind::WhatsApp,
            "slack" => ChannelKind::Slack,
            _ => ChannelKind::IMessage,
        };
        Self {
            channel_id: Some(ch.id.clone()),
            kind,
            name: TextEdit::new(&ch.name),
            trigger_tag: TextEdit::new(&ch.trigger_tag),
            agent_id: ch.agent_id.clone(),
            fallback_agent_id: ch.fallback_agent_id.clone(),
            slack_bot_token: TextEdit::new(""),
            slack_signing_secret: TextEdit::new(""),
            busy: false,
            error: None,
            created: None,
        }
    }

    pub fn select_kind(&mut self, next: ChannelKind) {
        let cur = self.name.text.trim();
        let is_default = cur.is_empty() || ChannelKind::ALL.iter().any(|k| k.label() == cur);
        self.kind = next;
        if is_default {
            self.name = TextEdit::new(next.label());
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct MediaItem {
    pub url: String,
    pub name: String,
    pub is_video: bool,
    pub mime_type: Option<String>,
    pub poster: Option<String>,
}

pub enum Modal {
    Composer,
    MovePost {
        post_id: String,
        current_space: String,
    },
    ConfirmDeletePost {
        post_id: String,
    },
    Likes {
        post_id: String,
    },
    SpaceEditor(Box<SpaceEditorState>),
    TopicEditor(Box<TopicEditorState>),
    SpacePeople {
        space_id: String,
        space_name: String,
        can_change: bool,
        picker: Option<&'static str>,
    },
    ActorSpaces {
        actor_id: String,
        actor_name: String,
        is_agent: bool,
        picker: Option<&'static str>,
    },
    ConnectAgent(Box<ConnectAgentState>),
    SetupChannel(Box<SetupChannelState>),
    LinkChannelContact {
        contact_id: String,
        contact_name: String,
        contact_detail: String,
    },
    SharePost {
        post_id: String,
    },
    Client(crate::Dialog),
    ResourcePreview(feed_model::SpaceResource),
    Media {
        items: Vec<MediaItem>,
        index: usize,
    },
}

#[derive(Clone, Copy, Debug)]
pub struct Viewport {
    pub width: f32,
    pub height: f32,
    pub top: f32,
    pub bottom: f32,
    pub keyboard: f32,
}

pub fn overlay(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    vp: Viewport,
    composer_caret: Option<[f32; 4]>,
) -> El {
    let Some(modal) = &s.modal else {
        return el();
    };
    match modal {
        Modal::Composer => {
            let Some(c) = &s.composer else {
                return el();
            };
            let phone = vp.width < t.size.wide_from;
            let p = composer::parts(s, feed, c, t, phone, vp, composer_caret);
            if phone {
                composer_phone_sheet(p, vp, t)
            } else {
                let mut footer = row().w_full().gap(8.0).center_y();
                if let Some(tools) = p.tools {
                    footer = footer.child(tools);
                }
                footer = footer.child(el().grow(1.0)).child(p.cancel).child(p.submit);
                dialog_shell_with_overlays(
                    &p.title,
                    580.0,
                    vp,
                    t,
                    p.body,
                    Some(footer),
                    p.space_popover,
                    p.suggest_popover,
                    p.drop_overlay,
                    p.drop_hover,
                )
            }
        }
        Modal::MovePost {
            post_id,
            current_space,
        } => {
            let spaces: Vec<&Actor> = feed
                .writable_spaces()
                .into_iter()
                .filter(|sp| sp.id != *current_space)
                .collect();
            let mut body = col().w_full().gap(4.0);
            if spaces.is_empty() {
                body = body.child(
                    text("No other Spaces you can post in.")
                        .font(t.ty.body)
                        .color(t.muted),
                );
            } else {
                for sp in spaces {
                    let pid = post_id.clone();
                    let sid = sp.id.clone();
                    body = body.child(
                        row()
                            .key(format!("move/sp/{}", sp.id))
                            .w_full()
                            .h(44.0)
                            .px(10.0)
                            .gap(10.0)
                            .center_y()
                            .radius(10.0)
                            .hover_fill(t.raised)
                            .role("button")
                            .label(sp.name.clone())
                            .focusable(true)
                            .on_press(move |s: &mut State| {
                                s.close_modal();
                                s.move_post(&pid, &sid);
                            })
                            .child(avatar(s, sp, 26.0, t))
                            .child(
                                text(sp.name.clone())
                                    .font(t.ty.name)
                                    .color(t.text)
                                    .grow(1.0)
                                    .truncate(),
                            )
                            .child(icon(&glyphs::ARROW, 16.0).color(t.muted)),
                    );
                }
            }
            dialog_shell("Move post to", 420.0, vp, t, body, None)
        }
        Modal::ConfirmDeletePost { post_id } => {
            let pid = post_id.clone();
            let body = text("Delete this post and any replies to it? This can’t be undone.")
                .font(t.ty.body)
                .color(t.muted)
                .wrap();
            let footer = row()
                .w_full()
                .gap(8.0)
                .child(el().grow(1.0))
                .child(
                    row()
                        .key("delete/cancel")
                        .h(38.0)
                        .px(14.0)
                        .radius(10.0)
                        .center()
                        .hover_fill(t.raised)
                        .role("button")
                        .label("Cancel")
                        .focusable(true)
                        .on_press(|s: &mut State| s.close_modal())
                        .child(text("Cancel").font(t.ty.small_strong).color(t.text)),
                )
                .child(
                    row()
                        .key("delete/confirm")
                        .h(38.0)
                        .px(16.0)
                        .radius(10.0)
                        .center()
                        .fill(t.danger)
                        .role("button")
                        .label("Delete post")
                        .focusable(true)
                        .on_press(move |s: &mut State| {
                            s.close_modal();
                            s.delete_post(&pid);
                        })
                        .child(
                            text("Delete post")
                                .font(t.ty.small_strong)
                                .color(Color::WHITE),
                        ),
                );
            dialog_shell("Delete post", 420.0, vp, t, body, Some(footer))
        }
        Modal::Likes { post_id } => {
            let mut body = col().w_full().gap(4.0);
            if s.likes_loading {
                body = body.child(text("Loading likes…").font(t.ty.body).color(t.muted));
            } else if let Some(err) = &s.likes_error {
                let pid = post_id.clone();
                body = body
                    .child(text(err.clone()).font(t.ty.body).color(t.danger).wrap())
                    .child(
                        text("Try again")
                            .font(t.ty.small_strong)
                            .color(t.link)
                            .py(6.0)
                            .role("button")
                            .focusable(true)
                            .on_press(move |s: &mut State| s.open_likes(&pid)),
                    );
            } else if let Some(page) = &s.likes_page {
                if page.actors.is_empty() {
                    body = body.child(text("No likes yet.").font(t.ty.body).color(t.muted));
                } else {
                    for person in &page.actors {
                        let matched = person
                            .actor_id
                            .as_deref()
                            .and_then(|id| feed.actor(id))
                            .or_else(|| {
                                person
                                    .handle
                                    .as_deref()
                                    .and_then(|h| feed.actor_by_handle(h))
                            });
                        let mut line = row()
                            .key(format!("likes/{}", person.key))
                            .w_full()
                            .h(40.0)
                            .px(8.0)
                            .gap(10.0)
                            .center_y()
                            .radius(10.0);
                        if let Some(actor) = matched {
                            let aid = actor.id.clone();
                            line = line
                                .hover_fill(t.raised)
                                .role("button")
                                .label(actor.name.clone())
                                .focusable(true)
                                .on_press(move |s: &mut State| {
                                    s.close_modal();
                                    s.go(Route::Profile(aid.clone()));
                                })
                                .child(avatar(s, actor, 26.0, t))
                                .child(
                                    text(actor.name.clone())
                                        .font(t.ty.name)
                                        .color(t.text)
                                        .grow(1.0)
                                        .truncate(),
                                );
                        } else {
                            line = line.child(
                                text(person.name.clone())
                                    .font(t.ty.body)
                                    .color(t.text)
                                    .truncate(),
                            );
                        }
                        body = body.child(line);
                    }
                }
            }
            dialog_shell("Likes", 400.0, vp, t, body, None)
        }
        Modal::SpaceEditor(ed) => space_editor_dialog(ed, t, vp),
        Modal::TopicEditor(ed) => topic_editor_dialog(s, feed, ed, t, vp),
        Modal::SpacePeople {
            space_id,
            space_name,
            can_change,
            picker,
        } => space_people_dialog(s, feed, space_id, space_name, *can_change, *picker, t, vp),
        Modal::ActorSpaces {
            actor_id,
            actor_name,
            is_agent,
            picker,
        } => actor_spaces_dialog(s, feed, actor_id, actor_name, *is_agent, *picker, t, vp),
        Modal::ConnectAgent(st) => connect_agent_dialog(s, st, t, vp),
        Modal::SetupChannel(st) => setup_channel_dialog(s, feed, st, t, vp),
        Modal::LinkChannelContact {
            contact_id,
            contact_name,
            contact_detail,
        } => link_channel_contact_dialog(s, feed, contact_id, contact_name, contact_detail, t, vp),
        Modal::SharePost { post_id } => share_post_dialog(s, feed, post_id, t, vp),
        Modal::Client(render) => render(t, vp),
        Modal::ResourcePreview(resource) => {
            let (kind, glyph) = ui_kit::zo_resource_meta(Some(&resource.resource_type));
            let mut content = col()
                .key("resource/preview")
                .w_full()
                .gap(14.)
                .child(
                    row()
                        .gap(8.)
                        .center_y()
                        .child(icon(glyph, 18.).color(t.link))
                        .child(text(kind).font(t.ty.small_strong).color(t.link)),
                )
                .child(
                    text(resource.label.clone())
                        .font(t.ty.title)
                        .color(t.text)
                        .wrap(),
                );
            if let Some(body) = &resource.description {
                content = content.child(text(body.clone()).font(t.ty.body).color(t.text).wrap());
            }
            if let Some(detail) = &resource.detail {
                content = content.child(text(detail.clone()).font(t.ty.small).color(t.muted).wrap());
            }
            dialog_shell("Sample preview", 460., vp, t, content, None)
        }
        Modal::Media { items, index } => media_lightbox(s, items, *index, vp, t),
    }
}

fn share_post_dialog(
    s: &State,
    feed: &FeedState,
    post_id: &str,
    t: &Theme,
    vp: Viewport,
) -> El {
    let post = s
        .loaded_thread
        .as_ref()
        .and_then(|th| {
            std::iter::once(&th.root)
                .chain(&th.replies)
                .find(|p| p.id == post_id)
        })
        .or_else(|| s.post(post_id));

    let Some(post) = post else {
        let body = text("This post is no longer available.")
            .font(t.ty.body)
            .color(t.muted);
        return dialog_shell("Share", 440.0, vp, t, body, None);
    };

    let mut body = col().key("share-post/body").w_full().gap(10.0);

    // Compact post preview banner.
    let mut img_count = 0usize;
    let mut vid_count = 0usize;
    let mut file_count = 0usize;
    let mut downloads: Vec<crate::download::DownloadItem> = Vec::new();
    for a in post.attachments() {
        if a.is_image() {
            img_count += 1;
        } else if a.is_video() {
            vid_count += 1;
        } else {
            file_count += 1;
        }
        if !a.url.is_empty() && crate::download::original_download_url(s, &a.url).is_some() {
            downloads.push(crate::download::DownloadItem {
                url: a.url.clone(),
                name: a.name.clone(),
                is_video: a.is_video(),
            });
        }
    }

    let snippet = {
        let trimmed = post.text.trim();
        if !trimmed.is_empty() {
            trimmed.replace('\n', " ")
        } else {
            let mut parts = Vec::new();
            if img_count == 1 {
                parts.push("1 photo".to_owned());
            } else if img_count > 1 {
                parts.push(format!("{img_count} photos"));
            }
            if vid_count == 1 {
                parts.push("1 video".to_owned());
            } else if vid_count > 1 {
                parts.push(format!("{vid_count} videos"));
            }
            if file_count == 1 {
                parts.push("1 file".to_owned());
            } else if file_count > 1 {
                parts.push(format!("{file_count} files"));
            }
            if parts.is_empty() {
                "Post".to_owned()
            } else {
                parts.join(" · ")
            }
        }
    };
    let byline = post.byline(Some(feed));
    let author_line = if post.destination.is_space() {
        format!("{} · {}", byline, post.destination.name)
    } else {
        byline.to_owned()
    };
    body = body.child(
        row()
            .w_full()
            .px(12.0)
            .py(10.0)
            .gap(10.0)
            .center_y()
            .radius(12.0)
            .fill(Theme::mix(t.text, 0.03, t.surface))
            .border(1.0, t.line)
            .child(crate::post::post_avatar(s, post, 28.0, t))
            .child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(1.0)
                    .child(
                        text(author_line)
                            .font(t.ty.tiny)
                            .color(t.muted)
                            .truncate(),
                    )
                    .child(
                        text(snippet)
                            .font(t.ty.small)
                            .color(t.text)
                            .truncate(),
                    ),
            ),
    );

    let action_card = |key: String,
                       glyph: &'static rune::Icon,
                       title: String,
                       subtitle: String,
                       trailing: &'static rune::Icon| {
        row()
            .key(key)
            .w_full()
            .px(12.0)
            .py(10.0)
            .gap(12.0)
            .center_y()
            .radius(12.0)
            .fill(t.raised)
            .hover_fill(t.hover)
            .border(1.0, t.line)
            .role("button")
            .label(title.clone())
            .focusable(true)
            .child(
                row()
                    .size(34.0, 34.0)
                    .radius(9.0)
                    .center()
                    .fill(Theme::mix(t.text, 0.06, t.raised))
                    .child(icon(glyph, 17.0).color(t.text)),
            )
            .child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(1.0)
                    .child(text(title).font(t.ty.small_strong).color(t.text).truncate())
                    .child(text(subtitle).font(t.ty.tiny).color(t.muted).truncate()),
            )
            .child(icon(trailing, 16.0).color(t.muted))
    };

    // 1. Download original(s) when the post has downloadable attachments.
    if !downloads.is_empty() {
        let (dl_title, dl_sub) = if downloads.len() == 1 {
            let item = &downloads[0];
            let title = if item.is_video {
                "Download video".to_owned()
            } else if img_count == 1 && file_count == 0 {
                "Download photo".to_owned()
            } else {
                "Download file".to_owned()
            };
            let sub = if item.name.trim().is_empty() {
                "Save original quality".to_owned()
            } else {
                item.name.clone()
            };
            (title, sub)
        } else {
            let mut summary = Vec::new();
            if img_count > 0 {
                summary.push(if img_count == 1 {
                    "1 photo".to_owned()
                } else {
                    format!("{img_count} photos")
                });
            }
            if vid_count > 0 {
                summary.push(if vid_count == 1 {
                    "1 video".to_owned()
                } else {
                    format!("{vid_count} videos")
                });
            }
            if file_count > 0 {
                summary.push(if file_count == 1 {
                    "1 file".to_owned()
                } else {
                    format!("{file_count} files")
                });
            }
            (
                format!("Download all ({})", downloads.len()),
                summary.join(", "),
            )
        };
        let dl_items = downloads.clone();
        body = body.child(
            action_card(
                "share-post/download".to_owned(),
                &glyphs::DOWNLOAD,
                dl_title,
                dl_sub,
                &glyphs::ARROW,
            )
            .on_press_tx(move |s: &mut State, tx| {
                s.close_modal();
                crate::download::start(s, dl_items.clone(), "share-post/download".into(), tx);
            }),
        );
    }

    // 2. View in Zo: explicit Zo workspace resources or Zo-hosted attachments.
    let mut zo_targets: Vec<(String, String, String, bool)> = Vec::new();
    for res in post.resources() {
        let Some(href) = res.href.as_deref().filter(|h| !h.trim().is_empty()) else {
            continue;
        };
        if res.resource_type.as_deref() == Some("website") {
            continue;
        }
        if !zo_targets.iter().any(|(_, _, u, _)| u == href) {
            let label = if res.label.trim().is_empty() {
                "View in Zo".to_owned()
            } else {
                format!("View {} in Zo", res.label.trim())
            };
            let sub = res
                .resource_type
                .as_deref()
                .map(|rt| format!("Open {rt} in your Zo Cloud"))
                .unwrap_or_else(|| "Open in your Zo Cloud".to_owned());
            zo_targets.push((label, sub, href.to_owned(), false));
        }
    }
    if zo_targets.is_empty()
        && let Some(first_zo_att) = post
            .attachments()
            .find(|a| !a.url.is_empty() && crate::download::open_original_url(s, &a.url).is_some())
    {
        let sub = if first_zo_att.name.trim().is_empty() {
            "Open original in your Zo Cloud".to_owned()
        } else {
            format!("Open {} in Zo", first_zo_att.name.trim())
        };
        zo_targets.push((
            "View in Zo".to_owned(),
            sub,
            first_zo_att.url.clone(),
            true,
        ));
    }
    for (idx, (title, sub, raw_url, via_open_original)) in zo_targets.into_iter().take(3).enumerate()
    {
        let key = if idx == 0 {
            "share-post/view-in-zo".to_owned()
        } else {
            format!("share-post/view-in-zo/{idx}")
        };
        body = body.child(
            action_card(key, &glyphs::EXTERNAL, title, sub, &glyphs::EXTERNAL).on_press_tx(
                move |s: &mut State, tx| {
                    s.close_modal();
                    if via_open_original {
                        crate::download::open_original(s, &raw_url, tx);
                    } else if raw_url.starts_with('/') {
                        crate::download::open_original(s, &raw_url, tx);
                    } else {
                        tx.open_url(&raw_url).ok();
                    }
                },
            ),
        );
    }

    // 3. External links present in the post (websites, X/GitHub/article URLs).
    let mut external_links: Vec<(String, String)> = Vec::new();
    for res in post.resources() {
        if res.resource_type.as_deref() == Some("website")
            && let Some(href) = res
                .href
                .as_deref()
                .filter(|h| h.starts_with("https://") || h.starts_with("http://"))
            && !external_links.iter().any(|(_, u)| u == href)
        {
            let label = if res.label.trim().is_empty() {
                "Share link".to_owned()
            } else {
                format!("Share {}", res.label.trim())
            };
            external_links.push((label, href.to_owned()));
        }
    }
    for a in post.attachments() {
        if let Some(url) = a
            .link_url
            .as_deref()
            .filter(|h| h.starts_with("https://") || h.starts_with("http://"))
            && !external_links.iter().any(|(_, u)| u == url)
        {
            external_links.push(("Share link".to_owned(), url.to_owned()));
        }
    }
    for url in crate::post::links_in_text(&post.text) {
        if !external_links.iter().any(|(_, u)| u == &url) {
            external_links.push(("Share link".to_owned(), url));
        }
    }
    for (idx, (title, url)) in external_links.into_iter().take(3).enumerate() {
        let display_url = url
            .strip_prefix("https://")
            .or_else(|| url.strip_prefix("http://"))
            .unwrap_or(&url)
            .trim_end_matches('/')
            .to_owned();
        let copy_url = url.clone();
        let open_url = url.clone();
        body = body.child(
            row()
                .key(format!("share-post/link/{idx}"))
                .w_full()
                .px(12.0)
                .py(10.0)
                .gap(10.0)
                .center_y()
                .radius(12.0)
                .fill(t.raised)
                .hover_fill(t.hover)
                .border(1.0, t.line)
                .role("button")
                .label(format!("Copy {display_url}"))
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| {
                    tx.copy(copy_url.clone());
                    s.close_modal();
                    s.show_notice("Link copied.");
                })
                .child(
                    row()
                        .size(34.0, 34.0)
                        .radius(9.0)
                        .center()
                        .fill(Theme::mix(t.text, 0.06, t.raised))
                        .child(icon(&glyphs::LINK, 17.0).color(t.link)),
                )
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(1.0)
                        .child(text(title).font(t.ty.small_strong).color(t.text).truncate())
                        .child(
                            text(display_url)
                                .font(t.ty.tiny)
                                .color(t.muted)
                                .truncate(),
                        ),
                )
                .child(
                    row()
                        .key(format!("share-post/link/{idx}/open"))
                        .size(30.0, 30.0)
                        .radius(8.0)
                        .center()
                        .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                        .role("button")
                        .label("Open link")
                        .focusable(true)
                        .on_press_tx(move |s: &mut State, tx| {
                            s.close_modal();
                            tx.open_url(&open_url).ok();
                        })
                        .child(icon(&glyphs::EXTERNAL, 15.0).color(t.muted)),
                ),
        );
    }

    // 4. Copy post link (always available).
    let origin = s
        .net
        .as_ref()
        .map(|n| n.server.origin.clone())
        .unwrap_or_default();
    let post_url = if origin.is_empty() {
        format!("/p/{}", post.id)
    } else {
        format!("{origin}/p/{}", post.id)
    };
    let post_url_display = post_url
        .strip_prefix("https://")
        .or_else(|| post_url.strip_prefix("http://"))
        .unwrap_or(&post_url)
        .to_owned();
    body = body.child(
        action_card(
            "share-post/copy-post-link".to_owned(),
            &glyphs::COPY,
            "Copy post link".to_owned(),
            post_url_display,
            &glyphs::COPY,
        )
        .on_press_tx(move |s: &mut State, tx| {
            tx.copy(post_url.clone());
            s.close_modal();
            s.show_notice("Post link copied.");
        }),
    );

    dialog_shell("Share", 440.0, vp, t, body, None)
}

fn space_editor_dialog(ed: &SpaceEditorState, t: &Theme, vp: Viewport) -> El {
    let is_new = ed.space_id.is_none();
    let title = if ed.confirm_delete {
        "Delete Space"
    } else if is_new {
        "Create space"
    } else {
        "Edit space"
    };

    if ed.confirm_delete {
        let body = text(format!(
            "Delete “{}” and all Posts in it? This can’t be undone.",
            ed.name.text.trim()
        ))
        .font(t.ty.body)
        .color(t.muted)
        .wrap();
        let footer = row()
            .w_full()
            .gap(8.0)
            .child(el().grow(1.0))
            .child(
                row()
                    .key("space-del/cancel")
                    .h(38.0)
                    .px(14.0)
                    .radius(10.0)
                    .center()
                    .hover_fill(t.raised)
                    .role("button")
                    .label("Cancel")
                    .focusable(!ed.busy)
                    .on_press(|s: &mut State| {
                        if let Some(Modal::SpaceEditor(ed)) = &mut s.modal {
                            ed.confirm_delete = false;
                        }
                    })
                    .child(text("Cancel").font(t.ty.small_strong).color(t.text)),
            )
            .child(
                row()
                    .key("space-del/confirm")
                    .h(38.0)
                    .px(16.0)
                    .radius(10.0)
                    .center()
                    .fill(t.danger)
                    .role("button")
                    .label("Delete Space")
                    .focusable(!ed.busy)
                    .on_press(|s: &mut State| s.submit_delete_space())
                    .child(
                        text(if ed.busy {
                            "Deleting…"
                        } else {
                            "Delete Space"
                        })
                        .font(t.ty.small_strong)
                        .color(Color::WHITE),
                    ),
            );
        return dialog_shell(title, 440.0, vp, t, body, Some(footer));
    }

    let mut body = col()
        .w_full()
        .gap(12.0)
        .child(
            col()
                .w_full()
                .gap(4.0)
                .child(text("Name").font(t.ty.small_strong).color(t.text))
                .child(
                    row()
                        .w_full()
                        .h(40.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&ed.name, t.ty.body)
                                .key("space-ed/name")
                                .label("Space name")
                                .single_line()
                                .max_len(80)
                                .placeholder("Space name", t.muted)
                                .color(t.text)
                                .grow(1.0)
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::SpaceEditor(ed)) => &mut ed.name,
                                    _ => &mut s.empty_edit,
                                }),
                        ),
                ),
        )
        .child(
            col()
                .w_full()
                .gap(4.0)
                .child(text("Description").font(t.ty.small_strong).color(t.text))
                .child(
                    col()
                        .w_full()
                        .min_h(72.0)
                        .px(12.0)
                        .py(8.0)
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&ed.description, t.ty.body)
                                .key("space-ed/desc")
                                .label("Space description")
                                .max_len(1000)
                                .placeholder("What this Space is for", t.muted)
                                .color(t.text)
                                .w_full()
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::SpaceEditor(ed)) => &mut ed.description,
                                    _ => &mut s.empty_edit,
                                }),
                        ),
                ),
        )
        .child(
            col()
                .w_full()
                .gap(4.0)
                .child(text("Links").font(t.ty.small_strong).color(t.text))
                .child(
                    col()
                        .w_full()
                        .min_h(64.0)
                        .px(12.0)
                        .py(8.0)
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&ed.links, t.ty.body)
                                .key("space-ed/links")
                                .label("Space links")
                                .placeholder("https://example.com (one per line)", t.muted)
                                .color(t.text)
                                .w_full()
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::SpaceEditor(ed)) => &mut ed.links,
                                    _ => &mut s.empty_edit,
                                }),
                        ),
                ),
        );

    if !is_new && !ed.is_home {
        let archived = ed.archived;
        body = body.child(
            row()
                .key("space-ed/archive")
                .gap(8.0)
                .py(4.0)
                .center_y()
                .role("checkbox")
                .checked(archived)
                .focusable(!ed.busy)
                .on_press(|s: &mut State| {
                    if let Some(Modal::SpaceEditor(ed)) = &mut s.modal {
                        ed.archived = !ed.archived;
                    }
                })
                .child(check_box(archived, t))
                .child(text("Archive space").font(t.ty.small_strong).color(t.text)),
        );
    }

    if let Some(err) = &ed.error {
        body = body.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    }

    let can = !ed.busy && !ed.name.text.trim().is_empty();
    let mut footer = row().w_full().gap(8.0).center_y();
    if ed.can_delete {
        footer = footer.child(
            row()
                .key("space-ed/delete")
                .h(38.0)
                .px(12.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Delete Space")
                .focusable(!ed.busy)
                .on_press(|s: &mut State| {
                    if let Some(Modal::SpaceEditor(ed)) = &mut s.modal {
                        ed.confirm_delete = true;
                    }
                })
                .child(text("Delete Space").font(t.ty.small_strong).color(t.danger)),
        );
    }
    footer = footer
        .child(el().grow(1.0))
        .child(
            row()
                .key("space-ed/cancel")
                .h(38.0)
                .px(14.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Cancel")
                .focusable(!ed.busy)
                .on_press(|s: &mut State| s.close_modal())
                .child(text("Cancel").font(t.ty.small_strong).color(t.muted)),
        )
        .child(
            row()
                .key("space-ed/save")
                .h(38.0)
                .px(18.0)
                .radius(10.0)
                .center()
                .fill(if can { t.text } else { t.raised })
                .role("button")
                .label("Save")
                .focusable(can)
                .on_press(|s: &mut State| s.submit_space_editor())
                .child(
                    text(if ed.busy { "Saving…" } else { "Save" })
                        .font(t.ty.small_strong)
                        .color(if can { t.canvas } else { t.muted }),
                ),
        );

    dialog_shell(title, 480.0, vp, t, body, Some(footer))
}

fn topic_editor_dialog(
    s: &State,
    _feed: &FeedState,
    ed: &TopicEditorState,
    t: &Theme,
    vp: Viewport,
) -> El {
    let is_new = ed.topic_id.is_none();
    let title = if is_new { "New Topic" } else { "Edit Topic" };

    let mut body = col()
        .w_full()
        .gap(12.0)
        .child(
            col()
                .w_full()
                .gap(4.0)
                .child(text("Name").font(t.ty.small_strong).color(t.text))
                .child(
                    row()
                        .w_full()
                        .h(40.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&ed.name, t.ty.body)
                                .key("topic-ed/name")
                                .label("Topic name")
                                .single_line()
                                .max_len(40)
                                .placeholder("Topic name", t.muted)
                                .color(t.text)
                                .grow(1.0)
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::TopicEditor(ed)) => &mut ed.name,
                                    _ => &mut s.empty_edit,
                                }),
                        ),
                ),
        )
        .child(text("Tags").font(t.ty.small_strong).color(t.text));

    if s.workspace_tags_loading {
        body = body.child(
            text("Loading the Cloud’s tags…")
                .font(t.ty.small)
                .color(t.muted),
        );
    } else if s.workspace_tags.is_empty() {
        body = body.child(
            text("This Zo Cloud has no tags yet. Make a tag in Zo by tagging a file, Website, or resource with it.")
                .font(t.ty.small)
                .color(t.muted)
                .wrap(),
        );
    } else {
        if s.workspace_tags.len() > 8 {
            body = body.child(
                row()
                    .w_full()
                    .h(36.0)
                    .px(12.0)
                    .center_y()
                    .radius(10.0)
                    .fill(t.raised)
                    .child(
                        text_input(&ed.filter, t.ty.body)
                            .key("topic-ed/filter")
                            .label("Find a tag")
                            .single_line()
                            .placeholder("Find a tag", t.muted)
                            .color(t.text)
                            .grow(1.0)
                            .on_edit(|s: &mut State| match &mut s.modal {
                                Some(Modal::TopicEditor(ed)) => &mut ed.filter,
                                _ => &mut s.empty_edit,
                            }),
                    ),
            );
        }
        let q = ed.filter.text.trim().trim_start_matches('#').to_lowercase();
        let mut list = col().w_full().gap(4.0);
        for tg in &s.workspace_tags {
            let selected = ed.chosen_tags.iter().any(|id| id == &tg.id);
            if !selected
                && !q.is_empty()
                && !tg.name.to_lowercase().contains(&q)
                && !tg.token.to_lowercase().contains(&q)
            {
                continue;
            }
            let tid = tg.id.clone();
            list = list.child(
                row()
                    .key(format!("topic-ed/tag/{}", tg.id))
                    .w_full()
                    .h(36.0)
                    .px(10.0)
                    .gap(8.0)
                    .center_y()
                    .radius(8.0)
                    .fill(if selected {
                        Theme::mix(t.accent, 0.14, t.canvas)
                    } else {
                        t.raised
                    })
                    .role("checkbox")
                    .checked(selected)
                    .label(tg.name.clone())
                    .focusable(!ed.busy)
                    .on_press(move |s: &mut State| {
                        if let Some(Modal::TopicEditor(ed)) = &mut s.modal {
                            if let Some(pos) = ed.chosen_tags.iter().position(|id| id == &tid) {
                                ed.chosen_tags.remove(pos);
                            } else {
                                ed.chosen_tags.push(tid.clone());
                            }
                        }
                    })
                    .child(
                        text(format!("#{}", tg.name))
                            .font(t.ty.small_strong)
                            .color(if selected { t.link } else { t.text })
                            .grow(1.0)
                            .truncate(),
                    )
                    .child(text(tg.posts.to_string()).font(t.ty.tiny).color(t.muted)),
            );
        }
        body = body.child(list);
    }

    if let Some(err) = &ed.error {
        body = body.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    }

    let can = !ed.busy && !ed.name.text.trim().is_empty() && !ed.chosen_tags.is_empty();
    let mut footer = row().w_full().gap(8.0).center_y();
    if let Some(tid) = ed.topic_id.clone() {
        footer = footer.child(
            row()
                .key("topic-ed/delete")
                .h(38.0)
                .px(12.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Delete Topic")
                .focusable(!ed.busy)
                .on_press(move |s: &mut State| s.submit_delete_topic(&tid))
                .child(text("Delete Topic").font(t.ty.small_strong).color(t.danger)),
        );
    }
    footer = footer
        .child(el().grow(1.0))
        .child(
            row()
                .key("topic-ed/cancel")
                .h(38.0)
                .px(14.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Cancel")
                .focusable(!ed.busy)
                .on_press(|s: &mut State| s.close_modal())
                .child(text("Cancel").font(t.ty.small_strong).color(t.muted)),
        )
        .child(
            row()
                .key("topic-ed/save")
                .h(38.0)
                .px(18.0)
                .radius(10.0)
                .center()
                .fill(if can { t.text } else { t.raised })
                .role("button")
                .label("Save")
                .focusable(can)
                .on_press(|s: &mut State| s.submit_topic_editor())
                .child(
                    text(if ed.busy { "Saving…" } else { "Save" })
                        .font(t.ty.small_strong)
                        .color(if can { t.canvas } else { t.muted }),
                ),
        );

    dialog_shell(title, 460.0, vp, t, body, Some(footer))
}

#[allow(clippy::too_many_arguments)]
fn space_people_dialog(
    s: &State,
    feed: &FeedState,
    space_id: &str,
    space_name: &str,
    can_change: bool,
    picker: Option<&'static str>,
    t: &Theme,
    vp: Viewport,
) -> El {
    let mut body = col().w_full().gap(14.0).child(
        text("Viewers read and like. Editors also post and reply. People and agents are added alike.")
            .font(t.ty.small)
            .color(t.muted)
            .wrap(),
    );
    if s.space_access_loading && s.space_access.is_none() {
        body = body.child(text("Loading people…").font(t.ty.body).color(t.muted));
    } else if let Some(err) = &s.space_access_error {
        body = body.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    } else if let Some(graph) = &s.space_access {
        let active_people: Vec<&feed_model::AccessPerson> = graph
            .people
            .iter()
            .filter(|p| p.kind != "app" && (p.status.is_empty() || p.status == "active"))
            .collect();
        let role_for = |pid: &str| {
            graph
                .relationships
                .iter()
                .find(|r| r.space_id == space_id && r.person_id == pid)
                .map(|r| {
                    let role = if r.role == "collaborator" || r.role == "editor" {
                        "editor"
                    } else {
                        "viewer"
                    };
                    (role, r.inherited_from.first().map(String::as_str))
                })
        };
        for (role, heading, empty_msg, add_label) in [
            ("editor", "Editors", "No Editors yet.", "Add editors"),
            ("viewer", "Viewers", "No Viewers yet.", "Add viewers"),
        ] {
            let mut section = col()
                .w_full()
                .gap(6.0)
                .child(text(heading).font(t.ty.body_strong).color(t.text));
            let mut count = 0;
            for person in &active_people {
                let Some((held_role, given)) = role_for(&person.id) else {
                    continue;
                };
                if held_role != role {
                    continue;
                }
                count += 1;
                let mut notes = Vec::new();
                if person.kind == "agent" {
                    notes.push("Agent");
                }
                if let Some(g) = given {
                    notes.push(match g {
                        "owner" => "Cloud owner",
                        "maker" => "Made this Space",
                        "everywhere" if role == "editor" => "Edits all Spaces",
                        "everywhere" => "Views all Spaces",
                        _ => g,
                    });
                }
                let leading = feed
                    .actor(&person.id)
                    .map(|a| avatar(s, a, 28.0, t))
                    .unwrap_or_else(|| {
                        row()
                            .size(28.0, 28.0)
                            .radius(14.0)
                            .center()
                            .fill(t.raised)
                            .child(
                                text(crate::avatar::initial(&person.name))
                                    .font(t.ty.tiny)
                                    .color(t.text),
                            )
                    });
                let mut line = row()
                    .key(format!("sp-acc/{role}/{}", person.id))
                    .w_full()
                    .py(4.0)
                    .gap(10.0)
                    .center_y()
                    .child(leading)
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .child(
                                text(person.name.clone())
                                    .font(t.ty.small_strong)
                                    .color(t.text)
                                    .truncate(),
                            )
                            .child(if notes.is_empty() {
                                el()
                            } else {
                                text(notes.join(" · "))
                                    .font(t.ty.tiny)
                                    .color(t.muted)
                                    .truncate()
                            }),
                    );
                if can_change && given.is_none() {
                    let sid = space_id.to_owned();
                    let pid = person.id.clone();
                    line = line.child(
                        row()
                            .key(format!("sp-acc/rm/{role}/{}", person.id))
                            .h(28.0)
                            .px(10.0)
                            .radius(8.0)
                            .center()
                            .border(1.0, t.line)
                            .hover_fill(t.raised)
                            .role("button")
                            .label(format!("Remove {}", person.name))
                            .focusable(!s.access_busy)
                            .on_press(move |s: &mut State| {
                                s.set_space_access(&sid, &pid, None, None);
                            })
                            .child(text("Remove").font(t.ty.tiny).color(t.text)),
                    );
                }
                section = section.child(line);
            }
            if count == 0 {
                section = section.child(text(empty_msg).font(t.ty.small).color(t.muted));
            }
            if can_change {
                let candidates: Vec<&feed_model::AccessPerson> = active_people
                    .iter()
                    .copied()
                    .filter(|p| match role_for(&p.id) {
                        Some((r, g)) => {
                            r != role
                                && !matches!(g, Some("owner" | "maker"))
                                && !(g == Some("everywhere") && role == "viewer")
                        }
                        None => true,
                    })
                    .collect();
                if !candidates.is_empty() {
                    let open = picker == Some(role);
                    section = section.child(
                        row()
                            .key(format!("sp-acc/add-btn/{role}"))
                            .h(32.0)
                            .px(10.0)
                            .gap(6.0)
                            .center_y()
                            .radius(8.0)
                            .fill(t.raised)
                            .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                            .role("button")
                            .label(add_label)
                            .focusable(!s.access_busy)
                            .on_press(move |s: &mut State| {
                                if let Some(Modal::SpacePeople { picker, .. }) = &mut s.modal {
                                    *picker = if *picker == Some(role) {
                                        None
                                    } else {
                                        Some(role)
                                    };
                                }
                            })
                            .child(
                                text(format!("{add_label}…"))
                                    .font(t.ty.small_strong)
                                    .color(t.text)
                                    .grow(1.0),
                            )
                            .child(icon(&glyphs::CHEVRON, 14.0).color(t.muted)),
                    );
                    if open {
                        let mut menu = col()
                            .w_full()
                            .padding(4.0)
                            .radius(10.0)
                            .fill(t.surface)
                            .border(1.0, t.line);
                        for p in candidates {
                            let sid = space_id.to_owned();
                            let pid = p.id.clone();
                            menu = menu.child(
                                row()
                                    .key(format!("sp-acc/pick/{role}/{}", p.id))
                                    .w_full()
                                    .h(36.0)
                                    .px(8.0)
                                    .gap(8.0)
                                    .center_y()
                                    .radius(8.0)
                                    .hover_fill(t.raised)
                                    .role("button")
                                    .label(p.name.clone())
                                    .focusable(!s.access_busy)
                                    .on_press(move |s: &mut State| {
                                        if let Some(Modal::SpacePeople { picker, .. }) =
                                            &mut s.modal
                                        {
                                            *picker = None;
                                        }
                                        s.set_space_access(&sid, &pid, Some(role), None);
                                    })
                                    .child(
                                        text(p.name.clone())
                                            .font(t.ty.small_strong)
                                            .color(t.text)
                                            .grow(1.0)
                                            .truncate(),
                                    )
                                    .child(if p.kind == "agent" {
                                        text("Agent").font(t.ty.tiny).color(t.muted)
                                    } else {
                                        el()
                                    }),
                            );
                        }
                        section = section.child(menu);
                    }
                }
            }
            body = body.child(section);
        }
    }
    dialog_shell(&format!("People in {space_name}"), 460.0, vp, t, body, None)
}

#[allow(clippy::too_many_arguments)]
fn actor_spaces_dialog(
    s: &State,
    feed: &FeedState,
    actor_id: &str,
    actor_name: &str,
    is_agent: bool,
    picker: Option<&'static str>,
    t: &Theme,
    vp: Viewport,
) -> El {
    let mut body = col().w_full().gap(14.0);
    if s.actor_access_loading && s.actor_access.is_none() {
        body = body.child(text("Loading Spaces…").font(t.ty.body).color(t.muted));
    } else if let Some(err) = &s.actor_access_error {
        body = body.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    } else if let Some(places) = &s.actor_access {
        let intro = if places.owner {
            format!("{actor_name} is a Cloud owner, and owners edit every Space.")
        } else {
            format!(
                "What {actor_name} can edit and view. Viewing is reading and liking; editing is also posting and replying{}.",
                if is_agent {
                    ", and answering when tagged"
                } else {
                    ""
                }
            )
        };
        body = body.child(text(intro).font(t.ty.small).color(t.muted).wrap());
        let all = if places.owner {
            Some("editor")
        } else {
            places.everywhere.as_deref()
        };
        for (role, heading, empty_msg, all_label) in [
            ("editor", "Edits", "Edits no Spaces yet.", "Edit all Spaces"),
            (
                "viewer",
                "Views",
                "Views no other Spaces yet.",
                "View all Spaces",
            ),
        ] {
            let mut section = col()
                .w_full()
                .gap(6.0)
                .child(text(heading).font(t.ty.body_strong).color(t.text));
            let all_on = if role == "editor" {
                all == Some("editor")
            } else {
                all.is_some()
            };
            if places.may_change_everywhere || all_on {
                let disabled = s.access_busy
                    || !places.may_change_everywhere
                    || (role == "viewer" && all == Some("editor"));
                let aid = actor_id.to_owned();
                section = section.child(
                    row()
                        .key(format!("ac-sp/all/{role}"))
                        .w_full()
                        .py(4.0)
                        .gap(8.0)
                        .center_y()
                        .role("switch")
                        .checked(all_on)
                        .label(all_label)
                        .focusable(!disabled)
                        .on_press(move |s: &mut State| {
                            if !disabled {
                                let next = if all_on { None } else { Some(role) };
                                s.set_actor_everywhere(&aid, next);
                            }
                        })
                        .child(check_box(all_on, t))
                        .child(text(all_label).font(t.ty.small_strong).color(if disabled {
                            t.muted
                        } else {
                            t.text
                        })),
                );
            }
            if !all_on {
                let rows: Vec<&feed_model::ActorSpacePlace> = places
                    .spaces
                    .iter()
                    .filter(|p| p.role.as_deref() == Some(role))
                    .collect();
                if rows.is_empty() {
                    section = section.child(text(empty_msg).font(t.ty.small).color(t.muted));
                }
                for pl in rows {
                    let leading = feed
                        .actor(&pl.space_id)
                        .map(|sp| avatar(s, sp, 26.0, t))
                        .unwrap_or_else(el);
                    let mut line = row()
                        .key(format!("ac-sp/{role}/{}", pl.space_id))
                        .w_full()
                        .py(4.0)
                        .gap(10.0)
                        .center_y()
                        .child(leading)
                        .child(
                            col()
                                .grow(1.0)
                                .shrink()
                                .min_w(0.0)
                                .child(
                                    text(pl.name.clone())
                                        .font(t.ty.small_strong)
                                        .color(t.text)
                                        .truncate(),
                                )
                                .child(if pl.maker {
                                    text("Made this Space").font(t.ty.tiny).color(t.muted)
                                } else {
                                    el()
                                }),
                        );
                    if pl.may_change && pl.listed.as_deref() == Some(role) {
                        let sid = pl.space_id.clone();
                        let aid = actor_id.to_owned();
                        let reload = actor_id.to_owned();
                        line = line.child(
                            row()
                                .key(format!("ac-sp/rm/{role}/{}", pl.space_id))
                                .h(28.0)
                                .px(10.0)
                                .radius(8.0)
                                .center()
                                .border(1.0, t.line)
                                .hover_fill(t.raised)
                                .role("button")
                                .label(format!("Remove {}", pl.name))
                                .focusable(!s.access_busy)
                                .on_press(move |s: &mut State| {
                                    s.set_space_access(&sid, &aid, None, Some(reload.clone()));
                                })
                                .child(text("Remove").font(t.ty.tiny).color(t.text)),
                        );
                    }
                    section = section.child(line);
                }
                let candidates: Vec<&feed_model::ActorSpacePlace> = places
                    .spaces
                    .iter()
                    .filter(|p| {
                        p.may_change
                            && p.role.as_deref() != Some(role)
                            && !(role == "viewer" && all == Some("editor"))
                    })
                    .collect();
                if !candidates.is_empty() {
                    let open = picker == Some(role);
                    section = section.child(
                        row()
                            .key(format!("ac-sp/add-btn/{role}"))
                            .h(32.0)
                            .px(10.0)
                            .gap(6.0)
                            .center_y()
                            .radius(8.0)
                            .fill(t.raised)
                            .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                            .role("button")
                            .label("Add a Space")
                            .focusable(!s.access_busy)
                            .on_press(move |s: &mut State| {
                                if let Some(Modal::ActorSpaces { picker, .. }) = &mut s.modal {
                                    *picker = if *picker == Some(role) {
                                        None
                                    } else {
                                        Some(role)
                                    };
                                }
                            })
                            .child(
                                text("Add a Space…")
                                    .font(t.ty.small_strong)
                                    .color(t.text)
                                    .grow(1.0),
                            )
                            .child(icon(&glyphs::CHEVRON, 14.0).color(t.muted)),
                    );
                    if open {
                        let mut menu = col()
                            .w_full()
                            .padding(4.0)
                            .radius(10.0)
                            .fill(t.surface)
                            .border(1.0, t.line);
                        for pl in candidates {
                            let sid = pl.space_id.clone();
                            let aid = actor_id.to_owned();
                            let reload = actor_id.to_owned();
                            menu = menu.child(
                                row()
                                    .key(format!("ac-sp/pick/{role}/{}", pl.space_id))
                                    .w_full()
                                    .h(36.0)
                                    .px(8.0)
                                    .gap(8.0)
                                    .center_y()
                                    .radius(8.0)
                                    .hover_fill(t.raised)
                                    .role("button")
                                    .label(pl.name.clone())
                                    .focusable(!s.access_busy)
                                    .on_press(move |s: &mut State| {
                                        if let Some(Modal::ActorSpaces { picker, .. }) =
                                            &mut s.modal
                                        {
                                            *picker = None;
                                        }
                                        s.set_space_access(
                                            &sid,
                                            &aid,
                                            Some(role),
                                            Some(reload.clone()),
                                        );
                                    })
                                    .child(
                                        text(pl.name.clone())
                                            .font(t.ty.small_strong)
                                            .color(t.text)
                                            .grow(1.0)
                                            .truncate(),
                                    ),
                            );
                        }
                        section = section.child(menu);
                    }
                }
            }
            body = body.child(section);
        }
    }
    dialog_shell(
        &format!("Spaces for {actor_name}"),
        460.0,
        vp,
        t,
        body,
        None,
    )
}

pub fn step_media_lightbox(s: &mut State, delta: isize) -> bool {
    let Some(Modal::Media { items, index }) = s.modal.as_mut() else {
        return false;
    };
    if items.len() <= 1 {
        return false;
    }
    let cur = *index;
    let next = (cur as isize + delta).clamp(0, items.len() as isize - 1) as usize;
    if next == cur {
        return false;
    }
    let leaving_video = items
        .get(cur)
        .filter(|m| m.is_video)
        .map(|m| m.url.clone());
    *index = next;
    if let Some(url) = leaving_video {
        crate::video::pause(s, &url);
    }
    true
}

fn media_lightbox(s: &State, items: &[MediaItem], index: usize, vp: Viewport, t: &Theme) -> El {
    let Some(item) = items.get(index).or_else(|| items.first()) else {
        return el();
    };
    let url = item.url.as_str();
    let name = item.name.as_str();
    let open_raw = item.url.clone();
    let can_open = crate::download::open_original_url(s, &open_raw).is_some();
    let copy_target = crate::media_copy::CopyTarget::from_media_item(item);
    let stage_target = copy_target.clone();

    let stage = if item.is_video {
        crate::post::lightbox_video_stage(s, item, t)
    } else if let Some(photo) = s.photos.get(url).filter(|p| p.size().is_some()) {
        el().w_full()
            .grow(1.0)
            .min_h(0.0)
            .pixels_fit(photo.pixels(), SurfaceFit::Fit)
    } else {
        row()
            .w_full()
            .grow(1.0)
            .center()
            .child(text("Loading image…").font(t.ty.body).color(Color::WHITE))
    }
    .on_secondary_press(move |s: &mut State, press, tx| {
        crate::media_copy::open_menu(s, stage_target.clone(), press, tx);
    });

    let top_pad = vp.top + 12.0;
    let bottom_pad = vp.bottom.max(16.0);
    let mut top_bar = row()
        .w_full()
        .pt(top_pad)
        .pb(12.0)
        .px(16.0)
        .gap(10.0)
        .center_y()
        .child(
            text(name.to_owned())
                .font(t.ty.body_strong)
                .color(Color::WHITE)
                .grow(1.0)
                .truncate(),
        );
    if items.len() > 1 {
        top_bar = top_bar.child(
            row()
                .h(28.0)
                .px(10.0)
                .radius(14.0)
                .center()
                .fill(Color::WHITE.alpha(0.14))
                .child(
                    text(format!("{} / {}", index + 1, items.len()))
                        .font(t.ty.tiny)
                        .color(Color::WHITE),
                ),
        );
    }
    let compact = vp.width < 460.0;
    {
        let copy_label = copy_target.kind.copy_label();
        let copy_btn_target = copy_target.clone();
        let mut copy_btn = row()
            .key("lightbox/copy")
            .h(34.0)
            .px(if compact { 10.0 } else { 12.0 })
            .gap(6.0)
            .radius(17.0)
            .center()
            .fill(Color::WHITE.alpha(0.14))
            .hover_fill(Color::WHITE.alpha(0.24))
            .role("button")
            .label(copy_label)
            .focusable(true)
            .on_press_tx(move |s: &mut State, tx| {
                crate::media_copy::copy_media(s, &copy_btn_target, tx);
            })
            .child(icon(&glyphs::COPY, 16.0).color(Color::WHITE));
        if !compact {
            copy_btn = copy_btn.child(text("Copy").font(t.ty.small_strong).color(Color::WHITE));
        }
        top_bar = top_bar.child(copy_btn);
    }
    let dl_item = crate::download::DownloadItem {
        url: item.url.clone(),
        name: item.name.clone(),
        is_video: item.is_video,
    };
    if crate::download::original_download_url(s, &dl_item.url).is_some() {
        let mut dl_btn = row()
            .key("lightbox/download")
            .h(34.0)
            .px(if compact { 10.0 } else { 12.0 })
            .gap(6.0)
            .radius(17.0)
            .center()
            .fill(Color::WHITE.alpha(0.14))
            .hover_fill(Color::WHITE.alpha(0.24))
            .role("button")
            .label("Download original")
            .focusable(true)
            .on_press_tx(move |s: &mut State, tx| {
                crate::download::start(s, vec![dl_item.clone()], "lightbox/download".into(), tx);
            })
            .child(icon(&glyphs::DOWNLOAD, 16.0).color(Color::WHITE));
        if !compact {
            dl_btn = dl_btn.child(text("Download").font(t.ty.small_strong).color(Color::WHITE));
        }
        top_bar = top_bar.child(dl_btn);
    }
    if can_open {
        top_bar = top_bar.child(
            row()
                .key("lightbox/open")
                .h(34.0)
                .px(12.0)
                .radius(17.0)
                .center()
                .fill(Color::WHITE.alpha(0.14))
                .hover_fill(Color::WHITE.alpha(0.24))
                .role("button")
                .label("Open in Zo")
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| {
                    crate::download::open_original(s, &open_raw, tx);
                })
                .child(text("Open").font(t.ty.small_strong).color(Color::WHITE)),
        );
    }
    top_bar = top_bar.child(
        row()
            .key("lightbox/close")
            .size(36.0, 36.0)
            .radius(18.0)
            .center()
            .fill(Color::WHITE.alpha(0.14))
            .hover_fill(Color::WHITE.alpha(0.24))
            .role("button")
            .label("Close")
            .focusable(true)
            .on_press(|s: &mut State| s.close_modal())
            .child(icon(&glyphs::CLOSE, 20.0).color(Color::WHITE)),
    );

    let mut content_row = row()
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .px(if vp.width < 520.0 { 10.0 } else { 24.0 })
        .pb(bottom_pad)
        .gap(10.0)
        .center_y();

    if items.len() > 1 {
        let can_prev = index > 0;
        let mut prev_btn = row()
            .key("lightbox/prev")
            .size(40.0, 40.0)
            .radius(20.0)
            .center()
            .fill(Color::WHITE.alpha(if can_prev { 0.14 } else { 0.05 }))
            .child(
                icon(&glyphs::BACK, 20.0)
                    .color(Color::WHITE.alpha(if can_prev { 1.0 } else { 0.3 })),
            );
        if can_prev {
            prev_btn = prev_btn
                .hover_fill(Color::WHITE.alpha(0.26))
                .role("button")
                .label("Previous media")
                .focusable(true)
                .on_press(|s: &mut State| {
                    step_media_lightbox(s, -1);
                });
        }
        content_row = content_row.child(prev_btn);
    }

    content_row = content_row.child(
        col()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .h_full()
            .min_h(0.0)
            .center()
            .child(stage),
    );

    if items.len() > 1 {
        let can_next = index + 1 < items.len();
        let mut next_btn = row()
            .key("lightbox/next")
            .size(40.0, 40.0)
            .radius(20.0)
            .center()
            .fill(Color::WHITE.alpha(if can_next { 0.14 } else { 0.05 }))
            .child(
                icon(&glyphs::FORWARD, 20.0)
                    .color(Color::WHITE.alpha(if can_next { 1.0 } else { 0.3 })),
            );
        if can_next {
            next_btn = next_btn
                .hover_fill(Color::WHITE.alpha(0.26))
                .role("button")
                .label("Next media")
                .focusable(true)
                .on_press(|s: &mut State| {
                    step_media_lightbox(s, 1);
                });
        }
        content_row = content_row.child(next_btn);
    }

    col()
        .key("lightbox")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .fill(Color::BLACK.alpha(0.92))
        .on_press(|s: &mut State| s.close_modal())
        .child(top_bar.on_press(|_: &mut State| {}))
        .child(content_row)
}

/// Room left above a full-page phone sheet, so the page behind still shows.
pub(crate) const PHONE_SHEET_GAP: f32 = 6.0;

/// Dims the page behind [`composer_phone_sheet`].
pub(crate) fn phone_sheet_scrim(t: &Theme) -> El {
    el().key("modal/scrim")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .fill(t.scrim)
}

/// The phone compose sheet: a full page over the feed, with its Post button resting on the
/// software keyboard. A press anywhere inside keeps the keyboard up.
fn composer_phone_sheet(p: composer::ComposerParts, vp: Viewport, t: &Theme) -> El {
    let top = vp.top + PHONE_SHEET_GAP;
    let height = (vp.height - top).max(120.0);
    let r = composer::PHONE_SHEET_RADIUS;
    let side = 84.0;
    let header = row()
        .w_full()
        .h(composer::PHONE_HEADER_H)
        .px(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(row().w(side).child(p.cancel))
        .child(
            row().grow(1.0).center().child(
                text(p.title)
                    .font(composer::phone_strong(t))
                    .color(t.text)
                    .role("heading")
                    .truncate(),
            ),
        )
        .child(el().w(side));

    let mut bar = row()
        .key("composer/bar")
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(8.0)
        .center_y();
    if let Some(tools) = p.tools {
        bar = bar.child(tools);
    }
    bar = bar.child(el().grow(1.0)).child(p.submit);
    if p.space_popover.is_some() {
        // The Space picker covers it.
        bar = bar.opacity(0.0).inert();
    }

    let mut card = col()
        .key("modal/card")
        .w_full()
        .h(height)
        .corners([r, r, 0.0, 0.0])
        .continuous_corners()
        .fill(t.surface)
        .preserve_focus_on_press(true)
        .on_press(|_: &mut State| {})
        .child(header)
        .child(
            col()
                .key("composer/page")
                .w_full()
                .grow(1.0)
                .shrink()
                .min_h(0.0)
                .scroll(ScrollSpec::default())
                .pl(16.0)
                .pt(12.0)
                .pb(20.0)
                // The empty page below the text is part of the field.
                .on_press_tx(|_: &mut State, tx| tx.focus_when_shown("composer/input", false))
                .child(p.body),
        )
        .child(bar)
        .child(el().h(vp.keyboard.max(vp.bottom)));
    if let Some(popover) = p.space_popover {
        card = card.child(popover);
    }
    if let Some(drop_overlay) = p.drop_overlay {
        card = card.child(drop_overlay);
    }

    let mut backdrop = col()
        .key("modal/backdrop")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .pt(top)
        .preserve_focus_on_press(true)
        // The sheet slides up over `phone_sheet_scrim`, which fades on its own.
        .transition(Transition::offset(0.0, height).fade_last(0.01))
        .transition_motion(
            Spring::new(0.38, 0.0),
            Curve::tween(0.22, Easing::EASE_IN),
        )
        // Only a draft with nothing in it closes from out here.
        .on_press(|s: &mut State| {
            if s.composer
                .as_ref()
                .is_none_or(|c| !c.busy && !c.has_draft())
            {
                s.close_modal();
            }
        })
        .child(card);
    if let Some(suggest) = p.suggest_popover {
        backdrop = backdrop.child(suggest);
    }
    backdrop
}

pub fn dialog_shell(
    title: &str,
    max_w: f32,
    vp: Viewport,
    t: &Theme,
    body: El,
    footer: Option<El>,
) -> El {
    dialog_shell_with_overlays(title, max_w, vp, t, body, footer, None, None, None, false)
}

#[allow(clippy::too_many_arguments)]
fn dialog_shell_with_overlays(
    title: &str,
    max_w: f32,
    vp: Viewport,
    t: &Theme,
    body: El,
    footer: Option<El>,
    overlay: Option<El>,
    floating_overlay: Option<El>,
    drop_overlay: Option<El>,
    drop_hover: bool,
) -> El {
    let w = max_w.min((vp.width - 32.0).max(280.0));
    let pad_top = vp.top + 12.0;
    let pad_bottom = if vp.keyboard > 0.0 {
        vp.keyboard + 10.0
    } else {
        vp.bottom.max(12.0)
    };
    let max_h = (vp.height - pad_top - pad_bottom).clamp(140.0, 680.0);
    let mut card = col()
        .key("modal/card")
        .w(w)
        .max_h(max_h)
        .radius(20.0)
        .continuous_corners()
        .fill(t.surface)
        .border(
            if drop_hover { 2.0 } else { 1.0 },
            if drop_hover { t.accent } else { t.line },
        )
        .shadow(16.0, 48.0, Color::BLACK.alpha(0.32))
        .on_press(|_: &mut State| {})
        .child(
            row()
                .w_full()
                .h(56.0)
                .px(20.0)
                .center_y()
                .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                .child(
                    text(title.to_owned())
                        .font(t.ty.body_strong)
                        .color(t.text)
                        .role("heading")
                        .grow(1.0)
                        .truncate(),
                )
                .child(
                    row()
                        .key("modal/close")
                        .size(34.0, 34.0)
                        .mr(-6.0)
                        .radius(8.0)
                        .center()
                        .hover_fill(t.raised)
                        .role("button")
                        .label("Close")
                        .focusable(true)
                        .on_press(|s: &mut State| s.close_modal())
                        .child(icon(&glyphs::CLOSE, 20.0).color(t.muted)),
                ),
        )
        .child(
            col()
                .w_full()
                .shrink()
                .min_h(0.0)
                .scroll(ScrollSpec::default())
                .px(20.0)
                .py(16.0)
                .child(body),
        );
    if let Some(footer) = footer {
        card = card.child(
            row()
                .w_full()
                .px(20.0)
                .py(14.0)
                .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
                .child(footer),
        );
    }
    if let Some(ov) = overlay {
        card = card.child(ov);
    }
    if let Some(drop_ov) = drop_overlay {
        card = card.child(drop_ov);
    }
    let mut backdrop = col()
        .key("modal/backdrop")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .pt(pad_top)
        .pb(pad_bottom)
        .fill(t.scrim)
        .on_press(|s: &mut State| s.close_modal())
        .child(
            col()
                .key("modal/safe-area")
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .center()
                .child(card),
        );
    if let Some(floating) = floating_overlay {
        backdrop = backdrop.child(floating);
    }
    backdrop
}

fn agent_space_option(
    key: &str,
    label: &str,
    checked: bool,
    busy: bool,
    t: &Theme,
    toggle: impl Fn(&mut feed_client::AgentSpaces) + 'static,
) -> El {
    row()
        .key(format!("connect-agent/{key}"))
        .w_full()
        .min_h(36.0)
        .gap(10.0)
        .center_y()
        .role("checkbox")
        .label(label.to_owned())
        .checked(checked)
        .focusable(!busy)
        .on_press(move |s: &mut State| {
            if let Some(Modal::ConnectAgent(st)) = &mut s.modal
                && !st.busy
            {
                toggle(&mut st.spaces);
                st.error = None;
            }
        })
        .child(check_box(checked, t))
        .child(
            text(label.to_owned())
                .font(t.ty.small)
                .color(t.text)
                .shrink()
                .wrap(),
        )
}

fn connect_agent_dialog(s: &State, st: &ConnectAgentState, t: &Theme, vp: Viewport) -> El {
    let app_origin = s.origin().unwrap_or("https://feed.example.test");

    if let Some(setup) = &st.created {
        let instructions = setup.instructions(app_origin);
        let copy_payload = instructions.clone();
        let body = col()
            .w_full()
            .gap(12.0)
            .child(
                text(if setup.runtime.is_local() {
                    "Run this on your own machine. Keep the one-time token private.".to_owned()
                } else {
                    format!("Send these instructions to {} (@{}) to connect it to this Zo Cloud. This token is shown once.", setup.name, setup.handle)
                })
                .font(t.ty.small)
                .color(t.muted)
                .wrap(),
            )
            .child(
                col()
                    .w_full()
                    .max_h(260.0)
                    .scroll(ScrollSpec::default())
                    .padding(12.0)
                    .radius(12.0)
                    .continuous_corners()
                    .fill(t.raised)
                    .border(1.0, t.line)
                    .child(
                        text(instructions)
                            .font(t.ty.small)
                            .color(t.text)
                            .wrap()
                            .selectable(true),
                    ),
            );
        let footer = row()
            .w_full()
            .gap(8.0)
            .child(el().grow(1.0))
            .child(
                row()
                    .key("connect-agent/done")
                    .h(38.0)
                    .px(14.0)
                    .radius(10.0)
                    .center()
                    .hover_fill(t.raised)
                    .role("button")
                    .label("Done")
                    .focusable(true)
                    .on_press(|s: &mut State| s.close_modal())
                    .child(text("Done").font(t.ty.small_strong).color(t.text)),
            )
            .child(
                row()
                    .key("connect-agent/copy")
                    .h(38.0)
                    .px(16.0)
                    .gap(6.0)
                    .radius(19.0)
                    .continuous_corners()
                    .center()
                    .fill(t.text)
                    .role("button")
                    .label("Copy instructions")
                    .focusable(true)
                    .on_press_tx(move |s: &mut State, tx| {
                        tx.copy(copy_payload.clone());
                        if let Some(Modal::ConnectAgent(st)) = &mut s.modal
                            && let Some(created) = &mut st.created
                        {
                            created.copied = true;
                        }
                        s.show_notice("Copied setup instructions");
                    })
                    .child(
                        text(if setup.copied {
                            "Copied!"
                        } else {
                            "Copy instructions"
                        })
                        .font(t.ty.small_strong)
                        .color(t.canvas),
                    ),
            );
        return dialog_shell(
            &format!("Set up {}", setup.name),
            500.0,
            vp,
            t,
            body,
            Some(footer),
        );
    }

    let mut picker = col().w_full().gap(6.0);
    for rt in AgentRuntime::ALL {
        let selected = st.runtime == rt;
        let icon_el = if let Some(url) = rt.icon_url()
            && let Some(photo) = s.photos.get(url).filter(|p| p.size().is_some())
        {
            row()
                .size(28.0, 28.0)
                .radius(14.0)
                .clip_rounded(14.0)
                .center()
                .child(
                    el().size(28.0, 28.0)
                        .pixels_fit(photo.pixels(), SurfaceFit::Fill),
                )
        } else {
            row()
                .size(28.0, 28.0)
                .radius(14.0)
                .center()
                .fill(t.raised)
                .child(
                    text(if rt == AgentRuntime::Custom {
                        "MCP"
                    } else {
                        &rt.default_name()[..1]
                    })
                    .font(t.ty.tiny)
                    .color(t.muted),
                )
        };
        picker = picker.child(
            row()
                .key(format!("connect-agent/rt/{}", rt.wire()))
                .w_full()
                .px(12.0)
                .py(10.0)
                .gap(12.0)
                .center_y()
                .radius(12.0)
                .continuous_corners()
                .fill(if selected {
                    Theme::mix(t.accent, 0.12, t.surface)
                } else {
                    t.raised
                })
                .border(
                    1.0,
                    if selected {
                        t.accent
                    } else {
                        Color::TRANSPARENT
                    },
                )
                .hover_fill(if selected {
                    Theme::mix(t.accent, 0.16, t.surface)
                } else {
                    Theme::mix(t.text, 0.06, t.raised)
                })
                .role("radio")
                .checked(selected)
                .label(rt.label())
                .focusable(!st.busy)
                .on_press(move |s: &mut State| {
                    if let Some(Modal::ConnectAgent(st)) = &mut s.modal
                        && !st.busy
                    {
                        st.select_runtime(rt);
                    }
                })
                .child(icon_el)
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(1.0)
                        .child(text(rt.label()).font(t.ty.small_strong).color(t.text))
                        .child(text(rt.hint()).font(t.ty.tiny).color(t.muted).truncate()),
                )
                .child(if selected {
                    icon(&glyphs::CHECK, 15.0).color(t.link)
                } else {
                    el()
                }),
        );
    }

    let mut body = col()
        .w_full()
        .gap(14.0)
        .child(
            text("Pick an agent to generate its setup instructions.")
                .font(t.ty.small)
                .color(t.muted)
                .wrap(),
        )
        .child(picker)
        .child(
            col()
                .w_full()
                .gap(6.0)
                .child(text("Name").font(t.ty.small_strong).color(t.text))
                .child(
                    row()
                        .w_full()
                        .h(38.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&st.name, t.ty.body)
                                .key("connect-agent/name")
                                .single_line()
                                .max_len(60)
                                .label("Agent name")
                                .placeholder(st.runtime.default_name(), t.muted)
                                .color(t.text)
                                .w_full()
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::ConnectAgent(st)) => &mut st.name,
                                    _ => &mut s.empty_edit,
                                })
                                .on_submit(|s: &mut State, _| s.submit_connect_agent()),
                        ),
                ),
        );

    if st.runtime.is_local() {
        body = body.child(
            row()
                .key("connect-agent/owner")
                .w_full()
                .gap(10.0)
                .center_y()
                .role("checkbox")
                .label("Zo owner access")
                .checked(st.owner_access)
                .focusable(!st.busy)
                .on_press(|s: &mut State| {
                    if let Some(Modal::ConnectAgent(st)) = &mut s.modal && !st.busy {
                        st.owner_access = !st.owner_access;
                    }
                })
                .child(check_box(st.owner_access, t))
                .child(
                    col().grow(1.0).shrink().min_w(0.0).gap(3.0)
                        .child(text("Zo owner access").font(t.ty.small_strong).color(t.text))
                        .child(text(match (st.owner_access, st.runtime) {
                            (false, _) => "All requests run without your Zo sign-in.",
                            (true, AgentRuntime::Gemini) => "Only your direct posts and replies can use this agent.",
                            (true, _) => "Only your direct posts and replies get owner access. Channel messages and other people’s requests run in separate, contained sessions.",
                        }).font(t.ty.small).color(t.muted).wrap()),
                ),
        );
    }
    let mut access = col()
        .w_full()
        .child(text("Space access").font(t.ty.small_strong).color(t.text))
        .child(agent_space_option(
            "all",
            "All current and future Spaces",
            st.spaces.selected.is_none(),
            st.busy,
            t,
            |spaces| spaces.selected = spaces.selected.is_none().then(Vec::new),
        ))
        .child(agent_space_option(
            "viewer",
            "Viewer only",
            st.spaces.viewer,
            st.busy,
            t,
            |spaces| spaces.viewer = !spaces.viewer,
        ))
        .child(
            text(if st.spaces.viewer {
                "Viewers can read and react but can’t post or reply."
            } else {
                "Editors can read, post and reply when tagged."
            })
            .font(t.ty.small)
            .color(t.muted)
            .wrap(),
        );
    if let Some(selected) = &st.spaces.selected
        && let Some(feed) = &s.feed
    {
        access = access.child(
            text("Choose Spaces")
                .mt(10.0)
                .font(t.ty.small_strong)
                .color(t.text),
        );
        for space in feed.spaces() {
            let id = space.id.clone();
            access = access.child(agent_space_option(
                &format!("space/{id}"),
                &space.name,
                selected.contains(&id),
                st.busy,
                t,
                move |spaces| {
                    if let Some(ids) = &mut spaces.selected {
                        if ids.contains(&id) {
                            ids.retain(|other| other != &id);
                        } else {
                            ids.push(id.clone());
                        }
                    }
                },
            ));
        }
    }
    body = body.child(access);
    let footer = row()
        .w_full()
        .gap(8.0)
        .child(el().grow(1.0))
        .child(
            row()
                .key("connect-agent/cancel")
                .h(38.0)
                .px(14.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Cancel")
                .focusable(!st.busy)
                .on_press(|s: &mut State| s.close_modal())
                .child(text("Cancel").font(t.ty.small_strong).color(t.text)),
        )
        .child(
            row()
                .key("connect-agent/submit")
                .h(38.0)
                .px(16.0)
                .radius(19.0)
                .continuous_corners()
                .center()
                .fill(if st.busy { t.raised } else { t.text })
                .role("button")
                .label("Get setup instructions")
                .focusable(!st.busy)
                .on_press(|s: &mut State| s.submit_connect_agent())
                .child(
                    text(if st.busy {
                        "Creating…"
                    } else {
                        "Get setup instructions"
                    })
                    .font(t.ty.small_strong)
                    .color(if st.busy { t.muted } else { t.canvas }),
                ),
        );

    // Keep validation visible when the list of Spaces scrolls past the footer.
    let footer = if let Some(err) = &st.error {
        col()
            .w_full()
            .gap(8.0)
            .child(text(err.clone()).font(t.ty.small).color(t.danger).wrap())
            .child(footer)
    } else {
        footer
    };
    dialog_shell("Connect an agent", 460.0, vp, t, body, Some(footer))
}

fn setup_channel_dialog(
    s: &State,
    feed: &FeedState,
    st: &SetupChannelState,
    t: &Theme,
    vp: Viewport,
) -> El {
    if let Some(setup) = &st.created {
        return created_channel_dialog(s, feed, setup, t, vp);
    }

    // Step 1: Pick the channel (iMessage, WhatsApp, Slack).
    let mut kind_picker = col().w_full().gap(6.0);
    for kind in ChannelKind::ALL {
        let selected = st.kind == kind;
        kind_picker = kind_picker.child(
            row()
                .key(format!("setup-channel/kind/{}", kind.wire()))
                .w_full()
                .px(12.0)
                .py(9.0)
                .gap(12.0)
                .center_y()
                .radius(12.0)
                .continuous_corners()
                .fill(if selected {
                    Theme::mix(t.accent, 0.12, t.surface)
                } else {
                    t.raised
                })
                .border(
                    1.0,
                    if selected {
                        t.accent
                    } else {
                        Color::TRANSPARENT
                    },
                )
                .hover_fill(if selected {
                    Theme::mix(t.accent, 0.16, t.surface)
                } else {
                    Theme::mix(t.text, 0.06, t.raised)
                })
                .role("radio")
                .checked(selected)
                .label(kind.label())
                .focusable(!st.busy)
                .on_press(move |s: &mut State| {
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                        st.select_kind(kind);
                    }
                })
                .child(crate::avatar::channel_badge(kind.wire(), 28.0))
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(1.0)
                        .child(text(kind.label()).font(t.ty.small_strong).color(t.text))
                        .child(text(kind.hint()).font(t.ty.tiny).color(t.muted).truncate()),
                )
                .child(if selected {
                    icon(&glyphs::CHECK, 15.0).color(t.link)
                } else {
                    el()
                }),
        );
    }

    // Step 3: Pick primary agent for this tag.
    let mut primary_picker = row().w_full().wrap().gap(6.0);
    for ag in &feed.agents {
        let selected = st.agent_id == ag.id;
        let aid = ag.id.clone();
        primary_picker = primary_picker.child(
            row()
                .key(format!("setup-channel/agent/{}", ag.id))
                .h(34.0)
                .pl(6.0)
                .pr(12.0)
                .gap(7.0)
                .center_y()
                .radius(17.0)
                .continuous_corners()
                .fill(if selected {
                    Theme::mix(t.accent, 0.15, t.surface)
                } else {
                    t.raised
                })
                .border(1.0, if selected { t.accent } else { t.line })
                .role("radio")
                .checked(selected)
                .label(ag.name.clone())
                .focusable(!st.busy)
                .on_press(move |s: &mut State| {
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                        st.agent_id = aid.clone();
                        if st.fallback_agent_id.as_deref() == Some(aid.as_str()) {
                            st.fallback_agent_id = None;
                        }
                    }
                })
                .child(avatar(s, ag, 20.0, t))
                .child(
                    text(ag.name.clone())
                        .font(t.ty.small_strong)
                        .color(if selected { t.link } else { t.text }),
                ),
        );
    }

    // Step 4: Optional fallback agent.
    let mut fallback_picker = row().w_full().wrap().gap(6.0).child(
        row()
            .key("setup-channel/fallback/none")
            .h(32.0)
            .px(12.0)
            .center()
            .radius(16.0)
            .continuous_corners()
            .fill(if st.fallback_agent_id.is_none() {
                Theme::mix(t.accent, 0.15, t.surface)
            } else {
                t.raised
            })
            .border(
                1.0,
                if st.fallback_agent_id.is_none() {
                    t.accent
                } else {
                    t.line
                },
            )
            .role("radio")
            .checked(st.fallback_agent_id.is_none())
            .label("No fallback")
            .focusable(!st.busy)
            .on_press(|s: &mut State| {
                if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                    st.fallback_agent_id = None;
                }
            })
            .child(text("None").font(t.ty.small).color(t.text)),
    );
    for ag in &feed.agents {
        if ag.id == st.agent_id {
            continue;
        }
        let selected = st.fallback_agent_id.as_deref() == Some(ag.id.as_str());
        let aid = ag.id.clone();
        fallback_picker = fallback_picker.child(
            row()
                .key(format!("setup-channel/fallback/{}", ag.id))
                .h(32.0)
                .pl(6.0)
                .pr(11.0)
                .gap(6.0)
                .center_y()
                .radius(16.0)
                .continuous_corners()
                .fill(if selected {
                    Theme::mix(t.accent, 0.15, t.surface)
                } else {
                    t.raised
                })
                .border(1.0, if selected { t.accent } else { t.line })
                .role("radio")
                .checked(selected)
                .label(format!("Fallback: {}", ag.name))
                .focusable(!st.busy)
                .on_press(move |s: &mut State| {
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal {
                        st.fallback_agent_id = Some(aid.clone());
                    }
                })
                .child(avatar(s, ag, 18.0, t))
                .child(text(ag.name.clone()).font(t.ty.small).color(if selected {
                    t.link
                } else {
                    t.text
                })),
        );
    }

    let is_edit = st.channel_id.is_some();
    let mut form = col().w_full().gap(14.0);
    if !is_edit {
        form = form.child(
            col()
                .w_full()
                .gap(6.0)
                .child(text("1 · Channel").font(t.ty.small_strong).color(t.text))
                .child(kind_picker),
        );
    }
    form = form
        .child(
            col()
                .w_full()
                .gap(6.0)
                .child(
                    text(if is_edit {
                        "Trigger tag"
                    } else {
                        "2 · Trigger tag"
                    })
                    .font(t.ty.small_strong)
                    .color(t.text),
                )
                .child(
                    row()
                        .w_full()
                        .h(38.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&st.trigger_tag, t.ty.body)
                                .key("setup-channel/tag")
                                .single_line()
                                .max_len(32)
                                .label("Trigger tag")
                                .placeholder(feed_client::DEFAULT_CHANNEL_TRIGGER, t.muted)
                                .color(t.text)
                                .w_full()
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::SetupChannel(st)) => &mut st.trigger_tag,
                                    _ => &mut s.empty_edit,
                                })
                                .on_submit(|s: &mut State, _| s.submit_setup_channel()),
                        ),
                ),
        )
        .child(
            col()
                .w_full()
                .gap(6.0)
                .child(
                    text(if is_edit {
                        "Agent for this tag"
                    } else {
                        "3 · Agent for this tag"
                    })
                    .font(t.ty.small_strong)
                    .color(t.text),
                )
                .child(if feed.agents.is_empty() {
                    text("Connect an agent first (e.g. Codex, Claude, or a Zo agent).")
                        .font(t.ty.small)
                        .color(t.muted)
                        .wrap()
                } else {
                    primary_picker
                }),
        )
        .child(
            col()
                .w_full()
                .gap(6.0)
                .child(
                    text("Fallback agent (optional)")
                        .font(t.ty.small_strong)
                        .color(t.text),
                )
                .child(fallback_picker),
        );

    if st.kind == ChannelKind::Slack {
        form = form.child(
            col()
                .w_full()
                .gap(8.0)
                .child(
                    text("Slack credentials (optional — for direct cloud Events API)")
                        .font(t.ty.small_strong)
                        .color(t.text),
                )
                .child(
                    row()
                        .w_full()
                        .h(36.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&st.slack_bot_token, t.ty.small)
                                .key("setup-channel/slack-bot")
                                .single_line()
                                .label("Slack Bot Token")
                                .placeholder("Bot Token (xoxb-…)", t.muted)
                                .color(t.text)
                                .w_full()
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::SetupChannel(st)) => &mut st.slack_bot_token,
                                    _ => &mut s.empty_edit,
                                }),
                        ),
                )
                .child(
                    row()
                        .w_full()
                        .h(36.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(&st.slack_signing_secret, t.ty.small)
                                .key("setup-channel/slack-secret")
                                .single_line()
                                .label("Slack Signing Secret")
                                .placeholder("Signing Secret", t.muted)
                                .color(t.text)
                                .w_full()
                                .on_edit(|s: &mut State| match &mut s.modal {
                                    Some(Modal::SetupChannel(st)) => &mut st.slack_signing_secret,
                                    _ => &mut s.empty_edit,
                                }),
                        ),
                ),
        );
    }

    if let Some(err) = &st.error {
        form = form.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    }

    let body = col()
        .w_full()
        .max_h((vp.height - 200.0).max(260.0))
        .scroll(ScrollSpec::default())
        .child(form);

    let footer = row()
        .w_full()
        .gap(8.0)
        .child(el().grow(1.0))
        .child(
            row()
                .key("setup-channel/cancel")
                .h(38.0)
                .px(14.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Cancel")
                .focusable(!st.busy)
                .on_press(|s: &mut State| s.close_modal())
                .child(text("Cancel").font(t.ty.small_strong).color(t.text)),
        )
        .child(
            row()
                .key("setup-channel/submit")
                .h(38.0)
                .px(16.0)
                .radius(19.0)
                .continuous_corners()
                .center()
                .fill(if st.busy { t.raised } else { t.text })
                .role("button")
                .label(if is_edit {
                    "Save changes"
                } else {
                    "Create channel"
                })
                .focusable(!st.busy)
                .on_press(|s: &mut State| s.submit_setup_channel())
                .child(
                    text(if st.busy {
                        if is_edit {
                            "Saving…"
                        } else {
                            "Setting up…"
                        }
                    } else if is_edit {
                        "Save changes"
                    } else {
                        "Create channel"
                    })
                    .font(t.ty.small_strong)
                    .color(if st.busy { t.muted } else { t.canvas }),
                ),
        );

    let title = if is_edit {
        format!("Edit {}", st.kind.label())
    } else {
        "Set up a channel".into()
    };
    dialog_shell(&title, 490.0, vp, t, body, Some(footer))
}

fn status_pill(label: &str, ok: bool, t: &Theme) -> El {
    let fg = if ok {
        rune::color::hex("#22c55e").unwrap_or(t.success)
    } else {
        rune::color::hex("#f59e0b").unwrap_or(t.warning)
    };
    row()
        .px(8.0)
        .py(3.0)
        .radius(99.0)
        .fill(Theme::mix(fg, 0.16, t.canvas))
        .child(text(label.to_owned()).font(t.ty.tiny).color(fg))
}

fn action_chip(
    key: &str,
    label: &str,
    primary: bool,
    t: &Theme,
    on_press: impl Fn(&mut State) + 'static,
) -> El {
    row()
        .key(key.to_owned())
        .h(32.0)
        .px(12.0)
        .radius(9.0)
        .center()
        .fill(if primary { t.text } else { t.raised })
        .hover_fill(if primary {
            Theme::mix(t.canvas, 0.14, t.text)
        } else {
            t.hover
        })
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .on_press(on_press)
        .child(
            text(label.to_owned())
                .font(t.ty.small_strong)
                .color(if primary { t.canvas } else { t.text }),
        )
}

/// Interactive macOS iMessage connection status & permissions checklist shared by Setup modal & Channel screen.
#[allow(clippy::too_many_arguments)]
pub(crate) fn imessage_mac_panel(
    s: &State,
    channel_id: &str,
    endpoint: Option<&str>,
    token: Option<&str>,
    server_connected: bool,
    host_name: Option<&str>,
    in_detail_screen: bool,
    t: &Theme,
) -> El {
    let fda = s.mac_channels.full_disk_access;
    let auto = &s.mac_channels.messages_automation;
    let relay = s.mac_channels.relays.get(channel_id);
    let running_local = s.mac_channels.is_running_locally(channel_id);
    let expanded = s.mac_channels.expanded_local_setup.contains(channel_id);

    // When iMessage is already connected (on another Mac or this Mac), show a calm summary card
    // instead of prompting the user through the 3-step setup checklist again.
    if in_detail_screen && (server_connected || running_local) {
        let green = rune::color::hex("#22c55e").unwrap_or(t.success);
        let remote_name = host_name
            .map(str::trim)
            .filter(|h| !h.is_empty())
            .unwrap_or("another Mac");
        let this_name = s
            .mac_channels
            .local_host_name
            .as_deref()
            .filter(|h| !h.is_empty());
        let headline = if running_local {
            match this_name {
                Some(name) => format!("Connected on this Mac ({name})"),
                None => "Connected on this Mac".into(),
            }
        } else {
            format!("Connected on {remote_name}")
        };
        let subline = if running_local {
            "iMessage is running directly inside this app on this Mac.".into()
        } else {
            format!(
                "iMessage is already set up and active on {remote_name}. No setup is needed on this Mac."
            )
        };
        let cid_toggle = channel_id.to_owned();
        let cid_stop = channel_id.to_owned();
        let mut btn_row = row().w_full().gap(8.0).child(action_chip(
            &format!("imsg/{channel_id}/add-new"),
            "Add a new connection",
            true,
            t,
            |s| s.open_setup_channel(),
        ));
        if s.mac_channels.supported {
            btn_row = btn_row.child(action_chip(
                &format!("imsg/{channel_id}/toggle-local-setup"),
                if expanded {
                    "Hide setup"
                } else if running_local {
                    "Permissions"
                } else {
                    "Move to this Mac"
                },
                false,
                t,
                move |s| {
                    if s.mac_channels.expanded_local_setup.contains(&cid_toggle) {
                        s.mac_channels.expanded_local_setup.remove(&cid_toggle);
                    } else {
                        s.mac_channels
                            .expanded_local_setup
                            .insert(cid_toggle.clone());
                    }
                },
            ));
            if running_local {
                btn_row = btn_row.child(action_chip(
                    &format!("imsg/{channel_id}/stop-local-summary"),
                    "Stop on this Mac",
                    false,
                    t,
                    move |s| s.stop_channel_on_this_mac(&cid_stop),
                ));
            }
        }
        let summary_card = col()
            .w_full()
            .padding(14.0)
            .gap(10.0)
            .radius(14.0)
            .continuous_corners()
            .fill(t.surface)
            .border(1.0, t.line)
            .child(
                row()
                    .w_full()
                    .gap(8.0)
                    .center_y()
                    .child(el().size(9.0, 9.0).radius(4.5).fill(green))
                    .child(
                        text(headline)
                            .font(t.ty.name)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
                    .child(status_pill(
                        if running_local {
                            "This Mac"
                        } else {
                            "Another Mac"
                        },
                        true,
                        t,
                    )),
            )
            .child(text(subline).font(t.ty.small).color(t.muted).wrap())
            .child(btn_row);

        if !expanded || !s.mac_channels.supported {
            return summary_card;
        }
        // If user explicitly clicked "Move to this Mac" or "Permissions", show the checklist below.
        let checklist = imessage_mac_checklist(
            s,
            channel_id,
            endpoint,
            token,
            server_connected,
            fda,
            auto,
            relay,
            running_local,
            t,
        );
        return col()
            .w_full()
            .gap(10.0)
            .child(summary_card)
            .child(checklist);
    }

    imessage_mac_checklist(
        s,
        channel_id,
        endpoint,
        token,
        server_connected,
        fda,
        auto,
        relay,
        running_local,
        t,
    )
}

#[allow(clippy::too_many_arguments)]
fn imessage_mac_checklist(
    s: &State,
    channel_id: &str,
    endpoint: Option<&str>,
    token: Option<&str>,
    server_connected: bool,
    fda: bool,
    auto: &crate::mac_channels::AutomationStatus,
    relay: Option<&crate::mac_channels::LocalRelayStatus>,
    running_local: bool,
    t: &Theme,
) -> El {
    use crate::mac_channels::{AutomationStatus, LocalRelayStatus};

    let (auto_label, auto_ok) = match auto {
        AutomationStatus::Granted => ("Granted", true),
        AutomationStatus::Checking => ("Waiting for Allow…", false),
        AutomationStatus::NeedsApproval(_) => ("Allow in Settings", false),
        AutomationStatus::Unknown => ("Needed", false),
    };

    let mut fda_actions = row()
        .w_full()
        .gap(8.0)
        .child(action_chip(
            &format!("imsg/{channel_id}/open-fda"),
            "Open Full Disk Access",
            !fda,
            t,
            |s| s.open_full_disk_access(),
        ))
        .child(action_chip(
            &format!("imsg/{channel_id}/reveal-app"),
            "Reveal app in Finder",
            false,
            t,
            |s| s.reveal_app_in_finder(),
        ));
    if !fda && s.mac_channels.app_bundle_path.is_some() {
        fda_actions = fda_actions.child(action_chip(
            &format!("imsg/{channel_id}/relaunch"),
            "Relaunch app",
            false,
            t,
            |s| s.relaunch_mac_app(),
        ));
    }

    let fda_card = col()
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(12.0)
        .continuous_corners()
        .fill(t.raised)
        .border(1.0, t.line)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text("1 · Full Disk Access")
                        .font(t.ty.small_strong)
                        .color(t.text)
                        .grow(1.0),
                )
                .child(status_pill(if fda { "Granted" } else { "Drag app in" }, fda, t)),
        )
        .child(
            text(if fda {
                "This app can read your local Messages database and Contacts."
            } else {
                "Open Full Disk Access, then drag this app from Finder into the list (and relaunch if macOS asks)."
            })
            .font(t.ty.small)
            .color(t.muted)
            .wrap(),
        )
        .child(fda_actions);

    let mut auto_card = col()
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(12.0)
        .continuous_corners()
        .fill(t.raised)
        .border(1.0, t.line)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text("2 · Messages Automation")
                        .font(t.ty.small_strong)
                        .color(t.text)
                        .grow(1.0),
                )
                .child(status_pill(auto_label, auto_ok, t)),
        )
        .child(
            text(if auto_ok {
                "This app is allowed to send agent replies back through Messages."
            } else {
                "Lets this app deliver agent replies into your iMessage threads."
            })
            .font(t.ty.small)
            .color(t.muted)
            .wrap(),
        )
        .child(
            row()
                .w_full()
                .gap(8.0)
                .child(action_chip(
                    &format!("imsg/{channel_id}/allow-auto"),
                    if matches!(auto, AutomationStatus::Checking) {
                        "Checking…"
                    } else if auto_ok {
                        "Re-check"
                    } else {
                        "Allow Messages"
                    },
                    fda && !auto_ok,
                    t,
                    |s| s.request_messages_automation(),
                ))
                .child(action_chip(
                    &format!("imsg/{channel_id}/open-auto"),
                    "Open Automation",
                    false,
                    t,
                    |s| s.open_automation_settings(),
                )),
        );
    if let AutomationStatus::NeedsApproval(msg) = auto {
        auto_card = auto_card.child(text(msg.clone()).font(t.ty.tiny).color(t.warning).wrap());
    }

    let cid_start = channel_id.to_owned();
    let ep_owned = endpoint.map(str::to_owned);
    let tok_owned = token.map(str::to_owned);
    let cid_stop = channel_id.to_owned();

    let (relay_label, relay_ok) = if running_local || server_connected {
        ("Connected", true)
    } else {
        match relay {
            Some(LocalRelayStatus::Starting) => ("Starting…", false),
            Some(LocalRelayStatus::Error(_)) => ("Needs attention", false),
            _ => ("Off on this Mac", false),
        }
    };

    let mut relay_card = col()
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(12.0)
        .continuous_corners()
        .fill(t.raised)
        .border(1.0, t.line)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text("3 · Run iMessage in this app")
                        .font(t.ty.small_strong)
                        .color(t.text)
                        .grow(1.0),
                )
                .child(status_pill(relay_label, relay_ok, t)),
        )
        .child(
            text(if running_local {
                "iMessage relay is running directly inside this app on this Mac."
            } else if server_connected {
                "Already connected from another Mac. You can also take over from this Mac anytime."
            } else {
                "Start iMessage right inside this app — no terminal or CLI needed."
            })
            .font(t.ty.small)
            .color(t.muted)
            .wrap(),
        )
        .child(row().w_full().gap(8.0).child(if running_local {
            action_chip(
                &format!("imsg/{channel_id}/stop-local"),
                "Stop on this Mac",
                false,
                t,
                move |s| s.stop_channel_on_this_mac(&cid_stop),
            )
        } else {
            action_chip(
                &format!("imsg/{channel_id}/start-local"),
                if server_connected {
                    "Switch to this Mac"
                } else {
                    "Turn on iMessage"
                },
                fda,
                t,
                move |s| {
                    if let Some(tok) = tok_owned.as_deref() {
                        s.start_created_channel_locally(
                            &cid_start,
                            ep_owned.as_deref(),
                            tok,
                            "imessage",
                        );
                    } else {
                        s.connect_channel_on_this_mac(&cid_start, "imessage");
                    }
                },
            )
        }));

    if let Some(LocalRelayStatus::Error(err)) = relay {
        relay_card = relay_card.child(text(err.clone()).font(t.ty.tiny).color(t.danger).wrap());
    }

    col()
        .w_full()
        .gap(10.0)
        .child(fda_card)
        .child(auto_card)
        .child(relay_card)
}

/// Interactive WhatsApp QR pairing & local relay card shared by Setup modal & Channel screen.
#[allow(clippy::too_many_arguments)]
pub(crate) fn whatsapp_connect_panel(
    s: &State,
    channel_id: &str,
    endpoint: Option<&str>,
    token: Option<&str>,
    server_connected: bool,
    host_name: Option<&str>,
    server_qr: Option<&str>,
    t: &Theme,
) -> El {
    use crate::mac_channels::LocalRelayStatus;

    let relay = s.mac_channels.relays.get(channel_id);
    let running_local = s.mac_channels.is_running_locally(channel_id);
    let active_qr = s.mac_channels.local_qr(channel_id).or(server_qr);
    let connected = matches!(relay, Some(LocalRelayStatus::Connected { .. }))
        || (server_connected && active_qr.is_none());

    let cid_start = channel_id.to_owned();
    let ep_owned = endpoint.map(str::to_owned);
    let tok_owned = token.map(str::to_owned);
    let cid_stop = channel_id.to_owned();

    let mut card = col()
        .w_full()
        .padding(14.0)
        .gap(12.0)
        .radius(14.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line);

    if connected {
        let green = rune::color::hex("#22c55e").unwrap_or(t.success);
        let acct = match relay {
            Some(LocalRelayStatus::Connected { account: Some(a) }) => format!(" ({a})"),
            _ => String::new(),
        };
        let where_label = if running_local {
            "Connected on this Mac".to_owned()
        } else if let Some(host) = host_name.map(str::trim).filter(|h| !h.is_empty()) {
            format!("Connected on {host}")
        } else {
            format!("WhatsApp linked{acct}")
        };
        let mut btns = row().w_full().gap(8.0).child(action_chip(
            &format!("wa/{channel_id}/add-new"),
            "Add a new connection",
            true,
            t,
            |s| s.open_setup_channel(),
        ));
        if s.mac_channels.supported && running_local {
            btns = btns.child(action_chip(
                &format!("wa/{channel_id}/stop"),
                "Disconnect on this Mac",
                false,
                t,
                move |s| s.stop_channel_on_this_mac(&cid_stop),
            ));
        } else if s.mac_channels.supported {
            btns = btns.child(action_chip(
                &format!("wa/{channel_id}/move-here"),
                "Move to this Mac",
                false,
                t,
                move |s| {
                    if let Some(tok) = tok_owned.as_deref() {
                        s.start_created_channel_locally(
                            &cid_start,
                            ep_owned.as_deref(),
                            tok,
                            "whatsapp",
                        );
                    } else {
                        s.connect_channel_on_this_mac(&cid_start, "whatsapp");
                    }
                },
            ));
        }
        card = card
            .child(
                row()
                    .w_full()
                    .gap(8.0)
                    .center_y()
                    .child(el().size(9.0, 9.0).radius(4.5).fill(green))
                    .child(
                        text(where_label)
                            .font(t.ty.name)
                            .color(t.text)
                            .grow(1.0)
                            .truncate(),
                    )
                    .child(status_pill(
                        if running_local {
                            "This Mac"
                        } else {
                            "Another Mac"
                        },
                        true,
                        t,
                    )),
            )
            .child(
                text(if running_local {
                    format!(
                        "WhatsApp{acct} is active on this Mac and listening for your trigger tag."
                    )
                } else {
                    "WhatsApp is already set up and active. No setup is needed on this Mac.".into()
                })
                .font(t.ty.small)
                .color(t.muted)
                .wrap(),
            )
            .child(btns);
        return card;
    }

    if let Some(qr_data) = active_qr {
        card = card
            .child(
                row()
                    .w_full()
                    .gap(8.0)
                    .center_y()
                    .child(
                        text("Scan with WhatsApp")
                            .font(t.ty.name)
                            .color(t.text)
                            .grow(1.0),
                    )
                    .child(status_pill("Waiting for scan", false, t)),
            )
            .child(row().w_full().center().py(4.0).child(crate::qr::qr_card(qr_data, 204.0, t)))
            .child(
                text("1. Open WhatsApp on your phone  ·  2. Tap Settings → Linked Devices → Link a Device  ·  3. Point your camera at this QR code.")
                    .font(t.ty.small)
                    .color(t.muted)
                    .wrap(),
            );
        return card;
    }

    let starting = matches!(relay, Some(LocalRelayStatus::Starting));
    card = card
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text("Link WhatsApp directly in this app")
                        .font(t.ty.small_strong)
                        .color(t.text)
                        .grow(1.0),
                )
                .child(status_pill(
                    if starting { "Starting…" } else { "Not linked" },
                    false,
                    t,
                )),
        )
        .child(
            text(if starting {
                "Generating your WhatsApp QR pairing code… this takes a couple seconds."
            } else if s.mac_channels.supported {
                "Click Connect WhatsApp to generate a QR code right here — scan it with WhatsApp on your phone."
            } else {
                "Open the Mac app to pair WhatsApp with a QR code, or run the CLI relay below."
            })
            .font(t.ty.small)
            .color(t.muted)
            .wrap(),
        );

    if let Some(LocalRelayStatus::Error(err)) = relay {
        card = card.child(text(err.clone()).font(t.ty.tiny).color(t.danger).wrap());
    }

    if s.mac_channels.supported && !starting {
        card = card.child(action_chip(
            &format!("wa/{channel_id}/start"),
            "Connect WhatsApp",
            true,
            t,
            move |s| {
                if let Some(tok) = tok_owned.as_deref() {
                    s.start_created_channel_locally(
                        &cid_start,
                        ep_owned.as_deref(),
                        tok,
                        "whatsapp",
                    );
                } else {
                    s.connect_channel_on_this_mac(&cid_start, "whatsapp");
                }
            },
        ));
    }

    card
}

fn created_channel_dialog(
    s: &State,
    feed: &FeedState,
    setup: &CreatedChannelSetup,
    t: &Theme,
    vp: Viewport,
) -> El {
    let instructions = setup.instructions();
    let copy_payload = instructions.clone();
    let ch_summary = feed.channels.iter().find(|c| c.id == setup.id);
    let server_connected = ch_summary.is_some_and(|c| c.connected_now);
    let server_qr = ch_summary.and_then(|c| c.whatsapp_qr.as_deref());
    let interactive_mac = s.mac_channels.supported
        && matches!(setup.kind, ChannelKind::IMessage | ChannelKind::WhatsApp);

    let mut content = col().w_full().gap(12.0).child(
        text(format!(
            "{} is ready for {} → {}.",
            setup.name, setup.trigger_tag, setup.agent_name
        ))
        .font(t.ty.small)
        .color(t.muted)
        .wrap(),
    );

    if interactive_mac {
        content = match setup.kind {
            ChannelKind::IMessage => content.child(imessage_mac_panel(
                s,
                &setup.id,
                setup.endpoint.as_deref(),
                Some(&setup.token),
                server_connected,
                ch_summary.and_then(|c| c.host_name.as_deref()),
                false,
                t,
            )),
            ChannelKind::WhatsApp => content.child(whatsapp_connect_panel(
                s,
                &setup.id,
                setup.endpoint.as_deref(),
                Some(&setup.token),
                server_connected,
                ch_summary.and_then(|c| c.host_name.as_deref()),
                server_qr,
                t,
            )),
            ChannelKind::Slack => content,
        };
        content = content.child(
            row()
                .key("setup-channel/toggle-cli")
                .py(2.0)
                .role("button")
                .label("Toggle CLI instructions")
                .focusable(true)
                .on_press(|s: &mut State| {
                    s.mac_channels.show_cli_fallback = !s.mac_channels.show_cli_fallback;
                })
                .child(
                    text(if s.mac_channels.show_cli_fallback {
                        "Hide CLI setup command"
                    } else {
                        "Or run on another machine (CLI) →"
                    })
                    .font(t.ty.tiny)
                    .color(t.link),
                ),
        );
    } else if setup.kind == ChannelKind::WhatsApp && server_qr.is_some() {
        content = content.child(whatsapp_connect_panel(
            s,
            &setup.id,
            setup.endpoint.as_deref(),
            Some(&setup.token),
            server_connected,
            ch_summary.and_then(|c| c.host_name.as_deref()),
            server_qr,
            t,
        ));
    }

    if !interactive_mac || s.mac_channels.show_cli_fallback {
        content = content.child(
            col()
                .w_full()
                .max_h(220.0)
                .scroll(ScrollSpec::default())
                .padding(12.0)
                .radius(12.0)
                .continuous_corners()
                .fill(t.raised)
                .border(1.0, t.line)
                .child(
                    text(instructions)
                        .font(t.ty.small)
                        .color(t.text)
                        .wrap()
                        .selectable(true),
                ),
        );
    }

    let body = col()
        .w_full()
        .max_h((vp.height - 190.0).max(260.0))
        .scroll(ScrollSpec::default())
        .child(content);

    let mut footer = row().w_full().gap(8.0).child(el().grow(1.0));
    if !interactive_mac || s.mac_channels.show_cli_fallback {
        footer = footer.child(
            row()
                .key("setup-channel/copy")
                .h(38.0)
                .px(14.0)
                .radius(10.0)
                .center()
                .hover_fill(t.raised)
                .role("button")
                .label("Copy setup")
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| {
                    tx.copy(copy_payload.clone());
                    if let Some(Modal::SetupChannel(st)) = &mut s.modal
                        && let Some(created) = &mut st.created
                    {
                        created.copied = true;
                    }
                    s.show_notice("Copied channel setup");
                })
                .child(
                    text(if setup.copied { "Copied!" } else { "Copy CLI" })
                        .font(t.ty.small_strong)
                        .color(t.text),
                ),
        );
    }
    footer = footer.child(
        row()
            .key("setup-channel/done")
            .h(38.0)
            .px(18.0)
            .radius(19.0)
            .continuous_corners()
            .center()
            .fill(t.text)
            .role("button")
            .label("Done")
            .focusable(true)
            .on_press(|s: &mut State| s.close_modal())
            .child(text("Done").font(t.ty.small_strong).color(t.canvas)),
    );

    dialog_shell(
        &format!("Set up {}", setup.name),
        520.0,
        vp,
        t,
        body,
        Some(footer),
    )
}

fn link_channel_contact_dialog(
    s: &State,
    feed: &FeedState,
    contact_id: &str,
    contact_name: &str,
    contact_detail: &str,
    t: &Theme,
    vp: Viewport,
) -> El {
    let mut members: Vec<&Actor> = feed
        .actors
        .iter()
        .filter(|a| a.kind == feed_model::ActorKind::Person && a.id != feed.me.id)
        .collect();
    members.sort_by_key(|a| a.name.to_lowercase());

    let intro = if contact_detail.is_empty() {
        format!(
            "Choose which Cloud member {} belongs to. Linked contacts act as that member instead of a guest.",
            contact_name
        )
    } else {
        format!(
            "Choose which Cloud member {} ({}) belongs to. Linked contacts act as that member instead of a guest.",
            contact_name, contact_detail
        )
    };

    let mut content = col()
        .w_full()
        .gap(12.0)
        .child(text(intro).font(t.ty.small).color(t.muted).wrap());

    if members.is_empty() {
        content = content.child(
            col()
                .w_full()
                .padding(14.0)
                .gap(4.0)
                .radius(12.0)
                .fill(t.raised)
                .child(
                    text("No other Cloud members yet")
                        .font(t.ty.small_strong)
                        .color(t.text),
                )
                .child(
                    text("Invite someone to your Zo Cloud first, then come back here to link their channel contact.")
                        .font(t.ty.small)
                        .color(t.muted)
                        .wrap(),
                ),
        );
    } else {
        let mut list = col().w_full().gap(4.0);
        for member in members {
            let cid = contact_id.to_owned();
            let mid = member.id.clone();
            list = list.child(
                row()
                    .key(format!("link-contact/member/{}", member.id))
                    .w_full()
                    .h(48.0)
                    .px(10.0)
                    .gap(10.0)
                    .center_y()
                    .radius(10.0)
                    .hover_fill(t.raised)
                    .role("button")
                    .label(format!("Link to {}", member.name))
                    .focusable(true)
                    .on_press(move |s: &mut State| {
                        s.close_modal();
                        s.link_channel_contact(&cid, Some(&mid));
                    })
                    .child(avatar(s, member, 30.0, t))
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(1.0)
                            .child(
                                text(member.name.clone())
                                    .font(t.ty.name)
                                    .color(t.text)
                                    .truncate(),
                            )
                            .child(
                                text(format!("@{}", member.handle))
                                    .font(t.ty.tiny)
                                    .color(t.muted)
                                    .truncate(),
                            ),
                    )
                    .child(icon(&glyphs::ARROW, 16.0).color(t.muted)),
            );
        }
        content = content.child(
            col()
                .w_full()
                .max_h((vp.height - 280.0).max(180.0))
                .scroll(ScrollSpec::default())
                .child(list),
        );
    }

    let footer = row().w_full().gap(8.0).child(el().grow(1.0)).child(
        row()
            .key("link-contact/cancel")
            .h(36.0)
            .px(14.0)
            .radius(10.0)
            .center()
            .hover_fill(t.raised)
            .role("button")
            .label("Cancel")
            .focusable(true)
            .on_press(|s: &mut State| s.close_modal())
            .child(text("Cancel").font(t.ty.small_strong).color(t.text)),
    );

    dialog_shell(
        "Link to Cloud member",
        440.0,
        vp,
        t,
        content,
        Some(footer),
    )
}

fn check_box(checked: bool, t: &Theme) -> El {
    row()
        .size(18.0, 18.0)
        .radius(5.0)
        .center()
        .fill(if checked {
            t.accent
        } else {
            Color::TRANSPARENT
        })
        .border(1.5, if checked { t.accent } else { t.muted })
        .child(if checked {
            icon(&glyphs::CHECK, 12.0).color(Color::WHITE)
        } else {
            el()
        })
}
