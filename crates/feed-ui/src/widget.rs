//! Widgets under a Post's text, matching the web's native-widget.tsx:
//! Poll (single & multiple choice), Checklist (shared & personal, with inline add),
//! Event (calendar badge, RSVP, guest list), Approval (Approve/Decline with note, Take back),
//! Schedule ("Find a time", multi-pick + settle on a time), and Form ("Questions", submit + answers).

use std::collections::BTreeMap;

use feed_model::{
    Actor, ActorKind, Participant, Widget, WidgetDefinition, calendar_badge, format_event_time,
};
use rune::{
    Color, El, ScrollSpec, Spring, TextStyle, col, edit_access, el, icon, row, text, text_input,
};

use crate::avatar::avatar;
use crate::{State, Theme, glyphs};

pub fn widget(s: &State, w: &Widget, t: &Theme) -> El {
    let card_bg = if t.dark { t.surface } else { t.canvas };
    let card = col()
        .key(format!("widget/{}", w.artifact_id))
        .w_full()
        .mt(6.0)
        .mb(4.0)
        .radius(16.0)
        .continuous_corners()
        .fill(card_bg)
        .border(1.0, t.line)
        .shadow(
            4.0,
            18.0,
            Color::BLACK.alpha(if t.dark { 0.30 } else { 0.06 }),
        );
    let closed = w.definition.is_closed(s.now_ms);
    let inner = match &w.definition {
        WidgetDefinition::Poll {
            title,
            choices,
            multiple,
            results,
            ..
        } => poll_view(s, w, title, choices, *multiple, results, closed, t),
        WidgetDefinition::Checklist {
            title, mode, items, ..
        } => checklist_view(s, w, title, mode, items, t),
        WidgetDefinition::Event {
            title,
            description,
            starts_at,
            ends_at,
            location,
            link,
            canceled,
            guest_list,
            ..
        } => event_view(
            s,
            w,
            title,
            description,
            starts_at,
            ends_at.as_deref(),
            location,
            link.as_deref(),
            *canceled,
            guest_list,
            closed,
            t,
        ),
        WidgetDefinition::Approval { title, details, .. } => {
            approval_view(s, w, title, details, closed, t)
        }
        WidgetDefinition::Schedule {
            title,
            slots,
            chosen,
            ..
        } => schedule_view(s, w, title, slots, chosen.as_deref(), closed, t),
        WidgetDefinition::Form {
            title,
            fields,
            answers,
            ..
        } => form_view(s, w, title, fields, answers, closed, t),
        WidgetDefinition::Other => col().padding(14.0).child(
            text("This widget type isn't supported yet.")
                .font(t.ty.small)
                .color(t.muted),
        ),
    };
    card.child(inner).child(el())
}

fn widget_header(title: &str, t: &Theme) -> El {
    row().w_full().px(16.0).pt(16.0).pb(10.0).child(
        text(title.to_owned())
            .font(TextStyle {
                size: 16.0,
                line_height: 21.0,
                weight: 650.0,
                ..t.ty.name
            })
            .color(t.text)
            .wrap(),
    )
}

fn close_button(w: &Widget, label: &'static str, t: &Theme) -> El {
    let artifact_id = w.artifact_id.clone();
    let version_id = w.version_id.clone();
    let Some(closed_def) = w.definition.with_closed() else {
        return el();
    };
    row()
        .key(format!("widget/{}/close", w.artifact_id))
        .h(26.0)
        .px(8.0)
        .radius(6.0)
        .center()
        .role("button")
        .label(label)
        .focusable(true)
        .on_press(move |s: &mut State| {
            s.update_widget(&artifact_id, &version_id, closed_def.clone());
        })
        .child(text(label).font(t.ty.tiny).color(t.muted))
}

fn widget_footer(w: &Widget, status: String, closed: bool, t: &Theme) -> El {
    let mut foot = row()
        .w_full()
        .min_h(39.0)
        .px(16.0)
        .pt(8.0)
        .pb(12.0)
        .gap(8.0)
        .center_y()
        .child(
            text(status)
                .font(t.ty.tiny)
                .color(t.muted)
                .grow(1.0)
                .shrink(),
        );
    if !closed && w.can_edit && !matches!(w.definition, WidgetDefinition::Checklist { .. }) {
        let label = if matches!(w.definition, WidgetDefinition::Approval { .. }) {
            "Close request"
        } else {
            "Close responses"
        };
        foot = foot.child(close_button(w, label, t));
    }
    foot
}

fn closes_hint(w: &Widget, closed: bool, t: &Theme) -> El {
    if closed {
        return el();
    }
    let Some(at) = w.definition.closes_at() else {
        return el();
    };
    text(format!("Closes {}", format_event_time(at, None)))
        .font(t.ty.tiny)
        .color(t.muted)
        .px(16.0)
        .pb(4.0)
}

fn face_stack(s: &State, people: &[&Participant], overflow: u32, t: &Theme) -> El {
    if people.is_empty() && overflow == 0 {
        return el();
    }
    let cutout = if t.dark { t.surface } else { t.canvas };
    let mut faces = row().center_y();
    if overflow > 0 {
        faces = faces.child(
            row()
                .size(30.0, 30.0)
                .radius(15.0)
                .center()
                .fill(t.raised)
                .border(1.5, cutout)
                .child(
                    text(format!("+{overflow}"))
                        .font(TextStyle {
                            size: 11.5,
                            line_height: 14.0,
                            weight: 700.0,
                            ..t.ty.body
                        })
                        .color(t.text),
                ),
        );
    }
    for (i, p) in people.iter().enumerate() {
        let ml = if i == 0 && overflow == 0 { 0.0 } else { -7.0 };
        faces = faces.child(
            row()
                .size(31.0, 31.0)
                .radius(15.5)
                .center()
                .fill(cutout)
                .ml(ml)
                .child(avatar(s, &voter(p), 28.0, t)),
        );
    }
    faces
}

#[allow(clippy::too_many_arguments)]
fn option_pill(
    s: &State,
    key: String,
    label_text: String,
    selected: bool,
    strike: bool,
    show_bar: bool,
    share: f32,
    pct: Option<u32>,
    people: &[&Participant],
    overflow: u32,
    can_interact: bool,
    role: &'static str,
    t: &Theme,
) -> El {
    let mut txt = text(label_text.clone())
        .font(if selected && !strike {
            TextStyle {
                weight: 550.0,
                ..t.ty.body
            }
        } else {
            t.ty.body
        })
        .color(if strike {
            t.muted
        } else if selected {
            t.link
        } else {
            t.text
        })
        .truncate();
    if strike {
        txt = txt.strikes([(0, label_text.len(), Some(t.muted))]);
    }
    let label_row = row().center_y().grow(1.0).shrink().min_w(0.0).child(txt);
    let mut content = row()
        .w_full()
        .min_h(48.0)
        .px(14.0)
        .py(8.0)
        .gap(10.0)
        .center_y()
        .child(label_row)
        .child(face_stack(s, people, overflow, t));
    if let Some(p) = pct {
        content = content.child(
            text(format!("{p}%"))
                .font(TextStyle {
                    size: 12.5,
                    line_height: 16.0,
                    weight: 600.0,
                    ..t.ty.body
                })
                .color(t.muted),
        );
    }

    let paint_bar = show_bar && share > 0.0;
    let card_bg = if t.dark { t.surface } else { t.canvas };
    let base_fill = if selected {
        Theme::mix(t.accent, 0.11, card_bg)
    } else {
        t.raised
    };
    let bar_fill = if selected {
        Theme::mix(t.accent, 0.22, card_bg)
    } else {
        Theme::mix(t.text, 0.08, t.raised)
    };
    let mut pill = row()
        .key(key)
        .w_full()
        .min_h(48.0)
        .radius(10.0)
        .continuous_corners()
        .clip_rounded(10.0)
        .fill(base_fill)
        .role(role)
        .label(label_text)
        .checked(selected)
        .focusable(can_interact);
    if paint_bar {
        pill = pill.child(
            el().key("bar")
                .w_frac(share.clamp(0.04, 1.0))
                .h_full()
                .absolute(0.0, 0.0)
                .fill(bar_fill)
                .frame_motion(Spring::new(0.38, 0.04)),
        );
    }
    let _ = (can_interact, strike);
    pill.child(content)
}

// ---------------------------------------------------------------------------
// 1. Poll (single and multiple choice)
// ---------------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn poll_view(
    s: &State,
    w: &Widget,
    title: &str,
    choices: &[feed_model::Choice],
    multiple: bool,
    results: &str,
    closed: bool,
    t: &Theme,
) -> El {
    let can_vote = w.can_participate && !closed;
    let mut options = col().w_full().px(16.0).pb(10.0).gap(6.0);

    let (total, voted_any) = if multiple {
        let own_set: Vec<String> = s
            .widget_multi
            .get(&w.artifact_id)
            .cloned()
            .unwrap_or_else(|| w.own_responses.clone());
        let server_set = &w.own_responses;
        let count = |id: &str| {
            let base = w
                .counts
                .as_ref()
                .and_then(|c| c.get(id))
                .copied()
                .unwrap_or(0);
            let was = u32::from(server_set.iter().any(|x| x == id));
            let is = u32::from(own_set.iter().any(|x| x == id));
            (base + is).saturating_sub(was)
        };
        let total: u32 = choices.iter().map(|c| count(&c.id)).sum();
        let show_results =
            (results != "after_voting" || !own_set.is_empty() || closed) && w.counts.is_some();
        for choice in choices {
            let n = count(&choice.id);
            let mine = own_set.iter().any(|x| x == &choice.id);
            let share = if show_results && total > 0 {
                n as f32 / total as f32
            } else {
                0.0
            };
            let voters: Vec<&Participant> = if show_results {
                w.participants
                    .iter()
                    .filter(|p| p.response.as_str() == Some(choice.id.as_str()))
                    .take(4)
                    .collect()
            } else {
                Vec::new()
            };
            let overflow = if show_results {
                n.saturating_sub(voters.len() as u32)
            } else {
                0
            };
            let pct = (show_results && total > 0).then(|| (share * 100.0).round() as u32);
            let mut pill = option_pill(
                s,
                format!("widget/{}/{}", w.artifact_id, choice.id),
                choice.label.clone(),
                mine,
                false,
                true,
                share,
                pct,
                &voters,
                overflow,
                can_vote,
                "checkbox",
                t,
            );
            if can_vote {
                let artifact = w.artifact_id.clone();
                let cid = choice.id.clone();
                let current = own_set.clone();
                pill = pill.on_press(move |s: &mut State| {
                    s.toggle_multi_choice(&artifact, &cid, current.clone());
                });
            }
            options = options.child(pill);
        }
        (total, !own_set.is_empty())
    } else {
        let own = s
            .votes
            .get(&w.artifact_id)
            .cloned()
            .unwrap_or_else(|| w.own_response.as_str().map(str::to_owned));
        let server_own = w.own_response.as_str();
        let count = |id: &str| {
            let base = w
                .counts
                .as_ref()
                .and_then(|c| c.get(id))
                .copied()
                .unwrap_or(0);
            let was = u32::from(server_own == Some(id));
            let is = u32::from(own.as_deref() == Some(id));
            (base + is).saturating_sub(was)
        };
        let total: u32 = choices.iter().map(|c| count(&c.id)).sum();
        let show_results =
            (results != "after_voting" || own.is_some() || closed) && w.counts.is_some();
        for choice in choices {
            let n = count(&choice.id);
            let mine = own.as_deref() == Some(choice.id.as_str());
            let share = if show_results && total > 0 {
                n as f32 / total as f32
            } else {
                0.0
            };
            let voters: Vec<&Participant> = if show_results {
                w.participants
                    .iter()
                    .filter(|p| p.response.as_str() == Some(choice.id.as_str()))
                    .take(4)
                    .collect()
            } else {
                Vec::new()
            };
            let overflow = if show_results {
                n.saturating_sub(voters.len() as u32)
            } else {
                0
            };
            let pct = (show_results && total > 0).then(|| (share * 100.0).round() as u32);
            let mut pill = option_pill(
                s,
                format!("widget/{}/{}", w.artifact_id, choice.id),
                choice.label.clone(),
                mine,
                false,
                true,
                share,
                pct,
                &voters,
                overflow,
                can_vote,
                "radio",
                t,
            );
            if can_vote {
                let artifact = w.artifact_id.clone();
                let cid = choice.id.clone();
                let own_c = own.clone();
                pill = pill.on_press(move |s: &mut State| {
                    s.toggle_vote(&artifact, &cid, own_c.clone());
                });
            }
            options = options.child(pill);
        }
        (total, own.is_some())
    };

    let status = if multiple {
        let n = w.response_count.max(u32::from(voted_any));
        if closed {
            format!("{n} answered · Closed")
        } else {
            format!("{n} answered · Pick as many as you like")
        }
    } else if results == "after_voting" && !voted_any && !closed {
        "Results shown after voting".to_owned()
    } else {
        let votes = if total == 1 {
            "1 vote".to_owned()
        } else {
            format!("{total} votes")
        };
        if closed {
            format!("{votes} · Closed")
        } else {
            votes
        }
    };

    let mut out = col().w_full();
    if !title.is_empty() {
        out = out.child(widget_header(title, t));
    } else {
        out = out.pt(12.0);
    }
    out.child(options)
        .child(closes_hint(w, closed, t))
        .child(widget_footer(w, status, closed, t))
}

// ---------------------------------------------------------------------------
// 2. Checklist
// ---------------------------------------------------------------------------

fn checklist_view(
    s: &State,
    w: &Widget,
    title: &str,
    mode: &str,
    items: &[feed_model::ChecklistItem],
    t: &Theme,
) -> El {
    let active: Vec<&feed_model::ChecklistItem> = items.iter().filter(|i| !i.archived).collect();
    let is_checked = |item_id: &str| {
        s.widget_checks
            .get(&(w.artifact_id.clone(), item_id.to_owned()))
            .copied()
            .unwrap_or_else(|| w.completed.get(item_id).copied().unwrap_or(false))
    };
    let done_count = active.iter().filter(|i| is_checked(&i.id)).count();

    let mut rows = col().w_full().gap(6.0);
    for item in &active {
        let done = is_checked(&item.id);
        let who: Vec<&Participant> = if done {
            w.completed_by.get(&item.id).into_iter().collect()
        } else {
            Vec::new()
        };
        let mut pill = option_pill(
            s,
            format!("widget/{}/item/{}", w.artifact_id, item.id),
            item.label.clone(),
            done,
            done,
            false,
            0.0,
            None,
            &who,
            0,
            w.can_participate,
            "checkbox",
            t,
        );
        if w.can_participate {
            let wid = w.artifact_id.clone();
            let iid = item.id.clone();
            pill = pill.on_press(move |s: &mut State| {
                s.toggle_checklist_item(&wid, &iid, !done);
            });
        }
        rows = rows.child(pill);
    }

    let mut list = col().w_full().px(16.0).pb(8.0).gap(6.0);
    if active.len() > 5 {
        list = list.child(
            col()
                .key(format!("widget/{}/items-scroll", w.artifact_id))
                .w_full()
                .max_h(288.0)
                .scroll(ScrollSpec::default())
                .child(rows),
        );
    } else {
        list = list.child(rows);
    }
    if w.can_add && w.can_participate {
        let key = format!("add:{}", w.artifact_id);
        let k_edit = key.clone();
        let k_sub = key.clone();
        let k_btn = key.clone();
        let wid_sub = w.artifact_id.clone();
        let wid_btn = w.artifact_id.clone();
        let has_text = !s.widget_input(&key).text.trim().is_empty();
        list = list.child(
            row()
                .w_full()
                .mt(4.0)
                .gap(8.0)
                .center_y()
                .child(
                    row()
                        .grow(1.0)
                        .min_w(0.0)
                        .h(38.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(s.widget_input(&key), t.ty.body)
                                .key(format!("widget/{}/add-input", w.artifact_id))
                                .single_line()
                                .max_len(200)
                                .label("Add an item")
                                .placeholder("Add an item", t.muted)
                                .color(t.text)
                                .grow(1.0)
                                .on_edit(edit_access(move |s: &mut State| {
                                    s.widget_input_mut(&k_edit)
                                }))
                                .on_submit(move |s: &mut State, _| {
                                    s.submit_checklist_add(&wid_sub, &k_sub);
                                }),
                        ),
                )
                .child(
                    row()
                        .key(format!("widget/{}/add-btn", w.artifact_id))
                        .h(38.0)
                        .px(14.0)
                        .radius(10.0)
                        .center()
                        .fill(if has_text { t.text } else { t.raised })
                        .role("button")
                        .label("Add item")
                        .focusable(has_text)
                        .on_press(move |s: &mut State| {
                            if has_text {
                                s.submit_checklist_add(&wid_btn, &k_btn);
                            }
                        })
                        .child(text("Add").font(t.ty.small_strong).color(if has_text {
                            t.canvas
                        } else {
                            t.muted
                        })),
                ),
        );
    }

    let mode_label = if mode == "personal" {
        " · Personal"
    } else {
        ""
    };
    let status = format!("{done_count}/{} done{mode_label}", active.len());
    let mut out = col().w_full();
    if !title.is_empty() {
        out = out.child(widget_header(title, t));
    } else {
        out = out.pt(12.0);
    }
    out.child(list).child(widget_footer(w, status, false, t))
}

// ---------------------------------------------------------------------------
// 3. Event
// ---------------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn event_view(
    s: &State,
    w: &Widget,
    title: &str,
    description: &str,
    starts_at: &str,
    ends_at: Option<&str>,
    location: &str,
    link: Option<&str>,
    canceled: bool,
    guest_list: &str,
    closed: bool,
    t: &Theme,
) -> El {
    let (month, day) = calendar_badge(starts_at).unwrap_or(("Date", 0));
    let badge = col()
        .size(46.0, 48.0)
        .radius(11.0)
        .continuous_corners()
        .clip_rounded(11.0)
        .fill(t.raised)
        .border(1.0, t.line)
        .child(
            row().w_full().h(16.0).center().fill(t.danger).child(
                text(month.to_uppercase())
                    .font(TextStyle {
                        size: 9.5,
                        line_height: 11.0,
                        weight: 700.0,
                        ..t.ty.body
                    })
                    .color(Color::WHITE),
            ),
        )
        .child(
            row().w_full().grow(1.0).center().child(
                text(if day > 0 {
                    day.to_string()
                } else {
                    "—".into()
                })
                .font(TextStyle {
                    size: 19.0,
                    line_height: 22.0,
                    weight: 700.0,
                    ..t.ty.body
                })
                .color(t.text),
            ),
        );
    let header = row()
        .w_full()
        .px(16.0)
        .pt(14.0)
        .pb(10.0)
        .gap(12.0)
        .center_y()
        .child(badge)
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(2.0)
                .child(text(title.to_owned()).font(t.ty.name).color(t.text).wrap())
                .child(
                    text(format_event_time(starts_at, ends_at))
                        .font(t.ty.small)
                        .color(t.muted)
                        .wrap(),
                ),
        );

    let own = s
        .votes
        .get(&w.artifact_id)
        .cloned()
        .unwrap_or_else(|| w.own_response.as_str().map(str::to_owned));
    let server_own = w.own_response.as_str();
    let base_going = w
        .counts
        .as_ref()
        .and_then(|c| c.get("going"))
        .copied()
        .unwrap_or(0);
    let going = (base_going + u32::from(own.as_deref() == Some("going")))
        .saturating_sub(u32::from(server_own == Some("going")));

    let mut body = col().w_full().px(16.0).pb(14.0).gap(8.0);
    if !location.is_empty() {
        body = body.child(
            row()
                .gap(6.0)
                .center_y()
                .child(icon(&glyphs::MAP, 15.0).color(t.muted))
                .child(
                    text(location.to_owned())
                        .font(t.ty.small)
                        .color(t.text)
                        .wrap(),
                ),
        );
    }
    if !description.is_empty() {
        body = body.child(
            text(description.to_owned())
                .font(t.ty.body)
                .color(t.text)
                .wrap(),
        );
    }
    if let Some(href) = link
        && !href.is_empty()
    {
        let url = href.to_owned();
        body = body.child(
            row()
                .gap(5.0)
                .center_y()
                .role("link")
                .label("Event link")
                .focusable(true)
                .on_press_tx(move |_: &mut State, tx| {
                    tx.open_url(&url).ok();
                })
                .child(icon(&glyphs::LINK, 14.0).color(t.link))
                .child(text("Event link").font(t.ty.small_strong).color(t.link)),
        );
    }

    let guests: Vec<&Participant> = if guest_list == "named" {
        w.participants
            .iter()
            .filter(|p| p.response.as_str() == Some("going"))
            .take(5)
            .collect()
    } else {
        Vec::new()
    };
    let overflow = going.saturating_sub(guests.len() as u32);
    body = body.child(
        row()
            .gap(8.0)
            .center_y()
            .child(
                text(format!("{going} going"))
                    .font(t.ty.small)
                    .color(t.muted),
            )
            .child(face_stack(
                s,
                &guests,
                if guest_list == "named" { overflow } else { 0 },
                t,
            )),
    );

    let can_rsvp = w.can_participate && !closed;
    let active_seg_fill = if t.dark {
        Theme::mix(Color::WHITE, 0.14, t.raised)
    } else {
        t.canvas
    };
    let mut rsvp_row = row()
        .w_full()
        .gap(3.0)
        .mt(2.0)
        .padding(3.0)
        .radius(11.0)
        .continuous_corners()
        .fill(t.raised);
    for (id, label) in [("going", "Yes"), ("not_going", "No"), ("maybe", "Maybe")] {
        let selected = own.as_deref() == Some(id);
        let mut btn = row()
            .key(format!("widget/{}/rsvp/{id}", w.artifact_id))
            .grow(1.0)
            .h(34.0)
            .px(10.0)
            .radius(8.0)
            .continuous_corners()
            .center()
            .fill(if selected {
                active_seg_fill
            } else {
                Color::TRANSPARENT
            })
            .role("button")
            .label(label)
            .checked(selected)
            .focusable(can_rsvp)
            .child(text(label).font(t.ty.small_strong).color(if selected {
                t.text
            } else {
                t.muted
            }));
        if selected {
            btn = btn.shadow(
                1.0,
                4.0,
                Color::BLACK.alpha(if t.dark { 0.32 } else { 0.12 }),
            );
        }
        if can_rsvp {
            let wid = w.artifact_id.clone();
            let own_c = own.clone();
            btn = btn.on_press(move |s: &mut State| {
                s.toggle_rsvp(&wid, id, own_c.clone());
            });
        }
        rsvp_row = rsvp_row.child(btn);
    }
    body = body.child(rsvp_row);

    if canceled || closed {
        let status_text = if canceled {
            "Canceled"
        } else {
            "Responses closed"
        };
        body = body.child(text(status_text).font(t.ty.tiny).color(t.muted));
    }

    let mut out = col().w_full().child(header).child(body);
    if !closed && w.can_edit {
        out = out.child(
            row()
                .w_full()
                .px(16.0)
                .pb(12.0)
                .child(el().grow(1.0))
                .child(close_button(w, "Close responses", t)),
        );
    }
    out
}

// ---------------------------------------------------------------------------
// 4. Approval
// ---------------------------------------------------------------------------

fn approval_view(s: &State, w: &Widget, title: &str, details: &str, closed: bool, t: &Theme) -> El {
    let mut body = col().w_full().px(16.0).pb(14.0).gap(10.0);
    if !details.is_empty() {
        body = body.child(
            text(details.to_owned())
                .font(t.ty.body)
                .color(t.text)
                .wrap(),
        );
    }

    if let Some(dec) = &w.decision {
        let approved = dec.value == "approved";
        let tone = if approved { t.success } else { t.danger };
        let verb = if approved { "Approved" } else { "Declined" };
        let who = if w.viewer_principal_id.as_deref() == Some(dec.by.principal_id.as_str()) {
            "you"
        } else {
            dec.by.name.as_str()
        };
        body = body.child(
            row()
                .w_full()
                .px(12.0)
                .py(10.0)
                .gap(8.0)
                .center_y()
                .radius(10.0)
                .fill(Theme::mix(tone, 0.12, t.canvas))
                .child(avatar(s, &voter(&dec.by), 28.0, t))
                .child(
                    text(format!("{verb} by {who}"))
                        .font(t.ty.small_strong)
                        .color(tone)
                        .wrap()
                        .grow(1.0)
                        .shrink(),
                ),
        );
        if !dec.note.is_empty() {
            body = body.child(
                text(format!("“{}”", dec.note))
                    .font(t.ty.small)
                    .color(t.muted)
                    .wrap(),
            );
        }
        if !closed && w.viewer_principal_id.as_deref() == Some(dec.by.principal_id.as_str()) {
            let wid = w.artifact_id.clone();
            body = body.child(
                row()
                    .key(format!("widget/{}/undo", w.artifact_id))
                    .h(32.0)
                    .px(12.0)
                    .radius(8.0)
                    .center()
                    .border(1.0, t.line)
                    .role("button")
                    .label("Take back")
                    .focusable(true)
                    .on_press(move |s: &mut State| s.decide_approval(&wid, None, String::new()))
                    .child(text("Take back").font(t.ty.small_strong).color(t.text)),
            );
        }
    } else {
        let waiting = if w.approvers.is_empty() {
            "Waiting for an Editor of this Space".to_owned()
        } else {
            let names: Vec<&str> = w
                .approvers
                .iter()
                .map(|p| {
                    if w.viewer_principal_id.as_deref() == Some(p.principal_id.as_str()) {
                        "you"
                    } else {
                        p.name.as_str()
                    }
                })
                .collect();
            let sep = if names.len() == 2 { " or " } else { ", " };
            format!("Waiting for {}", names.join(sep))
        };
        body = body.child(
            row()
                .w_full()
                .gap(7.0)
                .center_y()
                .child(el().size(7.0, 7.0).radius(3.5).fill(t.warning))
                .child(text(waiting).font(t.ty.small).color(t.muted).wrap()),
        );
        if w.can_decide && !closed {
            let key = format!("note:{}", w.artifact_id);
            let k_edit = key.clone();
            let k_app = key.clone();
            let k_dec = key.clone();
            let wid_app = w.artifact_id.clone();
            let wid_dec = w.artifact_id.clone();
            body = body
                .child(
                    row()
                        .w_full()
                        .h(38.0)
                        .px(12.0)
                        .center_y()
                        .radius(10.0)
                        .fill(t.raised)
                        .child(
                            text_input(s.widget_input(&key), t.ty.body)
                                .key(format!("widget/{}/note", w.artifact_id))
                                .single_line()
                                .max_len(500)
                                .label("Note with your decision")
                                .placeholder("Add a note (optional)", t.muted)
                                .color(t.text)
                                .grow(1.0)
                                .on_edit(edit_access(move |s: &mut State| {
                                    s.widget_input_mut(&k_edit)
                                })),
                        ),
                )
                .child(
                    row()
                        .gap(8.0)
                        .child(
                            row()
                                .key(format!("widget/{}/approve", w.artifact_id))
                                .h(38.0)
                                .px(16.0)
                                .radius(10.0)
                                .center()
                                .fill(t.text)
                                .role("button")
                                .label("Approve")
                                .focusable(true)
                                .on_press(move |s: &mut State| {
                                    let note = s.take_widget_input(&k_app);
                                    s.decide_approval(&wid_app, Some("approved"), note);
                                })
                                .child(text("Approve").font(t.ty.small_strong).color(t.canvas)),
                        )
                        .child(
                            row()
                                .key(format!("widget/{}/decline", w.artifact_id))
                                .h(38.0)
                                .px(16.0)
                                .radius(10.0)
                                .center()
                                .border(1.0, t.line)
                                .role("button")
                                .label("Decline")
                                .focusable(true)
                                .on_press(move |s: &mut State| {
                                    let note = s.take_widget_input(&k_dec);
                                    s.decide_approval(&wid_dec, Some("declined"), note);
                                })
                                .child(text("Decline").font(t.ty.small_strong).color(t.text)),
                        ),
                );
        }
    }

    if closed {
        body = body.child(text("Closed").font(t.ty.tiny).color(t.muted));
    }

    let mut out = col().w_full();
    let heading = if title.is_empty() { "Approval" } else { title };
    out = out
        .child(widget_header(heading, t))
        .child(body)
        .child(closes_hint(w, closed, t));
    if !closed && w.can_edit {
        out = out.child(
            row()
                .w_full()
                .px(16.0)
                .pb(12.0)
                .child(el().grow(1.0))
                .child(close_button(w, "Close request", t)),
        );
    }
    out
}

// ---------------------------------------------------------------------------
// 5. Schedule ("Find a time")
// ---------------------------------------------------------------------------

fn schedule_view(
    s: &State,
    w: &Widget,
    title: &str,
    slots: &[feed_model::ScheduleSlot],
    chosen: Option<&str>,
    closed: bool,
    t: &Theme,
) -> El {
    let can_pick = w.can_participate && !closed;
    let own_set: Vec<String> = s
        .widget_multi
        .get(&w.artifact_id)
        .cloned()
        .unwrap_or_else(|| w.own_responses.clone());
    let server_set = &w.own_responses;
    let count = |id: &str| {
        let base = w
            .counts
            .as_ref()
            .and_then(|c| c.get(id))
            .copied()
            .unwrap_or(0);
        let was = u32::from(server_set.iter().any(|x| x == id));
        let is = u32::from(own_set.iter().any(|x| x == id));
        (base + is).saturating_sub(was)
    };
    let denom = w.response_count.max(1);

    let mut body = col().w_full().px(16.0).pb(10.0).gap(6.0);
    if let Some(chosen_id) = chosen
        && let Some(slot) = slots.iter().find(|s| s.id == chosen_id)
    {
        body = body.child(
            row()
                .w_full()
                .px(12.0)
                .py(10.0)
                .radius(10.0)
                .fill(Theme::mix(t.success, 0.12, t.canvas))
                .child(
                    text(format!(
                        "Picked · {}",
                        format_event_time(&slot.starts_at, slot.ends_at.as_deref())
                    ))
                    .font(t.ty.small_strong)
                    .color(t.success)
                    .wrap(),
                ),
        );
    }

    for slot in slots {
        let n = count(&slot.id);
        let mine = own_set.iter().any(|x| x == &slot.id);
        let share = (n as f32 / denom as f32).min(1.0);
        let voters: Vec<&Participant> = w
            .participants
            .iter()
            .filter(|p| p.response.as_str() == Some(slot.id.as_str()))
            .take(4)
            .collect();
        let overflow = n.saturating_sub(voters.len() as u32);
        let label = format_event_time(&slot.starts_at, slot.ends_at.as_deref());
        let mut pill = option_pill(
            s,
            format!("widget/{}/slot/{}", w.artifact_id, slot.id),
            label,
            mine,
            false,
            true,
            share,
            None,
            &voters,
            overflow,
            can_pick,
            "checkbox",
            t,
        );
        if can_pick {
            let wid = w.artifact_id.clone();
            let sid = slot.id.clone();
            let current = own_set.clone();
            pill = pill.on_press(move |s: &mut State| {
                s.toggle_multi_choice(&wid, &sid, current.clone());
            });
        }
        let mut slot_row = row().w_full().gap(6.0).center_y().child(pill.grow(1.0));
        if w.can_edit && !closed && w.response_count > 0 {
            let wid = w.artifact_id.clone();
            let vid = w.version_id.clone();
            let mut next_def = w.definition.clone();
            if let WidgetDefinition::Schedule { chosen: c, .. } = &mut next_def {
                *c = Some(slot.id.clone());
            }
            slot_row = slot_row.child(
                row()
                    .key(format!("widget/{}/pick/{}", w.artifact_id, slot.id))
                    .h(34.0)
                    .px(10.0)
                    .radius(8.0)
                    .center()
                    .border(1.0, t.line)
                    .role("button")
                    .label("Pick this time")
                    .focusable(true)
                    .on_press(move |s: &mut State| s.update_widget(&wid, &vid, next_def.clone()))
                    .child(text("Pick").font(t.ty.tiny).color(t.link)),
            );
        }
        body = body.child(slot_row);
    }

    let status = if chosen.is_some() {
        format!("{} answered · Time picked", w.response_count)
    } else if closed {
        format!("{} answered · Closed", w.response_count)
    } else {
        format!("{} answered · Pick every time that works", w.response_count)
    };
    let heading = if title.is_empty() {
        "Find a time"
    } else {
        title
    };
    col()
        .w_full()
        .child(widget_header(heading, t))
        .child(body)
        .child(closes_hint(w, closed, t))
        .child(widget_footer(w, status, closed, t))
}

// ---------------------------------------------------------------------------
// 6. Form ("Questions")
// ---------------------------------------------------------------------------

fn form_view(
    s: &State,
    w: &Widget,
    title: &str,
    fields: &[feed_model::FormField],
    answers_vis: &str,
    closed: bool,
    t: &Theme,
) -> El {
    let mut body = col().w_full().px(16.0).pb(10.0).gap(10.0);
    let has_own = !w.own_answers.is_empty();
    let can_submit = w.can_participate && !closed;

    if can_submit {
        for field in fields {
            let key = format!("form:{}:{}", w.artifact_id, field.id);
            let k_edit = key.clone();
            let label = if field.required {
                format!("{} *", field.label)
            } else {
                field.label.clone()
            };
            let is_long = field.kind == "long";
            let mut input = text_input(s.widget_input(&key), t.ty.body)
                .key(format!("widget/{}/field/{}", w.artifact_id, field.id))
                .max_len(if is_long { 2000 } else { 200 })
                .label(field.label.clone())
                .placeholder("Your answer", t.muted)
                .color(t.text)
                .w_full()
                .on_edit(edit_access(move |s: &mut State| {
                    s.widget_input_mut(&k_edit)
                }));
            if !is_long {
                input = input.single_line();
            }
            body = body.child(
                col()
                    .w_full()
                    .gap(4.0)
                    .child(text(label).font(t.ty.small_strong).color(t.text).wrap())
                    .child(
                        col()
                            .w_full()
                            .min_h(if is_long { 72.0 } else { 38.0 })
                            .px(12.0)
                            .py(8.0)
                            .radius(10.0)
                            .fill(t.raised)
                            .child(input),
                    ),
            );
        }
        let missing_required = fields.iter().any(|f| {
            f.required
                && s.widget_input(&format!("form:{}:{}", w.artifact_id, f.id))
                    .text
                    .trim()
                    .is_empty()
        });
        let wid = w.artifact_id.clone();
        let field_ids: Vec<String> = fields.iter().map(|f| f.id.clone()).collect();
        let btn_label = if has_own {
            "Update answers"
        } else {
            "Send answers"
        };
        let mut actions = row().gap(8.0).child(
            row()
                .key(format!("widget/{}/submit", w.artifact_id))
                .h(38.0)
                .px(16.0)
                .radius(10.0)
                .center()
                .fill(if missing_required { t.raised } else { t.text })
                .role("button")
                .label(btn_label)
                .focusable(!missing_required)
                .on_press(move |s: &mut State| {
                    if !missing_required {
                        let mut map = BTreeMap::new();
                        for fid in &field_ids {
                            let val = s
                                .widget_input(&format!("form:{wid}:{fid}"))
                                .text
                                .trim()
                                .to_owned();
                            if !val.is_empty() {
                                map.insert(fid.clone(), val);
                            }
                        }
                        s.submit_form(&wid, map);
                    }
                })
                .child(
                    text(btn_label)
                        .font(t.ty.small_strong)
                        .color(if missing_required { t.muted } else { t.canvas }),
                ),
        );
        if has_own {
            let wid_clear = w.artifact_id.clone();
            actions = actions.child(
                row()
                    .key(format!("widget/{}/clear", w.artifact_id))
                    .h(38.0)
                    .px(14.0)
                    .radius(10.0)
                    .center()
                    .border(1.0, t.line)
                    .role("button")
                    .label("Take back")
                    .focusable(true)
                    .on_press(move |s: &mut State| s.submit_form(&wid_clear, BTreeMap::new()))
                    .child(text("Take back").font(t.ty.small_strong).color(t.text)),
            );
        }
        body = body.child(actions);
    } else if has_own {
        for field in fields {
            let val = w
                .own_answers
                .get(&field.id)
                .filter(|v| !v.is_empty())
                .map_or("—", String::as_str);
            body = body.child(
                col()
                    .gap(2.0)
                    .child(
                        text(field.label.clone())
                            .font(t.ty.small_strong)
                            .color(t.muted),
                    )
                    .child(text(val.to_owned()).font(t.ty.body).color(t.text).wrap()),
            );
        }
    }

    if let Some(responses) = &w.responses
        && !responses.is_empty()
    {
        let open = s.widget_expanded.contains(&w.artifact_id);
        let wid = w.artifact_id.clone();
        body = body.child(
            row()
                .key(format!("widget/{}/answers", w.artifact_id))
                .gap(4.0)
                .center_y()
                .py(2.0)
                .role("button")
                .label("Answers")
                .focusable(true)
                .on_press(move |s: &mut State| {
                    if !s.widget_expanded.remove(&wid) {
                        s.widget_expanded.insert(wid.clone());
                    }
                })
                .child(
                    text(if open {
                        format!("Hide answers ({})", responses.len())
                    } else {
                        format!("Show answers ({})", responses.len())
                    })
                    .font(t.ty.small_strong)
                    .color(t.link),
                ),
        );
        if open {
            for resp in responses {
                let mut lines = col().grow(1.0).shrink().min_w(0.0).gap(2.0).child(
                    text(
                        if w.viewer_principal_id.as_deref() == Some(resp.principal_id.as_str()) {
                            "You".to_owned()
                        } else {
                            resp.name.clone()
                        },
                    )
                    .font(t.ty.small_strong)
                    .color(t.text),
                );
                for field in fields {
                    if let Some(ans) = resp.answers.get(&field.id)
                        && !ans.is_empty()
                    {
                        lines = lines.child(
                            text(format!("{}: {ans}", field.label))
                                .font(t.ty.small)
                                .color(t.muted)
                                .wrap(),
                        );
                    }
                }
                let p = Participant {
                    principal_id: resp.principal_id.clone(),
                    name: resp.name.clone(),
                    avatar_url: resp.avatar_url.clone(),
                    response: serde_json::Value::Null,
                };
                body = body.child(
                    row()
                        .w_full()
                        .p_y_x(6.0, 10.0)
                        .gap(8.0)
                        .radius(10.0)
                        .fill(t.raised)
                        .child(avatar(s, &voter(&p), 28.0, t))
                        .child(lines),
                );
            }
        }
    } else if w.responses.is_none() && answers_vis == "author" {
        body = body.child(
            text("Only whoever asked reads the answers.")
                .font(t.ty.tiny)
                .color(t.muted),
        );
    }

    let status = if closed {
        format!("{} answered · Closed", w.response_count)
    } else {
        format!("{} answered", w.response_count)
    };
    let heading = if title.is_empty() { "Questions" } else { title };
    col()
        .w_full()
        .child(widget_header(heading, t))
        .child(body)
        .child(closes_hint(w, closed, t))
        .child(widget_footer(w, status, closed, t))
}

trait PadExt {
    fn p_y_x(self, y: f32, x: f32) -> Self;
}

impl PadExt for El {
    fn p_y_x(self, y: f32, x: f32) -> Self {
        self.py(y).px(x)
    }
}

/// A voter or participant, drawn with the same avatar as everyone else.
fn voter(p: &Participant) -> Actor {
    Actor {
        id: p.principal_id.clone(),
        kind: if p.principal_id.starts_with("agt_") || p.principal_id.starts_with("ext_") {
            ActorKind::Agent
        } else {
            ActorKind::Person
        },
        name: p.name.clone(),
        handle: String::new(),
        bio: String::new(),
        avatar_url: p.avatar_url.clone(),
        emoji: None,
        home: false,
        archived: false,
        parent_id: None,
        can_post: false,
        can_manage: false,
        owner_id: None,
        verified: false,
        links: Vec::new(),
        resources: Vec::new(),
        agent_runtime: None,
        agent_location: None,
        connected_now: false,
    }
}
