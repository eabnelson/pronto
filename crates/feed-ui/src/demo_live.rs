//! Brings the interactive Studio Four sample workspace to life with a calm, organic cadence
//! of incoming likes, thread replies, new posts from agents and teammates, live widget updates,
//! and unread Activity notifications — plus live agent replies when a visitor writes a post.
//!
//! Only runs in interactive `Link::Sample` sessions (`!rune::is_headless()`), so unit tests and
//! headless screenshot checks stay 100% deterministic.

use std::time::Duration;

use feed_model::{
    Actor, Notification, Participant, Post, PostCan, PostTag, PostWorkspaceTag, SAMPLE_NOW_MS,
    WidgetDefinition,
};
use rune::Spring;
use serde_json::json;

use crate::{Link, State};

#[derive(Clone, Copy)]
enum DemoEvent {
    Like {
        actor_id: &'static str,
        match_text: &'static str,
        notify: bool,
    },
    Reply {
        actor_id: &'static str,
        match_text: &'static str,
        body: &'static str,
        notify_title: &'static str,
    },
    NewPost {
        actor_id: &'static str,
        space_name: &'static str,
        body: &'static str,
        tags: &'static [&'static str],
        mention_me: bool,
        notify_title: &'static str,
    },
    CheckItem {
        actor_id: &'static str,
        match_text: &'static str,
        item_id: &'static str,
        notify_title: &'static str,
        notify_body: &'static str,
    },
    VotePoll {
        actor_id: &'static str,
        match_text: &'static str,
        choice_id: &'static str,
        notify_title: &'static str,
        notify_body: &'static str,
    },
}

const SCRIPT: &[(u64, DemoEvent)] = &[
    // 1. Immediate pulse right after load: Maya likes Muse's Research synthesis
    (
        700,
        DemoEvent::Like {
            actor_id: "usr_maya",
            match_text: "Findings from 18 Studio Four beta interviews",
            notify: true,
        },
    ),
    // 2. Muse replies on the top Morning Studio Four brief
    (
        1_800,
        DemoEvent::Reply {
            actor_id: "agt_muse",
            match_text: "Morning Studio Four brief",
            body: "Pulled the top 3 customer quotes from Research into a crisp one-pager for Friday's demo — ready whenever you want to glance at it.",
            notify_title: "Muse replied in Home",
        },
    ),
    // 3. Devon checks off an item live on Muse's Draft 1.4 First-Run Polish checklist
    (
        2_600,
        DemoEvent::CheckItem {
            actor_id: "usr_devon",
            match_text: "First-60-seconds onboarding audit",
            item_id: "cmdl",
            notify_title: "Devon Brooks completed a checklist item in Draft",
            notify_body: "Keep sidebar steady on Cmd+L in split view",
        },
    ),
    // 4. Muse drops a fresh finding in Research (surfaces right at the top of Latest + Research)
    (
        3_200,
        DemoEvent::NewPost {
            actor_id: "agt_muse",
            space_name: "Research",
            body: "**Quick follow-up from the beta transcripts:** Four teams asked for a one-tap weekly rollup of every open Poll and Approval across Spaces. Worth prototyping right after Friday's demo? @alex_rivera  #research  #ux",
            tags: &["research", "ux"],
            mention_me: true,
            notify_title: "Muse tagged you in Research",
        },
    ),
    // 5. Tessa likes Muse's brand-new Research post
    (
        3_400,
        DemoEvent::Like {
            actor_id: "usr_tessa",
            match_text: "Quick follow-up from the beta transcripts",
            notify: true,
        },
    ),
    // 6. Sam comments on Muse's new Research post
    (
        4_000,
        DemoEvent::Reply {
            actor_id: "usr_sam",
            match_text: "Quick follow-up from the beta transcripts",
            body: "Strong +1 — a Friday morning rollup of open polls and approvals would save me twenty minutes every week.",
            notify_title: "Sam Okafor replied in Research",
        },
    ),
    // 7. Devon votes in Gemini's Research experiment poll
    (
        4_500,
        DemoEvent::VotePoll {
            actor_id: "usr_devon",
            match_text: "Reading retention findings",
            choice_id: "recap",
            notify_title: "Devon Brooks voted in Research",
            notify_body: "Auto-recap threads past 8 replies",
        },
    ),
    // 8. Maya posts a live TestFlight win in Open Caption
    (
        5_200,
        DemoEvent::NewPost {
            actor_id: "usr_maya",
            space_name: "Open Caption",
            body: "Just wired @gemini's 180 ms VAD gate into **Open Caption** build 214 and rode the F train to test it — zero phantom subway captions across 22 minutes of live audio. Uploading to TestFlight now! #ios  #audio  #testflight",
            tags: &["ios", "audio", "testflight"],
            mention_me: false,
            notify_title: "Maya Chen posted in Open Caption",
        },
    ),
    // 9. Gemini confirms telemetry live as a reply on Maya's Open Caption post
    (
        4_000,
        DemoEvent::Reply {
            actor_id: "agt_gemini",
            match_text: "Just wired @gemini's 180 ms VAD gate",
            body: "Confirmed on the telemetry stream — false-positive rate dropped from 4.2% to 0.3% with median latency holding steady at 119 ms.",
            notify_title: "Gemini replied in Open Caption",
        },
    ),
    // 10. Devon likes Maya's Open Caption post
    (
        3_800,
        DemoEvent::Like {
            actor_id: "usr_devon",
            match_text: "Just wired @gemini's 180 ms VAD gate",
            notify: true,
        },
    ),
    // 11. Codex posts a green canary check in Pronto
    (
        5_600,
        DemoEvent::NewPost {
            actor_id: "agt_codex",
            space_name: "Pronto",
            body: "**Canary check green:** Pronto Web Canvas built in 8.1 s, all 46 Rust workspace tests passing, and zero iMessage or Slack relay retries over the last 6 hours. #pronto  #agents  #releases",
            tags: &["pronto", "agents", "releases"],
            mention_me: false,
            notify_title: "Codex posted in Pronto",
        },
    ),
    // 12. Maya replies on Tessa's Savor letterpress cards thread
    (
        5_000,
        DemoEvent::Reply {
            actor_id: "usr_maya",
            match_text: "Test prints for the **Savor**",
            body: "Just picked up fresh sage and Meyer lemons for Sunday — excited to try Muse's synced boil checkpoint!",
            notify_title: "Maya Chen replied in Savor",
        },
    ),
    // 13. Tessa posts a crisp typography tweak in Draft
    (
        5_800,
        DemoEvent::NewPost {
            actor_id: "usr_tessa",
            space_name: "Draft",
            body: "Swapped the **Draft 1.4** focus-mode word count to tabular numerals so the counter never jitters while you type. Feels noticeably calmer at 90 WPM. #design  #typography",
            tags: &["design", "typography"],
            mention_me: false,
            notify_title: "Tessa Lindqvist posted in Draft",
        },
    ),
    // 14. Muse replies on Tessa's Draft post
    (
        4_200,
        DemoEvent::Reply {
            actor_id: "agt_muse",
            match_text: "Swapped the **Draft 1.4** focus-mode word count",
            body: "Tested it across a 2,400-word essay — zero horizontal wobble on line wraps. Added a line to the 1.4 changelog blurb.",
            notify_title: "Muse replied in Draft",
        },
    ),
    // 15. Sam posts a Savor dispatch
    (
        6_000,
        DemoEvent::NewPost {
            actor_id: "usr_sam",
            space_name: "Savor",
            body: "All 40 heavyweight cotton letterpress envelopes are stamped and dropped at the post office — everyone should have their winter menu cards by Friday morning!",
            tags: &["design"],
            mention_me: false,
            notify_title: "Sam Okafor posted in Savor",
        },
    ),
    // 16. Tessa likes the Morning Studio Four brief
    (
        4_200,
        DemoEvent::Like {
            actor_id: "usr_tessa",
            match_text: "Morning Studio Four brief",
            notify: true,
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

/// Schedules a warm, live agent response whenever a visitor writes a post or reply in the demo.
pub fn on_user_post(s: &State, post_id: &str, text: &str, space_name: &str) {
    if rune::is_headless() || s.link != Link::Sample {
        return;
    }
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let low = text.to_lowercase();
    let (agent_id, reply_body) = if low.contains("@claude") {
        (
            "agt_claude",
            format!(
                "Logged that in **{space_name}** — I'll include it in tomorrow's Morning Studio Four brief and flag any open dependencies."
            ),
        )
    } else if low.contains("@codex") {
        (
            "agt_codex",
            format!(
                "On it — I've queued a quick check against the latest **{space_name}** build and will post the verification summary here."
            ),
        )
    } else if low.contains("@gemini") {
        (
            "agt_gemini",
            format!(
                "Great thread for **{space_name}** — I can pull a quick benchmark comparison or synthesis if you want to explore it further."
            ),
        )
    } else {
        (
            "agt_muse",
            format!(
                "Love seeing this in **{space_name}** — happy to turn this into a quick Poll, Checklist, or summary doc whenever you're ready."
            ),
        )
    };
    let target_id = post_id.to_owned();
    let space_owned = space_name.to_owned();
    let _ = rune::task::spawn_after(
        "pronto-demo-agent-reply",
        Duration::from_millis(1_400),
        move || {
            handle.update_if(move |s, tx| {
                if s.link != Link::Sample || s.feed.is_none() {
                    return false;
                }
                let title = format!("{} replied in {space_owned}", agent_display_name(agent_id));
                let replied = insert_reply_by_id(s, agent_id, &target_id, &reply_body, &title);
                if replied {
                    bump_like_by_id(s, agent_id, &target_id, false);
                    tx.animated();
                    tx.motion(Spring::new(0.40, 0.04));
                }
                replied
            });
        },
    );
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
            insert_reply_by_id(s, actor_id, &post_id, body, notify_title)
        }
        DemoEvent::NewPost {
            actor_id,
            space_name,
            body,
            tags,
            mention_me,
            notify_title,
        } => insert_root_post(s, actor_id, space_name, body, tags, mention_me, notify_title),
        DemoEvent::CheckItem {
            actor_id,
            match_text,
            item_id,
            notify_title,
            notify_body,
        } => check_widget_item(s, actor_id, match_text, item_id, notify_title, notify_body),
        DemoEvent::VotePoll {
            actor_id,
            match_text,
            choice_id,
            notify_title,
            notify_body,
        } => vote_widget_poll(s, actor_id, match_text, choice_id, notify_title, notify_body),
    }
}

/// Formats the current sample clock as an ISO-8601 UTC timestamp.
pub fn current_iso(s: &State) -> String {
    format_sample_iso(s.now_ms.max(SAMPLE_NOW_MS))
}

fn advance_clock(s: &mut State) -> String {
    s.now_ms = s.now_ms.max(SAMPLE_NOW_MS) + 15_000;
    format_sample_iso(s.now_ms)
}

/// Formats timestamps within a few hours of `SAMPLE_NOW_MS` (`2026-01-12T16:00:00.000Z`)
/// as valid ISO-8601 UTC strings without pulling in a date crate.
fn format_sample_iso(ms: i64) -> String {
    let delta_secs = (ms - SAMPLE_NOW_MS).max(0) / 1000;
    let total_secs = 16 * 3600 + delta_secs;
    let day_offset = total_secs / 86_400;
    let rem = total_secs % 86_400;
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;
    let day = 12 + day_offset.min(18);
    format!("2026-01-{day:02}T{hour:02}:{minute:02}:{second:02}.000Z")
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
    let Some(feed) = &mut s.feed else {
        return false;
    };
    let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id) else {
        return false;
    };
    post.likes += 1;
    let target_space = Some((post.destination.id.clone(), post.destination.name.clone()));
    let snippet = truncate_snippet(&post.text, 120);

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
        s.sample_seq += 1;
        let nid = format!("ntf_live_{}", s.sample_seq);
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
    notify_title: &str,
) -> bool {
    let Some(author) = find_actor(s, actor_id) else {
        return false;
    };
    let mentions = resolve_mentions(s, body);
    let created_at = advance_clock(s);
    s.sample_seq += 1;
    let id = format!("post_live_{}", s.sample_seq);
    let nid = format!("ntf_live_{}", s.sample_seq);

    let Some(feed) = &mut s.feed else {
        return false;
    };
    let Some((root_id, destination)) = feed
        .posts
        .iter()
        .find(|p| p.id == parent_id)
        .map(|p| (p.root_id.clone(), p.destination.clone()))
    else {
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
        artifacts: Vec::new(),
        references: Vec::new(),
        tags: mentions,
        workspace_tags: Vec::new(),
        agent_replies: Vec::new(),
        via: None,
        can: PostCan::default(),
    };
    feed.posts.insert(0, reply.clone());
    feed.notifications.insert(
        0,
        Notification {
            id: nid,
            kind: "post.reply".into(),
            title: notify_title.to_owned(),
            body: Some(truncate_snippet(body, 140)),
            actor: Some(author.clone()),
            visual_actor: Some(author),
            space_name: Some(destination.name),
            space_actor_id: Some(destination.id),
            post_id: Some(root_id.clone()),
            read: false,
            created_at,
        },
    );

    if let Some(thread) = &mut s.loaded_thread
        && thread.root.id == root_id
    {
        thread.root.replies += 1;
        if thread.post.id == root_id {
            thread.post.replies += 1;
        }
        thread.replies.push(reply);
    }
    crate::photos::want(s);
    true
}

fn insert_root_post(
    s: &mut State,
    actor_id: &str,
    space_name: &str,
    body: &str,
    tags: &[&str],
    mention_me: bool,
    notify_title: &str,
) -> bool {
    let Some(author) = find_actor(s, actor_id) else {
        return false;
    };
    let Some(destination) = find_space_by_name(s, space_name) else {
        return false;
    };
    let mentions = resolve_mentions(s, body);
    let created_at = advance_clock(s);
    s.sample_seq += 1;
    let id = format!("post_live_{}", s.sample_seq);
    let nid = format!("ntf_live_{}", s.sample_seq);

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
        agent_replies: Vec::new(),
        via: None,
        can: PostCan::default(),
    };

    let Some(feed) = &mut s.feed else {
        return false;
    };
    feed.posts.insert(0, post);
    feed.notifications.insert(
        0,
        Notification {
            id: nid,
            kind: if mention_me {
                "post.mention".into()
            } else {
                "post.new".into()
            },
            title: notify_title.to_owned(),
            body: Some(truncate_snippet(body, 140)),
            actor: Some(author.clone()),
            visual_actor: Some(author),
            space_name: Some(destination.name),
            space_actor_id: Some(destination.id),
            post_id: Some(id),
            read: false,
            created_at,
        },
    );
    crate::photos::want(s);
    true
}

fn check_widget_item(
    s: &mut State,
    actor_id: &str,
    match_text: &str,
    item_id: &str,
    notify_title: &str,
    notify_body: &str,
) -> bool {
    let Some(actor) = find_actor(s, actor_id) else {
        return false;
    };
    let Some(post_id) = find_post_id(s, match_text) else {
        return false;
    };
    let created_at = advance_clock(s);
    s.sample_seq += 1;
    let nid = format!("ntf_live_{}", s.sample_seq);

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
    let mut dest_meta: Option<(String, String)> = None;
    if let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id) {
        dest_meta = Some((post.destination.id.clone(), post.destination.name.clone()));
        for art in &mut post.artifacts {
            if let Some(w) = &mut art.native_widget
                && matches!(w.definition, WidgetDefinition::Checklist { .. })
                && !w.completed.get(item_id).copied().unwrap_or(false)
            {
                w.completed.insert(item_id.to_owned(), true);
                w.completed_by
                    .insert(item_id.to_owned(), participant.clone());
                updated = true;
            }
        }
    }
    if !updated {
        return false;
    }
    let (space_id, space_name) = dest_meta
        .map(|(id, name)| (Some(id), Some(name)))
        .unwrap_or((None, None));
    feed.notifications.insert(
        0,
        Notification {
            id: nid,
            kind: "widget.responded".into(),
            title: notify_title.to_owned(),
            body: Some(notify_body.to_owned()),
            actor: Some(actor.clone()),
            visual_actor: Some(actor),
            space_name,
            space_actor_id: space_id,
            post_id: Some(post_id),
            read: false,
            created_at,
        },
    );
    crate::photos::want(s);
    true
}

fn vote_widget_poll(
    s: &mut State,
    actor_id: &str,
    match_text: &str,
    choice_id: &str,
    notify_title: &str,
    notify_body: &str,
) -> bool {
    let Some(actor) = find_actor(s, actor_id) else {
        return false;
    };
    let Some(post_id) = find_post_id(s, match_text) else {
        return false;
    };
    let created_at = advance_clock(s);
    s.sample_seq += 1;
    let nid = format!("ntf_live_{}", s.sample_seq);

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
    let mut dest_meta: Option<(String, String)> = None;
    if let Some(post) = feed.posts.iter_mut().find(|p| p.id == post_id) {
        dest_meta = Some((post.destination.id.clone(), post.destination.name.clone()));
        for art in &mut post.artifacts {
            if let Some(w) = &mut art.native_widget
                && matches!(w.definition, WidgetDefinition::Poll { .. })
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
    if !updated {
        return false;
    }
    let (space_id, space_name) = dest_meta
        .map(|(id, name)| (Some(id), Some(name)))
        .unwrap_or((None, None));
    feed.notifications.insert(
        0,
        Notification {
            id: nid,
            kind: "widget.responded".into(),
            title: notify_title.to_owned(),
            body: Some(notify_body.to_owned()),
            actor: Some(actor.clone()),
            visual_actor: Some(actor),
            space_name,
            space_actor_id: space_id,
            post_id: Some(post_id),
            read: false,
            created_at,
        },
    );
    crate::photos::want(s);
    true
}

fn truncate_snippet(text: &str, max_chars: usize) -> String {
    let clean = text
        .replace("**", "")
        .replace('\n', " ")
        .trim()
        .to_owned();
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
        let mut s = State::sample();
        let initial_posts = s.feed.as_ref().unwrap().posts.len();
        let initial_notifs = s.feed.as_ref().unwrap().notifications.len();

        let mut applied = 0;
        for &(_, event) in SCRIPT {
            if apply_event(&mut s, event) {
                applied += 1;
            }
        }
        assert_eq!(applied, SCRIPT.len(), "every scripted demo event should apply cleanly");

        let feed = s.feed.as_ref().unwrap();
        assert!(feed.posts.len() > initial_posts);
        assert!(feed.notifications.len() > initial_notifs);
        assert!(
            feed_model::parse_iso_ms(&format_sample_iso(s.now_ms)).is_some(),
            "generated timestamps must parse as valid ISO-8601"
        );
    }
}
