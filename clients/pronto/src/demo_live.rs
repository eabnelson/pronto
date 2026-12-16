//! Brings the interactive Studio Four sample workspace to life with a calm, organic cadence
//! of incoming posts, live replies, likes, widget updates, and a small number of unread Activity
//! notifications — plus live agent replies when a visitor writes a post.
//!
//! Only runs in interactive `Link::Sample` sessions (`!rune::is_headless()`), so unit tests and
//! headless screenshot checks stay 100% deterministic.

use std::time::Duration;

use feed_ui::model::{
    Actor, Notification, Participant, Post, PostCan, PostTag, PostWorkspaceTag, SAMPLE_NOW_MS,
    WidgetDefinition,
};
use rune::Spring;
use serde_json::json;

use feed_ui::{Link, State};

mod assistant;

/// The same wire fixture powers all clients. Add interactive examples only to this demo.
pub fn prepare(feed: &mut feed_ui::model::FeedState) {
    use feed_ui::model::{Reference, ScheduleSlot};
    let description = |id: &str| match id {
        "res_research_synth" => Some(
            "18 reader interviews · January\n\nReaders wanted to get back to unfinished threads in one tap. Four teams also asked for a weekly view of open decisions.\n\nNext experiment: pin the last three active threads in each Space.",
        ),
        "res_research_latency" => Some(
            "30-day study\n\nReaders returned most often to conversations that ended with an open question. The next test compares a short recap against a reminder with only a link.",
        ),
        "res_research_site" => Some(
            "Field Notes · Winter edition\n\n01   What makes people return to a thread?\n02   A week with shared checklists\n03   Designing a quieter inbox\n\nA selection of research from the Studio Four team.",
        ),
        _ => None,
    };
    for resource in feed
        .actors
        .iter_mut()
        .flat_map(|actor| &mut actor.resources)
    {
        if let Some(preview) = description(&resource.id) {
            resource.description = Some(preview.into());
        }
    }
    for post in &mut feed.posts {
        for resource in &mut post.references {
            if let Some(preview) = description(&resource.id) {
                resource.description = Some(preview.into());
            }
        }
        let extra = if post.text.contains("First-60-seconds onboarding audit") {
            Some((
                "task",
                "Review the first minute in Draft",
                "Walk through sign-in on a new phone. Record the first screen where you hesitate and leave a note in this thread.",
                "Due Thursday · Assigned to Maya",
            ))
        } else if post
            .widgets()
            .any(|w| matches!(w.definition, WidgetDefinition::Event { .. }))
        {
            Some((
                "event",
                "Friday studio demo",
                "Each team has five minutes to show its latest work. Bring one open question for the group.",
                "Friday · 4 PM ET · Studio kitchen",
            ))
        } else {
            None
        };
        if let Some((kind, title, body, detail)) = extra {
            post.references.push(Reference {
                id: format!("sample-{kind}"),
                kind: "resource".into(),
                resource_type: Some(kind.into()),
                label: title.into(),
                description: Some(body.into()),
                detail: Some(detail.into()),
                href: None,
                available: true,
                items: vec![],
                status: None,
                mime_type: None,
                size: None,
            });
        }
        if post.text.starts_with("**Channel notification findings") {
            let slots = [
                "2026-01-14T15:00:00.000Z",
                "2026-01-14T19:00:00.000Z",
                "2026-01-15T17:00:00.000Z",
            ]
            .into_iter()
            .enumerate()
            .map(|(n, time)| ScheduleSlot {
                id: format!("slot-{n}"),
                starts_at: time.into(),
                ends_at: None,
            })
            .collect();
            post.artifacts.push(State::local_widget(
                "sample-review-time".into(),
                &feed.me.id,
                WidgetDefinition::Schedule {
                    title: "When can we review the notification changes?".into(),
                    slots,
                    time_zone: "America/New_York".into(),
                    chosen: None,
                    closed: false,
                    closes_at: None,
                    voters: "everyone".into(),
                },
            ));
        }
    }
}

#[derive(Clone, Copy)]
enum DemoEvent {
    NewPost {
        actor_id: &'static str,
        space_name: &'static str,
        body: &'static str,
        tags: &'static [&'static str],
        mention_me: bool,
        notify_title: Option<&'static str>,
    },
    Like {
        actor_id: &'static str,
        match_text: &'static str,
        notify: bool,
    },
    Reply {
        actor_id: &'static str,
        match_text: &'static str,
        body: &'static str,
        notify_title: Option<&'static str>,
    },
    CheckItem {
        actor_id: &'static str,
        match_text: &'static str,
        item_id: &'static str,
    },
    VotePoll {
        actor_id: &'static str,
        match_text: &'static str,
        choice_id: &'static str,
    },
}

/// Post-first, lively feed cadence with only 3 calm Activity notifications across the stream.
const SCRIPT: &[(u64, DemoEvent)] = &[
    // 1. First thing right away: Muse drops a fresh finding in Research (Notification #1: mention)
    (
        800,
        DemoEvent::NewPost {
            actor_id: "agt_muse",
            space_name: "Research",
            body: "**Quick follow-up from the beta transcripts:** Four teams asked for a one-tap weekly rollup of every open Poll and Approval across Spaces. Worth prototyping right after Friday's demo? @alex_rivera  #research  #ux",
            tags: &["research", "ux"],
            mention_me: true,
            notify_title: Some("Muse tagged you in Research"),
        },
    ),
    // 2. Maya posts a live TestFlight win in Open Caption
    (
        3_400,
        DemoEvent::NewPost {
            actor_id: "usr_maya",
            space_name: "Open Caption",
            body: "Just wired @gemini's 180 ms VAD gate into **Open Caption** build 214 and rode the F train to test it — zero phantom subway captions across 22 minutes of live audio. Uploading to TestFlight now! #ios  #audio  #testflight",
            tags: &["ios", "audio", "testflight"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 3. Tessa likes Muse's new Research post (silent live heart bump)
    (
        3_200,
        DemoEvent::Like {
            actor_id: "usr_tessa",
            match_text: "Quick follow-up from the beta transcripts",
            notify: false,
        },
    ),
    // 4. Codex posts a green canary check in Pronto
    (
        3_800,
        DemoEvent::NewPost {
            actor_id: "agt_codex",
            space_name: "Pronto",
            body: "**Canary check green:** Pronto Web Canvas built in 8.1 s, all 47 Rust workspace tests passing, and zero iMessage or Slack relay retries over the last 6 hours. #pronto  #agents  #releases",
            tags: &["pronto", "agents", "releases"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 5. Gemini confirms telemetry live as a reply on Maya's Open Caption post
    (
        3_600,
        DemoEvent::Reply {
            actor_id: "agt_gemini",
            match_text: "Just wired @gemini's 180 ms VAD gate",
            body: "Confirmed on the telemetry stream — false-positive rate dropped from 4.2% to 0.3% with median latency holding steady at 119 ms.",
            notify_title: None,
        },
    ),
    // 6. Tessa posts a crisp typography tweak in Draft
    (
        4_200,
        DemoEvent::NewPost {
            actor_id: "usr_tessa",
            space_name: "Draft",
            body: "Swapped the **Draft 1.4** focus-mode word count to tabular numerals so the counter never jitters while you type. Feels noticeably calmer at 90 WPM. #design  #typography",
            tags: &["design", "typography"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 7. Devon checks off an item live on Muse's Draft 1.4 First-Run Polish checklist
    (
        3_600,
        DemoEvent::CheckItem {
            actor_id: "usr_devon",
            match_text: "First-60-seconds onboarding audit",
            item_id: "cmdl",
        },
    ),
    // 8. Gemini posts a Research prototype finding
    (
        4_400,
        DemoEvent::NewPost {
            actor_id: "agt_gemini",
            space_name: "Research",
            body: "**Quick prototype finding:** Tested 3-bullet thread recaps on our 10 longest Studio Four threads — readers caught up in 14 seconds instead of 2 minutes scrolling. Sharing the prompt template in Research. #research  #agents",
            tags: &["research", "agents"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 9. Sam replies on Muse's Research post (Notification #2)
    (
        3_800,
        DemoEvent::Reply {
            actor_id: "usr_sam",
            match_text: "Quick follow-up from the beta transcripts",
            body: "Strong +1 — a Friday morning rollup of open polls and approvals would save me twenty minutes every week.",
            notify_title: Some("Sam Okafor replied in Research"),
        },
    ),
    // 10. Sam posts a Savor dispatch
    (
        4_600,
        DemoEvent::NewPost {
            actor_id: "usr_sam",
            space_name: "Savor",
            body: "All 40 heavyweight cotton letterpress envelopes are stamped and dropped at the post office — everyone should have their winter menu cards by Friday morning!",
            tags: &["design"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 11. Devon votes live in Gemini's Research experiment poll
    (
        3_800,
        DemoEvent::VotePoll {
            actor_id: "usr_devon",
            match_text: "Reading retention findings",
            choice_id: "recap",
        },
    ),
    // 12. Devon posts a Pronto sidebar craft update
    (
        4_800,
        DemoEvent::NewPost {
            actor_id: "usr_devon",
            space_name: "Pronto",
            body: "Trimmed the hover sidebar so it hugs each Cloud's actual Space names instead of taking up a fixed 360 px — feels way snappier on narrow laptop windows. #design  #pronto",
            tags: &["design", "pronto"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 13. Muse replies on Tessa's Draft post (Notification #3)
    (
        4_000,
        DemoEvent::Reply {
            actor_id: "agt_muse",
            match_text: "Swapped the **Draft 1.4** focus-mode word count",
            body: "Tested it across a 2,400-word essay — zero horizontal wobble on line wraps. Added a line to the 1.4 changelog blurb.",
            notify_title: Some("Muse replied in Draft"),
        },
    ),
    // 14. Claude posts a midday Studio Four pulse in Home
    (
        5_000,
        DemoEvent::NewPost {
            actor_id: "agt_claude",
            space_name: "Home",
            body: "**Midday pulse:** Open Caption build 214 is uploading to TestFlight, Draft 1.4's first-run checklist is halfway done, and Savor's winter cards are in the mail. Smooth day across Studio Four. #agents  #releases",
            tags: &["agents", "releases"],
            mention_me: false,
            notify_title: None,
        },
    ),
    // 15. Maya likes Tessa's Draft post (silent live heart bump)
    (
        3_800,
        DemoEvent::Like {
            actor_id: "usr_maya",
            match_text: "Swapped the **Draft 1.4** focus-mode word count",
            notify: false,
        },
    ),
];

/// Starts the live sample event loop for interactive demo sessions.
pub fn start(s: &State) {
    if rune::is_headless() || s.link != Link::Sample {
        return;
    }
    let Some(handle) = s.handle.clone() else {
        return;
    };
    schedule_step(handle, 0);
}

fn schedule_step(handle: rune::AppHandle<State>, index: usize) {
    let Some(&(delay_ms, event)) = SCRIPT.get(index) else {
        return;
    };
    let next_handle = handle.clone();
    let _ = rune::task::spawn_after(
        "pronto-demo-live",
        Duration::from_millis(delay_ms),
        move || {
            handle.update_if(move |s, tx| {
                if s.link != Link::Sample || s.feed.is_none() {
                    return false;
                }
                let changed = apply_event(s, event);
                if changed {
                    tx.animated();
                    tx.motion(Spring::new(0.42, 0.04));
                }
                if index + 1 < SCRIPT.len() {
                    schedule_step(next_handle, index + 1);
                }
                changed
            });
        },
    );
}

/// Only sample posts reach this hook. A real Cloud dispatches mentions through the adapter.
pub fn on_user_post(s: &State, post_id: &str) {
    if rune::is_headless() || s.link != Link::Sample {
        return;
    }
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let target_id = post_id.to_owned();
    let _ = rune::task::spawn_after("demo-response", Duration::from_millis(950), move || {
        handle.update_if(move |s, tx| {
            if !assistant::respond(s, &target_id) {
                return false;
            }
            tx.animated();
            tx.motion(Spring::new(0.40, 0.04));
            true
        });
    });
}

fn agent_display_name(id: &str) -> &'static str {
    match id {
        "agt_claude" => "Claude",
        "agt_codex" => "Codex",
        "agt_gemini" => "Gemini",
        _ => "Muse",
    }
}

fn apply_event(s: &mut State, event: DemoEvent) -> bool {
    match event {
        DemoEvent::NewPost {
            actor_id,
            space_name,
            body,
            tags,
            mention_me,
            notify_title,
        } => insert_root_post(
            s,
            actor_id,
            space_name,
            body,
            tags,
            mention_me,
            notify_title,
        ),
        DemoEvent::Like {
            actor_id,
            match_text,
            notify,
        } => {
            let Some(post_id) = find_post_id(s, match_text) else {
                return false;
            };
            bump_like_by_id(s, actor_id, &post_id, notify)
        }
        DemoEvent::Reply {
            actor_id,
            match_text,
            body,
            notify_title,
        } => {
            let Some(post_id) = find_post_id(s, match_text) else {
                return false;
            };
            insert_reply_by_id(s, actor_id, &post_id, body, notify_title, None)
        }
        DemoEvent::CheckItem {
            actor_id,
            match_text,
            item_id,
        } => check_widget_item(s, actor_id, match_text, item_id),
        DemoEvent::VotePoll {
            actor_id,
            match_text,
            choice_id,
        } => vote_widget_poll(s, actor_id, match_text, choice_id),
    }
}

fn advance_clock(s: &mut State) -> String {
    s.now_ms = s.now_ms.max(SAMPLE_NOW_MS) + 15_000;
    s.sample_timestamp()
}

fn find_actor(s: &State, id: &str) -> Option<Actor> {
    let feed = s.feed.as_ref()?;
    if feed.me.id == id {
        return Some(feed.me.clone());
    }
    feed.actors
        .iter()
        .chain(&feed.agents)
        .find(|a| a.id == id)
        .cloned()
}

fn find_space_by_name(s: &State, name: &str) -> Option<Actor> {
    let feed = s.feed.as_ref()?;
    feed.spaces()
        .into_iter()
        .find(|sp| sp.name.eq_ignore_ascii_case(name))
        .cloned()
}

fn find_post_id(s: &State, needle: &str) -> Option<String> {
    if let Some(p) = s
        .pending_new_posts
        .iter()
        .find(|p| p.parent_id.is_none() && p.text.contains(needle))
    {
        return Some(p.id.clone());
    }
    let feed = s.feed.as_ref()?;
    feed.posts
        .iter()
        .find(|p| p.parent_id.is_none() && p.text.contains(needle))
        .map(|p| p.id.clone())
}

fn resolve_mentions(s: &State, body: &str) -> Vec<PostTag> {
    let Some(feed) = s.feed.as_ref() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for actor in feed
        .actors
        .iter()
        .chain(&feed.agents)
        .chain(std::iter::once(&feed.me))
    {
        if !actor.handle.is_empty() && body.contains(&format!("@{}", actor.handle)) {
            out.push(PostTag {
                handle: actor.handle.clone(),
                id: actor.id.clone(),
                name: actor.name.clone(),
            });
        }
    }
    out
}

fn bump_like_by_id(s: &mut State, actor_id: &str, post_id: &str, notify: bool) -> bool {
    let Some(actor) = find_actor(s, actor_id) else {
        return false;
    };
    let created_at = advance_clock(s);
    let mut target_space: Option<(String, String)> = None;
    let mut snippet = String::new();
    let mut found = false;

    if let Some(post) = s.pending_new_posts.iter_mut().find(|p| p.id == post_id) {
        post.likes += 1;
        target_space = Some((post.destination.id.clone(), post.destination.name.clone()));
        snippet = truncate_snippet(&post.text, 120);
        found = true;
    } else if let Some(feed) = &mut s.feed
        && let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id)
    {
        post.likes += 1;
        target_space = Some((post.destination.id.clone(), post.destination.name.clone()));
        snippet = truncate_snippet(&post.text, 120);
        found = true;
    }
    if !found {
        return false;
    }

    if let Some(thread) = &mut s.loaded_thread {
        if thread.root.id == post_id {
            thread.root.likes += 1;
        }
        if thread.post.id == post_id {
            thread.post.likes += 1;
        }
        for r in &mut thread.replies {
            if r.id == post_id {
                r.likes += 1;
            }
        }
    }

    if notify {
        let seq = s.next_local_id();
        let nid = format!("ntf_live_{}", seq);
        let (space_id, space_name) = target_space
            .map(|(id, name)| (Some(id), Some(name)))
            .unwrap_or((None, None));
        let title = match &space_name {
            Some(sp) => format!("{} liked a post in {sp}", actor.name),
            None => format!("{} liked a post", actor.name),
        };
        if let Some(feed) = &mut s.feed {
            feed.notifications.insert(
                0,
                Notification {
                    id: nid,
                    kind: "post.like".into(),
                    title,
                    body: Some(snippet),
                    body_mentions: None,
                    actor: Some(actor.clone()),
                    visual_actor: Some(actor),
                    space_name,
                    space_actor_id: space_id,
                    post_id: Some(post_id.to_owned()),
                    read: false,
                    created_at,
                },
            );
        }
    }
    true
}

fn insert_reply_by_id(
    s: &mut State,
    actor_id: &str,
    parent_id: &str,
    body: &str,
    notify_title: Option<&str>,
    widget: Option<WidgetDefinition>,
) -> bool {
    let Some(author) = find_actor(s, actor_id) else {
        return false;
    };
    let mentions = resolve_mentions(s, body);
    let created_at = advance_clock(s);
    let seq = s.next_local_id();
    let id = format!("post_live_{}", seq);
    let nid = format!("ntf_live_{}", seq);

    let parent_meta = s
        .pending_new_posts
        .iter()
        .find(|p| p.id == parent_id)
        .map(|p| (p.root_id.clone(), p.destination.clone()))
        .or_else(|| {
            s.feed.as_ref().and_then(|feed| {
                feed.posts
                    .iter()
                    .find(|p| p.id == parent_id)
                    .map(|p| (p.root_id.clone(), p.destination.clone()))
            })
        });
    let Some((root_id, destination)) = parent_meta else {
        return false;
    };

    if let Some(pending) = s.pending_new_posts.iter_mut().find(|p| p.id == parent_id) {
        pending.replies += 1;
    }

    let Some(feed) = &mut s.feed else {
        return false;
    };
    if let Some(parent) = feed.posts.iter_mut().find(|p| p.id == parent_id) {
        parent.replies += 1;
    }
    if parent_id != root_id
        && let Some(root) = feed.posts.iter_mut().find(|p| p.id == root_id)
    {
        root.replies += 1;
    }

    let reply = Post {
        id: id.clone(),
        client_id: None,
        author: author.clone(),
        destination: destination.clone(),
        text: body.to_owned(),
        created_at: created_at.clone(),
        edited_at: None,
        root_id: root_id.clone(),
        parent_id: Some(parent_id.to_owned()),
        revision: 1,
        liked: false,
        likes: 0,
        replies: 0,
        artifacts: widget
            .into_iter()
            .map(|def| State::local_widget(format!("widget_{id}"), &feed.me.id, def))
            .collect(),
        references: Vec::new(),
        tags: mentions,
        workspace_tags: Vec::new(),
        work_state: None,
        agent_replies: Vec::new(),
        via: None,
        can: PostCan::default(),
    };
    feed.note_activity(&reply);
    feed.posts.insert(0, reply.clone());

    if let Some(title) = notify_title {
        feed.notifications.insert(
            0,
            Notification {
                id: nid,
                kind: "post.reply".into(),
                title: title.to_owned(),
                body: Some(truncate_snippet(body, 140)),
                body_mentions: None,
                actor: Some(author.clone()),
                visual_actor: Some(author),
                space_name: Some(destination.name),
                space_actor_id: Some(destination.id),
                post_id: Some(root_id.clone()),
                read: false,
                created_at,
            },
        );
    }

    if let Some(thread) = &mut s.loaded_thread
        && thread.root.id == root_id
    {
        thread.root.replies += 1;
        if thread.post.id == root_id {
            thread.post.replies += 1;
        }
        thread.replies.push(reply);
    }
    s.request_photos();
    true
}

fn insert_root_post(
    s: &mut State,
    actor_id: &str,
    space_name: &str,
    body: &str,
    tags: &[&str],
    mention_me: bool,
    notify_title: Option<&str>,
) -> bool {
    let Some(author) = find_actor(s, actor_id) else {
        return false;
    };
    let Some(destination) = find_space_by_name(s, space_name) else {
        return false;
    };
    let mentions = resolve_mentions(s, body);
    let created_at = advance_clock(s);
    let seq = s.next_local_id();
    let id = format!("post_live_{}", seq);
    let nid = format!("ntf_live_{}", seq);

    let workspace_tags: Vec<PostWorkspaceTag> = tags
        .iter()
        .map(|t| PostWorkspaceTag {
            id: format!("tag_{t}"),
            name: (*t).to_owned(),
            token: Some((*t).to_owned()),
        })
        .collect();

    let post = Post {
        id: id.clone(),
        client_id: None,
        author: author.clone(),
        destination: destination.clone(),
        text: body.to_owned(),
        created_at: created_at.clone(),
        edited_at: None,
        root_id: id.clone(),
        parent_id: None,
        revision: 1,
        liked: false,
        likes: 0,
        replies: 0,
        artifacts: Vec::new(),
        references: Vec::new(),
        tags: mentions,
        workspace_tags,
        work_state: None,
        agent_replies: Vec::new(),
        via: None,
        can: PostCan::default(),
    };

    s.enqueue_or_insert_live_post(post);

    if let Some(title) = notify_title
        && let Some(feed) = &mut s.feed
    {
        feed.notifications.insert(
            0,
            Notification {
                id: nid,
                kind: if mention_me {
                    "post.mention".into()
                } else {
                    "post.new".into()
                },
                title: title.to_owned(),
                body: Some(truncate_snippet(body, 140)),
                body_mentions: None,
                actor: Some(author.clone()),
                visual_actor: Some(author),
                space_name: Some(destination.name),
                space_actor_id: Some(destination.id),
                post_id: Some(id),
                read: false,
                created_at,
            },
        );
    }
    true
}

fn check_widget_item(s: &mut State, actor_id: &str, match_text: &str, item_id: &str) -> bool {
    let Some(actor) = find_actor(s, actor_id) else {
        return false;
    };
    let Some(post_id) = find_post_id(s, match_text) else {
        return false;
    };
    check_item(s, &actor, &post_id, item_id)
}

fn check_item(s: &mut State, actor: &Actor, post_id: &str, item_id: &str) -> bool {
    let _ = advance_clock(s);
    let participant = Participant {
        principal_id: actor.id.clone(),
        name: actor.name.clone(),
        avatar_url: actor.avatar_url.clone(),
        response: json!(true),
    };
    let Some(feed) = &mut s.feed else {
        return false;
    };
    let mut updated = false;
    if let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id) {
        for art in &mut post.artifacts {
            if let Some(w) = &mut art.native_widget
                && let WidgetDefinition::Checklist { items, mode, .. } = &w.definition
                && mode == "shared"
                && items
                    .iter()
                    .any(|item| item.id == item_id && !item.archived)
                && !s
                    .widget_checks
                    .contains_key(&(w.artifact_id.clone(), item_id.into()))
                && !w.completed.get(item_id).copied().unwrap_or(false)
            {
                w.completed.insert(item_id.to_owned(), true);
                w.completed_by
                    .insert(item_id.to_owned(), participant.clone());
                updated = true;
            }
        }
    }
    if updated {
        s.request_photos();
    }
    updated
}

fn vote_widget_poll(s: &mut State, actor_id: &str, match_text: &str, choice_id: &str) -> bool {
    let Some(actor) = find_actor(s, actor_id) else {
        return false;
    };
    let Some(post_id) = find_post_id(s, match_text) else {
        return false;
    };
    vote(s, &actor, &post_id, choice_id)
}

fn vote(s: &mut State, actor: &Actor, post_id: &str, choice_id: &str) -> bool {
    let _ = advance_clock(s);

    let participant = Participant {
        principal_id: actor.id.clone(),
        name: actor.name.clone(),
        avatar_url: actor.avatar_url.clone(),
        response: json!(choice_id),
    };
    let Some(feed) = &mut s.feed else {
        return false;
    };
    let mut updated = false;
    if let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id) {
        for art in &mut post.artifacts {
            if let Some(w) = &mut art.native_widget
                && let WidgetDefinition::Poll {
                    choices,
                    closed: false,
                    ..
                } = &w.definition
                && choices.iter().any(|c| c.id == choice_id)
                && !w.participants.iter().any(|p| p.principal_id == actor.id)
            {
                w.participants.push(participant.clone());
                w.response_count += 1;
                if let Some(counts) = &mut w.counts {
                    *counts.entry(choice_id.to_owned()).or_insert(0) += 1;
                }
                updated = true;
            }
        }
    }
    if updated {
        s.request_photos();
    }
    updated
}

fn truncate_snippet(text: &str, max_chars: usize) -> String {
    let clean = text.replace("**", "").replace('\n', " ").trim().to_owned();
    if clean.chars().count() <= max_chars {
        clean
    } else {
        let s: String = clean.chars().take(max_chars).collect();
        format!("{}…", s.trim_end())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_demo_events_apply_cleanly_to_sample_feed() {
        assert!(
            matches!(SCRIPT[0].1, DemoEvent::NewPost { .. }),
            "first live event should be a new post"
        );

        let mut s = State::sample_with(crate::layout());
        let initial_posts = s.feed.as_ref().unwrap().posts.len();
        let initial_unread = s.unread_notifications(s.feed.as_ref().unwrap());
        assert_eq!(initial_unread, 0, "sample feed should start with 0 unread");

        let mut applied = 0;
        let mut new_posts = 0;
        for &(_, event) in SCRIPT {
            if matches!(event, DemoEvent::NewPost { .. }) {
                new_posts += 1;
            }
            if apply_event(&mut s, event) {
                applied += 1;
            }
        }
        assert_eq!(
            applied,
            SCRIPT.len(),
            "every scripted demo event should apply cleanly"
        );

        let feed = s.feed.as_ref().unwrap();
        let final_unread = s.unread_notifications(feed);
        assert!(new_posts >= 6, "demo should feature plenty of new posts");
        assert!(
            final_unread > 0 && final_unread <= 4,
            "unread notifications should stay calm (got {final_unread})"
        );
        assert!(feed.posts.len() > initial_posts);
        assert!(
            feed_ui::model::parse_iso_ms(&s.sample_timestamp()).is_some(),
            "generated timestamps must parse as valid ISO-8601"
        );
    }

    #[test]
    fn live_arrivals_keep_the_top_visible_until_the_reader_scrolls() {
        for size in [(402., 874.), (1280., 800.)] {
            let mut rt = rune::Runtime::new(
                State::sample_with(crate::layout()),
                feed_ui::view,
                size,
                rune::Env::new(false, 2.0),
            );
            for _ in 0..3 {
                rt.frame(1. / 60.);
            }
            for &(_, event) in &SCRIPT[..2] {
                rt.update(|s, tx| {
                    assert!(apply_event(s, event));
                    tx.animated();
                });
                for _ in 0..45 {
                    rt.frame(1. / 60.);
                }
                assert!(
                    rt.state.feed_scroll_y() < 1.,
                    "{size:?} scrolled on arrival"
                );
                assert!(rt.state.pending_new_posts.is_empty());
            }
        }
    }

    #[test]
    fn scrolled_feed_buffers_new_posts_for_floating_pill_and_flushes() {
        let mut s = State::sample_with(crate::layout());
        let initial_len = s.feed.as_ref().unwrap().posts.len();

        // Simulate scrolled down in Latest feed
        s.set_feed_scroll_y(280.0);
        assert!(apply_event(&mut s, SCRIPT[0].1));
        assert!(apply_event(&mut s, SCRIPT[1].1));

        // Buffered rather than jumping the scrolled feed
        assert_eq!(s.feed.as_ref().unwrap().posts.len(), initial_len);
        assert_eq!(s.pending_posts_for_current_view().len(), 2);

        // Render and click the floating "New posts" pill
        let mut rt = rune::Runtime::new(
            s,
            feed_ui::view,
            (1280.0, 800.0),
            rune::Env::new(false, 2.0),
        );
        rt.frame(1.0 / 60.0);
        assert!(
            rt.presented("feed/new-posts-pill").is_some(),
            "floating New posts pill must appear when scrolled down with queued posts"
        );
        rt.click("feed/new-posts-pill");
        rt.frame(1.0 / 60.0);
        assert!(rt.state.pending_new_posts.is_empty());
        assert_eq!(rt.state.feed.as_ref().unwrap().posts.len(), initial_len + 2);
    }
}
