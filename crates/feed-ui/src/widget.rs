//! Widgets under a Post's text, as the web's native-widget.tsx draws them. Polls draw here;
//! the other kinds say to open the Post on the web until they do.

use feed_model::{Actor, ActorKind, Participant, Widget, WidgetDefinition};
use rune::{El, col, el, icon, row, text};

use crate::avatar::avatar;
use crate::{State, Theme, glyphs};

pub fn widget(s: &State, w: &Widget, t: &Theme) -> El {
    let card = col()
        .key(format!("widget/{}", w.artifact_id))
        .w_full()
        .mt(6.0)
        .mb(4.0)
        .radius(16.0)
        .fill(t.canvas)
        .border(1.0, t.line);
    match &w.definition {
        WidgetDefinition::Poll {
            title,
            choices,
            closed,
            results,
            ..
        } => {
            let own = s
                .votes
                .get(&w.artifact_id)
                .cloned()
                .unwrap_or_else(|| w.own_response.as_str().map(str::to_owned));
            let server_own = w.own_response.as_str();
            // The counts with this reader's unsent or unconfirmed vote moved over.
            let count = |id: &str| {
                let base = w.counts.get(id).copied().unwrap_or(0);
                let was = u32::from(server_own == Some(id));
                let is = u32::from(own.as_deref() == Some(id));
                (base + is).saturating_sub(was)
            };
            let total: u32 = choices.iter().map(|c| count(&c.id)).sum();
            let show_results = results != "after_voting" || own.is_some() || *closed;
            let can_vote = w.can_participate && !closed;
            let mut options = col().w_full().px(16.0).pb(16.0).gap(6.0);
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
                let mut faces = row();
                for (i, p) in voters.iter().enumerate() {
                    faces = faces.child(
                        row()
                            .size(24.0, 24.0)
                            .radius(12.0)
                            .center()
                            .fill(t.canvas)
                            .ml(if i == 0 { 0.0 } else { -6.0 })
                            .child(avatar(s, &voter(p), 20.0, t)),
                    );
                }
                let mut label = row().gap(6.0).center_y().grow(1.0).shrink().child(
                    text(choice.label.clone())
                        .font(t.ty.body)
                        .color(if mine { t.link } else { t.text })
                        .truncate(),
                );
                if mine {
                    label = label.child(icon(&glyphs::CHECK, 16.0).color(t.link));
                }
                // As wide as its share of the votes, never narrower than its label.
                let least = choice.label.chars().count() as f32 * 8.5
                    + 56.0
                    + if voters.is_empty() {
                        0.0
                    } else {
                        14.0 + voters.len() as f32 * 18.0
                    }
                    + if mine { 22.0 } else { 0.0 };
                let (artifact, choice_id) = (w.artifact_id.clone(), choice.id.clone());
                let mut pill = row()
                    .key(format!("widget/{}/{}", w.artifact_id, choice.id))
                    .w_frac(share)
                    .min_w(least)
                    .min_h(44.0)
                    .px(12.0)
                    .py(10.0)
                    .gap(8.0)
                    .center_y()
                    .radius(10.0)
                    .fill(if mine {
                        Theme::mix(t.accent, 0.10, t.canvas)
                    } else {
                        t.raised
                    })
                    .role("radio")
                    .label(choice.label.clone())
                    .checked(mine)
                    .focusable(can_vote)
                    .child(label)
                    .child(faces);
                if can_vote {
                    let own = own.clone();
                    pill = pill.on_press(move |s: &mut State| {
                        s.toggle_vote(&artifact, &choice_id, own.clone())
                    });
                }
                options = options.child(pill);
            }
            let votes = if total == 1 {
                "1 vote".to_owned()
            } else {
                format!("{total} votes")
            };
            let status = if *closed {
                format!("{votes} · Closed")
            } else {
                votes
            };
            card.child(
                row()
                    .w_full()
                    .px(14.0)
                    .py(12.0)
                    .child(text(title.clone()).font(t.ty.name).color(t.text).wrap()),
            )
            .child(options)
            .child(
                row()
                    .w_full()
                    .min_h(39.0)
                    .px(16.0)
                    .pt(10.0)
                    .pb(12.0)
                    .center_y()
                    .child(text(status).font(t.ty.tiny).color(t.muted)),
            )
        }
        WidgetDefinition::Other => card.padding(14.0).child(
            text("Open this Post on the web to answer it.")
                .font(t.ty.small)
                .color(t.muted),
        ),
    }
    .child(el())
}

/// A voter, drawn with the same avatar as everyone else.
fn voter(p: &Participant) -> Actor {
    Actor {
        id: p.principal_id.clone(),
        kind: if p.principal_id.starts_with("agt_") {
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
        verified: false,
    }
}
