//! Post composer dialog (New post, Edit post, with Space picker, @mention & #tag autocomplete,
//! and optional Poll / Checklist / Approval attachment) and inline thread reply bar.

use feed_model::{Actor, ChecklistItem, Choice, FeedState, Post, WidgetDefinition, WorkspaceTag};
use rune::{
    Align, ClipboardContent, Color, Curve, Easing, El, FileDialogOptions, FileHandle, Image, Key,
    KeyEvent, ScrollSpec, Side, Span, Spring, SurfaceFit, TextEdit, Transition, Tx, col,
    edit_access, el, icon, row, text, text_input,
};

use crate::avatar::avatar;
use crate::{State, Theme, glyphs};

/// Maximum attachment size accepted by the server (50 MB).
pub const MAX_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UploadStatus {
    /// Reading local file bytes off disk / browser File handle (no network upload yet).
    Loading,
    /// Staged locally in the draft; uploaded to Zo only when the user clicks Post.
    Staged,
    Uploading,
    Ready(String),
    Failed(String),
}

#[derive(Clone, Debug)]
pub struct PendingPostSubmit {
    pub space_id: String,
    pub text: String,
    pub widgets: Vec<WidgetDefinition>,
}

#[derive(Clone, Debug)]
pub struct PendingAttachment {
    pub id: u64,
    pub name: String,
    pub mime: String,
    pub size: usize,
    pub status: UploadStatus,
    /// Optional local preview decoded off the UI thread for image attachments.
    pub preview: Option<Image>,
    /// Optional local playback URL (`file://` on native, `data:` on web) for inline video preview.
    pub video_preview_url: Option<String>,
    /// Optional temporary file path holding local video preview bytes on native platforms.
    pub temp_file: Option<std::path::PathBuf>,
    /// Staged file bytes kept locally until the post is actually submitted to Zo.
    pub source: Option<(String, Vec<u8>)>,
}

impl PendingAttachment {
    pub fn is_image(&self) -> bool {
        self.mime.starts_with("image/")
    }

    pub fn is_video(&self) -> bool {
        self.mime.starts_with("video/")
    }

    pub fn is_attachable(&self) -> bool {
        match &self.status {
            UploadStatus::Staged => self.source.is_some(),
            UploadStatus::Ready(_) => true,
            _ => false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ComposerMode {
    New { space_id: String },
    Edit { post_id: String, revision: u32 },
}

pub enum WidgetDraft {
    Poll {
        title: TextEdit,
        choices: Vec<TextEdit>,
        multiple: bool,
    },
    Checklist {
        title: TextEdit,
        items: Vec<TextEdit>,
        anyone_can_add: bool,
    },
    Approval {
        title: Box<TextEdit>,
        details: Box<TextEdit>,
    },
}

impl WidgetDraft {
    pub fn poll() -> Self {
        WidgetDraft::Poll {
            title: TextEdit::new(""),
            choices: vec![TextEdit::new(""), TextEdit::new("")],
            multiple: false,
        }
    }

    pub fn checklist() -> Self {
        WidgetDraft::Checklist {
            title: TextEdit::new(""),
            items: vec![TextEdit::new(""), TextEdit::new("")],
            anyone_can_add: true,
        }
    }

    pub fn approval() -> Self {
        WidgetDraft::Approval {
            title: Box::new(TextEdit::new("")),
            details: Box::new(TextEdit::new("")),
        }
    }

    pub fn to_definition(&self) -> Result<WidgetDefinition, String> {
        match self {
            WidgetDraft::Poll {
                title,
                choices,
                multiple,
            } => {
                let items: Vec<Choice> = choices
                    .iter()
                    .enumerate()
                    .filter_map(|(i, c)| {
                        let label = c.text.trim();
                        (!label.is_empty()).then(|| Choice {
                            id: format!("c{}", i + 1),
                            label: label.to_owned(),
                        })
                    })
                    .collect();
                if items.len() < 2 {
                    return Err("Add at least two poll choices.".into());
                }
                Ok(WidgetDefinition::Poll {
                    title: title.text.trim().to_owned(),
                    choices: items,
                    multiple: *multiple,
                    closed: false,
                    closes_at: None,
                    results: "always".into(),
                    voters: Some("named".into()),
                })
            }
            WidgetDraft::Checklist {
                title,
                items,
                anyone_can_add,
            } => {
                let rows: Vec<ChecklistItem> = items
                    .iter()
                    .enumerate()
                    .filter_map(|(i, c)| {
                        let label = c.text.trim();
                        (!label.is_empty()).then(|| ChecklistItem {
                            id: format!("i{}", i + 1),
                            label: label.to_owned(),
                            archived: false,
                            added_by: None,
                        })
                    })
                    .collect();
                if rows.is_empty() {
                    return Err("Add at least one list item.".into());
                }
                Ok(WidgetDefinition::Checklist {
                    title: title.text.trim().to_owned(),
                    mode: "shared".into(),
                    adding: if *anyone_can_add { "anyone" } else { "author" }.into(),
                    items: rows,
                })
            }
            WidgetDraft::Approval { title, details } => {
                let heading = title.text.trim();
                if heading.is_empty() {
                    return Err("Give the approval request a title.".into());
                }
                Ok(WidgetDefinition::Approval {
                    title: heading.to_owned(),
                    details: details.text.trim().to_owned(),
                    closes_at: None,
                    closed: false,
                })
            }
        }
    }
}

pub struct ComposerState {
    pub mode: ComposerMode,
    pub text: TextEdit,
    pub space_picker_open: bool,
    pub space_filter: TextEdit,
    /// Writable Spaces as they were when the composer opened. The feed orders them by activity,
    /// which would move them under a finger.
    pub space_order: Vec<String>,
    pub from_share: bool,
    pub widget: Option<WidgetDraft>,
    pub attachments: Vec<PendingAttachment>,
    pub pending_submit: Option<PendingPostSubmit>,
    pub drop_hover: bool,
    pub busy: bool,
    pub error: Option<String>,
    pub suggest_index: usize,
    pub suggest_dismissed_start: Option<usize>,
    pub suggest_last_query: String,
}

impl ComposerState {
    pub fn new_post(space_id: String) -> Self {
        Self {
            mode: ComposerMode::New { space_id },
            text: TextEdit::new(""),
            space_picker_open: false,
            space_filter: TextEdit::new(""),
            space_order: Vec::new(),
            from_share: false,
            widget: None,
            attachments: Vec::new(),
            pending_submit: None,
            drop_hover: false,
            busy: false,
            error: None,
            suggest_index: 0,
            suggest_dismissed_start: None,
            suggest_last_query: String::new(),
        }
    }

    pub fn from_share(space_id: String, initial_text: String) -> Self {
        Self {
            mode: ComposerMode::New { space_id },
            text: TextEdit::new(initial_text),
            space_picker_open: false,
            space_filter: TextEdit::new(""),
            space_order: Vec::new(),
            from_share: true,
            widget: None,
            attachments: Vec::new(),
            pending_submit: None,
            drop_hover: false,
            busy: false,
            error: None,
            suggest_index: 0,
            suggest_dismissed_start: None,
            suggest_last_query: String::new(),
        }
    }

    pub fn edit_post(post_id: String, revision: u32, text: &str) -> Self {
        Self {
            mode: ComposerMode::Edit { post_id, revision },
            text: TextEdit::new(text),
            space_picker_open: false,
            space_filter: TextEdit::new(""),
            space_order: Vec::new(),
            from_share: false,
            widget: None,
            attachments: Vec::new(),
            pending_submit: None,
            drop_hover: false,
            busy: false,
            error: None,
            suggest_index: 0,
            suggest_dismissed_start: None,
            suggest_last_query: String::new(),
        }
    }

    /// The Spaces this post can go to, in a fixed order; ones that appear later go last.
    pub fn spaces<'a>(&self, feed: &'a FeedState) -> Vec<&'a Actor> {
        let mut spaces = feed.writable_spaces();
        spaces.sort_by_key(|sp| {
            self.space_order
                .iter()
                .position(|id| *id == sp.id)
                .unwrap_or(usize::MAX)
        });
        spaces
    }

    pub fn is_loading_local(&self) -> bool {
        self.attachments
            .iter()
            .any(|a| matches!(a.status, UploadStatus::Loading))
    }

    pub fn is_uploading(&self) -> bool {
        self.attachments
            .iter()
            .any(|a| matches!(a.status, UploadStatus::Uploading))
    }

    pub fn ready_artifact_ids(&self) -> Vec<String> {
        self.attachments
            .iter()
            .filter_map(|a| match &a.status {
                UploadStatus::Ready(id) => Some(id.clone()),
                _ => None,
            })
            .collect()
    }

    pub fn has_attachable_items(&self) -> bool {
        self.attachments.iter().any(|a| a.is_attachable())
    }

    /// Whether closing the composer would lose something.
    pub fn has_draft(&self) -> bool {
        !self.text.text.trim().is_empty() || self.widget.is_some() || !self.attachments.is_empty()
    }

    pub fn can_submit(&self) -> bool {
        if self.busy || self.is_loading_local() || self.is_uploading() {
            return false;
        }
        !self.text.text.trim().is_empty()
            || self.widget.is_some()
            || self.has_attachable_items()
    }
}

pub struct InlineReplyState {
    pub parent_id: String,
    pub open: bool,
    pub text: TextEdit,
    pub busy: bool,
    pub error: Option<String>,
    pub suggest_index: usize,
    pub suggest_dismissed_start: Option<usize>,
    pub suggest_last_query: String,
}

impl InlineReplyState {
    pub fn closed(parent_id: String) -> Self {
        Self {
            parent_id,
            open: false,
            text: TextEdit::new(""),
            busy: false,
            error: None,
            suggest_index: 0,
            suggest_dismissed_start: None,
            suggest_last_query: String::new(),
        }
    }
}

/// Active `@query` or `#query` immediately before `cursor`, returning `(sigil, start, end, query)`.
pub fn active_token_at(src: &str, cursor: usize) -> Option<(char, usize, usize, &str)> {
    let mut end = cursor.min(src.len());
    while end > 0 && !src.is_char_boundary(end) {
        end -= 1;
    }
    if let Some(next_ch) = src[end..].chars().next()
        && !(next_ch.is_whitespace() || ".,!?;:)]}".contains(next_ch))
    {
        return None;
    }
    let before = &src[..end];
    let last_ws = before
        .char_indices()
        .rev()
        .find(|(_, c)| c.is_whitespace() || "([{".contains(*c))
        .map_or(0, |(i, c)| i + c.len_utf8());
    let tail = &before[last_ws..];
    let mut chars = tail.chars();
    let sigil = chars.next()?;
    if sigil != '@' && sigil != '#' {
        return None;
    }
    let query = &tail[1..];
    if query
        .chars()
        .all(|c| c.is_alphanumeric() || c == '_' || c == '-')
    {
        Some((sigil, last_ws, end, query))
    } else {
        None
    }
}

pub fn replace_active_token(edit: &mut TextEdit, sigil: char, token: &str) {
    let Some((_, start, end, _)) = active_token_at(&edit.text, edit.focus)
        .or_else(|| active_token_at(&edit.text, edit.text.len()))
    else {
        return;
    };
    let trailing = &edit.text[end..];
    let needs_space = !trailing.starts_with(char::is_whitespace);
    let mut next = String::with_capacity(start + token.len() + 2 + trailing.len());
    next.push_str(&edit.text[..start]);
    next.push(sigil);
    next.push_str(token);
    if needs_space {
        next.push(' ');
    }
    let new_cursor = next.len();
    next.push_str(trailing);
    let was_focused = edit.focused;
    *edit = TextEdit::new(next);
    edit.anchor = new_cursor;
    edit.focus = new_cursor;
    edit.focused = was_focused;
}

/// Byte ranges of recognized `@mentions` (people, agents, Spaces) and `#workspace_tags` in draft
/// text, matching the server's parser and `post.rs` link rules so valid tags light up live while
/// composing.
pub(super) fn recognized_tag_ranges(
    src: &str,
    has_actor: impl Fn(&str) -> bool,
    has_tag: impl Fn(&str) -> bool,
) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    let mut chars = src.char_indices().peekable();
    let mut prev: Option<char> = None;
    let mut in_code = false;
    while let Some((i, c)) = chars.next() {
        if c == '`' {
            in_code = !in_code;
            prev = Some(c);
            continue;
        }
        let starts_word = prev.is_none_or(|p| p.is_whitespace() || "([{".contains(p));
        if !in_code && (c == '@' || c == '#') && starts_word {
            let rest = &src[i + 1..];
            let len = rest
                .find(|ch: char| !(ch.is_alphanumeric() || ch == '_' || ch == '-'))
                .unwrap_or(rest.len());
            if len > 0 && !rest.starts_with(|ch: char| ch.is_ascii_digit() && c == '#') {
                let word = &rest[..len];
                let matched = if c == '@' {
                    has_actor(word)
                } else {
                    has_tag(word)
                };
                if matched {
                    ranges.push((i, i + 1 + len));
                }
                for _ in 0..word.chars().count() {
                    chars.next();
                }
                prev = word.chars().last();
                continue;
            }
        }
        prev = Some(c);
    }
    ranges
}

fn has_workspace_tag(s: &State, feed: &FeedState, word: &str) -> bool {
    let lower = word.to_lowercase();
    if s.workspace_tags.iter().any(|tg| {
        (!tg.token.is_empty() && tg.token.to_lowercase() == lower)
            || tg.name.to_lowercase() == lower
    }) {
        return true;
    }
    feed.posts.iter().any(|post| {
        post.workspace_tags.iter().any(|tg| {
            tg.token
                .as_deref()
                .is_some_and(|tok| tok.to_lowercase() == lower)
                || tg.name.to_lowercase() == lower
        })
    })
}

/// Live highlight spans for recognized `@mentions` and `#tags` inside a composer or reply input,
/// matching the pill style painted on sent posts (`post.rs`).
fn tag_spans(s: &State, feed: &FeedState, src: &str, t: &Theme) -> Vec<Span> {
    recognized_tag_ranges(
        src,
        |word| feed.actor_by_handle(word).is_some(),
        |word| has_workspace_tag(s, feed, word),
    )
    .into_iter()
    .map(|(start, end)| t.mention_span(start, end))
    .collect()
}

pub enum SuggestionEntry<'a> {
    Mention(&'a Actor),
    Tag {
        name: String,
        token: String,
        posts: u32,
    },
}

struct ActiveSuggestions<'a> {
    sigil: char,
    start: usize,
    query: &'a str,
    entries: Vec<SuggestionEntry<'a>>,
}

fn collect_suggestions<'a>(
    s: &'a State,
    feed: &'a FeedState,
    edit: &'a TextEdit,
    dismissed_start: Option<usize>,
) -> Option<ActiveSuggestions<'a>> {
    let (sigil, start, _, query) = active_token_at(&edit.text, edit.focus)
        .or_else(|| active_token_at(&edit.text, edit.text.len()))?;
    if dismissed_start == Some(start) {
        return None;
    }
    let q = query.to_lowercase();
    if sigil == '@' {
        let mut matches: Vec<SuggestionEntry<'a>> = feed
            .contacts()
            .into_iter()
            .chain(feed.spaces())
            .filter(|a| {
                !a.handle.is_empty()
                    && (q.is_empty()
                        || a.name.to_lowercase().contains(&q)
                        || a.handle.to_lowercase().contains(&q))
            })
            .map(SuggestionEntry::Mention)
            .collect();
        matches.truncate(6);
        if matches.is_empty() {
            return None;
        }
        Some(ActiveSuggestions {
            sigil,
            start,
            query,
            entries: matches,
        })
    } else {
        let mut tags: Vec<(String, String, u32)> = s
            .workspace_tags
            .iter()
            .map(|tg: &WorkspaceTag| (tg.name.clone(), tg.token.clone(), tg.posts))
            .collect();
        if tags.is_empty() {
            for post in &feed.posts {
                for tg in &post.workspace_tags {
                    if let Some(tok) = &tg.token
                        && !tags.iter().any(|(_, existing, _)| existing == tok)
                    {
                        tags.push((tg.name.clone(), tok.clone(), 0));
                    }
                }
            }
        }
        tags.retain(|(name, tok, _)| {
            !tok.is_empty()
                && (q.is_empty()
                    || name.to_lowercase().contains(&q)
                    || tok.to_lowercase().contains(&q))
        });
        tags.truncate(6);
        if tags.is_empty() {
            return None;
        }
        let entries = tags
            .into_iter()
            .map(|(name, token, posts)| SuggestionEntry::Tag { name, token, posts })
            .collect();
        Some(ActiveSuggestions {
            sigil,
            start,
            query,
            entries,
        })
    }
}

/// Compact composers can use the same @people, @Spaces and #tags as a full post.
pub fn suggestions<'a>(
    s: &'a State,
    feed: &'a FeedState,
    edit: &'a TextEdit,
) -> Vec<SuggestionEntry<'a>> {
    collect_suggestions(s, feed, edit, None)
        .map(|set| set.entries)
        .unwrap_or_default()
}

fn sync_suggestion_state(
    edit: &TextEdit,
    index: &mut usize,
    dismissed: &mut Option<usize>,
    last_query: &mut String,
) {
    match active_token_at(&edit.text, edit.focus) {
        Some((sigil, start, _, query)) => {
            if *dismissed != Some(start) {
                *dismissed = None;
            }
            let next_q = format!("{sigil}{start}:{query}");
            if *last_query != next_q {
                *last_query = next_q;
                *index = 0;
            }
        }
        None => {
            *dismissed = None;
            *index = 0;
            last_query.clear();
        }
    }
}

fn handle_suggestion_key(s: &mut State, ev: &KeyEvent, is_composer: bool) -> bool {
    if ev.mods.cmd || ev.mods.ctrl || ev.mods.alt {
        return false;
    }
    let Some(feed) = s.feed.as_ref() else {
        return false;
    };
    let (count, sigil, start, picked_token) = if is_composer {
        let Some(c) = s.composer.as_ref() else {
            return false;
        };
        if c.space_picker_open {
            return false;
        }
        let Some(active) = collect_suggestions(s, feed, &c.text, c.suggest_dismissed_start) else {
            return false;
        };
        let count = active.entries.len();
        let idx = c.suggest_index.min(count.saturating_sub(1));
        let token = match &active.entries[idx] {
            SuggestionEntry::Mention(a) => a.handle.clone(),
            SuggestionEntry::Tag { token, .. } => token.clone(),
        };
        (count, active.sigil, active.start, token)
    } else {
        let Some(r) = s.reply.as_ref() else {
            return false;
        };
        if !r.open {
            return false;
        }
        let Some(active) = collect_suggestions(s, feed, &r.text, r.suggest_dismissed_start) else {
            return false;
        };
        let count = active.entries.len();
        let idx = r.suggest_index.min(count.saturating_sub(1));
        let token = match &active.entries[idx] {
            SuggestionEntry::Mention(a) => a.handle.clone(),
            SuggestionEntry::Tag { token, .. } => token.clone(),
        };
        (count, active.sigil, active.start, token)
    };

    match ev.key {
        Key::Down if !ev.mods.shift => {
            if is_composer {
                if let Some(c) = &mut s.composer {
                    c.suggest_index = (c.suggest_index + 1) % count;
                }
            } else if let Some(r) = &mut s.reply {
                r.suggest_index = (r.suggest_index + 1) % count;
            }
            true
        }
        Key::Up if !ev.mods.shift => {
            if is_composer {
                if let Some(c) = &mut s.composer {
                    c.suggest_index = if c.suggest_index == 0 {
                        count - 1
                    } else {
                        c.suggest_index - 1
                    };
                }
            } else if let Some(r) = &mut s.reply {
                r.suggest_index = if r.suggest_index == 0 {
                    count - 1
                } else {
                    r.suggest_index - 1
                };
            }
            true
        }
        Key::Tab | Key::Enter if !ev.mods.shift => {
            if is_composer {
                if let Some(c) = &mut s.composer {
                    replace_active_token(&mut c.text, sigil, &picked_token);
                    c.suggest_index = 0;
                    c.suggest_dismissed_start = None;
                    c.suggest_last_query.clear();
                }
            } else if let Some(r) = &mut s.reply {
                replace_active_token(&mut r.text, sigil, &picked_token);
                r.suggest_index = 0;
                r.suggest_dismissed_start = None;
                r.suggest_last_query.clear();
            }
            true
        }
        Key::Escape => {
            if is_composer {
                if let Some(c) = &mut s.composer {
                    c.suggest_dismissed_start = Some(start);
                }
            } else if let Some(r) = &mut s.reply {
                r.suggest_dismissed_start = Some(start);
            }
            true
        }
        _ => false,
    }
}

/// Dismisses any open `@` / `#` suggestion popover in the active composer or reply box.
/// Returns `true` if a popover was open and dismissed (so `Escape` does not close the modal).
pub fn dismiss_active_suggestions(s: &mut State) -> bool {
    let Some(feed) = s.feed.as_ref() else {
        return false;
    };
    if let Some(c) = s.composer.as_ref()
        && !c.space_picker_open
        && let Some(active) = collect_suggestions(s, feed, &c.text, c.suggest_dismissed_start)
    {
        let start = active.start;
        if let Some(c) = &mut s.composer {
            c.suggest_dismissed_start = Some(start);
        }
        return true;
    }
    if let Some(r) = s.reply.as_ref()
        && r.open
        && let Some(active) = collect_suggestions(s, feed, &r.text, r.suggest_dismissed_start)
    {
        let start = active.start;
        if let Some(r) = &mut s.reply {
            r.suggest_dismissed_start = Some(start);
        }
        return true;
    }
    false
}

/// Compact floating popover for `@` mentions or `#` workspace tags, anchored right beside the
/// active caret (or input field) out-of-flow so the composer never jumps or resizes.
#[allow(clippy::too_many_arguments)]
fn suggestions_popover(
    s: &State,
    feed: &FeedState,
    edit: &TextEdit,
    selected_idx: usize,
    dismissed_start: Option<usize>,
    anchor_key: &'static str,
    boundary_key: Option<&'static str>,
    vp: crate::modals::Viewport,
    caret: Option<[f32; 4]>,
    t: &Theme,
    is_composer: bool,
    on_pick: fn(&mut State, char, String),
) -> Option<El> {
    let active = collect_suggestions(s, feed, edit, dismissed_start)?;
    let count = active.entries.len();
    let active_idx = selected_idx.min(count.saturating_sub(1));
    let pop_w = 296.0_f32.min((vp.width - 24.0).max(210.0));
    let row_h = 36.0;
    let est_h = (count as f32 * row_h + 10.0).min(226.0);
    let surface_fill = if t.dark {
        Theme::mix(t.text, 0.04, t.surface)
    } else {
        t.surface
    };

    let mut list = col().w_full().shrink().min_h(0.0).scroll(ScrollSpec::default());
    for (idx, entry) in active.entries.into_iter().enumerate() {
        let is_selected = idx == active_idx;
        let row_bg = if is_selected {
            t.raised
        } else {
            Color::TRANSPARENT
        };
        let row_el = match entry {
            SuggestionEntry::Mention(a) => {
                let handle = a.handle.clone();
                let handle_label = format!("@{}", a.handle);
                let role_badge = if a.is_space() {
                    Some("Space")
                } else if a.is_agent() {
                    Some("Agent")
                } else {
                    None
                };
                let mut r = row()
                    .key(format!("suggest/m/{}", a.id))
                    .w_full()
                    .h(row_h)
                    .px(8.0)
                    .gap(8.0)
                    .center_y()
                    .radius(9.0)
                    .fill(row_bg)
                    .hover_fill(t.raised)
                    .role("button")
                    .label(format!("Tag {}", a.name))
                    .focusable(true)
                    .keyboard_focus_only()
                    .preserve_focus_on_press(true)
                    .on_hover_change(move |s: &mut State, hovered, _| {
                        if hovered {
                            if is_composer {
                                if let Some(c) = &mut s.composer {
                                    c.suggest_index = idx;
                                }
                            } else if let Some(r) = &mut s.reply {
                                r.suggest_index = idx;
                            }
                        }
                    })
                    .on_press(move |s: &mut State| on_pick(s, '@', handle.clone()))
                    .child(avatar(s, a, 22.0, t))
                    .child(
                        text(a.name.clone())
                            .font(t.ty.small_strong)
                            .color(t.text)
                            .truncate(),
                    )
                    .child(
                        text(handle_label)
                            .font(t.ty.tiny)
                            .color(t.muted)
                            .truncate()
                            .grow(1.0)
                            .shrink(),
                    );
                if let Some(badge) = role_badge {
                    r = r.child(
                        row()
                            .h(18.0)
                            .px(6.0)
                            .radius(6.0)
                            .center()
                            .fill(Theme::mix(t.text, 0.06, surface_fill))
                            .child(text(badge).font(t.ty.tiny).color(t.muted)),
                    );
                }
                r
            }
            SuggestionEntry::Tag { name, token, posts } => {
                let token_c = token.clone();
                let detail = if posts == 1 {
                    "1 post".to_owned()
                } else if posts > 1 {
                    format!("{posts} posts")
                } else {
                    "Tag".to_owned()
                };
                row()
                    .key(format!("suggest/t/{token}"))
                    .w_full()
                    .h(row_h)
                    .px(8.0)
                    .gap(8.0)
                    .center_y()
                    .radius(9.0)
                    .fill(row_bg)
                    .hover_fill(t.raised)
                    .role("button")
                    .label(format!("Tag #{token}"))
                    .focusable(true)
                    .keyboard_focus_only()
                    .preserve_focus_on_press(true)
                    .on_hover_change(move |s: &mut State, hovered, _| {
                        if hovered {
                            if is_composer {
                                if let Some(c) = &mut s.composer {
                                    c.suggest_index = idx;
                                }
                            } else if let Some(r) = &mut s.reply {
                                r.suggest_index = idx;
                            }
                        }
                    })
                    .on_press(move |s: &mut State| on_pick(s, '#', token_c.clone()))
                    .child(
                        row()
                            .size(22.0, 22.0)
                            .radius(6.0)
                            .center()
                            .fill(Theme::mix(t.text, 0.07, surface_fill))
                            .child(text("#").font(t.ty.small_strong).color(t.muted)),
                    )
                    .child(
                        text(name)
                            .font(t.ty.small_strong)
                            .color(t.text)
                            .truncate()
                            .grow(1.0)
                            .shrink(),
                    )
                    .child(text(detail).font(t.ty.tiny).color(t.muted))
            }
        };
        list = list.child(row_el);
    }

    let box_key = if active.sigil == '@' {
        "suggest/mentions"
    } else {
        "suggest/tags"
    };
    let mut card = col()
        .key(box_key)
        .w(pop_w)
        .padding(5.0)
        .radius(14.0)
        .continuous_corners()
        .fill(surface_fill)
        .border(1.0, t.line)
        .shadow(
            10.0,
            28.0,
            Color::BLACK.alpha(if t.dark { 0.44 } else { 0.16 }),
        )
        .preserve_focus_on_press(true)
        .on_press(|_: &mut State| {})
        .child(list);

    if let Some([cx_x, cx_y, _cx_w, cx_h]) = caret {
        let safe_top = vp.top + 8.0;
        let safe_bottom = (vp.height - vp.keyboard.max(vp.bottom) - 8.0).max(safe_top + 100.0);
        let below_y = cx_y + cx_h + 6.0;
        let room_below = safe_bottom - below_y;
        let room_above = (cx_y - 6.0) - safe_top;
        // Anchor horizontally near the `@` / `#` sigil so the popover stays steady as you filter.
        let sigil_x = cx_x - (active.query.chars().count() as f32 * 8.2) - 12.0;
        let x = sigil_x.clamp(12.0, (vp.width - pop_w - 12.0).max(12.0));
        let (y, max_h, enter_dy) = if room_below >= est_h || room_below >= room_above {
            (below_y, room_below.clamp(84.0, 226.0), -4.0)
        } else {
            let h = est_h.min(room_above.max(84.0));
            ((cx_y - h - 6.0).max(safe_top), h, 4.0)
        };
        card = card
            .max_h(max_h)
            .absolute(x, y)
            .transition(
                Transition::offset(0.0, enter_dy)
                    .combined(Transition::scale(0.97))
                    .combined(Transition::opacity()),
            )
            .transition_motion(
                Spring::new(0.22, 0.05),
                Curve::tween(0.11, Easing::EASE_IN),
            );
    } else {
        card = card
            .max_h(226.0)
            .anchored_fit(anchor_key, Side::Bottom, Align::Start, 6.0)
            .transition(
                Transition::offset(0.0, -4.0)
                    .combined(Transition::scale(0.97))
                    .combined(Transition::opacity()),
            )
            .transition_motion(
                Spring::new(0.22, 0.05),
                Curve::tween(0.11, Easing::EASE_IN),
            );
        if let Some(boundary) = boundary_key {
            card = card.anchored_in(boundary);
        }
    }

    Some(card)
}

/// Floating `@` / `#` suggestions overlay for the inline thread reply editor (mounted at the
/// app root in `shell.rs` so it escapes scroll clipping and never shifts thread layout).
pub fn reply_suggestions_overlay(
    s: &State,
    feed: &FeedState,
    t: &Theme,
    vp: crate::modals::Viewport,
    caret: Option<[f32; 4]>,
) -> Option<El> {
    let r = s.reply.as_ref()?;
    if !r.open || r.busy {
        return None;
    }
    suggestions_popover(
        s,
        feed,
        &r.text,
        r.suggest_index,
        r.suggest_dismissed_start,
        "reply/input",
        None,
        vp,
        caret,
        t,
        false,
        |s, sigil, tok| {
            if let Some(r) = &mut s.reply {
                replace_active_token(&mut r.text, sigil, &tok);
                r.suggest_index = 0;
                r.suggest_dismissed_start = None;
                r.suggest_last_query.clear();
            }
        },
    )
}

/// Composed parts of the post composer, mounted either as a centered desktop modal
/// or a full-page phone sheet.
pub struct ComposerParts {
    pub title: String,
    pub body: El,
    pub tools: Option<El>,
    pub cancel: El,
    pub submit: El,
    pub space_popover: Option<El>,
    pub suggest_popover: Option<El>,
    pub drop_hover: bool,
    pub drop_overlay: Option<El>,
}

/// Corner radius of the phone sheet's top edge.
pub(crate) const PHONE_SHEET_RADIUS: f32 = 38.0;
/// The phone sheet's header, above the author's name.
pub(crate) const PHONE_HEADER_H: f32 = 60.0;
/// More Spaces than this get a search field in the picker.
const SPACES_BEFORE_SEARCH: usize = 8;

pub(crate) fn phone_body(t: &Theme) -> rune::TextStyle {
    rune::TextStyle {
        size: 17.0,
        line_height: 23.0,
        ..t.ty.body
    }
}

pub(crate) fn phone_strong(t: &Theme) -> rune::TextStyle {
    rune::TextStyle {
        weight: 600.0,
        ..phone_body(t)
    }
}

fn toggle_poll(s: &mut State) {
    if let Some(c) = &mut s.composer {
        c.widget = match c.widget {
            Some(WidgetDraft::Poll { .. }) => None,
            _ => Some(WidgetDraft::poll()),
        };
    }
}

fn toggle_checklist(s: &mut State) {
    if let Some(c) = &mut s.composer {
        c.widget = match c.widget {
            Some(WidgetDraft::Checklist { .. }) => None,
            _ => Some(WidgetDraft::checklist()),
        };
    }
}

fn close_space_picker(s: &mut State, tx: &mut Tx) {
    if let Some(c) = &mut s.composer {
        c.space_picker_open = false;
        c.space_filter = TextEdit::new("");
    }
    tx.focus_when_shown("composer/input", false);
}

/// "Name › Space", then the other active Spaces one tap away.
fn phone_destination(s: &State, feed: &FeedState, c: &ComposerState, t: &Theme) -> El {
    let mut strip = row().h(34.0).gap(8.0).center_y().pr(16.0).child(
        text(feed.me.name.clone())
            .font(phone_strong(t))
            .color(t.text),
    );
    if let ComposerMode::New { space_id } = &c.mode {
        let chip = |key: String, label: String| {
            row()
                .key(key)
                .h(32.0)
                .px(11.0)
                .gap(6.0)
                .center_y()
                .radius(16.0)
                .continuous_corners()
                .fill(t.raised)
                .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                .role("button")
                .label(label)
                .focusable(!c.busy)
                .preserve_focus_on_press(true)
        };
        let chosen = feed.actor(space_id);
        let name = chosen.map_or("Home", |a| a.name.as_str()).to_owned();
        let mut current = chip("composer/space-btn".into(), format!("Space: {name}")).on_press_tx(
            |s: &mut State, tx| {
                if s.composer.as_ref().is_some_and(|c| c.space_picker_open) {
                    close_space_picker(s, tx);
                } else if let Some(c) = &mut s.composer {
                    c.space_picker_open = true;
                    c.space_filter = TextEdit::new("");
                }
            },
        );
        if let Some(space) = chosen {
            current = current.child(avatar(s, space, 20.0, t));
        }
        strip = strip.child(icon(&glyphs::ARROW, 15.0).color(t.muted)).child(
            current
                .child(text(name).font(phone_strong(t)).color(t.link))
                .child(icon(&glyphs::CHEVRON, 15.0).color(t.muted)),
        );
        for space in c
            .spaces(feed)
            .into_iter()
            .filter(|sp| sp.id != *space_id)
            .take(6)
        {
            let id = space.id.clone();
            strip = strip.child(
                chip(
                    format!("composer/quick-sp/{}", space.id),
                    format!("Post to {}", space.name),
                )
                .on_press(move |s: &mut State| s.switch_composer_space(id.clone()))
                .child(avatar(s, space, 20.0, t))
                .child(
                    text(space.name.clone())
                        .font(phone_strong(t))
                        .color(t.muted),
                ),
            );
        }
    }
    row()
        .key("composer/destination")
        .w_full()
        .h(34.0)
        .scroll_x()
        .scroll_edge_fade(18.0)
        .child(strip)
}

/// Plain outline icons right under what's written.
fn phone_tools(c: &ComposerState, t: &Theme) -> El {
    let tool = |key: &str, glyph: &'static rune::Icon, label: &str, active: bool| {
        row()
            .key(key.to_owned())
            .size(44.0, 44.0)
            .center()
            .radius(12.0)
            .hover_fill(t.raised)
            .role("button")
            .label(label.to_owned())
            .checked(active)
            .focusable(!c.busy)
            .preserve_focus_on_press(true)
            .child(icon(glyph, 25.0).color(if active { t.link } else { t.muted }))
    };
    row()
        .key("composer/tools")
        .w_full()
        .ml(-10.0)
        .gap(6.0)
        .child(tool("composer/photo", &glyphs::IMAGE, "Attach photos", false).on_press_tx(pick_photos))
        .child(tool("composer/attach", &glyphs::ATTACHMENT, "Attach files", false).on_press_tx(pick_files))
        .child(
            tool(
                "composer/add-poll",
                &glyphs::CHART,
                "Poll",
                matches!(c.widget, Some(WidgetDraft::Poll { .. })),
            )
            .on_press(toggle_poll),
        )
        .child(
            tool(
                "composer/add-list",
                &glyphs::DONE,
                "List",
                matches!(c.widget, Some(WidgetDraft::Checklist { .. })),
            )
            .on_press(toggle_checklist),
        )
}

/// Starts a tag at the caret, for a keyboard that hides `@` and `#` on another page.
fn insert_sigil(s: &mut State, sigil: &str, tx: &mut Tx) {
    if let Some(c) = &mut s.composer {
        let before = &c.text.text[..c.text.anchor.min(c.text.focus)];
        let glued = before.chars().next_back().is_some_and(|ch| !ch.is_whitespace());
        c.text.insert(&if glued { format!(" {sigil}") } else { sigil.to_owned() });
        sync_suggestion_state(
            &c.text,
            &mut c.suggest_index,
            &mut c.suggest_dismissed_start,
            &mut c.suggest_last_query,
        );
    }
    tx.focus_when_shown("composer/input", false);
}

fn phone_tag_buttons(c: &ComposerState, t: &Theme) -> El {
    let button = |key: &str, sigil: &'static str, label: &str| {
        row()
            .key(key.to_owned())
            .size(44.0, 44.0)
            .center()
            .radius(22.0)
            .hover_fill(t.raised)
            .role("button")
            .label(label.to_owned())
            .focusable(!c.busy)
            .preserve_focus_on_press(true)
            .on_press_tx(move |s: &mut State, tx| insert_sigil(s, sigil, tx))
            .child(
                text(sigil)
                    .font(rune::TextStyle {
                        size: 23.0,
                        line_height: 28.0,
                        ..t.ty.body
                    })
                    .color(t.muted),
            )
    };
    row()
        .ml(-8.0)
        .child(button("composer/tag-person", "@", "Tag someone"))
        .child(button("composer/tag-topic", "#", "Add a tag"))
}

/// The Space picker on phones: a wide glass card of tall rows, opened under the author's name.
fn phone_space_picker(
    s: &State,
    feed: &FeedState,
    c: &ComposerState,
    t: &Theme,
    vp: crate::modals::Viewport,
) -> Option<El> {
    let ComposerMode::New { space_id } = &c.mode else {
        return None;
    };
    if !c.space_picker_open {
        return None;
    }
    let spaces = c.spaces(feed);
    let searchable = spaces.len() > SPACES_BEFORE_SEARCH;
    let needle = c.space_filter.text.trim().to_lowercase();
    let mut list = col().w_full();
    let mut shown = 0;
    for sp in spaces.into_iter().filter(|sp| {
        needle.is_empty()
            || sp.name.to_lowercase().contains(&needle)
            || sp.handle.to_lowercase().contains(&needle)
    }) {
        let sid = sp.id.clone();
        let chosen = sid == *space_id;
        let recent = feed.posts.iter().filter(|p| p.destination.id == sp.id).count();
        let about = match (sp.bio.trim(), recent) {
            ("", 0) if sp.handle.is_empty() => "No recent posts".to_owned(),
            ("", 0) => format!("@{}", sp.handle),
            ("", 1) => "1 recent post".to_owned(),
            ("", n) => format!("{n} recent posts"),
            (bio, _) => bio.lines().next().unwrap_or_default().to_owned(),
        };
        if shown > 0 {
            list = list.child(el().h(1.0).ml(20.0).self_stretch().fill(t.text.alpha(0.10)));
        }
        shown += 1;
        list = list.child(
            row()
                .key(format!("composer/sp/{}", sp.id))
                .w_full()
                .h(72.0)
                .px(20.0)
                .gap(12.0)
                .center_y()
                .hover_fill(t.text.alpha(0.05))
                .role("radio")
                .checked(chosen)
                .label(sp.name.clone())
                .focusable(true)
                .preserve_focus_on_press(true)
                .on_press_tx(move |s: &mut State, tx| {
                    s.switch_composer_space(sid.clone());
                    tx.focus_when_shown("composer/input", false);
                })
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(3.0)
                        .child(
                            row()
                                .w_full()
                                .gap(8.0)
                                .center_y()
                                .child(avatar(s, sp, 24.0, t))
                                .child(
                                    text(sp.name.clone())
                                        .font(phone_strong(t))
                                        .color(t.link)
                                        .truncate(),
                                ),
                        )
                        .child(
                            text(about)
                                .font(rune::TextStyle {
                                    size: 15.0,
                                    line_height: 20.0,
                                    ..t.ty.body
                                })
                                .color(t.muted)
                                .truncate(),
                        ),
                )
                .child(if chosen {
                    icon(&glyphs::CHECK, 20.0).color(t.link)
                } else {
                    el()
                }),
        );
    }
    if shown == 0 {
        list = list.child(
            row()
                .w_full()
                .h(72.0)
                .center()
                .child(text("No matching spaces").font(phone_body(t)).color(t.muted)),
        );
    }

    let mut card = col()
        .key("composer/space-picker")
        .w_full()
        .shrink()
        .min_h(0.0)
        .radius(30.0)
        .continuous_corners()
        .fill(if t.dark { t.raised } else { t.surface })
        .shadow(8.0, 32.0, Color::BLACK.alpha(0.16))
        .border(1.0, t.text.alpha(0.12))
        .on_press(|_: &mut State| {})
        .child(
            row().w_full().px(20.0).pt(18.0).pb(6.0).child(
                text("Spaces")
                    .font(phone_strong(t))
                    .color(t.muted)
                    .role("heading"),
            ),
        );
    if searchable {
        card = card.child(
            row().w_full().px(14.0).pt(4.0).pb(6.0).child(
                row()
                    .w_full()
                    .h(42.0)
                    .px(12.0)
                    .gap(8.0)
                    .center_y()
                    .radius(14.0)
                    .continuous_corners()
                    .fill(t.text.alpha(0.06))
                    .child(icon(&glyphs::SEARCH, 18.0).color(t.muted))
                    .child(
                        text_input(&c.space_filter, phone_body(t))
                            .key("composer/space-search")
                            .single_line()
                            .max_len(80)
                            .label("Search spaces")
                            .placeholder("Search spaces", t.muted)
                            .color(t.text)
                            .grow(1.0)
                            .on_edit(|s: &mut State| {
                                s.composer
                                    .as_mut()
                                    .map_or(&mut s.empty_edit, |c| &mut c.space_filter)
                            }),
                    ),
            ),
        );
    }
    card = card.child(
        col()
            .key("composer/space-list")
            .w_full()
            .shrink()
            .min_h(0.0)
            .continuous_corners()
            .clip_corners([0.0, 0.0, 30.0, 30.0])
            .scroll(ScrollSpec::default())
            .child(list),
    );

    let close = row()
        .key("composer/space-close")
        .size(44.0, 44.0)
        .center()
        .absolute(vp.width - 24.0 - 32.0, 0.0)
        .role("button")
        .label("Close Spaces")
        .focusable(true)
        .preserve_focus_on_press(true)
        .on_press_tx(close_space_picker)
        .child(
            row()
                .size(36.0, 36.0)
                .radius(18.0)
                .center()
                .fill(t.surface)
                .border(1.0, t.line)
                .shadow(2.0, 10.0, Color::BLACK.alpha(0.16))
                .child(icon(&glyphs::CLOSE, 18.0).color(t.muted)),
        );

    // Clear of the name row above and the keyboard below.
    let sheet_top = vp.top + crate::modals::PHONE_SHEET_GAP;
    let above = PHONE_HEADER_H + 34.0;
    let below = vp.keyboard.max(vp.bottom) + 10.0;
    Some(
        col()
            .key("composer/space-popover-scrim")
            .w_full()
            .h((vp.height - sheet_top).max(0.0))
            .absolute(0.0, 0.0)
            .pt(above)
            .pb(below)
            .on_press_tx(close_space_picker)
            .child(
                col()
                    .key("composer/space-pop")
                    .w_full()
                    .shrink()
                    .min_h(0.0)
                    .px(12.0)
                    .pt(22.0)
                    .transition(
                        Transition::offset(0.0, -8.0)
                            .combined(Transition::scale(0.97))
                            .combined(Transition::opacity()),
                    )
                    .transition_motion(
                        Spring::new(0.26, 0.05),
                        Curve::tween(0.12, Easing::EASE_IN),
                    )
                    .child(card)
                    .child(close),
            ),
    )
}

/// Full composer content (mounted inside `modals::dialog_shell` or `modals::composer_phone_sheet`).
pub fn parts(
    s: &State,
    feed: &FeedState,
    c: &ComposerState,
    t: &Theme,
    phone: bool,
    vp: crate::modals::Viewport,
    caret: Option<[f32; 4]>,
) -> ComposerParts {
    let is_edit = matches!(c.mode, ComposerMode::Edit { .. });
    let title = if is_edit {
        "Edit post".to_owned()
    } else if c.from_share && !phone {
        format!("Share to {}", s.layout.name)
    } else {
        "New post".to_owned()
    };

    let mut content = col().w_full().gap(10.0);

    // One-tap Space picker bar when opened from the macOS Share sheet. Phones always show one.
    if c.from_share
        && !phone
        && let ComposerMode::New { space_id } = &c.mode
    {
        let mut chips = row().w_full().gap(8.0).wrap();
        for sp in c.spaces(feed) {
            let sid = sp.id.clone();
            let chosen = sid == *space_id;
            chips = chips.child(
                row()
                    .key(format!("composer/share-sp/{}", sp.id))
                    .h(36.0)
                    .pl(8.0)
                    .pr(12.0)
                    .gap(7.0)
                    .center_y()
                    .radius(18.0)
                    .continuous_corners()
                    .fill(if chosen {
                        Theme::mix(t.accent, 0.16, t.canvas)
                    } else {
                        t.raised
                    })
                    .border(1.0, if chosen { t.accent } else { Color::TRANSPARENT })
                    .hover_fill(if chosen {
                        Theme::mix(t.accent, 0.2, t.canvas)
                    } else {
                        Theme::mix(t.text, 0.08, t.raised)
                    })
                    .role("radio")
                    .checked(chosen)
                    .label(format!("Post to {}", sp.name))
                    .focusable(!c.busy)
                    .preserve_focus_on_press(true)
                    .on_press(move |s: &mut State| s.switch_composer_space(sid.clone()))
                    .child(avatar(s, sp, 22.0, t))
                    .child(
                        text(sp.name.clone())
                            .font(t.ty.small_strong)
                            .color(if chosen { t.link } else { t.text }),
                    )
                    .child(if chosen {
                        icon(&glyphs::CHECK, 14.0).color(t.link)
                    } else {
                        el()
                    }),
            );
        }
        content = content.child(
            col()
                .w_full()
                .gap(6.0)
                .child(text("Post to Space").font(t.ty.tiny).color(t.muted))
                .child(chips),
        );
    }

    // Author + destination Space selector (for new posts).
    let mut meta = row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(text(feed.me.name.clone()).font(t.ty.name).color(t.text));
    if phone {
        meta = phone_destination(s, feed, c, t);
    } else if !c.from_share
        && let ComposerMode::New { space_id } = &c.mode
    {
        let space_name = feed
            .actor(space_id)
            .map_or("Home", |a| a.name.as_str())
            .to_owned();
        meta = meta.child(icon(&glyphs::ARROW, 14.0).color(t.muted)).child(
            row()
                .key("composer/space-btn")
                .h(30.0)
                .px(10.0)
                .gap(4.0)
                .center_y()
                .radius(8.0)
                .fill(t.raised)
                .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                .role("button")
                .label(format!("Space: {space_name}"))
                .focusable(!c.busy)
                .keyboard_focus_only()
                .preserve_focus_on_press(true)
                .on_press_tx(|s: &mut State, tx| {
                    if let Some(c) = &mut s.composer {
                        c.space_picker_open = !c.space_picker_open;
                        c.space_filter = TextEdit::new("");
                        if !c.space_picker_open {
                            tx.focus_when_shown("composer/input", false);
                        }
                    }
                })
                .child(text(space_name).font(t.ty.small_strong).color(t.link))
                .child(icon(&glyphs::CHEVRON, 14.0).color(t.muted)),
        );
    }

    let mut field_col = col().grow(1.0).shrink().min_w(0.0).gap(6.0).child(meta);

    let space_popover = if phone {
        phone_space_picker(s, feed, c, t, vp)
    } else if c.space_picker_open
        && !c.from_share
        && let ComposerMode::New { space_id } = &c.mode
    {
        let spaces = c.spaces(feed);
        let needle = c.space_filter.text.trim().to_lowercase();
        let filtered: Vec<&Actor> = spaces
            .iter()
            .copied()
            .filter(|sp| {
                needle.is_empty()
                    || sp.name.to_lowercase().contains(&needle)
                    || sp.handle.to_lowercase().contains(&needle)
            })
            .collect();

        let search_bar = row()
            .w_full()
            .h(32.0)
            .px(10.0)
            .gap(7.0)
            .center_y()
            .radius(9.0)
            .continuous_corners()
            .fill(t.raised)
            .child(icon(&glyphs::SEARCH, 14.0).color(t.muted))
            .child(
                text_input(&c.space_filter, t.ty.small)
                    .key("composer/space-search")
                    .single_line()
                    .max_len(80)
                    .label("Search spaces")
                    .placeholder("Search spaces…", t.muted)
                    .color(t.text)
                    .grow(1.0)
                    .on_edit(|s: &mut State| {
                        s.composer
                            .as_mut()
                            .map_or(&mut s.empty_edit, |c| &mut c.space_filter)
                    }),
            );

        let mut list = col()
            .w_full()
            .max_h(188.0)
            .scroll(ScrollSpec::default())
            .gap(2.0);
        if filtered.is_empty() {
            list = list.child(
                row()
                    .w_full()
                    .py(10.0)
                    .center()
                    .child(text("No matching spaces").font(t.ty.small).color(t.muted)),
            );
        } else {
            for sp in filtered {
                let sid = sp.id.clone();
                let chosen = sid == *space_id;
                list = list.child(
                    row()
                        .key(format!("composer/sp/{}", sp.id))
                        .w_full()
                        .h(36.0)
                        .px(8.0)
                        .gap(8.0)
                        .center_y()
                        .radius(9.0)
                        .continuous_corners()
                        .fill(if chosen { t.raised } else { Color::TRANSPARENT })
                        .hover_fill(t.raised)
                        .role("button")
                        .label(sp.name.clone())
                        .focusable(true)
                        .keyboard_focus_only()
                        .preserve_focus_on_press(true)
                        .on_press_tx(move |s: &mut State, tx| {
                            s.switch_composer_space(sid.clone());
                            tx.focus_when_shown("composer/input", false);
                        })
                        .child(avatar(s, sp, 22.0, t))
                        .child(
                            text(sp.name.clone())
                                .font(t.ty.small_strong)
                                .color(t.text)
                                .grow(1.0)
                                .truncate(),
                        )
                        .child(if chosen {
                            icon(&glyphs::CHECK, 15.0).color(t.link)
                        } else {
                            el()
                        }),
                );
            }
        }

        let card = col()
            .key("composer/space-picker")
            .w(248.0)
            .padding(6.0)
            .gap(4.0)
            .radius(16.0)
            .continuous_corners()
            .fill(t.surface)
            .border(1.0, t.line)
            .shadow(10.0, 28.0, Color::BLACK.alpha(0.28))
            .preserve_focus_on_press(true)
            .on_press(|_: &mut State| {})
            .child(search_bar)
            .child(list);

        Some(
            col()
                .key("composer/space-popover-scrim")
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .pt(98.0)
                .pl(148.0)
                .pr(14.0)
                .preserve_focus_on_press(true)
                .on_press_tx(|s: &mut State, tx| {
                    if let Some(c) = &mut s.composer {
                        c.space_picker_open = false;
                        c.space_filter = TextEdit::new("");
                    }
                    tx.focus_when_shown("composer/input", false);
                })
                .child(card),
        )
    } else {
        None
    };

    // The row of Spaces runs off a phone's edge. What's written keeps clear of it.
    let mut written = col().w_full().gap(6.0).pr(if phone { 16.0 } else { 0.0 });
    written = written.child(
        col().w_full().min_h(if phone { 24.0 } else { 76.0 }).pt(if phone { 0.0 } else { 4.0 }).pb(4.0).child(
            text_input(&c.text, if phone { phone_body(t) } else { t.ty.body })
                .key("composer/input")
                .label("Post text")
                .placeholder(
                    if phone {
                        s.layout.prompt.to_owned()
                    } else {
                        format!("{} Type @ to tag someone, # to add a tag", s.layout.prompt)
                    },
                    t.muted,
                )
                .color(t.text)
                .spans(tag_spans(s, feed, &c.text.text, t))
                .w_full()
                .on_edit(|s: &mut State| {
                    s.composer
                        .as_mut()
                        .map_or(&mut s.empty_edit, |c| &mut c.text)
                })
                .on_input_change(|s: &mut State, _| {
                    if let Some(c) = &mut s.composer {
                        sync_suggestion_state(
                            &c.text,
                            &mut c.suggest_index,
                            &mut c.suggest_dismissed_start,
                            &mut c.suggest_last_query,
                        );
                    }
                })
                .on_input_paste(handle_input_paste)
                .on_submit(|s: &mut State, _| {
                    if let Some(c) = &mut s.composer {
                        c.text.insert("\n");
                        sync_suggestion_state(
                            &c.text,
                            &mut c.suggest_index,
                            &mut c.suggest_dismissed_start,
                            &mut c.suggest_last_query,
                        );
                    }
                })
                .on_input_key(|s: &mut State, ev, _| {
                    if ev.key == Key::Enter
                        && (ev.mods.cmd || ev.mods.ctrl)
                        && !ev.mods.alt
                        && !ev.mods.shift
                    {
                        s.submit_composer();
                        true
                    } else {
                        handle_suggestion_key(s, &ev, true)
                    }
                }),
        ),
    );

    let suggest_popover = if !c.space_picker_open && !c.busy {
        suggestions_popover(
            s,
            feed,
            &c.text,
            c.suggest_index,
            c.suggest_dismissed_start,
            "composer/input",
            Some("modal/safe-area"),
            vp,
            caret,
            t,
            true,
            |s, sigil, tok| {
                if let Some(c) = &mut s.composer {
                    replace_active_token(&mut c.text, sigil, &tok);
                    c.suggest_index = 0;
                    c.suggest_dismissed_start = None;
                    c.suggest_last_query.clear();
                }
            },
        )
    } else {
        None
    };

    if let Some(draft) = &c.widget {
        written = written.child(widget_draft_editor(draft, t));
    }

    if !c.attachments.is_empty() {
        written = written.child(composer_attachments_view(s, c, t));
    }
    field_col = field_col.child(written);

    if phone {
        if !is_edit {
            field_col = field_col.child(phone_tools(c, t));
        }
        // The line below the avatar runs as tall as what's written, as a thread's does.
        let rail = col()
            .w(44.0)
            .items_center()
            .gap(8.0)
            .child(avatar(s, &feed.me, 44.0, t))
            .child(el().w(2.0).grow(1.0).min_h(20.0).radius(1.0).fill(t.line));
        content = content.child(row().w_full().gap(12.0).child(rail).child(field_col));
    } else {
        content = content.child(
            row()
                .w_full()
                .gap(12.0)
                .child(col().pt(2.0).child(avatar(s, &feed.me, t.size.avatar, t)))
                .child(field_col),
        );
    }

    if let Some(err) = &c.error {
        content = content.child(
            text(err.clone())
                .font(t.ty.small)
                .color(t.danger)
                .wrap()
                .pr(if phone { 16.0 } else { 0.0 }),
        );
    }

    // Footer: file, photo, poll, and list tools (new post only) + Cancel / Post.
    let mut tools = row().gap(6.0).center_y().wrap();
    if !is_edit && !phone {
        let tool_btn = |key: &str, glyph: &'static rune::Icon, label: &str, active: bool| {
            let fg = if active { t.link } else { t.text };
            row()
                .key(key.to_owned())
                .h(32.0)
                .px(11.0)
                .gap(5.0)
                .radius(16.0)
                .continuous_corners()
                .center()
                .fill(if active {
                    Theme::mix(t.accent, 0.14, t.canvas)
                } else {
                    t.raised
                })
                .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                .role("button")
                .label(label.to_owned())
                .focusable(!c.busy)
                .preserve_focus_on_press(true)
                .child(icon(glyph, 15.0).color(fg))
                .child(text(label.to_owned()).font(t.ty.tiny).color(fg))
        };
        let is_poll = matches!(c.widget, Some(WidgetDraft::Poll { .. }));
        let is_list = matches!(c.widget, Some(WidgetDraft::Checklist { .. }));
        tools = tools
            .child(
                tool_btn("composer/attach", &glyphs::ATTACHMENT, "File", false)
                    .label("Attach files")
                    .on_press_tx(pick_files),
            )
            .child(
                tool_btn("composer/photo", &glyphs::IMAGE, "Photo", false)
                    .label("Attach photos")
                    .on_press_tx(pick_photos),
            )
            .child(
                tool_btn("composer/add-poll", &glyphs::CHART, "Poll", is_poll)
                    .on_press(toggle_poll),
            )
            .child(
                tool_btn("composer/add-list", &glyphs::DONE, "List", is_list)
                    .on_press(toggle_checklist),
            );
    }

    let can = c.can_submit();
    let submit_label = if c.is_uploading() {
        "Uploading…"
    } else if c.busy {
        if is_edit { "Saving…" } else { "Posting…" }
    } else if c.is_loading_local() {
        "Loading…"
    } else if is_edit {
        "Save"
    } else {
        "Post"
    };
    let cancel = row()
        .key("composer/cancel")
        .h(if phone { 44.0 } else { 36.0 })
        .px(if phone { 6.0 } else { 12.0 })
        .radius(10.0)
        .center()
        .hover_fill(t.raised)
        .role("button")
        .label("Cancel")
        .focusable(!c.busy)
        .preserve_focus_on_press(true)
        .on_press(|s: &mut State| {
            if s.composer.as_ref().is_none_or(|c| !c.busy) {
                s.close_modal();
            }
        })
        .child(if phone {
            text("Cancel").font(phone_body(t)).color(t.text)
        } else {
            text("Cancel").font(t.ty.small_strong).color(t.muted)
        });

    let submit = row()
        .key("composer/submit")
        .h(if phone { 44.0 } else { 36.0 })
        .px(if phone { 24.0 } else { 16.0 })
        .radius(if phone { 22.0 } else { 18.0 })
        .continuous_corners()
        .center()
        .fill(if can { t.text } else { t.raised })
        .role("button")
        .label(submit_label)
        .focusable(can)
        .preserve_focus_on_press(true)
        .on_press(|s: &mut State| s.submit_composer())
        .child(text(submit_label).font(if phone { phone_strong(t) } else { t.ty.small_strong }).color(if can {
            t.canvas
        } else {
            t.muted
        }));

    let drop_hover = c.drop_hover && !is_edit && !c.busy;
    let drop_overlay = drop_hover.then(|| {
        let r = if phone { PHONE_SHEET_RADIUS } else { 20.0 };
        col()
            .key("composer/drop-overlay")
            .w_full()
            .h_full()
            .absolute(0.0, 0.0)
            .padding(14.0)
            .radius(r)
            .continuous_corners()
            .fill(t.surface.alpha(0.92))
            .child(
                col()
                    .w_full()
                    .h_full()
                    .radius((r - 8.0).max(12.0))
                    .continuous_corners()
                    .center()
                    .gap(8.0)
                    .fill(Theme::mix(t.accent, 0.10, t.surface))
                    .border(1.5, t.accent)
                    .child(
                        row()
                            .size(44.0, 44.0)
                            .radius(22.0)
                            .center()
                            .fill(Theme::mix(t.accent, 0.16, t.surface))
                            .child(icon(&glyphs::ATTACHMENT, 20.0).color(t.accent)),
                    )
                    .child(text("Drop to attach").font(t.ty.body_strong).color(t.text))
                    .child(
                        text("Images, videos, or files (up to 50 MB)")
                            .font(t.ty.small)
                            .color(t.muted),
                    ),
            )
    });

    ComposerParts {
        title,
        body: content,
        tools: if phone {
            (!is_edit).then(|| phone_tag_buttons(c, t))
        } else {
            (!is_edit).then_some(tools)
        },
        cancel,
        submit,
        space_popover,
        suggest_popover,
        drop_hover,
        drop_overlay,
    }
}

fn composer_attachments_view(s: &State, c: &ComposerState, t: &Theme) -> El {
    let mut images: Vec<&PendingAttachment> = Vec::new();
    let mut videos: Vec<&PendingAttachment> = Vec::new();
    let mut files: Vec<&PendingAttachment> = Vec::new();
    for att in &c.attachments {
        let failed_empty = matches!(att.status, UploadStatus::Failed(_))
            && att.preview.is_none()
            && att.video_preview_url.is_none()
            && att.source.is_none();
        if !failed_empty && att.is_image() {
            images.push(att);
        } else if !failed_empty && att.is_video() {
            videos.push(att);
        } else {
            files.push(att);
        }
    }

    let mut out = col().key("composer/attachments").w_full().mt(4.0).gap(8.0);
    if !images.is_empty() {
        out = out.child(composer_image_gallery(&images, c.busy, t));
    }
    for v in videos {
        out = out.child(composer_video_preview(s, v, c.busy, t));
    }
    for f in files {
        out = out.child(composer_file_row(f, c.busy, t));
    }
    out
}

/// Round floating `×` button pinned at the top-right corner of a composer photo or video preview.
fn media_remove_overlay(att_id: u64, att_name: &str, busy: bool) -> El {
    row()
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .items_start()
        .justify_end()
        .padding(8.0)
        .child(
            row()
                .key(format!("composer/att/rm/{att_id}"))
                .size(28.0, 28.0)
                .radius(14.0)
                .center()
                .fill(Color::BLACK.alpha(0.68))
                .hover_fill(Color::BLACK.alpha(0.86))
                .border(1.0, Color::WHITE.alpha(0.22))
                .role("button")
                .label(format!("Remove {att_name}"))
                .focusable(!busy)
                .preserve_focus_on_press(true)
                .on_press(move |s: &mut State| {
                    remove_attachment(s, att_id);
                })
                .child(icon(&glyphs::CLOSE, 14.0).color(Color::WHITE)),
        )
}

/// Subtle bottom-left status pill shown on a photo/video preview only while uploading or on error.
fn media_status_overlay(status: &UploadStatus, t: &Theme) -> Option<El> {
    let (label, bg, fg) = match status {
        UploadStatus::Loading => ("Loading…".to_owned(), Color::BLACK.alpha(0.66), Color::WHITE),
        UploadStatus::Uploading => (
            "Uploading…".to_owned(),
            Color::BLACK.alpha(0.66),
            Color::WHITE,
        ),
        UploadStatus::Failed(err) => (err.clone(), t.danger.alpha(0.92), Color::WHITE),
        UploadStatus::Staged | UploadStatus::Ready(_) => return None,
    };
    Some(
        row()
            .w_full()
            .h_full()
            .absolute(0.0, 0.0)
            .items_end()
            .justify_start()
            .padding(10.0)
            .child(
                row()
                    .px(10.0)
                    .py(5.0)
                    .radius(12.0)
                    .fill(bg)
                    .child(text(label).font(t.ty.tiny).color(fg).truncate()),
            ),
    )
}

fn composer_image_aspect_ratio(att: &PendingAttachment) -> f32 {
    if let Some([w, h]) = att.preview.as_ref().and_then(|p| p.size())
        && w > 0
        && h > 0
    {
        return (w as f32 / h as f32).clamp(0.65, 2.2);
    }
    1.5
}

fn composer_image_gallery(images: &[&PendingAttachment], busy: bool, t: &Theme) -> El {
    match images.len() {
        1 => composer_single_image(images[0], busy, t),
        2 => row()
            .key("composer/gallery")
            .w_full()
            .h(236.0)
            .gap(3.0)
            .radius(14.0)
            .continuous_corners()
            .clip_rounded(14.0)
            .border(1.0, t.line)
            .child(composer_image_tile(images[0], busy, t))
            .child(composer_image_tile(images[1], busy, t)),
        3 => row()
            .key("composer/gallery")
            .w_full()
            .h(276.0)
            .gap(3.0)
            .radius(14.0)
            .continuous_corners()
            .clip_rounded(14.0)
            .border(1.0, t.line)
            .child(composer_image_tile(images[0], busy, t))
            .child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .h_full()
                    .gap(3.0)
                    .child(composer_image_tile(images[1], busy, t))
                    .child(composer_image_tile(images[2], busy, t)),
            ),
        _ => {
            let mut stack = col().key("composer/gallery").w_full().gap(6.0);
            let grid = col()
                .w_full()
                .h(280.0)
                .gap(3.0)
                .radius(14.0)
                .continuous_corners()
                .clip_rounded(14.0)
                .border(1.0, t.line)
                .child(
                    row()
                        .w_full()
                        .grow(1.0)
                        .min_h(0.0)
                        .gap(3.0)
                        .child(composer_image_tile(images[0], busy, t))
                        .child(composer_image_tile(images[1], busy, t)),
                )
                .child(
                    row()
                        .w_full()
                        .grow(1.0)
                        .min_h(0.0)
                        .gap(3.0)
                        .child(composer_image_tile(images[2], busy, t))
                        .child(composer_image_tile(images[3], busy, t)),
                );
            stack = stack.child(grid);
            for extra_pair in images[4..].chunks(2) {
                let mut extra_row = row()
                    .w_full()
                    .h(168.0)
                    .gap(3.0)
                    .radius(14.0)
                    .continuous_corners()
                    .clip_rounded(14.0)
                    .border(1.0, t.line);
                for img in extra_pair {
                    extra_row = extra_row.child(composer_image_tile(img, busy, t));
                }
                stack = stack.child(extra_row);
            }
            stack
        }
    }
}

fn composer_single_image(att: &PendingAttachment, busy: bool, t: &Theme) -> El {
    let ratio = composer_image_aspect_ratio(att);
    let max_h = (440.0_f32 / ratio).clamp(180.0, 380.0);
    let mut frame = row()
        .key(format!("composer/att/{}", att.id))
        .w_full()
        .h(max_h)
        .radius(14.0)
        .continuous_corners()
        .clip_rounded(14.0)
        .fill(t.raised)
        .border(1.0, t.line)
        .center();
    if let Some(photo) = att.preview.as_ref().filter(|p| p.size().is_some()) {
        frame = frame.child(
            el().w_full()
                .h_full()
                .pixels_fit(photo.pixels(), SurfaceFit::Fill),
        );
    } else {
        frame = frame.child(
            row()
                .gap(8.0)
                .center_y()
                .child(icon(&glyphs::IMAGE, 20.0).color(t.muted))
                .child(
                    text(if att.name.is_empty() {
                        "Loading photo…".into()
                    } else {
                        att.name.clone()
                    })
                    .font(t.ty.small)
                    .color(t.muted)
                    .truncate(),
                ),
        );
    }
    if let Some(status_ov) = media_status_overlay(&att.status, t) {
        frame = frame.child(status_ov);
    }
    frame.child(media_remove_overlay(att.id, &att.name, busy))
}

fn composer_image_tile(att: &PendingAttachment, busy: bool, t: &Theme) -> El {
    let mut tile = row()
        .key(format!("composer/att/{}", att.id))
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h_full()
        .min_h(0.0)
        .fill(t.raised)
        .center();
    if let Some(photo) = att.preview.as_ref().filter(|p| p.size().is_some()) {
        tile = tile.child(
            el().w_full()
                .h_full()
                .pixels_fit(photo.pixels(), SurfaceFit::Fill),
        );
    } else {
        tile = tile.child(icon(&glyphs::IMAGE, 20.0).color(t.muted));
    }
    if let Some(status_ov) = media_status_overlay(&att.status, t) {
        tile = tile.child(status_ov);
    }
    tile.child(media_remove_overlay(att.id, &att.name, busy))
}

fn composer_video_preview(s: &State, att: &PendingAttachment, busy: bool, t: &Theme) -> El {
    let url = att.video_preview_url.as_deref().unwrap_or("");
    let clip = (!url.is_empty()).then(|| s.videos.get(url)).flatten();
    let ratio = clip
        .and_then(|c| c.natural_size())
        .map(|(w, h)| (w as f32 / h as f32).clamp(0.62, 2.2))
        .unwrap_or(16.0 / 9.0);
    let height = (460.0_f32 / ratio).clamp(180.0, 340.0);
    let is_playing = clip.is_some_and(|c| c.is_playing());
    let engaged = !url.is_empty() && s.videos.is_engaged(url);
    let duration = clip.and_then(|c| c.duration());

    let mut frame = row()
        .key(format!("composer/att/{}", att.id))
        .w_full()
        .h(height)
        .radius(14.0)
        .continuous_corners()
        .clip_rounded(14.0)
        .fill(Color::BLACK)
        .border(1.0, t.line)
        .center();

    if !url.is_empty() {
        let toggle_url = url.to_owned();
        frame = frame
            .role("button")
            .label(if is_playing {
                format!("Pause {}", att.name)
            } else {
                format!("Play {}", att.name)
            })
            .focusable(true)
            .preserve_focus_on_press(true)
            .on_press(move |s: &mut State| {
                crate::video::toggle_play(s, &toggle_url);
            });
    }

    if let Some(c) = clip {
        frame = frame.child(
            el().w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .native_surface(c.surface(), SurfaceFit::Fit),
        );
    }

    if !is_playing {
        frame = frame.child(
            row()
                .size(52.0, 52.0)
                .radius(26.0)
                .center()
                .fill(Color::BLACK.alpha(0.56))
                .border(1.0, Color::WHITE.alpha(0.24))
                .child(icon(&glyphs::PLAY_FILLED, 20.0).color(Color::WHITE).ml(2.0)),
        );
    }

    if engaged && !url.is_empty() {
        let bar = crate::post::video_controls_bar(s, url, None, t);
        frame = frame.child(
            col()
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .justify_end()
                .child(bar),
        );
    } else {
        let pill_label = duration
            .map(crate::video::format_time)
            .unwrap_or_else(|| {
                if att.size > 0 {
                    format!("Video · {}", format_bytes(att.size))
                } else {
                    "Video".into()
                }
            });
        frame = frame.child(
            row()
                .w_full()
                .h_full()
                .absolute(0.0, 0.0)
                .items_end()
                .justify_end()
                .padding(10.0)
                .child(
                    row()
                        .h(24.0)
                        .px(8.0)
                        .gap(4.0)
                        .radius(12.0)
                        .center_y()
                        .fill(Color::BLACK.alpha(0.62))
                        .border(1.0, Color::WHITE.alpha(0.16))
                        .child(icon(&glyphs::FILM, 12.0).color(Color::WHITE))
                        .child(text(pill_label).font(t.ty.tiny).color(Color::WHITE)),
                ),
        );
    }

    if let Some(status_ov) = media_status_overlay(&att.status, t) {
        frame = frame.child(status_ov);
    }
    frame.child(media_remove_overlay(att.id, &att.name, busy))
}

fn composer_file_row(att: &PendingAttachment, busy: bool, t: &Theme) -> El {
    let att_id = att.id;
    let (status_text, status_color) = match &att.status {
        UploadStatus::Loading => ("Loading…".to_owned(), t.muted),
        UploadStatus::Uploading => ("Uploading…".to_owned(), t.muted),
        UploadStatus::Staged | UploadStatus::Ready(_) => (format_bytes(att.size), t.muted),
        UploadStatus::Failed(err) => (err.clone(), t.danger),
    };
    let glyph = if att.mime.starts_with("image/") {
        &glyphs::IMAGE
    } else if att.mime.starts_with("video/") {
        &glyphs::FILM
    } else if att.mime.starts_with("audio/") {
        &glyphs::MUSIC
    } else {
        &glyphs::FILE
    };
    let leading = row()
        .size(36.0, 36.0)
        .radius(8.0)
        .center()
        .fill(Theme::mix(t.text, 0.06, t.raised))
        .child(icon(glyph, 16.0).color(t.muted));
    row()
        .key(format!("composer/att/{}", att.id))
        .w_full()
        .px(10.0)
        .py(8.0)
        .gap(10.0)
        .center_y()
        .radius(10.0)
        .fill(t.raised)
        .child(leading)
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .child(
                    text(att.name.clone())
                        .font(t.ty.small_strong)
                        .color(t.text)
                        .truncate(),
                )
                .child(
                    text(status_text)
                        .font(t.ty.tiny)
                        .color(status_color)
                        .truncate(),
                ),
        )
        .child(
            row()
                .key(format!("composer/att/rm/{}", att.id))
                .size(26.0, 26.0)
                .radius(13.0)
                .center()
                .hover_fill(t.hover)
                .role("button")
                .label(format!("Remove {}", att.name))
                .focusable(!busy)
                .preserve_focus_on_press(true)
                .on_press(move |s: &mut State| {
                    remove_attachment(s, att_id);
                })
                .child(icon(&glyphs::CLOSE, 14.0).color(t.muted)),
        )
}

fn widget_draft_editor(draft: &WidgetDraft, t: &Theme) -> El {
    let mut card = col()
        .key("composer/widget-draft")
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(14.0)
        .fill(t.surface)
        .border(1.0, t.line);

    let header = |kind: &str| {
        row()
            .w_full()
            .center_y()
            .child(
                text(kind.to_owned())
                    .font(t.ty.small_strong)
                    .color(t.text)
                    .grow(1.0),
            )
            .child(
                text("Remove")
                    .font(t.ty.tiny)
                    .color(t.muted)
                    .role("button")
                    .focusable(true)
                    .preserve_focus_on_press(true)
                    .on_press(|s: &mut State| {
                        if let Some(c) = &mut s.composer {
                            c.widget = None;
                        }
                    }),
            )
    };

    match draft {
        WidgetDraft::Poll {
            title,
            choices,
            multiple,
        } => {
            card = card.child(header("Poll")).child(
                row()
                    .w_full()
                    .h(36.0)
                    .px(10.0)
                    .center_y()
                    .radius(8.0)
                    .fill(t.raised)
                    .child(
                        text_input(title, t.ty.body)
                            .key("composer/poll/title")
                            .label("Poll question")
                            .single_line()
                            .placeholder("Question (optional)", t.muted)
                            .color(t.text)
                            .grow(1.0)
                            .on_edit(|s: &mut State| {
                                match s.composer.as_mut().and_then(|c| c.widget.as_mut()) {
                                    Some(WidgetDraft::Poll { title, .. }) => title,
                                    _ => &mut s.empty_edit,
                                }
                            })
                            .on_input_paste(handle_input_paste),
                    ),
            );
            for (idx, choice) in choices.iter().enumerate() {
                card = card.child(
                    row()
                        .w_full()
                        .h(36.0)
                        .px(10.0)
                        .center_y()
                        .radius(8.0)
                        .fill(t.raised)
                        .child(
                            text_input(choice, t.ty.body)
                                .key(format!("composer/poll/c/{idx}"))
                                .label(format!("Choice {}", idx + 1))
                                .single_line()
                                .placeholder(format!("Choice {}", idx + 1), t.muted)
                                .color(t.text)
                                .grow(1.0)
                                .on_edit(edit_access(move |s: &mut State| {
                                    match s.composer.as_mut().and_then(|c| c.widget.as_mut()) {
                                        Some(WidgetDraft::Poll { choices, .. }) => {
                                            choices.get_mut(idx).unwrap_or(&mut s.empty_edit)
                                        }
                                        _ => &mut s.empty_edit,
                                    }
                                }))
                                .on_input_paste(handle_input_paste),
                        ),
                );
            }
            let mut opts = row().gap(10.0).center_y();
            if choices.len() < 8 {
                opts = opts.child(
                    text("+ Add choice")
                        .font(t.ty.small_strong)
                        .color(t.link)
                        .role("button")
                        .focusable(true)
                        .preserve_focus_on_press(true)
                        .on_press(|s: &mut State| {
                            if let Some(WidgetDraft::Poll { choices, .. }) =
                                s.composer.as_mut().and_then(|c| c.widget.as_mut())
                                && choices.len() < 8
                            {
                                choices.push(TextEdit::new(""));
                            }
                        }),
                );
            }
            let mult = *multiple;
            opts = opts.child(el().grow(1.0)).child(
                row()
                    .gap(6.0)
                    .center_y()
                    .role("checkbox")
                    .checked(mult)
                    .focusable(true)
                    .preserve_focus_on_press(true)
                    .on_press(|s: &mut State| {
                        if let Some(WidgetDraft::Poll { multiple, .. }) =
                            s.composer.as_mut().and_then(|c| c.widget.as_mut())
                        {
                            *multiple = !*multiple;
                        }
                    })
                    .child(small_checkbox(mult, t))
                    .child(text("Multiple choices").font(t.ty.tiny).color(t.muted)),
            );
            card.child(opts)
        }
        WidgetDraft::Checklist {
            title,
            items,
            anyone_can_add,
        } => {
            card = card.child(header("Checklist")).child(
                row()
                    .w_full()
                    .h(36.0)
                    .px(10.0)
                    .center_y()
                    .radius(8.0)
                    .fill(t.raised)
                    .child(
                        text_input(title, t.ty.body)
                            .key("composer/list/title")
                            .label("List title")
                            .single_line()
                            .placeholder("List title (optional)", t.muted)
                            .color(t.text)
                            .grow(1.0)
                            .on_edit(|s: &mut State| {
                                match s.composer.as_mut().and_then(|c| c.widget.as_mut()) {
                                    Some(WidgetDraft::Checklist { title, .. }) => title,
                                    _ => &mut s.empty_edit,
                                }
                            })
                            .on_input_paste(handle_input_paste),
                    ),
            );
            for (idx, item) in items.iter().enumerate() {
                card = card.child(
                    row()
                        .w_full()
                        .h(36.0)
                        .px(10.0)
                        .center_y()
                        .radius(8.0)
                        .fill(t.raised)
                        .child(
                            text_input(item, t.ty.body)
                                .key(format!("composer/list/i/{idx}"))
                                .label(format!("Item {}", idx + 1))
                                .single_line()
                                .placeholder(format!("Item {}", idx + 1), t.muted)
                                .color(t.text)
                                .grow(1.0)
                                .on_edit(edit_access(move |s: &mut State| {
                                    match s.composer.as_mut().and_then(|c| c.widget.as_mut()) {
                                        Some(WidgetDraft::Checklist { items, .. }) => {
                                            items.get_mut(idx).unwrap_or(&mut s.empty_edit)
                                        }
                                        _ => &mut s.empty_edit,
                                    }
                                }))
                                .on_input_paste(handle_input_paste),
                        ),
                );
            }
            let anyone = *anyone_can_add;
            card.child(
                row()
                    .gap(10.0)
                    .center_y()
                    .child(
                        text("+ Add item")
                            .font(t.ty.small_strong)
                            .color(t.link)
                            .role("button")
                            .focusable(true)
                            .preserve_focus_on_press(true)
                            .on_press(|s: &mut State| {
                                if let Some(WidgetDraft::Checklist { items, .. }) =
                                    s.composer.as_mut().and_then(|c| c.widget.as_mut())
                                    && items.len() < 12
                                {
                                    items.push(TextEdit::new(""));
                                }
                            }),
                    )
                    .child(el().grow(1.0))
                    .child(
                        row()
                            .gap(6.0)
                            .center_y()
                            .role("checkbox")
                            .checked(anyone)
                            .label("Anyone can add")
                            .focusable(true)
                            .preserve_focus_on_press(true)
                            .on_press(|s: &mut State| {
                                if let Some(WidgetDraft::Checklist { anyone_can_add, .. }) =
                                    s.composer.as_mut().and_then(|c| c.widget.as_mut())
                                {
                                    *anyone_can_add = !*anyone_can_add;
                                }
                            })
                            .child(small_checkbox(anyone, t))
                            .child(text("Anyone can add").font(t.ty.tiny).color(t.muted)),
                    ),
            )
        }
        WidgetDraft::Approval { title, details } => card
            .child(header("Approval request"))
            .child(
                row()
                    .w_full()
                    .h(36.0)
                    .px(10.0)
                    .center_y()
                    .radius(8.0)
                    .fill(t.raised)
                    .child(
                        text_input(title, t.ty.body)
                            .key("composer/approval/title")
                            .label("What needs approval")
                            .single_line()
                            .placeholder("What needs approval?", t.muted)
                            .color(t.text)
                            .grow(1.0)
                            .on_edit(|s: &mut State| {
                                match s.composer.as_mut().and_then(|c| c.widget.as_mut()) {
                                    Some(WidgetDraft::Approval { title, .. }) => title.as_mut(),
                                    _ => &mut s.empty_edit,
                                }
                            })
                            .on_input_paste(handle_input_paste),
                    ),
            )
            .child(
                col()
                    .w_full()
                    .min_h(56.0)
                    .px(10.0)
                    .py(8.0)
                    .radius(8.0)
                    .fill(t.raised)
                    .child(
                        text_input(details, t.ty.body)
                            .key("composer/approval/details")
                            .label("Approval details")
                            .placeholder("Details (optional)", t.muted)
                            .color(t.text)
                            .w_full()
                            .on_edit(|s: &mut State| {
                                match s.composer.as_mut().and_then(|c| c.widget.as_mut()) {
                                    Some(WidgetDraft::Approval { details, .. }) => details.as_mut(),
                                    _ => &mut s.empty_edit,
                                }
                            })
                            .on_input_paste(handle_input_paste),
                    ),
            ),
    }
}

fn small_checkbox(checked: bool, t: &Theme) -> El {
    row()
        .size(16.0, 16.0)
        .radius(4.0)
        .center()
        .fill(if checked {
            t.accent
        } else {
            Color::TRANSPARENT
        })
        .border(1.5, if checked { t.accent } else { t.muted })
        .child(if checked {
            icon(&glyphs::CHECK, 10.0).color(Color::WHITE)
        } else {
            el()
        })
}

/// Inline reply editor placed directly underneath the post or reply being answered,
/// aligned flush with the avatar column and optionally extending the thread rail downward.
pub fn inline_reply_editor(
    s: &State,
    feed: &FeedState,
    post: &Post,
    t: &Theme,
    phone: bool,
    continues: bool,
) -> El {
    let gutter = if phone { 16.0 } else { t.size.gutter };
    let Some(r) = &s.reply else { return el() };
    let can = !r.busy && !r.text.text.trim().is_empty();
    let rail_color = if t.dark {
        Color::WHITE.alpha(0.18)
    } else {
        Color::BLACK.alpha(0.14)
    };

    let mut avatar_col =
        col()
            .w(t.size.avatar)
            .items_center()
            .child(avatar(s, &feed.me, t.size.avatar, t));
    if continues {
        avatar_col = avatar_col.child(
            el().w(2.0)
                .grow(1.0)
                .min_h(16.0)
                .mt(6.0)
                .mb(6.0)
                .radius(1.0)
                .fill(rail_color),
        );
    }

    let mut editor_col = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(8.0)
        .pb(if continues { 14.0 } else { 12.0 })
        .child(
            col()
                .w_full()
                .min_h(72.0)
                .px(12.0)
                .py(10.0)
                .radius(12.0)
                .fill(t.raised)
                .child(
                    text_input(&r.text, t.ty.body)
                        .key("reply/input")
                        .label("Reply text")
                        .placeholder(format!("Reply to {}…", post.byline(Some(feed))), t.muted)
                        .color(t.text)
                        .spans(tag_spans(s, feed, &r.text.text, t))
                        .w_full()
                        .on_edit(|s: &mut State| {
                            s.reply.as_mut().map_or(&mut s.empty_edit, |r| &mut r.text)
                        })
                        .on_input_change(|s: &mut State, _| {
                            if let Some(r) = &mut s.reply {
                                sync_suggestion_state(
                                    &r.text,
                                    &mut r.suggest_index,
                                    &mut r.suggest_dismissed_start,
                                    &mut r.suggest_last_query,
                                );
                            }
                        })
                        .on_submit(|s: &mut State, _| {
                            if let Some(r) = &mut s.reply {
                                r.text.insert("\n");
                                sync_suggestion_state(
                                    &r.text,
                                    &mut r.suggest_index,
                                    &mut r.suggest_dismissed_start,
                                    &mut r.suggest_last_query,
                                );
                            }
                        })
                        .on_input_key(|s: &mut State, ev, _| {
                            if ev.key == Key::Enter
                                && (ev.mods.cmd || ev.mods.ctrl)
                                && !ev.mods.alt
                                && !ev.mods.shift
                            {
                                s.submit_inline_reply();
                                true
                            } else if handle_suggestion_key(s, &ev, false) {
                                true
                            } else if ev.key == Key::Escape {
                                if let Some(r) = &mut s.reply
                                    && !r.busy
                                {
                                    r.open = false;
                                }
                                true
                            } else {
                                false
                            }
                        }),
                ),
        );
    if let Some(err) = &r.error {
        editor_col = editor_col.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    }
    editor_col = editor_col.child(
        row()
            .w_full()
            .gap(8.0)
            .center_y()
            .child(text("⌘↵ to reply").font(t.ty.tiny).color(t.muted))
            .child(el().grow(1.0))
            .child(
                row()
                    .key("reply/cancel")
                    .h(34.0)
                    .px(12.0)
                    .radius(8.0)
                    .center()
                    .hover_fill(t.raised)
                    .role("button")
                    .label("Cancel")
                    .focusable(!r.busy)
                    .on_press(|s: &mut State| {
                        if let Some(r) = &mut s.reply
                            && !r.busy
                        {
                            r.open = false;
                        }
                    })
                    .child(text("Cancel").font(t.ty.small_strong).color(t.muted)),
            )
            .child(
                row()
                    .key("reply/submit")
                    .h(34.0)
                    .px(16.0)
                    .radius(10.0)
                    .center()
                    .fill(if can { t.text } else { t.raised })
                    .role("button")
                    .label("Reply")
                    .focusable(can)
                    .on_press(|s: &mut State| s.submit_inline_reply())
                    .child(
                        text(if r.busy { "Replying…" } else { "Reply" })
                            .font(t.ty.small_strong)
                            .color(if can { t.canvas } else { t.muted }),
                    ),
            ),
    );

    row()
        .key("reply/composer")
        .w_full()
        .px(gutter)
        .gap(12.0)
        .child(avatar_col)
        .child(editor_col)
}

/// Puts the text caret back after a system picker, which closes the phone keyboard.
fn resume_typing(s: &State, tx: &mut Tx) {
    if s.composer.is_some() {
        tx.focus_when_shown("composer/input", false);
    }
}

fn pick_files(_: &mut State, tx: &mut Tx) {
    let options = FileDialogOptions {
        title: "Attach files".into(),
        ..Default::default()
    };
    tx.pick_files(options, |s: &mut State, result, tx| {
        match result {
            Ok(Some(handles)) => attach_file_handles(s, &handles),
            Ok(None) => {}
            Err(e) => s.show_notice(format!("Couldn’t open file picker: {e}")),
        }
        resume_typing(s, tx);
    });
}

fn pick_photos(_: &mut State, tx: &mut Tx) {
    let options = FileDialogOptions {
        title: "Attach photos".into(),
        filters: vec![(
            "Photos".into(),
            vec![
                "png".into(),
                "jpg".into(),
                "jpeg".into(),
                "gif".into(),
                "webp".into(),
                "avif".into(),
                "heic".into(),
                "heif".into(),
            ],
        )],
        ..Default::default()
    };
    tx.pick_files(options, |s: &mut State, result, tx| {
        match result {
            Ok(Some(handles)) => attach_file_handles(s, &handles),
            Ok(None) => {}
            Err(e) => s.show_notice(format!("Couldn’t open photo picker: {e}")),
        }
        resume_typing(s, tx);
    });
}

fn is_single_url(s: &str) -> bool {
    let trimmed = s.trim();
    !trimmed.is_empty()
        && !trimmed.contains(char::is_whitespace)
        && (trimmed.starts_with("http://") || trimmed.starts_with("https://"))
}

fn should_paste_as_image(content: &ClipboardContent) -> bool {
    if content.image().is_none() {
        return false;
    }
    let trimmed = content.text().trim();
    if trimmed.is_empty() || is_single_url(trimmed) {
        return true;
    }
    // Native image apps (Preview, Photos, Keynote) sometimes include a filename without HTML,
    // while browsers include `<img ...>` HTML. Spreadsheets/word processors put rich HTML
    // without `<img>` alongside an incidental TIFF preview — let those paste as text.
    content
        .html()
        .is_none_or(|h| h.to_ascii_lowercase().contains("<img"))
}

fn next_pasted_name(existing: &[PendingAttachment], stem: &str, ext: &str) -> String {
    let first = if ext.is_empty() {
        stem.to_owned()
    } else {
        format!("{stem}.{ext}")
    };
    if !existing.iter().any(|a| a.name == first) {
        return first;
    }
    for n in 2.. {
        let candidate = if ext.is_empty() {
            format!("{stem}-{n}")
        } else {
            format!("{stem}-{n}.{ext}")
        };
        if !existing.iter().any(|a| a.name == candidate) {
            return candidate;
        }
    }
    first
}

/// Handles pasting files, images, or videos into a focused composer text input.
/// Returns `true` when the paste was consumed as an attachment, or `false` to let the editor
/// paste plain text normally.
pub fn handle_input_paste(s: &mut State, content: &ClipboardContent, _tx: &mut Tx) -> bool {
    let Some(c) = &s.composer else {
        return false;
    };
    if c.busy {
        return false;
    }
    let is_new = matches!(c.mode, ComposerMode::New { .. });
    if !is_new {
        let has_media_only = !content.files().is_empty()
            || !content.web_files().is_empty()
            || (should_paste_as_image(content) && content.text().trim().is_empty());
        if has_media_only {
            s.show_notice("Attachments can only be added to new posts.");
            return true;
        }
        return false;
    }

    // Check native file paths before `image()` because macOS Finder copies include a file icon
    // TIFF alongside the file URL and the filename as plain text.
    if !content.files().is_empty() {
        attach_paths(s, content.files());
        return true;
    }
    // Check browser `WebFile` handles before `image()` because browsers expose pasted raster
    // images in both `web_files()` (preserving original name/MIME) and `image()`.
    if !content.web_files().is_empty() {
        #[cfg(target_arch = "wasm32")]
        attach_web_files(s, content.web_files());
        return true;
    }
    if should_paste_as_image(content)
        && let Some(image) = content.image()
    {
        let name = s
            .composer
            .as_ref()
            .map(|c| next_pasted_name(&c.attachments, "pasted-image", "png"))
            .unwrap_or_else(|| "pasted-image.png".into());
        attach_bytes(s, name, "image/png".into(), image.png().to_vec());
        return true;
    }
    false
}

/// Root-level paste handler so Cmd/Ctrl+V still attaches images, videos, or files (or inserts
/// text) anywhere while the New Post window is open, even if no text field has focus.
pub fn handle_root_paste(s: &mut State, content: &ClipboardContent, tx: &mut Tx) {
    if !matches!(s.modal, Some(crate::Modal::Composer)) || s.composer.is_none() {
        return;
    }
    if handle_input_paste(s, content, tx) {
        return;
    }
    if !content.text().is_empty()
        && let Some(c) = &mut s.composer
        && !c.busy
    {
        c.text.insert(content.text());
        tx.focus_when_shown("composer/input", false);
    }
}

/// Attaches local paths (from clipboard paste or file drop) into an open New Post composer.
pub fn attach_paths(s: &mut State, paths: &[std::path::PathBuf]) {
    let handles: Vec<FileHandle> = paths.iter().map(FileHandle::from_path).collect();
    attach_file_handles(s, &handles);
}

/// Attaches platform-neutral `FileHandle`s (from file picker or drag-and-drop on desktop & web)
/// into an open New Post composer.
pub fn attach_file_handles(s: &mut State, files: &[FileHandle]) {
    if !s.accepts_composer_drop() {
        return;
    }
    if let Some(c) = &mut s.composer {
        c.space_picker_open = false;
        c.space_filter = TextEdit::new("");
    }
    #[cfg_attr(target_arch = "wasm32", allow(unused_mut))]
    let mut skipped_dirs = 0usize;
    for file in files {
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(path) = file.path()
            && path.is_dir()
        {
            skipped_dirs += 1;
            continue;
        }
        start_file_read(s, file.clone());
    }
    if skipped_dirs > 0 {
        let msg = if skipped_dirs == 1 {
            "Folders can’t be attached — drop individual files instead."
        } else {
            "Folders were skipped — drop individual files instead."
        };
        s.show_notice(msg);
    }
}

/// Attaches already-loaded bytes (e.g. a pasted clipboard image) into an open New Post composer.
/// Staged locally until the user actually clicks Post (zero network upload while drafting).
pub fn attach_bytes(s: &mut State, name: String, mime: String, bytes: Vec<u8>) {
    let can_attach = s
        .composer
        .as_ref()
        .is_some_and(|c| matches!(c.mode, ComposerMode::New { .. }) && !c.busy);
    if !can_attach {
        return;
    }
    let local_id = s.next_local_id();
    let len = bytes.len();
    if bytes.is_empty() {
        push_failed_attachment(s, local_id, name, mime, 0, "That file is empty.".into());
        return;
    }
    if len > MAX_ATTACHMENT_BYTES {
        push_failed_attachment(
            s,
            local_id,
            name,
            mime,
            len,
            "Choose files smaller than 50 MB.".into(),
        );
        return;
    }
    let preview = make_image_preview(s, &mime, &bytes);
    let (video_preview_url, temp_file) = make_video_preview(s, local_id, &mime, &bytes);
    if let Some(c) = &mut s.composer {
        c.space_picker_open = false;
        c.space_filter = TextEdit::new("");
        c.attachments.push(PendingAttachment {
            id: local_id,
            name,
            mime: mime.clone(),
            size: len,
            status: UploadStatus::Staged,
            preview,
            video_preview_url,
            temp_file,
            source: Some((mime, bytes)),
        });
    }
}

#[cfg(target_arch = "wasm32")]
pub fn attach_web_files(s: &mut State, files: &[rune::clipboard::WebFile]) {
    let can_attach = s
        .composer
        .as_ref()
        .is_some_and(|c| matches!(c.mode, ComposerMode::New { .. }) && !c.busy);
    if !can_attach {
        return;
    }
    if let Some(c) = &mut s.composer {
        c.space_picker_open = false;
        c.space_filter = TextEdit::new("");
    }
    for file in files {
        let raw_name = file.name().trim();
        let mime = if !file.mime().is_empty() {
            file.mime().to_owned()
        } else {
            guess_mime(raw_name)
        };
        let name = if raw_name.is_empty() {
            let stem = if mime.starts_with("image/") {
                "pasted-image"
            } else if mime.starts_with("video/") {
                "pasted-video"
            } else {
                "pasted-file"
            };
            s.composer
                .as_ref()
                .map(|c| next_pasted_name(&c.attachments, stem, mime_extension(&mime)))
                .unwrap_or_else(|| format!("{stem}.{}", mime_extension(&mime)))
        } else {
            raw_name.to_owned()
        };
        let local_id = s.next_local_id();
        let reported_size = file.size();
        if reported_size == 0 {
            push_failed_attachment(s, local_id, name, mime, 0, "That file is empty.".into());
            continue;
        }
        if reported_size > MAX_ATTACHMENT_BYTES as u64 {
            push_failed_attachment(
                s,
                local_id,
                name,
                mime,
                reported_size.min(usize::MAX as u64) as usize,
                "Choose files smaller than 50 MB.".into(),
            );
            continue;
        }
        if let Some(c) = &mut s.composer {
            c.attachments.push(PendingAttachment {
                id: local_id,
                name: name.clone(),
                mime: mime.clone(),
                size: reported_size as usize,
                status: UploadStatus::Loading,
                preview: None,
                video_preview_url: None,
                temp_file: None,
                source: None,
            });
        }
        let Some(app_handle) = s.handle.clone() else {
            continue;
        };
        let web_file = file.clone();
        wasm_bindgen_futures::spawn_local(async move {
            match web_file.read(MAX_ATTACHMENT_BYTES).await {
                Some(bytes) => {
                    app_handle.update(move |s, _| {
                        finish_file_read(s, local_id, mime, bytes);
                    });
                }
                None => {
                    app_handle.update(move |s, _| {
                        if let Some(c) = &mut s.composer
                            && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
                        {
                            att.status = UploadStatus::Failed("Couldn’t read pasted file.".into());
                        }
                    });
                }
            }
        });
    }
}

fn make_image_preview(s: &State, mime: &str, bytes: &[u8]) -> Option<Image> {
    if !mime.starts_with("image/") {
        return None;
    }
    s.images.as_ref().map(|cache| cache.load(bytes.to_vec()))
}

pub(crate) fn make_video_preview(
    s: &mut State,
    local_id: u64,
    mime: &str,
    bytes: &[u8],
) -> (Option<String>, Option<std::path::PathBuf>) {
    if !mime.starts_with("video/") || bytes.is_empty() {
        return (None, None);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let ext = mime_extension(mime);
        let path = std::env::temp_dir().join(format!(
            "feed-draft-video-{}-{local_id}.{ext}",
            std::process::id()
        ));
        if std::fs::write(&path, bytes).is_ok() {
            let url = format!("file://{}", path.to_string_lossy().replace(' ', "%20"));
            if !rune::is_headless()
                && let Some(clip) = crate::video::ensure(s, &url)
            {
                clip.preload();
            }
            return (Some(url), Some(path));
        }
        (None, None)
    }
    #[cfg(target_arch = "wasm32")]
    {
        let _ = local_id;
        // Keep base64 data URL previews bounded so very large videos don't spike WASM memory.
        if bytes.len() <= 24 * 1024 * 1024 {
            let encoded = crate::encode_base64(bytes);
            let url = format!("data:{mime};base64,{encoded}");
            if let Some(clip) = crate::video::ensure(s, &url) {
                clip.preload();
            }
            return (Some(url), None);
        }
        (None, None)
    }
}

/// Removes a single attachment from the open composer and cleans up any local video preview.
pub fn remove_attachment(s: &mut State, att_id: u64) {
    let removed = s.composer.as_mut().and_then(|c| {
        if c.busy {
            return None;
        }
        let pos = c.attachments.iter().position(|a| a.id == att_id)?;
        Some(c.attachments.remove(pos))
    });
    if let Some(att) = removed {
        cleanup_attachment_preview(s, &att);
    }
}

/// Cleans up temporary local preview files/players for all attachments in the composer.
pub fn cleanup_composer_attachments(s: &mut State) {
    let previews: Vec<(Option<String>, Option<std::path::PathBuf>)> = s
        .composer
        .as_ref()
        .map(|c| {
            c.attachments
                .iter()
                .map(|a| (a.video_preview_url.clone(), a.temp_file.clone()))
                .collect()
        })
        .unwrap_or_default();
    for (url, temp) in previews {
        if let Some(url) = url {
            crate::video::remove(s, &url);
        }
        if let Some(path) = temp {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn cleanup_attachment_preview(s: &mut State, att: &PendingAttachment) {
    if let Some(url) = &att.video_preview_url {
        crate::video::remove(s, url);
    }
    if let Some(path) = &att.temp_file {
        let _ = std::fs::remove_file(path);
    }
}

fn push_failed_attachment(
    s: &mut State,
    local_id: u64,
    name: String,
    mime: String,
    size: usize,
    err: String,
) {
    if let Some(c) = &mut s.composer {
        c.attachments.push(PendingAttachment {
            id: local_id,
            name,
            mime,
            size,
            status: UploadStatus::Failed(err),
            preview: None,
            video_preview_url: None,
            temp_file: None,
            source: None,
        });
    }
}

fn finish_file_read(s: &mut State, local_id: u64, mime: String, bytes: Vec<u8>) {
    let len = bytes.len();
    if bytes.is_empty() {
        if let Some(c) = &mut s.composer
            && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
        {
            att.size = 0;
            att.status = UploadStatus::Failed("That file is empty.".into());
        }
        return;
    }
    if len > MAX_ATTACHMENT_BYTES {
        if let Some(c) = &mut s.composer
            && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
        {
            att.size = len;
            att.status = UploadStatus::Failed("Choose files smaller than 50 MB.".into());
        }
        return;
    }
    let still_present = s
        .composer
        .as_ref()
        .is_some_and(|c| c.attachments.iter().any(|a| a.id == local_id));
    if !still_present {
        return;
    }
    let preview = make_image_preview(s, &mime, &bytes);
    let (video_preview_url, temp_file) = make_video_preview(s, local_id, &mime, &bytes);
    if let Some(c) = &mut s.composer
        && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
    {
        att.size = len;
        att.preview = preview;
        att.video_preview_url = video_preview_url;
        att.temp_file = temp_file;
        att.source = Some((mime, bytes));
        att.status = UploadStatus::Staged;
    }
}

fn start_file_read(s: &mut State, file: FileHandle) {
    let can_attach = s
        .composer
        .as_ref()
        .is_some_and(|c| matches!(c.mode, ComposerMode::New { .. }) && !c.busy);
    if !can_attach {
        return;
    }
    let raw_name = file.name().trim();
    let mime = file
        .mime()
        .filter(|m| !m.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| guess_mime(raw_name));
    let name = if raw_name.is_empty() {
        let stem = if mime.starts_with("image/") {
            "image"
        } else if mime.starts_with("video/") {
            "video"
        } else {
            "file"
        };
        s.composer
            .as_ref()
            .map(|c| next_pasted_name(&c.attachments, stem, mime_extension(&mime)))
            .unwrap_or_else(|| format!("{stem}.{}", mime_extension(&mime)))
    } else {
        raw_name.to_owned()
    };
    let local_id = s.next_local_id();

    #[cfg_attr(target_arch = "wasm32", allow(unused_mut))]
    let mut known_size = file.size();
    #[cfg(not(target_arch = "wasm32"))]
    if known_size.is_none()
        && let Some(path) = file.path()
        && let Ok(meta) = std::fs::metadata(path)
    {
        known_size = Some(meta.len());
    }
    if let Some(sz) = known_size {
        if sz == 0 {
            push_failed_attachment(s, local_id, name, mime, 0, "That file is empty.".into());
            return;
        }
        if sz > MAX_ATTACHMENT_BYTES as u64 {
            push_failed_attachment(
                s,
                local_id,
                name,
                mime,
                sz.min(usize::MAX as u64) as usize,
                "Choose files smaller than 50 MB.".into(),
            );
            return;
        }
    }

    let approx_size = known_size.unwrap_or(0) as usize;
    if let Some(c) = &mut s.composer {
        c.attachments.push(PendingAttachment {
            id: local_id,
            name: name.clone(),
            mime: mime.clone(),
            size: approx_size,
            status: UploadStatus::Loading,
            preview: None,
            video_preview_url: None,
            temp_file: None,
            source: None,
        });
    }
    let Some(app_handle) = s.handle.clone() else {
        // Headless / test runtime fallback: read synchronously when no background handle exists.
        #[cfg(not(target_arch = "wasm32"))]
        match file.read_bytes() {
            Ok(bytes) => finish_file_read(s, local_id, mime, bytes),
            Err(e) => {
                if let Some(c) = &mut s.composer
                    && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
                {
                    att.status = UploadStatus::Failed(e.to_string());
                }
            }
        }
        return;
    };
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::thread::spawn(move || match file.read_bytes() {
            Ok(bytes) => {
                app_handle.update(move |s, _| {
                    finish_file_read(s, local_id, mime, bytes);
                });
            }
            Err(e) => {
                let msg = e.to_string();
                app_handle.update(move |s, _| {
                    if let Some(c) = &mut s.composer
                        && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
                    {
                        att.status = UploadStatus::Failed(msg);
                    }
                });
            }
        });
    }
    #[cfg(target_arch = "wasm32")]
    {
        wasm_bindgen_futures::spawn_local(async move {
            match file.read().await {
                Ok(bytes) => {
                    app_handle.update(move |s, _| {
                        finish_file_read(s, local_id, mime, bytes);
                    });
                }
                Err(e) => {
                    let msg = e.to_string();
                    app_handle.update(move |s, _| {
                        if let Some(c) = &mut s.composer
                            && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
                        {
                            att.status = UploadStatus::Failed(msg);
                        }
                    });
                }
            }
        });
    }
}

fn mime_extension(mime: &str) -> &'static str {
    let base = mime.split(';').next().unwrap_or(mime).trim();
    match base {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        "image/heic" => "heic",
        "image/heif" => "heif",
        "image/svg+xml" => "svg",
        "video/mp4" => "mp4",
        "video/quicktime" => "mov",
        "video/webm" => "webm",
        "audio/mpeg" => "mp3",
        "audio/mp4" => "m4a",
        "audio/wav" => "wav",
        "application/pdf" => "pdf",
        "text/markdown" => "md",
        "text/plain" => "txt",
        "application/json" => "json",
        "text/csv" => "csv",
        "application/zip" => "zip",
        _ => "bin",
    }
}

fn guess_mime(name: &str) -> String {
    let ext = name
        .rsplit('.')
        .next()
        .map(str::to_lowercase)
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "ico" => "image/x-icon",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "ogv" => "video/ogg",
        "3gp" => "video/3gpp",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "txt" => "text/plain",
        "json" => "application/json",
        "csv" => "text/csv",
        "xml" => "application/xml",
        "yaml" | "yml" => "application/yaml",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "ts" | "tsx" => "text/typescript",
        "zip" => "application/zip",
        "tar" => "application/x-tar",
        "gz" => "application/gzip",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
    .to_owned()
}

fn format_bytes(bytes: usize) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

#[cfg(test)]
mod tests {
    use rune::{Key, KeyEvent, Mods, TextEdit, Tx};

    use super::recognized_tag_ranges;
    use crate::{State, shell};

    #[test]
    fn highlights_recognized_mentions_and_workspace_tags_only() {
        let src = "Hi @gemini and (@Sam_Okafor) in #launch — ignore @unknown, #nope, #123, mail@gemini and `@gemini`";
        let ranges = recognized_tag_ranges(
            src,
            |w| matches!(w.to_lowercase().as_str(), "gemini" | "sam_okafor"),
            |w| w.eq_ignore_ascii_case("launch"),
        );
        let hits: Vec<&str> = ranges.into_iter().map(|(s, e)| &src[s..e]).collect();
        assert_eq!(hits, vec!["@gemini", "@Sam_Okafor", "#launch"]);
    }

    #[test]
    fn cmd_and_ctrl_enter_submit_open_composer() {
        let mut s = State::sample();
        let before = s.feed.as_ref().unwrap().posts.len();
        s.open_new_composer(None);
        s.composer.as_mut().unwrap().text = TextEdit::new("Shipped with cmd+enter");
        let mut tx = Tx::default();

        // Shift+Cmd+Enter does not submit.
        let ignored = KeyEvent {
            key: Key::Enter,
            mods: Mods {
                cmd: true,
                shift: true,
                ..Mods::default()
            },
        };
        assert!(!shell::handle_key(&mut s, &ignored, &mut tx));
        assert!(s.composer.is_some());

        // Cmd+Enter submits and closes the composer.
        let cmd_enter = KeyEvent {
            key: Key::Enter,
            mods: Mods {
                cmd: true,
                ..Mods::default()
            },
        };
        assert!(shell::handle_key(&mut s, &cmd_enter, &mut tx));
        assert!(s.composer.is_none());
        assert_eq!(s.feed.as_ref().unwrap().posts.len(), before + 1);

        // Ctrl+Enter also submits.
        s.open_new_composer(None);
        s.composer.as_mut().unwrap().text = TextEdit::new("Shipped with ctrl+enter");
        let ctrl_enter = KeyEvent {
            key: Key::Enter,
            mods: Mods {
                ctrl: true,
                ..Mods::default()
            },
        };
        assert!(shell::handle_key(&mut s, &ctrl_enter, &mut tx));
        assert!(s.composer.is_none());
        assert_eq!(s.feed.as_ref().unwrap().posts.len(), before + 2);
    }

    #[test]
    fn can_reply_to_replies_in_a_thread() {
        let mut s = State::sample();
        let root_id = s
            .feed
            .as_ref()
            .unwrap()
            .posts
            .iter()
            .find(|p| p.parent_id.is_none())
            .unwrap()
            .id
            .clone();

        // First reply directly to the root post.
        s.open_inline_reply(&root_id);
        s.reply.as_mut().unwrap().text = TextEdit::new("First reply");
        s.submit_inline_reply();
        let first_reply = s
            .feed
            .as_ref()
            .unwrap()
            .posts
            .iter()
            .find(|p| p.text == "First reply")
            .unwrap()
            .clone();
        assert_eq!(first_reply.parent_id.as_deref(), Some(root_id.as_str()));
        assert_eq!(first_reply.root_id, root_id);

        // Second reply directly to the first reply.
        s.open_inline_reply(&first_reply.id);
        s.reply.as_mut().unwrap().text = TextEdit::new("Follow-up on reply");
        s.submit_inline_reply();
        let second_reply = s
            .feed
            .as_ref()
            .unwrap()
            .posts
            .iter()
            .find(|p| p.text == "Follow-up on reply")
            .unwrap()
            .clone();
        assert_eq!(
            second_reply.parent_id.as_deref(),
            Some(first_reply.id.as_str())
        );
        assert_eq!(second_reply.root_id, root_id);
    }

    fn tiny_png() -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend_from_slice(&[0, 0, 0, 2, 0, 0, 0, 2]);
        bytes
    }

    fn temp_test_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "feed-composer-test-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn paste_images_videos_and_files_into_new_post() {
        let dir = temp_test_dir("paste");
        let video_path = dir.join("demo-clip.mp4");
        let pdf_path = dir.join("brief.pdf");
        std::fs::write(&video_path, b"ftypmp42-sample-video-bytes").unwrap();
        std::fs::write(&pdf_path, b"%PDF-1.7 sample").unwrap();

        let mut s = State::sample();
        s.open_new_composer(None);
        let mut rt = rune::Runtime::new(s, crate::view, (1280.0, 860.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);

        // Focus the composer text input.
        let (cx, cy) = rt.find("composer/input").expect("composer input visible");
        rt.pointer_down(cx, cy);
        rt.pointer_up(cx, cy);
        rt.frame(1.0 / 60.0);

        // 1. Pasting a clipboard image stages `pasted-image.png` locally (no upload yet)
        //    and renders a posted-style full photo preview with a round remove button.
        let img = rune::ClipboardImage::from_png(tiny_png()).expect("valid png");
        rt.paste_content(rune::ClipboardContent::default().with_image(img.clone()));
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 1);
            assert_eq!(c.attachments[0].name, "pasted-image.png");
            assert_eq!(c.attachments[0].mime, "image/png");
            assert_eq!(c.attachments[0].status, super::UploadStatus::Staged);
            assert!(c.text.text.is_empty());
            let img_id = c.attachments[0].id;
            let (preview_rect, _) = rt
                .presented(&format!("composer/att/{img_id}"))
                .expect("posted-style photo preview visible");
            assert!(
                preview_rect[3] >= 180.0,
                "photo preview should render full-size like a posted photo, got height {}",
                preview_rect[3]
            );
            assert!(
                rt.presented(&format!("composer/att/rm/{img_id}")).is_some(),
                "round remove button should overlay the photo preview"
            );
        }

        // 2. Pasting a second clipboard image increments the filename cleanly.
        rt.paste_content(
            rune::ClipboardContent::new("https://example.test/photo.png").with_image(img.clone()),
        );
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 2);
            assert_eq!(c.attachments[1].name, "pasted-image-2.png");
            assert!(c.text.text.is_empty());
        }

        // 3. Pasting Finder-copied video + PDF (which also carry filenames in `text` and an icon
        //    in `image`) attaches the actual files and does NOT paste filenames or icon PNG.
        rt.paste_content(
            rune::ClipboardContent::new("demo-clip.mp4\nbrief.pdf")
                .with_image(img.clone())
                .with_files([video_path.clone(), pdf_path.clone()]),
        );
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 4);
            assert_eq!(c.attachments[2].name, "demo-clip.mp4");
            assert_eq!(c.attachments[2].mime, "video/mp4");
            assert_eq!(c.attachments[3].name, "brief.pdf");
            assert_eq!(c.attachments[3].mime, "application/pdf");
            assert!(c.text.text.is_empty());
        }

        // 4. Pasting rich spreadsheet/table HTML that happens to include a TIFF/PNG preview
        //    still pastes its text rather than hijacking it as an image.
        rt.paste_content(
            rune::ClipboardContent::new("Q1\t42")
                .with_html("<table><tr><td>Q1</td><td>42</td></tr></table>")
                .with_image(img.clone()),
        );
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 4);
            assert_eq!(c.text.text, "Q1\t42");
        }

        // 5. Submitting in sample mode attaches all 4 items to the created post.
        rt.update(|s, _| s.submit_composer());
        rt.frame(1.0 / 60.0);
        assert!(rt.state.composer.is_none());
        let newest = &rt.state.feed.as_ref().unwrap().posts[0];
        assert_eq!(newest.artifacts.len(), 4);
        assert_eq!(newest.artifacts[2].kind, "video");
        assert_eq!(newest.artifacts[2].mime_type.as_deref(), Some("video/mp4"));
        assert_eq!(
            newest.artifacts[3].mime_type.as_deref(),
            Some("application/pdf")
        );

        // 6. Pasting with NO focused text field while New Post is open still attaches via root
        //    `on_paste_content`.
        rt.update(|s, _| s.open_new_composer(None));
        rt.frame(1.0 / 60.0);
        rt.paste_content(rune::ClipboardContent::default().with_image(img));
        rt.frame(1.0 / 60.0);
        let c = rt.state.composer.as_ref().unwrap();
        assert_eq!(c.attachments.len(), 1);
        assert_eq!(c.attachments[0].name, "pasted-image.png");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drag_and_drop_anywhere_in_window_attaches_to_open_new_post() {
        let dir = temp_test_dir("drop");
        let img_path = dir.join("shot.png");
        let vid_path = dir.join("walkthrough.mov");
        let doc_path = dir.join("notes.md");
        let sub_dir = dir.join("folder");
        std::fs::write(&img_path, tiny_png()).unwrap();
        std::fs::write(&vid_path, b"quicktime-bytes").unwrap();
        std::fs::write(&doc_path, b"# Notes").unwrap();
        std::fs::create_dir_all(&sub_dir).unwrap();

        let s = State::sample();
        let mut rt = rune::Runtime::new(s, crate::view, (1280.0, 860.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);

        // Dropping when New Post is NOT open does nothing.
        rt.drop_files(vec![img_path.clone()], Some((640.0, 430.0)));
        rt.frame(1.0 / 60.0);
        assert!(rt.state.composer.is_none());

        // Open New Post modal.
        rt.update(|s, _| s.open_new_composer(None));
        rt.frame(1.0 / 60.0);

        // Dragging over the outer window backdrop (far outside the centered card) lights up the
        // composer drop overlay.
        rt.drag_files(vec![img_path.clone()], Some((20.0, 20.0)));
        rt.frame(1.0 / 60.0);
        assert!(rt.state.composer.as_ref().unwrap().drop_hover);
        assert!(rt.presented("composer/drop-overlay").is_some());

        // Leaving clears the drop overlay.
        rt.drag_files_leave();
        rt.frame(1.0 / 60.0);
        assert!(!rt.state.composer.as_ref().unwrap().drop_hover);
        assert!(rt.find("composer/drop-overlay").is_none());
        rt.settle_all();
        rt.frame(1.0 / 60.0);
        assert!(rt.presented("composer/drop-overlay").is_none());

        // Dropping onto the outer backdrop attaches image, video, and file, and skips folders.
        rt.drop_files(
            vec![img_path.clone(), vid_path.clone(), sub_dir.clone()],
            Some((20.0, 20.0)),
        );
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert!(!c.drop_hover);
            assert_eq!(c.attachments.len(), 2);
            assert_eq!(c.attachments[0].name, "shot.png");
            assert_eq!(c.attachments[0].mime, "image/png");
            assert_eq!(c.attachments[1].name, "walkthrough.mov");
            assert_eq!(c.attachments[1].mime, "video/quicktime");
            assert!(rt.state.notice.as_deref().is_some_and(|n| n.contains("Folders")));
        }

        // Dropping cross-platform `FileHandle`s (web/canvas path) inside the composer card stages
        // locally (no upload until Post).
        rt.settle_all();
        rt.frame(1.0 / 60.0);
        let handle = rune::FileHandle::from_bytes("report.csv", b"a,b\n1,2\n".to_vec())
            .with_mime("text/csv");
        rt.drop_file_handles(vec![handle], Some((640.0, 430.0)));
        rt.frame(1.0 / 60.0);
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 3);
            assert_eq!(c.attachments[2].name, "report.csv");
            assert_eq!(c.attachments[2].mime, "text/csv");
            assert_eq!(c.attachments[2].status, super::UploadStatus::Staged);
        }

        // Dropping with no coordinates (fallback to app root) also attaches.
        rt.drop_files(vec![doc_path.clone()], None);
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 4);
            assert_eq!(c.attachments[3].name, "notes.md");
            assert_eq!(c.attachments[3].mime, "text/markdown");
        }

        // Clicking the round remove button on the image preview removes it cleanly.
        let img_id = rt.state.composer.as_ref().unwrap().attachments[0].id;
        rt.click(&format!("composer/att/rm/{img_id}"));
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 3);
            assert!(c.attachments.iter().all(|a| a.id != img_id));
        }

        // Closing the modal cleans up any temporary local video preview file.
        let temp_vid = rt.state.composer.as_ref().unwrap().attachments[0]
            .temp_file
            .clone();
        rt.update(|s, _| s.close_modal());
        if let Some(path) = temp_vid {
            assert!(!path.exists(), "temp video preview should be cleaned up on close");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_and_oversized_attachments_fail_cleanly() {
        let mut s = State::sample();
        s.open_new_composer(None);

        let empty = rune::FileHandle::from_bytes("empty.txt", Vec::new());
        super::attach_file_handles(&mut s, &[empty]);
        let c = s.composer.as_ref().unwrap();
        assert_eq!(c.attachments.len(), 1);
        assert!(matches!(
            &c.attachments[0].status,
            super::UploadStatus::Failed(msg) if msg.contains("empty")
        ));

        super::attach_bytes(
            &mut s,
            "huge.mp4".into(),
            "video/mp4".into(),
            vec![1u8; super::MAX_ATTACHMENT_BYTES + 1],
        );
        let c = s.composer.as_ref().unwrap();
        assert_eq!(c.attachments.len(), 2);
        assert!(matches!(
            &c.attachments[1].status,
            super::UploadStatus::Failed(msg) if msg.contains("50 MB")
        ));
    }

    #[test]
    fn mention_popover_floats_near_input_without_resizing_composer() {
        let mut s = State::sample();
        s.open_new_composer(None);
        let mut rt = rune::Runtime::new(s, crate::view, (1200.0, 860.0), rune::Env::new(false, 2.0));
        rt.frame(1.0 / 60.0);

        let (card_before, _) = rt.presented("modal/card").expect("composer modal presented");
        assert!(rt.presented("suggest/mentions").is_none());

        // Focus composer input and type `@` to trigger the floating mention popover.
        rt.click("composer/input");
        rt.frame(1.0 / 60.0);
        rt.update(|s, _| {
            if let Some(c) = &mut s.composer {
                c.text.insert("@");
            }
        });
        for _ in 0..8 {
            rt.frame(1.0 / 60.0);
        }

        let (card_with_pop, _) = rt.presented("modal/card").expect("composer modal presented");
        let (input_rect, _) = rt.presented("composer/input").expect("composer input presented");
        let (pop_rect, _) = rt
            .presented("suggest/mentions")
            .expect("floating mention popover presented");

        // Opening the tagging popover must NOT resize or shift the New post modal.
        assert!(
            (card_with_pop[1] - card_before[1]).abs() < 1.0
                && (card_with_pop[3] - card_before[3]).abs() < 1.0,
            "composer modal resized when @ popover opened (before={card_before:?}, after={card_with_pop:?})"
        );
        // Popover sits compactly right underneath the active input line (not 80pt away).
        let input_bottom = input_rect[1] + input_rect[3];
        let vertical_gap = pop_rect[1] - input_bottom;
        assert!(
            (-2.0..=18.0).contains(&vertical_gap),
            "popover should appear right beneath @ input line (input={input_rect:?}, pop={pop_rect:?}, gap={vertical_gap})"
        );
        assert!(
            pop_rect[2] <= 305.0,
            "popover should be compact rather than stretching full modal width (width={})",
            pop_rect[2]
        );

        // ArrowDown + Enter selects the second mention without closing the modal.
        rt.key(rune::KeyEvent {
            key: rune::Key::Down,
            mods: rune::Mods::default(),
        });
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state.composer.as_ref().unwrap().suggest_index, 1);

        rt.key(rune::KeyEvent {
            key: rune::Key::Enter,
            mods: rune::Mods::default(),
        });
        for _ in 0..12 {
            rt.frame(1.0 / 60.0);
        }
        let text_after_pick = rt.state.composer.as_ref().unwrap().text.text.clone();
        assert!(
            text_after_pick.starts_with('@') && text_after_pick.ends_with(' ') && text_after_pick.len() > 2,
            "Enter should insert the highlighted @mention, got {text_after_pick:?}"
        );
        assert!(rt.state.modal.is_some());

        // Typing another `@` then pressing Escape dismisses only the popover, keeping the modal open.
        rt.update(|s, _| {
            if let Some(c) = &mut s.composer {
                c.text.insert("@");
                super::sync_suggestion_state(
                    &c.text,
                    &mut c.suggest_index,
                    &mut c.suggest_dismissed_start,
                    &mut c.suggest_last_query,
                );
            }
        });
        for _ in 0..6 {
            rt.frame(1.0 / 60.0);
        }
        assert!(rt.presented("suggest/mentions").is_some());
        rt.key(rune::KeyEvent {
            key: rune::Key::Escape,
            mods: rune::Mods::default(),
        });
        for _ in 0..16 {
            rt.frame(1.0 / 60.0);
        }
        assert!(
            rt.state.modal.is_some(),
            "first Escape should dismiss only the tagging popover, not the composer modal"
        );
        assert!(rt.presented("suggest/mentions").is_none());
    }
}
