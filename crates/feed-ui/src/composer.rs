//! Post composer dialog (New post, Edit post, with Space picker, @mention & #tag autocomplete,
//! and optional Poll / Checklist / Approval attachment) and inline thread reply bar.

use feed_model::{Actor, ChecklistItem, Choice, FeedState, Post, WidgetDefinition, WorkspaceTag};
use rune::{
    ClipboardContent, Color, El, FileDialogOptions, FileHandle, Image, Key, ScrollSpec, Span,
    SurfaceFit, TextEdit, Tx, col, edit_access, el, icon, row, text, text_input,
};

use crate::avatar::avatar;
use crate::{State, Theme, glyphs};

/// Maximum attachment size accepted by the server (50 MB).
pub const MAX_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UploadStatus {
    Uploading,
    Ready(String),
    Failed(String),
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
    /// Retained bytes for shared/local files so switching Space before posting can re-upload
    /// cleanly into the newly selected Space.
    pub source: Option<(String, Vec<u8>)>,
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
    pub from_share: bool,
    pub widget: Option<WidgetDraft>,
    pub attachments: Vec<PendingAttachment>,
    pub drop_hover: bool,
    pub busy: bool,
    pub error: Option<String>,
}

impl ComposerState {
    pub fn new_post(space_id: String) -> Self {
        Self {
            mode: ComposerMode::New { space_id },
            text: TextEdit::new(""),
            space_picker_open: false,
            space_filter: TextEdit::new(""),
            from_share: false,
            widget: None,
            attachments: Vec::new(),
            drop_hover: false,
            busy: false,
            error: None,
        }
    }

    pub fn from_share(space_id: String, initial_text: String) -> Self {
        Self {
            mode: ComposerMode::New { space_id },
            text: TextEdit::new(initial_text),
            space_picker_open: false,
            space_filter: TextEdit::new(""),
            from_share: true,
            widget: None,
            attachments: Vec::new(),
            drop_hover: false,
            busy: false,
            error: None,
        }
    }

    pub fn edit_post(post_id: String, revision: u32, text: &str) -> Self {
        Self {
            mode: ComposerMode::Edit { post_id, revision },
            text: TextEdit::new(text),
            space_picker_open: false,
            space_filter: TextEdit::new(""),
            from_share: false,
            widget: None,
            attachments: Vec::new(),
            drop_hover: false,
            busy: false,
            error: None,
        }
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

    pub fn can_submit(&self) -> bool {
        if self.busy || self.is_uploading() {
            return false;
        }
        !self.text.text.trim().is_empty()
            || self.widget.is_some()
            || !self.ready_artifact_ids().is_empty()
    }
}

pub struct InlineReplyState {
    pub parent_id: String,
    pub open: bool,
    pub text: TextEdit,
    pub busy: bool,
    pub error: Option<String>,
}

impl InlineReplyState {
    pub fn closed(parent_id: String) -> Self {
        Self {
            parent_id,
            open: false,
            text: TextEdit::new(""),
            busy: false,
            error: None,
        }
    }
}

/// Active `@query` or `#query` at the end of the text, returning `(sigil, byte_start, query)`.
pub fn active_token(src: &str) -> Option<(char, usize, &str)> {
    let last_ws = src
        .rfind(|c: char| c.is_whitespace() || "([{".contains(c))
        .map_or(0, |i| i + 1);
    let tail = &src[last_ws..];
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
        Some((sigil, last_ws, query))
    } else {
        None
    }
}

pub fn replace_active_token(edit: &mut TextEdit, sigil: char, token: &str) {
    if let Some((_, start, _)) = active_token(&edit.text) {
        let mut next = String::with_capacity(start + token.len() + 2);
        next.push_str(&edit.text[..start]);
        next.push(sigil);
        next.push_str(token);
        next.push(' ');
        *edit = TextEdit::new(next);
    }
}

/// Byte ranges of recognized `@mentions` (people, agents, Spaces) and `#workspace_tags` in draft
/// text, matching the server's parser and `post.rs` link rules so valid tags light up live while
/// composing.
fn recognized_tag_ranges(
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
    .map(|(start, end)| {
        Span::new(start, end)
            .color(t.link)
            .weight(500.0)
            .bg(t.mention_bg, 3.0)
    })
    .collect()
}

/// Suggestions popover for `@` mentions or `#` workspace tags.
fn suggestions(
    s: &State,
    feed: &FeedState,
    src: &str,
    t: &Theme,
    on_pick: fn(&mut State, char, String),
) -> El {
    let Some((sigil, _, query)) = active_token(src) else {
        return el();
    };
    let q = query.to_lowercase();
    if sigil == '@' {
        let mut matches: Vec<&Actor> = feed
            .contacts()
            .into_iter()
            .chain(feed.spaces())
            .filter(|a| {
                !a.handle.is_empty()
                    && (q.is_empty()
                        || a.name.to_lowercase().contains(&q)
                        || a.handle.to_lowercase().contains(&q))
            })
            .collect();
        matches.truncate(6);
        if matches.is_empty() {
            return el();
        }
        let mut box_el = col()
            .key("suggest/mentions")
            .w_full()
            .mt(6.0)
            .padding(4.0)
            .radius(12.0)
            .fill(t.surface)
            .border(1.0, t.line);
        for a in matches {
            let handle = a.handle.clone();
            let detail = if a.is_space() {
                "Space".to_owned()
            } else if a.is_agent() {
                format!("@{} · Agent", a.handle)
            } else {
                format!("@{}", a.handle)
            };
            box_el = box_el.child(
                row()
                    .key(format!("suggest/m/{}", a.id))
                    .w_full()
                    .h(38.0)
                    .px(8.0)
                    .gap(10.0)
                    .center_y()
                    .radius(8.0)
                    .hover_fill(t.raised)
                    .role("button")
                    .label(format!("Tag {}", a.name))
                    .focusable(true)
                    .keyboard_focus_only()
                    .preserve_focus_on_press(true)
                    .on_press(move |s: &mut State| on_pick(s, '@', handle.clone()))
                    .child(avatar(s, a, 24.0, t))
                    .child(
                        text(a.name.clone())
                            .font(t.ty.small_strong)
                            .color(t.text)
                            .truncate(),
                    )
                    .child(
                        text(detail)
                            .font(t.ty.tiny)
                            .color(t.muted)
                            .truncate()
                            .grow(1.0)
                            .shrink(),
                    ),
            );
        }
        box_el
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
            return el();
        }
        let mut box_el = col()
            .key("suggest/tags")
            .w_full()
            .mt(6.0)
            .padding(4.0)
            .radius(12.0)
            .fill(t.surface)
            .border(1.0, t.line);
        for (name, tok, posts) in tags {
            let token_c = tok.clone();
            let detail = if posts == 1 {
                "1 Post".to_owned()
            } else if posts > 1 {
                format!("{posts} Posts")
            } else {
                "Workspace tag".to_owned()
            };
            box_el = box_el.child(
                row()
                    .key(format!("suggest/t/{tok}"))
                    .w_full()
                    .h(36.0)
                    .px(10.0)
                    .gap(8.0)
                    .center_y()
                    .radius(8.0)
                    .hover_fill(t.raised)
                    .role("button")
                    .label(format!("Tag #{tok}"))
                    .focusable(true)
                    .keyboard_focus_only()
                    .preserve_focus_on_press(true)
                    .on_press(move |s: &mut State| on_pick(s, '#', token_c.clone()))
                    .child(
                        row()
                            .size(22.0, 22.0)
                            .radius(6.0)
                            .center()
                            .fill(t.raised)
                            .child(text("#").font(t.ty.small_strong).color(t.muted)),
                    )
                    .child(text(name).font(t.ty.small_strong).color(t.text).truncate())
                    .child(
                        text(detail)
                            .font(t.ty.tiny)
                            .color(t.muted)
                            .grow(1.0)
                            .shrink(),
                    ),
            );
        }
        box_el
    }
}

/// Composed parts of the post composer, mounted either as a centered desktop modal
/// or a keyboard-aware native phone sheet.
pub struct ComposerParts {
    pub title: String,
    pub body: El,
    pub tools: Option<El>,
    pub cancel: El,
    pub submit: El,
    pub space_popover: Option<El>,
    pub drop_hover: bool,
    pub drop_overlay: Option<El>,
}

/// Full composer content (mounted inside `modals::dialog_shell` or `modals::composer_phone_sheet`).
pub fn parts(
    s: &State,
    feed: &FeedState,
    c: &ComposerState,
    t: &Theme,
    phone: bool,
) -> ComposerParts {
    let is_edit = matches!(c.mode, ComposerMode::Edit { .. });
    let title = if is_edit {
        "Edit post".to_owned()
    } else if c.from_share {
        "Share to Pronto".to_owned()
    } else {
        "New post".to_owned()
    };

    let mut content = col().w_full().gap(10.0);

    // One-tap Space picker bar when opened from the iOS/macOS Share sheet.
    if c.from_share
        && let ComposerMode::New { space_id } = &c.mode
    {
        let mut chips = row().w_full().gap(8.0).wrap();
        for sp in feed.writable_spaces() {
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
    if !c.from_share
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

    let space_popover = if c.space_picker_open
        && !c.from_share
        && let ComposerMode::New { space_id } = &c.mode
    {
        let spaces = feed.writable_spaces();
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

        let row_h = if phone { 32.0 } else { 36.0 };
        let list_max_h = if phone { 104.0 } else { 188.0 };
        let mut list = col()
            .w_full()
            .max_h(list_max_h)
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
                        .h(row_h)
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
            .w(if phone { 228.0 } else { 248.0 })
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
                .pl(if phone { 130.0 } else { 148.0 })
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

    field_col = field_col
        .child(
            col().w_full().min_h(76.0).pt(4.0).pb(4.0).child(
                text_input(&c.text, t.ty.body)
                    .key("composer/input")
                    .label("Post text")
                    .placeholder("What’s new? Type @ to tag someone, # to add a tag", t.muted)
                    .color(t.text)
                    .spans(tag_spans(s, feed, &c.text.text, t))
                    .w_full()
                    .on_edit(|s: &mut State| {
                        s.composer
                            .as_mut()
                            .map_or(&mut s.empty_edit, |c| &mut c.text)
                    })
                    .on_input_paste(handle_input_paste)
                    .on_submit(|s: &mut State, _| {
                        if let Some(c) = &mut s.composer {
                            c.text.insert("\n");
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
                            false
                        }
                    }),
            ),
        )
        .child(suggestions(s, feed, &c.text.text, t, |s, sigil, tok| {
            if let Some(c) = &mut s.composer {
                replace_active_token(&mut c.text, sigil, &tok);
            }
        }));

    if let Some(draft) = &c.widget {
        field_col = field_col.child(widget_draft_editor(draft, t));
    }

    if !c.attachments.is_empty() {
        let mut att_list = col().w_full().gap(6.0);
        for att in &c.attachments {
            let att_id = att.id;
            let (status_text, status_color) = match &att.status {
                UploadStatus::Uploading => ("Uploading…".to_owned(), t.muted),
                UploadStatus::Ready(_) => (format_bytes(att.size), t.muted),
                UploadStatus::Failed(err) => (err.clone(), t.danger),
            };
            let leading = if let Some(img) = att.preview.as_ref().filter(|p| p.size().is_some()) {
                row()
                    .size(36.0, 36.0)
                    .radius(8.0)
                    .clip_rounded(8.0)
                    .child(
                        el().size(36.0, 36.0)
                            .pixels_fit(img.pixels(), SurfaceFit::Fill),
                    )
            } else {
                let glyph = if att.mime.starts_with("image/") {
                    &glyphs::IMAGE
                } else if att.mime.starts_with("video/") {
                    &glyphs::FILM
                } else if att.mime.starts_with("audio/") {
                    &glyphs::MUSIC
                } else {
                    &glyphs::FILE
                };
                row()
                    .size(36.0, 36.0)
                    .radius(8.0)
                    .center()
                    .fill(Theme::mix(t.text, 0.06, t.raised))
                    .child(icon(glyph, 16.0).color(t.muted))
            };
            att_list = att_list.child(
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
                            .radius(6.0)
                            .center()
                            .hover_fill(t.hover)
                            .role("button")
                            .label(format!("Remove {}", att.name))
                            .focusable(!c.busy)
                            .on_press(move |s: &mut State| {
                                if let Some(c) = &mut s.composer {
                                    c.attachments.retain(|a| a.id != att_id);
                                }
                            })
                            .child(icon(&glyphs::CLOSE, 14.0).color(t.muted)),
                    ),
            );
        }
        field_col = field_col.child(att_list);
    }

    content = content.child(
        row()
            .w_full()
            .gap(12.0)
            .child(col().pt(2.0).child(avatar(s, &feed.me, t.size.avatar, t)))
            .child(field_col),
    );

    if let Some(err) = &c.error {
        content = content.child(text(err.clone()).font(t.ty.small).color(t.danger).wrap());
    }

    // Footer: file, photo, poll, and list tools (new post only) + Cancel / Post.
    let mut tools = row().gap(6.0).center_y().wrap();
    if !is_edit {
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
                tool_btn("composer/add-poll", &glyphs::CHART, "Poll", is_poll).on_press(
                    |s: &mut State| {
                        if let Some(c) = &mut s.composer {
                            c.widget = if matches!(c.widget, Some(WidgetDraft::Poll { .. })) {
                                None
                            } else {
                                Some(WidgetDraft::poll())
                            };
                        }
                    },
                ),
            )
            .child(
                tool_btn("composer/add-list", &glyphs::DONE, "List", is_list).on_press(
                    |s: &mut State| {
                        if let Some(c) = &mut s.composer {
                            c.widget = if matches!(c.widget, Some(WidgetDraft::Checklist { .. })) {
                                None
                            } else {
                                Some(WidgetDraft::checklist())
                            };
                        }
                    },
                ),
            );
    }

    let can = c.can_submit();
    let submit_label = if c.busy {
        if is_edit { "Saving…" } else { "Posting…" }
    } else if c.is_uploading() {
        "Uploading…"
    } else if is_edit {
        "Save"
    } else {
        "Post"
    };
    let cancel = row()
        .key("composer/cancel")
        .h(36.0)
        .px(12.0)
        .radius(10.0)
        .center()
        .hover_fill(t.raised)
        .role("button")
        .label("Cancel")
        .focusable(!c.busy)
        .on_press(|s: &mut State| {
            if s.composer.as_ref().is_none_or(|c| !c.busy) {
                s.close_modal();
            }
        })
        .child(text("Cancel").font(t.ty.small_strong).color(t.muted));

    let submit = row()
        .key("composer/submit")
        .h(36.0)
        .px(16.0)
        .radius(18.0)
        .continuous_corners()
        .center()
        .fill(if can { t.text } else { t.raised })
        .role("button")
        .label(submit_label)
        .focusable(can)
        .on_press(|s: &mut State| s.submit_composer())
        .child(text(submit_label).font(t.ty.small_strong).color(if can {
            t.canvas
        } else {
            t.muted
        }));

    let drop_hover = c.drop_hover && !is_edit && !c.busy;
    let drop_overlay = drop_hover.then(|| {
        let r = if phone { 36.0 } else { 20.0 };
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
        tools: (!is_edit).then_some(tools),
        cancel,
        submit,
        space_popover,
        drop_hover,
        drop_overlay,
    }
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
                        .placeholder(format!("Reply to {}…", post.author.name), t.muted)
                        .color(t.text)
                        .spans(tag_spans(s, feed, &r.text.text, t))
                        .w_full()
                        .on_edit(|s: &mut State| {
                            s.reply.as_mut().map_or(&mut s.empty_edit, |r| &mut r.text)
                        })
                        .on_submit(|s: &mut State, _| {
                            if let Some(r) = &mut s.reply {
                                r.text.insert("\n");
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
        )
        .child(suggestions(s, feed, &r.text.text, t, |s, sigil, tok| {
            if let Some(r) = &mut s.reply {
                replace_active_token(&mut r.text, sigil, &tok);
            }
        }));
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

fn pick_files(_: &mut State, tx: &mut Tx) {
    let options = FileDialogOptions {
        title: "Attach files".into(),
        ..Default::default()
    };
    tx.pick_files(options, |s: &mut State, result, _| match result {
        Ok(Some(handles)) => attach_file_handles(s, &handles),
        Ok(None) => {}
        Err(e) => s.show_notice(format!("Couldn’t open file picker: {e}")),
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
    tx.pick_files(options, |s: &mut State, result, _| match result {
        Ok(Some(handles)) => attach_file_handles(s, &handles),
        Ok(None) => {}
        Err(e) => s.show_notice(format!("Couldn’t open photo picker: {e}")),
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
pub fn attach_bytes(s: &mut State, name: String, mime: String, bytes: Vec<u8>) {
    let Some(space_id) = s.composer.as_ref().and_then(|c| match &c.mode {
        ComposerMode::New { space_id } if !c.busy => Some(space_id.clone()),
        _ => None,
    }) else {
        return;
    };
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
    if let Some(c) = &mut s.composer {
        c.space_picker_open = false;
        c.space_filter = TextEdit::new("");
        c.attachments.push(PendingAttachment {
            id: local_id,
            name: name.clone(),
            mime: mime.clone(),
            size: len,
            status: UploadStatus::Uploading,
            preview,
            source: Some((mime.clone(), bytes.clone())),
        });
    }
    crate::link::upload_attachment(s, local_id, space_id, name, mime, bytes);
}

#[cfg(target_arch = "wasm32")]
pub fn attach_web_files(s: &mut State, files: &[rune::clipboard::WebFile]) {
    let Some(space_id) = s.composer.as_ref().and_then(|c| match &c.mode {
        ComposerMode::New { space_id } if !c.busy => Some(space_id.clone()),
        _ => None,
    }) else {
        return;
    };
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
                status: UploadStatus::Uploading,
                preview: None,
                source: None,
            });
        }
        let Some(app_handle) = s.handle.clone() else {
            continue;
        };
        let web_file = file.clone();
        let space_id = space_id.clone();
        wasm_bindgen_futures::spawn_local(async move {
            match web_file.read(MAX_ATTACHMENT_BYTES).await {
                Some(bytes) => {
                    app_handle.update(move |s, _| {
                        finish_file_read(s, local_id, space_id, name, mime, bytes);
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
            source: None,
        });
    }
}

fn finish_file_read(
    s: &mut State,
    local_id: u64,
    space_id: String,
    name: String,
    mime: String,
    bytes: Vec<u8>,
) {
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
    let preview = make_image_preview(s, &mime, &bytes);
    let current_space = s.composer.as_ref().and_then(|c| match &c.mode {
        ComposerMode::New { space_id } => Some(space_id.clone()),
        ComposerMode::Edit { .. } => None,
    });
    let mut still_attached = false;
    if let Some(c) = &mut s.composer
        && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
    {
        att.size = len;
        att.preview = preview;
        att.source = Some((mime.clone(), bytes.clone()));
        still_attached = true;
    }
    if still_attached {
        let target_space = current_space.unwrap_or(space_id);
        crate::link::upload_attachment(s, local_id, target_space, name, mime, bytes);
    }
}

fn start_file_read(s: &mut State, file: FileHandle) {
    let Some(space_id) = s.composer.as_ref().and_then(|c| match &c.mode {
        ComposerMode::New { space_id } if !c.busy => Some(space_id.clone()),
        _ => None,
    }) else {
        return;
    };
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
            status: UploadStatus::Uploading,
            preview: None,
            source: None,
        });
    }
    let Some(app_handle) = s.handle.clone() else {
        // Headless / test runtime fallback: read synchronously when no background handle exists.
        #[cfg(not(target_arch = "wasm32"))]
        match file.read_bytes() {
            Ok(bytes) => finish_file_read(s, local_id, space_id, name, mime, bytes),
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
                    finish_file_read(s, local_id, space_id, name, mime, bytes);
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
                        finish_file_read(s, local_id, space_id, name, mime, bytes);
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
            "pronto-composer-test-{tag}-{}",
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

        // 1. Pasting a clipboard image attaches `pasted-image.png` without altering text.
        let img = rune::ClipboardImage::from_png(tiny_png()).expect("valid png");
        rt.paste_content(rune::ClipboardContent::default().with_image(img.clone()));
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 1);
            assert_eq!(c.attachments[0].name, "pasted-image.png");
            assert_eq!(c.attachments[0].mime, "image/png");
            assert!(matches!(
                c.attachments[0].status,
                super::UploadStatus::Ready(_)
            ));
            assert!(c.text.text.is_empty());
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

        // Dropping cross-platform `FileHandle`s (web/canvas path) inside the composer card works
        // identically.
        let handle = rune::FileHandle::from_bytes("report.csv", b"a,b\n1,2\n".to_vec())
            .with_mime("text/csv");
        rt.drop_file_handles(vec![handle], Some((640.0, 430.0)));
        rt.frame(1.0 / 60.0);
        {
            let c = rt.state.composer.as_ref().unwrap();
            assert_eq!(c.attachments.len(), 3);
            assert_eq!(c.attachments[2].name, "report.csv");
            assert_eq!(c.attachments[2].mime, "text/csv");
            assert!(matches!(
                c.attachments[2].status,
                super::UploadStatus::Ready(_)
            ));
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
}
