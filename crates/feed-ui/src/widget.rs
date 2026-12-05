//! Widgets under a Post's text. Polls draw here; the other kinds show their title until they do.

use feed_model::{Widget, WidgetDefinition};
use rune::{Color, El, col, el, icon, row, text};

use crate::{State, Theme, glyphs};

pub fn widget(s: &State, w: &Widget, t: &Theme) -> El {
    let frame = col()
        .key(format!("widget/{}", w.artifact_id))
        .w_full()
        .mt(4.0)
        .padding(14.0)
        .gap(10.0)
        .radius(14.0)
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
            // The counts with this reader's unconfirmed vote moved over.
            let count = |id: &str| {
                let base = w.counts.get(id).copied().unwrap_or(0);
                let was = u32::from(server_own == Some(id));
                let is = u32::from(own.as_deref() == Some(id));
                (base + is).saturating_sub(was)
            };
            let total: u32 = choices.iter().map(|c| count(&c.id)).sum();
            let show_results = results != "after_voting" || own.is_some() || *closed;
            let mut poll = frame.child(text(title.clone()).font(t.ty.body_strong).color(t.text));
            for choice in choices {
                let n = count(&choice.id);
                let mine = own.as_deref() == Some(choice.id.as_str());
                let share = if total > 0 {
                    n as f32 / total as f32
                } else {
                    0.0
                };
                let (artifact, choice_id) = (w.artifact_id.clone(), choice.id.clone());
                let mut label = row().gap(6.0).center_y().child(
                    text(choice.label.clone())
                        .font(if mine { t.ty.body_strong } else { t.ty.body })
                        .color(t.text),
                );
                if mine {
                    label = label.child(icon(&glyphs::CHECK, 16.0).color(t.text));
                }
                let mut bar = row()
                    .key(format!("widget/{}/{}", w.artifact_id, choice.id))
                    .w_full()
                    .h(40.0)
                    .radius(10.0)
                    .fill(if show_results {
                        Color::TRANSPARENT
                    } else {
                        t.raised
                    })
                    .border(1.0, if mine { t.text.alpha(0.5) } else { t.line })
                    .clip_rounded(10.0)
                    .role("radio")
                    .label(choice.label.clone())
                    .checked(mine)
                    .focusable(w.can_participate && !closed);
                if show_results {
                    bar = bar.child(
                        el().absolute(0.0, 0.0)
                            .h_full()
                            .w_frac(share)
                            .fill(if mine { t.link.alpha(0.22) } else { t.raised }),
                    );
                }
                bar = bar.child(
                    row()
                        .w_full()
                        .h_full()
                        .px(12.0)
                        .center_y()
                        .justify_between()
                        .child(label)
                        .child(if show_results {
                            text(format!("{}%", (share * 100.0).round()))
                                .font(t.ty.small)
                                .color(t.muted)
                        } else {
                            el()
                        }),
                );
                if w.can_participate && !closed {
                    bar = bar.on_press(move |s: &mut State| {
                        let again = s
                            .votes
                            .get(&artifact)
                            .cloned()
                            .flatten()
                            .or_else(|| own_vote(s, &artifact))
                            == Some(choice_id.clone());
                        s.votes.insert(
                            artifact.clone(),
                            if again { None } else { Some(choice_id.clone()) },
                        );
                    });
                }
                poll = poll.child(bar);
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
            poll.child(text(status).font(t.ty.small).color(t.muted))
        }
        WidgetDefinition::Other => frame.child(
            text("Open this Post on the web to answer it.")
                .font(t.ty.small)
                .color(t.muted),
        ),
    }
}

/// The vote the server has for this reader, when nothing was tapped here yet.
fn own_vote(s: &State, artifact: &str) -> Option<String> {
    let feed = s.feed.as_ref()?;
    feed.posts
        .iter()
        .flat_map(|p| p.widgets())
        .find(|w| w.artifact_id == artifact)?
        .own_response
        .as_str()
        .map(str::to_owned)
}
