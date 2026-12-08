//! Post composer dialog (New post, Edit post, with Space picker, @mention & #tag autocomplete,
//! and optional Poll / Checklist / Approval attachment) and inline thread reply bar.

use feed_model::{Actor, ChecklistItem, Choice, FeedState, Post, WidgetDefinition, WorkspaceTag};
use rune::{
    Color, El, FileDialogOptions, FileHandle, Key, ScrollSpec, Span, TextEdit, Tx, col,
    edit_access, el, icon, row, text, text_input,
};

use crate::avatar::avatar;
use crate::{State, Theme, glyphs};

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
    pub size: usize,
    pub status: UploadStatus,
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
            att_list = att_list.child(
                row()
                    .key(format!("composer/att/{}", att.id))
                    .w_full()
                    .px(10.0)
                    .py(8.0)
                    .gap(8.0)
                    .center_y()
                    .radius(10.0)
                    .fill(t.raised)
                    .child(icon(&glyphs::ATTACHMENT, 15.0).color(t.muted))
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

    ComposerParts {
        title,
        body: content,
        tools: (!is_edit).then_some(tools),
        cancel,
        submit,
        space_popover,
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
                            }),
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
                                })),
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
                            }),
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
                                })),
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
                            }),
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
                            }),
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
        Ok(Some(handles)) => {
            for file in handles {
                start_file_read(s, file);
            }
        }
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
                "heic".into(),
                "heif".into(),
            ],
        )],
        ..Default::default()
    };
    tx.pick_files(options, |s: &mut State, result, _| match result {
        Ok(Some(handles)) => {
            for file in handles {
                start_file_read(s, file);
            }
        }
        Ok(None) => {}
        Err(e) => s.show_notice(format!("Couldn’t open photo picker: {e}")),
    });
}

fn start_file_read(s: &mut State, file: FileHandle) {
    let Some(space_id) = s.composer.as_ref().and_then(|c| match &c.mode {
        ComposerMode::New { space_id } => Some(space_id.clone()),
        ComposerMode::Edit { .. } => None,
    }) else {
        return;
    };
    let name = file.name().to_owned();
    let mime = file
        .mime()
        .filter(|m| !m.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| guess_mime(&name));
    let local_id = s.next_local_id();
    let approx_size = file.size().unwrap_or(0) as usize;
    if let Some(c) = &mut s.composer {
        c.attachments.push(PendingAttachment {
            id: local_id,
            name: name.clone(),
            size: approx_size,
            status: UploadStatus::Uploading,
            source: None,
        });
    }
    let Some(app_handle) = s.handle.clone() else {
        // Headless/no handle fallback.
        return;
    };
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::thread::spawn(move || match file.read_bytes() {
            Ok(bytes) => {
                let len = bytes.len();
                app_handle.update(move |s, _| {
                    if let Some(c) = &mut s.composer
                        && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
                    {
                        att.size = len;
                    }
                    crate::link::upload_attachment(s, local_id, space_id, name, mime, bytes);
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
                    let len = bytes.len();
                    app_handle.update(move |s, _| {
                        if let Some(c) = &mut s.composer
                            && let Some(att) = c.attachments.iter_mut().find(|a| a.id == local_id)
                        {
                            att.size = len;
                        }
                        crate::link::upload_attachment(s, local_id, space_id, name, mime, bytes);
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
        "heic" => "image/heic",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "pdf" => "application/pdf",
        "md" => "text/markdown",
        "txt" => "text/plain",
        "json" => "application/json",
        "csv" => "text/csv",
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
}
