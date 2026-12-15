//! Deterministic interactions in the fictional Cloud. No model calls or network writes.
use super::{
    agent_display_name, bump_like_by_id, check_item, find_actor, insert_reply_by_id,
    truncate_snippet,
};
use feed_ui::{
    Link, Route, State,
    model::{ChecklistItem, Choice, FeedState, Post, WidgetDefinition},
};
use std::time::Duration;

fn labels(text: &str) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();
    for value in text
        .split([',', '\n', ';', '|'])
        .flat_map(|line| line.split(" or "))
        .flat_map(|line| line.split(" and "))
    {
        let label = value
            .trim()
            .trim_start_matches(['-', '*', '•'])
            .trim()
            .trim_end_matches(['.', '?', '!'])
            .trim();
        if !label.is_empty() && !values.iter().any(|v| v.eq_ignore_ascii_case(label)) {
            values.push(label.chars().take(100).collect());
        }
        if values.len() == 24 {
            break;
        }
    }
    values
}

fn checklist(title: &str, labels: Vec<String>) -> WidgetDefinition {
    WidgetDefinition::Checklist {
        title: title.into(),
        mode: "shared".into(),
        adding: "anyone".into(),
        items: labels
            .into_iter()
            .enumerate()
            .map(|(i, label)| ChecklistItem {
                id: format!("item-{i}"),
                label,
                archived: false,
                added_by: None,
            })
            .collect(),
    }
}

fn poll(title: &str, labels: Vec<String>) -> WidgetDefinition {
    WidgetDefinition::Poll {
        title: title.into(),
        multiple: false,
        closed: false,
        closes_at: None,
        results: "always".into(),
        voters: Some("everyone".into()),
        choices: labels
            .into_iter()
            .take(8)
            .enumerate()
            .map(|(i, label)| Choice {
                id: format!("option-{i}"),
                label,
            })
            .collect(),
    }
}

fn mentioned(text: &str) -> Option<&'static str> {
    text.split(|c: char| !c.is_alphanumeric() && !matches!(c, '@' | '_'))
        .find_map(|word| match word {
            "@muse" => Some("agt_muse"),
            "@gemini" => Some("agt_gemini"),
            "@codex" => Some("agt_codex"),
            "@claude" => Some("agt_claude"),
            _ => None,
        })
}

fn summary(feed: &FeedState, request: &Post) -> String {
    let thread = request.parent_id.is_some();
    let lines: Vec<_> = feed
        .posts
        .iter()
        .filter(|p| {
            p.id != request.id
                && !p.text.is_empty()
                && if thread {
                    p.root_id == request.root_id
                } else {
                    p.destination.id == request.destination.id && p.parent_id.is_none()
                }
        })
        .take(3)
        .map(|p| format!("• {} — {}", p.author.name, truncate_snippet(&p.text, 100)))
        .collect();
    if lines.is_empty() {
        return "There’s nothing else here yet. Try asking for a checklist or a poll.".into();
    }
    let scope = if thread {
        "this thread"
    } else {
        &request.destination.name
    };
    format!("**Latest in {scope}**\n{}", lines.join("\n"))
}

fn add_items(s: &mut State, root: &str, text: &str) -> Option<String> {
    let feed = s.feed.as_mut()?;
    let widget = feed.posts.iter_mut().filter(|p| p.root_id == root)
        .flat_map(|p| &mut p.artifacts).filter_map(|a| a.native_widget.as_mut())
        .find(|w| w.can_add && matches!(&w.definition, WidgetDefinition::Checklist { mode,.. } if mode=="shared"))?;
    let WidgetDefinition::Checklist { items, .. } = &mut widget.definition else {
        return None;
    };
    let mut added = Vec::new();
    for label in labels(text) {
        if items
            .iter()
            .any(|i| !i.archived && i.label.eq_ignore_ascii_case(&label))
        {
            continue;
        }
        items.push(ChecklistItem {
            id: format!("extra-{}", items.len()),
            label: label.clone(),
            archived: false,
            added_by: Some(feed.me.id.clone()),
        });
        added.push(label);
    }
    Some(if added.is_empty() {
        "Those items are already on the list.".into()
    } else {
        format!("Added {} to the shared checklist.", added.join(", "))
    })
}

fn answer(s: &mut State, request: &Post, low: &str) -> (String, Option<WidgetDefinition>) {
    let text = request.text.trim();
    if request.parent_id.is_some()
        && let Some(pos) = low.find("add ")
    {
        let raw = &text[pos + 4..];
        let raw = raw.split_once(" to the ").map_or(raw, |(items, _)| items);
        let raw = raw
            .trim_end_matches(['.', '?', '!'])
            .trim_end_matches(" please");
        if let Some(message) = add_items(s, &request.root_id, raw) {
            return (message, None);
        }
    }
    let (intro, rest) = text.split_once([':', '\n']).unwrap_or((text, ""));
    let mut entries = labels(rest);
    let groceries = low.contains("grocer") || low.contains("shopping list");
    if low.contains("checklist")
        || low.contains("checkable")
        || groceries
        || low.contains("to-do list")
    {
        if entries.is_empty()
            && let Some((_, tail)) = text.split_once(" with ")
        {
            entries = labels(tail);
        }
        if entries.is_empty()
            && let Some(root) = s.feed.as_ref().and_then(|f| f.post(&request.root_id))
            && root.id != request.id
        {
            entries = labels(&root.text);
        }
        if entries.is_empty() && groceries {
            entries = labels("Coconut milk, Limes, Firm tofu, Egg noodles, Parsley, Avocado");
        }
        if entries.is_empty() {
            return ("What should go on the list? Try “@Muse checklist: review copy, test on mobile, publish”.".into(),None);
        }
        let title = if groceries {
            "Grocery list"
        } else {
            "Team checklist"
        };
        return (
            "Check things off together. Reply “add coffee” to update this list.".into(),
            Some(checklist(title, entries)),
        );
    }
    if low.contains("poll") || low.contains("vote on") {
        if entries.len() < 2 {
            return (
                "Give me two or more options, like “@Gemini poll: Tuesday, Wednesday, Friday”."
                    .into(),
                None,
            );
        }
        let title = intro
            .split_once(" for ")
            .map(|(_, v)| v.trim())
            .filter(|v| !v.is_empty())
            .unwrap_or("Which option works best?");
        return (
            "Everyone gets one vote. You can change yours anytime.".into(),
            Some(poll(title, entries)),
        );
    }
    if low.contains("summar")
        || low.contains("recap")
        || low.contains("brief")
        || low.contains("catch me up")
    {
        return (summary(s.feed.as_ref().unwrap(), request), None);
    }
    (
        format!(
            "I can make a checklist, run a poll or recap {} in this demo. Try “summarize this thread”.",
            request.destination.name
        ),
        None,
    )
}

pub(super) fn respond(s: &mut State, id: &str) -> bool {
    if s.link != Link::Sample {
        return false;
    }
    let Some(feed) = &s.feed else { return false };
    let Some(request) = feed.post(id).cloned() else {
        return false;
    };
    if request.author.id != feed.me.id {
        return false;
    }
    if request.artifacts.iter().any(|a| a.native_widget.is_some()) {
        schedule_participant(s, id);
        return true;
    }
    let low = request.text.trim().to_ascii_lowercase();
    let agent = mentioned(&low).or_else(|| {
        request.parent_id.as_ref()?;
        feed.posts
            .iter()
            .filter(|p| p.root_id == request.root_id && p.author.is_agent())
            .find_map(|p| mentioned(&format!("@{}", p.author.handle)))
    });
    let Some(agent) = agent else {
        return bump_like_by_id(s, "usr_maya", id, true);
    };
    let (body, widget) = answer(s, &request, &low);
    let interactive = widget.is_some();
    let title = format!("{} replied to you", agent_display_name(agent));
    if !insert_reply_by_id(s, agent, id, &body, Some(&title), widget) {
        return false;
    }
    if interactive {
        let post_id = s.feed.as_ref().unwrap().posts[0].id.clone();
        schedule_participant(s, &post_id);
    }
    if request.parent_id.is_none()
        && s.modal.is_none()
        && s.route == Route::Feed
        && s.reply.as_ref().is_none_or(|r| !r.open)
        && s.feed_scroll_y() < 40.
    {
        s.open_thread(id);
    }
    true
}

fn schedule_participant(s: &State, id: &str) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let id = id.to_owned();
    let _ = rune::task::spawn_after("demo-teammate", Duration::from_secs(4), move || {
        handle.update_if(move |s, tx| {
            if !participate(s, &id) {
                return false;
            }
            tx.animated();
            true
        });
    });
}

fn participate(s: &mut State, id: &str) -> bool {
    if s.link != Link::Sample {
        return false;
    }
    let Some(actor) = find_actor(s, "usr_devon") else {
        return false;
    };
    let Some(post) = s.feed.as_ref().and_then(|f| f.post(id)) else {
        return false;
    };
    let Some(w) = post.artifacts.iter().find_map(|a| a.native_widget.as_ref()) else {
        return false;
    };
    match &w.definition {
        WidgetDefinition::Checklist { mode, items, .. } if mode == "shared" => {
            let Some(item) = items.iter().find(|i| {
                !i.archived
                    && !w.completed.contains_key(&i.id)
                    && !s
                        .widget_checks
                        .contains_key(&(w.artifact_id.clone(), i.id.clone()))
            }) else {
                return false;
            };
            let label = item.label.clone();
            let item_id = item.id.clone();
            if !check_item(s, &actor, id, &item_id) {
                return false;
            }
            s.show_notice(format!("{} checked off {label}", actor.name));
            true
        }
        WidgetDefinition::Poll {
            choices,
            closed: false,
            ..
        } => {
            let Some(choice) = choices.last() else {
                return false;
            };
            let choice = choice.id.clone();
            let voted = super::vote(s, &actor, id, &choice);
            if voted {
                s.show_notice(format!("{} voted in the poll", actor.name));
            }
            voted
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn send(s: &mut State, action: &str) -> String {
        assert!(crate::tour::run(s, action));
        s.submit_composer();
        let id = s.feed.as_ref().unwrap().posts[0].id.clone();
        assert!(respond(s, &id));
        assert!(matches!(&s.route, Route::Thread(root) if root == &id));
        id
    }

    #[test]
    fn shared_list_tracks_both_people_and_followups_in_place() {
        let mut s = State::sample_with(crate::layout());
        let root = send(&mut s, "groceries");
        let reply = &s.feed.as_ref().unwrap().posts[0];
        assert_eq!(reply.author.id, "agt_muse");
        let id = reply.id.clone();
        let wid = reply.widgets().next().unwrap().artifact_id.clone();
        s.toggle_checklist_item(&wid, "item-0", true);
        assert!(participate(&mut s, &id));
        s.open_inline_reply(&root);
        s.reply.as_mut().unwrap().text =
            rune::TextEdit::new("also add coffee and coffee to the list");
        s.submit_inline_reply();
        let followup = s.feed.as_ref().unwrap().posts[0].id.clone();
        assert!(respond(&mut s, &followup));
        let feed = s.feed.as_ref().unwrap();
        assert_eq!(feed.post(&root).unwrap().replies, 3);
        let mut widgets = feed
            .posts
            .iter()
            .filter(|p| p.root_id == root)
            .flat_map(|p| p.widgets());
        let w = widgets.next().unwrap();
        assert!(widgets.next().is_none());
        assert_eq!(w.artifact_id, wid);
        assert!(s.widget_checks.contains_key(&(wid, "item-0".into())));
        assert!(w.completed.contains_key("item-1"));
        let WidgetDefinition::Checklist { items, .. } = &w.definition else {
            panic!()
        };
        assert_eq!(items.iter().filter(|i| i.label == "coffee").count(), 1);
        assert!(feed.posts[0].text.contains("Added coffee"));
    }

    #[test]
    fn agent_reply_renders_a_tappable_checklist_in_the_thread() {
        for size in [(390., 760.), (1280., 860.)] {
            let mut s = State::sample_with(crate::layout());
            send(&mut s, "groceries");
            let reply = &s.feed.as_ref().unwrap().posts[0];
            let widget_id = reply.widgets().next().unwrap().artifact_id.clone();
            let mut rt = rune::Runtime::new(s, feed_ui::view, size, rune::Env::new(false, 2.));
            rt.frame(1. / 60.);
            rt.click(&format!("widget/{widget_id}/item/item-0"));
            rt.frame(1. / 60.);
            assert_eq!(
                rt.state.widget_checks.get(&(widget_id, "item-0".into())),
                Some(&true),
                "{size:?}"
            );
        }
    }

    #[test]
    fn poll_respects_choices_and_late_demo_events_stay_in_the_sample() {
        let mut s = State::sample_with(crate::layout());
        let root = send(&mut s, "ask-poll");
        let id = s.feed.as_ref().unwrap().posts[0].id.clone();
        s.link = Link::Live;
        assert!(!respond(&mut s, &root));
        assert!(!participate(&mut s, &id));
        s.link = Link::Sample;
        assert!(participate(&mut s, &id));
        assert!(!participate(&mut s, &id));
        let w = s
            .feed
            .as_ref()
            .unwrap()
            .post(&id)
            .unwrap()
            .widgets()
            .next()
            .unwrap();
        assert_eq!(w.counts.as_ref().unwrap()["option-2"], 1);
        s.delete_post(&root);
        assert!(!respond(&mut s, &root));
        assert!(!participate(&mut s, &id));
    }

    #[test]
    fn recap_uses_other_posts_in_the_selected_space() {
        let mut s = State::sample_with(crate::layout());
        send(&mut s, "recap");
        let feed = s.feed.as_ref().unwrap();
        let reply = &feed.posts[0];
        assert!(reply.text.starts_with("**Latest in Research**"));
        assert!(!reply.text.contains("@Claude summarize"));
        assert!(
            feed.posts
                .iter()
                .skip(2)
                .any(|p| p.destination.id == reply.destination.id
                    && !p.text.is_empty()
                    && reply.text.contains(&truncate_snippet(&p.text, 100)))
        );
    }
}
