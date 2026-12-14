//! What each route shows inside the frame: Feed (Latest & Topics + pagination),
//! Space & Person Profiles (tabs, links, Zo resources, Edit Space), Thread (full conversation
//! with thread connector lines and inline reply composer), Activity (All/Unread filter +
//! mark read), Spaces (searchable), Contacts (searchable), and Search (local + server).

use feed_model::{Actor, ActorKind, FeedState, Notification, Post, SpaceResource, relative_time};
use rune::{
    Color, Curve, Easing, El, GrowthSpec, Icon, Spring, Transition, col, el, icon, row, text,
    text_input,
};

use crate::app_icon::AppIconStyle;
use crate::avatar::{avatar, verified};
use crate::composer;
use crate::link;
use crate::modals::SpaceEditorState;
use crate::post::{Place, ThreadRail, post_card, zo_resource_meta};
use crate::shell::rule;
use crate::{
    ActivityFilter, Appearance, FeedColumn, Modal, ProfileTab, Route, State, Theme, glyphs,
};

/// Default layout for callers using the host without a registered client.
pub struct Feed;
impl crate::ClientView for Feed {
    const NAME: &'static str = "Feed";
    const NAVIGATION: crate::Navigation = crate::Navigation::Deck;

    fn home(s: &State, feed: &FeedState, t: &Theme, width: f32) -> El {
        feed_screen(s, feed, t, width < t.size.wide_from)
    }
}

pub fn screen(s: &State, feed: &FeedState, t: &Theme, width: f32) -> El {
    let phone = width < t.size.wide_from;
    let page = match &s.route {
        Route::Feed if s.active_topic.is_some() => feed_screen(s, feed, t, phone),
        Route::Feed => (s.layout.home)(s, feed, t, width),
        Route::Profile(id) => profile(s, feed, t, phone, id),
        Route::Thread(id) => thread(s, feed, t, phone, id),
        Route::Activity => activity(s, feed, t, phone),
        Route::Spaces => spaces(s, feed, t, phone),
        Route::Contacts => contacts(s, feed, t, phone),
        Route::Search => search(s, feed, t, phone),
        Route::Channel(id) => channel_detail(s, feed, id, t, phone),
        Route::Settings => settings(s, feed, t, phone),
    };
    // Keep failed writes reachable even if the reader has navigated away.
    let mut failures = s
        .submissions()
        .iter()
        .rev()
        .filter(|item| item.error.is_some())
        .peekable();
    if failures.peek().is_some()
        && (s.layout.navigation == crate::Navigation::Deck || s.route != Route::Feed)
    {
        let mut content = col().w_full();
        for item in failures {
            content = content.child(submission(s, feed, item, t, phone));
        }
        return content.child(page);
    }
    page
}

/// A sending Post has no server id yet. It cannot receive likes, edits or replies.
pub fn submission(
    s: &State,
    feed: &FeedState,
    item: &feed_core::Submission,
    t: &Theme,
    phone: bool,
) -> El {
    let Some(error) = &item.error else {
        let Some(post) = s.net.as_ref().and_then(|net| net.previews.get(&item.id)) else {
            return el();
        };
        let in_space = matches!(&s.route, Route::Profile(id) if id == &post.destination.id);
        return col()
            .key(format!("sending/{}", item.id))
            .w_full()
            .role("status")
            .label("Posting…")
            .child(post_card(
                s,
                post,
                t,
                Place::Posting,
                phone,
                ThreadRail::default(),
                None,
                in_space,
            ))
            .child(rule(t));
    };
    let label = item
        .destination
        .as_deref()
        .and_then(|id| feed.actor(id))
        .map_or_else(|| "Reply".to_owned(), |space| space.name.clone());
    let mut body = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(5.0)
        .child(
            text(format!("{}  ·  {label}", feed.me.name))
                .font(t.ty.name)
                .color(t.text)
                .truncate(),
        )
        .child(text(item.text.clone()).font(t.ty.body).color(t.text).wrap());
    let retry = item.id.clone();
    let dismiss = item.id.clone();
    body = body
        .child(
            text(if item.queued {
                "Queued · Will retry when connected".to_owned()
            } else {
                error.clone()
            })
            .font(t.ty.small)
            .color(if item.queued { t.muted } else { t.danger })
            .wrap(),
        )
        .child(
            row()
                .gap(16.0)
                .child(
                    text("Retry")
                        .font(t.ty.small_strong)
                        .color(t.link)
                        .py(8.0)
                        .role("button")
                        .focusable(true)
                        .on_press(move |s: &mut State| link::send_submission(s, &retry)),
                )
                .child(
                    text("Dismiss")
                        .font(t.ty.small)
                        .color(t.muted)
                        .py(8.0)
                        .role("button")
                        .focusable(true)
                        .on_press(move |s: &mut State| s.dismiss_failed(&dismiss)),
                ),
        );
    row()
        .key(format!("sending/{}", item.id))
        .w_full()
        .gap(12.0)
        .px(gutter(t, phone))
        .py(14.0)
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(avatar(s, &feed.me, t.size.avatar, t))
        .child(body)
}

pub fn column_screen(s: &State, feed: &FeedState, kind: &FeedColumn, t: &Theme) -> El {
    match kind {
        FeedColumn::Latest => {
            let mut out = col().w_full();
            if !feed.writable_spaces().is_empty() {
                out = out.child(intake(s, feed, t, false, None));
            }
            out.child(feed_posts(
                s,
                feed.threads(None),
                t,
                false,
                "Nothing here yet.",
                None,
                None,
            ))
        }
        FeedColumn::Topic(topic_name) => {
            let mut out = col().w_full();
            if !feed.writable_spaces().is_empty() {
                out = out.child(intake(s, feed, t, false, None));
            }
            let Some(topic) = feed
                .topics
                .iter()
                .find(|tp| tp.name.eq_ignore_ascii_case(topic_name) || tp.id == *topic_name)
            else {
                return out.child(empty_note("This Topic is unavailable.", t));
            };
            out.child(feed_posts(
                s,
                feed.threads_in_topic(topic),
                t,
                false,
                "No Posts in this Topic yet.",
                None,
                Some(topic),
            ))
        }
        FeedColumn::Profile(id) => {
            let Some(actor) = feed.actor(id) else {
                return empty_note("This feed is unavailable.", t);
            };
            let mut out = col().w_full();
            if actor.is_space() {
                if actor.can_post {
                    out = out.child(intake(s, feed, t, false, Some(actor.id.clone())));
                } else {
                    out = out.child(
                        row()
                            .w_full()
                            .px(gutter(t, false))
                            .py(12.0)
                            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                            .child(
                                text("View only. Edit access is required to post or reply.")
                                    .font(t.ty.small)
                                    .color(t.muted),
                            ),
                    );
                }
                out.child(feed_posts(
                    s,
                    feed.threads(Some(id)),
                    t,
                    false,
                    "No Posts here yet.",
                    Some(id),
                    None,
                ))
            } else {
                if actor.id == feed.me.id && !feed.writable_spaces().is_empty() {
                    out = out.child(intake(s, feed, t, false, None));
                }
                out.child(feed_posts(
                    s,
                    feed.posts_by(id),
                    t,
                    false,
                    "No Posts yet.",
                    Some(id),
                    None,
                ))
            }
        }
        FeedColumn::Activity => activity(s, feed, t, false),
    }
}

fn gutter(t: &Theme, phone: bool) -> f32 {
    if phone { 16.0 } else { t.size.gutter }
}

fn feed_screen(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let mut out = col().w_full();
    if !feed.writable_spaces().is_empty() {
        out = out.child(intake(s, feed, t, phone, None));
    }
    timeline(out, s, feed, t, phone)
}

/// Append the active topic or latest threads and the pagination controls.
pub fn timeline(mut out: El, s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let active_topic_obj = s.active_topic.as_ref().and_then(|topic_name| {
        feed.topics
            .iter()
            .find(|tp| tp.name.eq_ignore_ascii_case(topic_name) || tp.id == *topic_name)
    });
    let list = if let Some(topic) = active_topic_obj
        && (s.net.is_none() || s.uses_deck())
    {
        feed.threads_in_topic(topic)
    } else {
        feed.threads(None)
    };
    let empty = if s.active_topic.is_some() {
        "No Posts in this Topic yet."
    } else {
        "Nothing here yet."
    };
    out = out.child(feed_posts(s, list, t, phone, empty, None, active_topic_obj));
    if feed.next_cursor.is_some() && s.net.is_some() {
        let loading = s.loading_more;
        out = out.child(
            row().w_full().py(20.0).center().child(
                row()
                    .key("feed/load-more")
                    .h(38.0)
                    .px(20.0)
                    .radius(10.0)
                    .center()
                    .border(1.0, t.line)
                    .hover_fill(t.raised)
                    .role("button")
                    .label("Load more posts")
                    .focusable(!loading)
                    .on_press(State::load_more)
                    .child(
                        text(if loading { "Loading…" } else { "Load more" })
                            .font(t.ty.small_strong)
                            .color(if loading { t.muted } else { t.text }),
                    ),
            ),
        );
    }
    out
}

/// The web's "What's new?" row at the top of a feed or Space.
pub fn intake(s: &State, feed: &FeedState, t: &Theme, phone: bool, space_id: Option<String>) -> El {
    row()
        .key("intake")
        .w_full()
        .px(gutter(t, phone))
        .py(16.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .role("button")
        .label("New post")
        .focusable(true)
        .on_press_tx(move |s: &mut State, tx| {
            s.open_new_composer(space_id.clone());
            tx.focus_when_shown("composer/input", false);
        })
        .child(avatar(s, &feed.me, t.size.avatar, t))
        .child(
            row()
                .grow(1.0)
                .min_h(40.0)
                .center_y()
                .child(text("What’s new?").font(t.ty.body).color(t.muted)),
        )
        .child(
            row()
                .min_h(38.0)
                .px(18.0)
                .radius(10.0)
                .center()
                .border(1.0, t.line)
                .hover_fill(t.raised)
                .child(text("Post").font(t.ty.body_strong).color(t.text)),
        )
}

fn posts(s: &State, list: Vec<&Post>, t: &Theme, phone: bool, empty: &str) -> El {
    posts_in_space(s, list, t, phone, empty, None)
}

/// Keep local rows below the composer and outside the server-backed virtual list.
fn feed_posts(
    s: &State,
    list: Vec<&Post>,
    t: &Theme,
    phone: bool,
    empty: &str,
    profile: Option<&str>,
    topic: Option<&feed_model::Topic>,
) -> El {
    let mut out = col().w_full();
    let mut sending = false;
    if let Some(feed) = &s.feed {
        for item in s.submissions().iter().rev() {
            if item.parent.is_none()
                && item.error.is_none()
                && profile
                    .is_none_or(|id| id == feed.me.id || Some(id) == item.destination.as_deref())
                && topic.is_none_or(|topic| {
                    let text = item.text.to_lowercase();
                    topic
                        .tags
                        .iter()
                        .any(|tag| text.contains(&format!("#{}", tag.to_lowercase())))
                })
            {
                out = out.child(submission(s, feed, item, t, phone));
                sending = true;
            }
        }
    }
    out.child(posts_in_space(
        s,
        list,
        t,
        phone,
        if sending { "" } else { empty },
        profile,
    ))
}

fn posts_in_space(
    s: &State,
    list: Vec<&Post>,
    t: &Theme,
    phone: bool,
    empty: &str,
    space_id: Option<&str>,
) -> El {
    let mut out = col().w_full().growth(GrowthSpec {
        spring: Spring::new(0.44, 0.04),
        ..GrowthSpec::default()
    });
    if list.is_empty() {
        return out.child(empty_note(empty, t));
    }
    if list.len() > 10
        && let Some(feed) = &s.feed
    {
        // Rows keep their identity and measured height when a new Post is prepended.
        let positions: std::collections::HashMap<_, _> = feed
            .posts
            .iter()
            .enumerate()
            .map(|(index, post)| (post.id.as_str(), index))
            .collect();
        let rows: Vec<_> = list
            .iter()
            .filter_map(|p| positions.get(p.id.as_str()).copied())
            .collect();
        if rows.len() == list.len() {
            let rows = std::rc::Rc::new(rows);
            let keys = rows.clone();
            let t = t.clone();
            let space = space_id.map(str::to_owned);
            // Rune anchors virtual lists to the previous first row on prepend.
            // At the top, reveal arrivals instead of scrolling past them.
            if s.near_feed_top() {
                out = out.no_scroll_anchor();
            }
            return out
                .key("feed/cards")
                .virtual_rows(
                    rows.len(),
                    185.0,
                    move |s: &State, i| {
                        let Some(post) = s.feed.as_ref().and_then(|feed| feed.posts.get(keys[i]))
                        else {
                            return "".into();
                        };
                        format!("feed-row/{}", post.id).into()
                    },
                    move |s: &State, i| {
                        let Some(post) = s.feed.as_ref().and_then(|feed| feed.posts.get(rows[i]))
                        else {
                            return el();
                        };
                        feed_row(s, post, &t, phone, space.as_deref())
                    },
                )
                .virtual_overscan(0.75, 0.25);
        }
    }
    for post in list {
        out = out.child(feed_row(s, post, t, phone, space_id));
    }
    out
}

fn feed_row(s: &State, post: &Post, t: &Theme, phone: bool, space_id: Option<&str>) -> El {
    let in_space = space_id.is_some_and(|id| id == post.destination.id);
    col()
        .key(format!("feed-row/{}", post.id))
        .w_full()
        .arrives_whole()
        .transition(Transition::offset(0.0, -14.0).combined(Transition::opacity()))
        .transition_motion(Spring::new(0.44, 0.04), Curve::tween(0.18, Easing::EASE_IN))
        .child(post_card(
            s,
            post,
            t,
            Place::Feed,
            phone,
            ThreadRail::default(),
            None,
            in_space,
        ))
        .child(rule(t))
}

fn empty_note(message: &str, t: &Theme) -> El {
    if message.is_empty() {
        return el();
    }
    col().w_full().py(48.0).px(24.0).items_center().child(
        text(message.to_owned())
            .font(t.ty.body)
            .color(t.muted)
            .wrap(),
    )
}

// ---------------------------------------------------------------------------
// Profile & Space
// ---------------------------------------------------------------------------

fn profile(s: &State, feed: &FeedState, t: &Theme, phone: bool, id: &str) -> El {
    let Some(actor) = feed.actor(id) else {
        return empty_note("This profile is unavailable.", t);
    };
    let g = gutter(t, phone);
    let mut info = col().gap(4.0).grow(1.0).shrink().min_w(0.0).child(
        row()
            .gap(6.0)
            .center_y()
            .child(
                text(actor.name.clone())
                    .font(t.ty.large_title)
                    .color(t.text)
                    .wrap(),
            )
            .child(if actor.verified {
                verified(t, 20.0)
            } else {
                el()
            }),
    );
    let kind = match actor.kind {
        ActorKind::Space if actor.home => "Home Space".to_owned(),
        ActorKind::Space => "Space".to_owned(),
        ActorKind::Agent => format!("@{} · Agent", actor.handle),
        ActorKind::App => "App".to_owned(),
        _ => format!("@{}", actor.handle),
    };
    info = info.child(text(kind).font(t.ty.meta).color(t.muted));
    if !actor.bio.is_empty() {
        info = info.child(
            text(actor.bio.clone())
                .font(t.ty.body)
                .color(t.text)
                .wrap()
                .mt(6.0),
        );
    }

    let mut page = col().w_full().child(
        row()
            .key("profile/header")
            .w_full()
            .px(g)
            .pt(24.0)
            .pb(16.0)
            .gap(16.0)
            .center_y()
            .child(info)
            .child(avatar(s, actor, if phone { 64.0 } else { 84.0 }, t)),
    );

    // Space & Person/Agent management actions (People, Edit, Spaces).
    if actor.is_space() {
        let can_manage = feed.can_manage_space(actor);
        let space_clone = actor.clone();
        let is_owner = feed.is_owner;
        let sid_people = actor.id.clone();
        let sname_people = actor.name.clone();
        let mut actions = row().w_full().px(g).pb(14.0).gap(8.0);
        if can_manage {
            actions = actions.child(
                row()
                    .key("profile/edit-space")
                    .h(34.0)
                    .px(14.0)
                    .radius(10.0)
                    .center()
                    .border(1.0, t.line)
                    .hover_fill(t.raised)
                    .role("button")
                    .label("Edit space")
                    .focusable(true)
                    .on_press_tx(move |s: &mut State, tx| {
                        s.modal = Some(Modal::SpaceEditor(Box::new(SpaceEditorState::edit_space(
                            &space_clone,
                            is_owner,
                        ))));
                        tx.focus_when_shown("space-ed/name", false);
                    })
                    .child(text("Edit").font(t.ty.small_strong).color(t.text)),
            );
        }
        actions = actions.child(
            row()
                .key("profile/space-people")
                .h(34.0)
                .px(14.0)
                .gap(6.0)
                .radius(10.0)
                .center()
                .border(1.0, t.line)
                .hover_fill(t.raised)
                .role("button")
                .label(format!("People in {}", actor.name))
                .focusable(true)
                .on_press(move |s: &mut State| {
                    s.open_space_people(&sid_people, &sname_people, can_manage);
                })
                .child(icon(&glyphs::PROFILE, 14.0).color(t.muted))
                .child(text("People").font(t.ty.small_strong).color(t.text)),
        );
        page = page.child(actions);
    } else if matches!(actor.kind, ActorKind::Person | ActorKind::Agent)
        && (feed.is_owner || feed.spaces().iter().any(|sp| feed.can_manage_space(sp)))
    {
        let aid = actor.id.clone();
        let aname = actor.name.clone();
        let is_agent = actor.kind == ActorKind::Agent;
        page = page.child(
            row().w_full().px(g).pb(14.0).gap(8.0).child(
                row()
                    .key("profile/actor-spaces")
                    .h(34.0)
                    .px(14.0)
                    .gap(6.0)
                    .radius(10.0)
                    .center()
                    .border(1.0, t.line)
                    .hover_fill(t.raised)
                    .role("button")
                    .label(format!("Spaces for {}", actor.name))
                    .focusable(true)
                    .on_press(move |s: &mut State| {
                        s.open_actor_spaces(&aid, &aname, is_agent);
                    })
                    .child(icon(&glyphs::SPACES, 14.0).color(t.muted))
                    .child(text("Spaces").font(t.ty.small_strong).color(t.text)),
            ),
        );
    }

    // Space links.
    if actor.is_space() && !actor.links.is_empty() {
        let mut link_row = row().w_full().px(g).pb(12.0).gap(8.0).wrap();
        for href in &actor.links {
            let url = href.clone();
            let shown = href
                .strip_prefix("https://")
                .or_else(|| href.strip_prefix("http://"))
                .unwrap_or(href)
                .trim_end_matches('/')
                .to_owned();
            link_row = link_row.child(
                row()
                    .h(30.0)
                    .px(10.0)
                    .gap(5.0)
                    .center_y()
                    .radius(99.0)
                    .fill(t.raised)
                    .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                    .role("link")
                    .label(shown.clone())
                    .focusable(true)
                    .on_press_tx(move |_: &mut State, tx| {
                        tx.open_url(&url).ok();
                    })
                    .child(icon(&glyphs::LINK, 13.0).color(t.link))
                    .child(text(shown).font(t.ty.tiny).color(t.link).truncate()),
            );
        }
        page = page.child(link_row);
    }

    // Space other Zo resources (chips on profile).
    if actor.is_space() {
        let other_res: Vec<&SpaceResource> = actor
            .resources
            .iter()
            .filter(|r| !matches!(r.resource_type.as_str(), "website" | "file" | "folder"))
            .collect();
        if !other_res.is_empty() {
            let mut chips = row().w_full().px(g).pb(12.0).gap(8.0).wrap();
            for res in other_res {
                let (kind_label, glyph) = zo_resource_meta(Some(&res.resource_type));
                let href = res.href.clone();
                let label = res.label.clone();
                chips = chips.child(
                    row()
                        .key(format!("sres/chip/{}", res.id))
                        .h(30.0)
                        .px(10.0)
                        .gap(5.0)
                        .center_y()
                        .radius(99.0)
                        .fill(t.raised)
                        .hover_fill(Theme::mix(t.text, 0.08, t.raised))
                        .role("button")
                        .label(format!("{} · {kind_label}", res.label))
                        .focusable(true)
                        .on_press_tx(move |s: &mut State, tx| {
                            if let Some(url) = &href
                                && url.starts_with("https://")
                            {
                                tx.open_url(url).ok();
                            } else {
                                s.show_notice(format!("{label} opens in Zo."));
                            }
                        })
                        .child(icon(glyph, 13.0).color(t.muted))
                        .child(text(res.label.clone()).font(t.ty.tiny).color(t.text))
                        .child(
                            text(format!("· {kind_label}"))
                                .font(t.ty.tiny)
                                .color(t.muted),
                        ),
                );
            }
            page = page.child(chips);
        }
    }

    // Tabs row (Space: Posts / Media / Files / Websites; Person/Agent: Posts / Replies / Media).
    let tab_items: &[(ProfileTab, &str)] = if actor.is_space() {
        &[
            (ProfileTab::Posts, "Posts"),
            (ProfileTab::Media, "Media"),
            (ProfileTab::Files, "Files"),
            (ProfileTab::Websites, "Websites"),
        ]
    } else {
        &[
            (ProfileTab::Posts, "Posts"),
            (ProfileTab::Replies, "Replies"),
            (ProfileTab::Media, "Media"),
        ]
    };
    let active_tab = if tab_items.iter().any(|(tab, _)| *tab == s.profile_tab) {
        s.profile_tab
    } else {
        ProfileTab::Posts
    };
    let mut tabs = row()
        .key("profile/tabs")
        .w_full()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line);
    for &(tab, label) in tab_items {
        let on = tab == active_tab;
        tabs = tabs.child(
            col()
                .key(format!("profile/tab/{label}"))
                .grow(1.0)
                .h(44.0)
                .center()
                .border_sides([0.0, 0.0, if on { 2.0 } else { 0.0 }, 0.0], t.text)
                .role("tab")
                .label(label)
                .checked(on)
                .focusable(true)
                .on_press(move |s: &mut State| s.profile_tab = tab)
                .child(
                    text(label)
                        .font(if on { t.ty.body_strong } else { t.ty.body })
                        .color(if on { t.text } else { t.muted }),
                ),
        );
    }
    page = page.child(tabs);

    // Tab content.
    match active_tab {
        ProfileTab::Posts => {
            if actor.is_space() {
                if actor.can_post {
                    page = page.child(intake(s, feed, t, phone, Some(actor.id.clone())));
                } else {
                    page = page.child(
                        row()
                            .w_full()
                            .px(g)
                            .py(12.0)
                            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                            .child(
                                text("View only. Edit access is required to post or reply.")
                                    .font(t.ty.small)
                                    .color(t.muted),
                            ),
                    );
                }
                page.child(feed_posts(
                    s,
                    feed.threads(Some(id)),
                    t,
                    phone,
                    "No Posts here yet.",
                    Some(id),
                    None,
                ))
            } else {
                if actor.id == feed.me.id && !feed.writable_spaces().is_empty() {
                    page = page.child(intake(s, feed, t, phone, None));
                }
                page.child(feed_posts(
                    s,
                    feed.root_posts_by(id),
                    t,
                    phone,
                    "No Posts yet.",
                    Some(id),
                    None,
                ))
            }
        }
        ProfileTab::Replies => {
            page.child(posts(s, feed.replies_by(id), t, phone, "No replies yet."))
        }
        ProfileTab::Media => {
            let scoped: Vec<&Post> = if actor.is_space() {
                feed.threads(Some(id))
            } else {
                feed.posts_by(id)
            };
            let media_posts: Vec<&Post> = scoped
                .into_iter()
                .filter(|p| p.attachments().any(|a| a.is_image() || a.is_video()))
                .collect();
            page.child(posts(s, media_posts, t, phone, "No media yet."))
        }
        ProfileTab::Files => {
            let zo_files: Vec<&SpaceResource> = actor
                .resources
                .iter()
                .filter(|r| matches!(r.resource_type.as_str(), "file" | "folder"))
                .collect();
            let file_posts: Vec<&Post> = feed
                .threads(Some(id))
                .into_iter()
                .filter(|p| p.attachments().any(|a| !a.is_image() && !a.is_video()))
                .collect();
            if !zo_files.is_empty() {
                page = page.child(space_resource_list(&zo_files, t, phone));
            }
            if file_posts.is_empty() && zo_files.is_empty() {
                page.child(empty_note("No files yet.", t))
            } else if file_posts.is_empty() {
                page
            } else {
                page.child(posts(s, file_posts, t, phone, ""))
            }
        }
        ProfileTab::Websites => {
            let sites: Vec<&SpaceResource> = actor
                .resources
                .iter()
                .filter(|r| r.resource_type == "website")
                .collect();
            if sites.is_empty() {
                page.child(empty_note("No websites yet.", t))
            } else {
                page.child(space_resource_list(&sites, t, phone))
            }
        }
    }
}

fn space_resource_list(resources: &[&SpaceResource], t: &Theme, phone: bool) -> El {
    let g = gutter(t, phone);
    let mut list = col().w_full();
    for res in resources {
        let (kind_label, glyph) = zo_resource_meta(Some(&res.resource_type));
        let mut sub = vec![kind_label.to_owned()];
        if let Some(d) = &res.detail
            && !d.is_empty()
        {
            sub.push(d.clone());
        }
        let href = res.href.clone();
        let label = res.label.clone();
        list = list.child(
            row()
                .key(format!("sres/row/{}", res.id))
                .w_full()
                .px(g)
                .py(12.0)
                .gap(12.0)
                .center_y()
                .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                .hover_fill(t.hover)
                .role("button")
                .label(res.label.clone())
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| {
                    if let Some(url) = &href
                        && url.starts_with("https://")
                    {
                        tx.open_url(url).ok();
                    } else {
                        s.notice = Some(format!("{label} opens in Zo."));
                    }
                })
                .child(
                    row()
                        .size(36.0, 36.0)
                        .radius(9.0)
                        .center()
                        .fill(t.raised)
                        .child(icon(glyph, 18.0).color(t.text)),
                )
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(1.0)
                        .child(
                            text(res.label.clone())
                                .font(t.ty.name)
                                .color(t.text)
                                .truncate(),
                        )
                        .child(
                            text(sub.join(" · "))
                                .font(t.ty.small)
                                .color(t.muted)
                                .truncate(),
                        ),
                )
                .child(icon(&glyphs::ARROW, 18.0).color(t.muted)),
        );
    }
    list
}

// ---------------------------------------------------------------------------
// Thread (full conversation with connector lines + inline reply composer)
// ---------------------------------------------------------------------------

fn thread(s: &State, feed: &FeedState, t: &Theme, phone: bool, id: &str) -> El {
    let loaded = s
        .loaded_thread
        .as_ref()
        .filter(|th| th.root.id == id || th.post.id == id);

    let (root, replies): (&Post, Vec<&Post>) = if let Some(th) = loaded {
        (&th.root, th.replies.iter().collect())
    } else if let Some(post) = feed.post(id) {
        (post, feed.replies(&post.root_id))
    } else if s.thread_loading {
        return empty_note("Loading thread…", t);
    } else {
        return empty_note("This Post is unavailable.", t);
    };

    let replying_to_root = root.destination.can_post
        && s.reply
            .as_ref()
            .is_some_and(|r| r.open && r.parent_id == root.id);

    let mut list = col().w_full().child(post_card(
        s,
        root,
        t,
        Place::Focus,
        phone,
        ThreadRail {
            incoming: false,
            continues: !replies.is_empty() || replying_to_root,
        },
        None,
        false,
    ));

    if replying_to_root {
        list = list.child(composer::inline_reply_editor(
            s,
            feed,
            root,
            t,
            phone,
            !replies.is_empty(),
        ));
    } else if !root.destination.can_post {
        let gutter = if phone { 16.0 } else { t.size.gutter };
        list = list.child(
            row().w_full().px(gutter).py(10.0).child(
                text("View only. Edit access is required to post or reply.")
                    .font(t.ty.small)
                    .color(t.muted),
            ),
        );
    }

    let mut sending = false;
    for item in s.submissions() {
        if item.error.is_none() && item.parent.as_deref() == Some(&root.id) {
            list = list.child(submission(s, feed, item, t, phone));
            sending = true;
        }
    }
    if replies.is_empty() {
        if s.thread_loading {
            list = list.child(empty_note("Loading replies…", t));
        } else if !replying_to_root && !sending {
            list = list.child(empty_note("No replies yet.", t));
        }
        return list;
    }

    let len = replies.len();
    let mut stack = col().w_full().growth(GrowthSpec {
        spring: Spring::new(0.40, 0.04),
        ..GrowthSpec::default()
    });
    if len > 10 && loaded.is_some() {
        let t = t.clone();
        stack = stack
            .key("thread/cards")
            .virtual_rows(
                len,
                145.0,
                |s: &State, i| {
                    let Some(reply) = s.loaded_thread.as_ref().and_then(|th| th.replies.get(i))
                    else {
                        return "".into();
                    };
                    format!("reply-row/{}", reply.id).into()
                },
                move |s: &State, i| {
                    let (Some(feed), Some(th)) = (&s.feed, &s.loaded_thread) else {
                        return el();
                    };
                    let Some(reply) = th.replies.get(i) else {
                        return el();
                    };
                    reply_row(s, feed, &th.root, reply, i + 1 == len, &t, phone)
                },
            )
            .virtual_overscan(0.75, 0.25);
    } else {
        for (i, reply) in replies.iter().enumerate() {
            stack = stack.child(reply_row(s, feed, root, reply, i + 1 == len, t, phone));
        }
    }
    list.child(stack)
}

fn reply_row(
    s: &State,
    feed: &FeedState,
    root: &Post,
    reply: &Post,
    last: bool,
    t: &Theme,
    phone: bool,
) -> El {
    let replying_here = root.destination.can_post
        && s.reply
            .as_ref()
            .is_some_and(|r| r.open && r.parent_id == reply.id);
    let replying_to = reply
        .parent_id
        .as_deref()
        .filter(|pid| *pid != root.id)
        .and_then(|pid| {
            s.loaded_thread
                .as_ref()
                .filter(|thread| thread.root.id == root.id)
                .into_iter()
                .flat_map(|thread| &thread.replies)
                .find(|other| other.id == pid)
                .map(|other| other.author.name.as_str())
                .or_else(|| feed.post(pid).map(|p| p.author.name.as_str()))
        });
    let rail = ThreadRail {
        incoming: true,
        continues: !last || replying_here,
    };
    let mut reply_row = col()
        .key(format!("reply-row/{}", reply.id))
        .w_full()
        .arrives_whole()
        .transition(Transition::offset(0.0, 10.0).combined(Transition::opacity()))
        .transition_motion(Spring::new(0.40, 0.04), Curve::tween(0.16, Easing::EASE_IN))
        .child(post_card(
            s,
            reply,
            t,
            Place::Reply,
            phone,
            rail,
            replying_to,
            false,
        ));
    if replying_here {
        reply_row = reply_row.child(composer::inline_reply_editor(
            s, feed, reply, t, phone, !last,
        ));
    }
    for item in s.submissions() {
        if item.error.is_none() && item.parent.as_deref() == Some(&reply.id) {
            reply_row = reply_row.child(submission(s, feed, item, t, phone));
        }
    }
    if last {
        reply_row = reply_row.child(rule(t));
    }

    reply_row
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

fn activity_title_spans(n: &Notification, title: &str, t: &Theme) -> Vec<rune::Span> {
    let mut spans = Vec::new();
    if let Some(actor) = n.actor.as_ref().map(|a| a.name.trim())
        && !actor.is_empty()
        && title
            .strip_prefix(actor)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
    {
        spans.push(t.mention_span(0, actor.len()));
    }
    if matches!(
        n.kind.as_str(),
        "post.mention" | "post.created" | "space.added" | "post.like" | "post.new"
    ) && let Some(space) = n.space_name.as_deref().map(str::trim)
        && !space.is_empty()
        && let Some(prefix) = title.strip_suffix(space)
        && prefix.ends_with(' ')
    {
        spans.push(t.mention_span(prefix.len(), title.len()));
    }
    spans
}

fn activity_body_spans(
    feed: &FeedState,
    n: &Notification,
    body: &str,
    t: &Theme,
) -> Vec<rune::Span> {
    let mut fallback = Vec::new();
    let ranges = n.body_mentions.as_deref().unwrap_or_else(|| {
        // Older adapters expand @handles into plain names. Only recover names
        // tagged on this post, never arbitrary matches from the whole directory.
        if let Some(post) = n.post_id.as_deref().and_then(|id| feed.post(id)) {
            for tag in &post.tags {
                if tag.name.is_empty() {
                    continue;
                }
                for (start, name) in body.match_indices(&tag.name) {
                    let end = start + name.len();
                    if !body[..start].ends_with(char::is_alphanumeric)
                        && !body[end..].starts_with(char::is_alphanumeric)
                    {
                        fallback.push((start, end));
                    }
                }
            }
        }
        fallback.extend(composer::recognized_tag_ranges(
            body,
            |h| feed.actor_by_handle(h).is_some(),
            |_| false,
        ));
        fallback.sort_unstable_by_key(|&(start, end)| (start, std::cmp::Reverse(end)));
        &fallback
    });
    let mut last = 0;
    ranges
        .iter()
        .filter_map(|&(start, end)| {
            if start < last || start >= end || body.get(start..end).is_none() {
                return None;
            }
            last = end;
            Some(t.mention_span(start, end))
        })
        .collect()
}

#[test]
fn activity_uses_post_highlights_and_handles_older_notifications() {
    let state = State::sample();
    let feed = state.feed.as_ref().unwrap();
    let t = Theme::new(true);
    let mut note = feed.notifications[0].clone();
    let title = note.display_title();
    let person = note.actor.as_ref().unwrap().name.len();
    let space = title.len() - note.space_name.as_ref().unwrap().len();
    assert_eq!(
        activity_title_spans(&note, &title, &t),
        vec![
            t.mention_span(0, person),
            t.mention_span(space, title.len()),
        ]
    );
    note.title = "Alex Rivera replied to your post".into();
    note.kind = "post.reply".into();
    assert_eq!(note.display_title(), "Alex Rivera replied to you");

    note.post_id = None;
    note.body_mentions = Some(vec![(1, 3), (5, 9), (8, 12), (10, 200)]);
    assert_eq!(
        activity_body_spans(feed, &note, "👋 Home again", &t),
        vec![t.mention_span(5, 9)]
    );
    note.body_mentions = None;
    assert_eq!(
        activity_body_spans(feed, &note, "@home mail@home.test", &t),
        vec![t.mention_span(0, 5)]
    );
}

fn activity(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let mut list = col().w_full().growth(GrowthSpec {
        spring: Spring::new(0.40, 0.04),
        ..GrowthSpec::default()
    });
    let enter_transition = Transition::offset(0.0, -10.0).combined(Transition::opacity());
    let items: Vec<&feed_model::Notification> = feed
        .notifications
        .iter()
        .filter(|n| match s.activity_filter {
            ActivityFilter::All => true,
            ActivityFilter::Unread => !n.read && !s.read_notifications.contains(&n.id),
        })
        .collect();
    if items.is_empty() {
        let msg = if s.activity_filter == ActivityFilter::Unread {
            "You’re all caught up."
        } else {
            "No activity yet."
        };
        return list.child(empty_note(msg, t));
    }
    for n in items {
        let is_read = n.read || s.read_notifications.contains(&n.id);
        let post_id = n.post_id.clone();
        let space_id = n.space_actor_id.clone();
        let nid = n.id.clone();
        let mut meta = vec![feed.studio_name.clone()];
        if let Some(sn) = &n.space_name
            && !sn.is_empty()
        {
            meta.push(sn.clone());
        } else if let Some(post) = n.post_id.as_deref().and_then(|id| feed.post(id)) {
            meta.push(post.destination.name.clone());
        }
        meta.push(relative_time(&n.created_at, s.now_ms));
        let title = n.display_title();
        let mut lines = col().grow(1.0).shrink().min_w(0.0).gap(2.0).child(
            text(title.clone())
                .spans(activity_title_spans(n, &title, t))
                .font(rune::TextStyle {
                    line_height: 20.0,
                    weight: if is_read { 500.0 } else { 600.0 },
                    ..t.ty.body
                })
                .color(t.text)
                .wrap(),
        );
        if let Some(body) = &n.body {
            lines = lines.child(
                text(body.clone())
                    .spans(activity_body_spans(feed, n, body, t))
                    .font(rune::TextStyle {
                        size: 14.0,
                        line_height: 19.0,
                        ..t.ty.body
                    })
                    .color(t.text.alpha(0.85))
                    .max_lines(2),
            );
        }
        lines = lines.child(text(meta.join(" · ")).font(t.ty.small).color(t.muted));
        let badge_actor = n.actor.as_ref().or(n.visual_actor.as_ref());
        let leading = match badge_actor {
            Some(a) => avatar(s, a, t.size.avatar, t),
            None => row()
                .size(t.size.avatar, t.size.avatar)
                .radius(t.size.avatar / 2.0)
                .center()
                .fill(t.raised)
                .child(icon(&glyphs::BELL, 18.0).color(t.muted)),
        };
        let mut item = row()
            .key(format!("activity/{}", n.id))
            .w_full()
            .arrives_whole()
            .transition(enter_transition.clone())
            .transition_motion(
                Spring::new(0.40, 0.04),
                Curve::tween(0.16, Easing::EASE_IN),
            )
            .px(gutter(t, phone))
            .py(16.0)
            .gap(14.0)
            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
            .role("button")
            .label(title)
            .focusable(true)
            .hover_fill(t.hover)
            .child(leading)
            .child(lines);
        if !is_read {
            item = item.child(
                col()
                    .h_full()
                    .center()
                    .child(el().size(8.0, 8.0).radius(4.0).fill(t.link)),
            );
        }
        item = item.on_press(move |s: &mut State| {
            if !is_read {
                s.mark_notification_read(Some(&nid));
            }
            if let Some(id) = &post_id {
                let root = s
                    .feed
                    .as_ref()
                    .and_then(|f| f.post(id))
                    .map_or_else(|| id.clone(), |p| p.root_id.clone());
                s.open_thread(&root);
            } else if let Some(sid) = &space_id {
                s.go(Route::Profile(sid.clone()));
            }
        });
        list = list.child(item);
    }
    list
}

// ---------------------------------------------------------------------------
// Spaces, Contacts, Search
// ---------------------------------------------------------------------------

fn actor_row(s: &State, actor: &Actor, subtitle: String, t: &Theme, phone: bool, key: &str) -> El {
    let id = actor.id.clone();
    let is_you = s.feed.as_ref().is_some_and(|f| f.me.id == actor.id);
    let mut name = row().gap(6.0).center_y().child(
        text(actor.name.clone())
            .font(t.ty.name)
            .color(t.text)
            .truncate(),
    );
    if is_you {
        name = name.child(text("(you)").font(t.ty.small).color(t.muted));
    }
    if actor.verified {
        name = name.child(verified(t, 16.0));
    }
    let mut info = col().grow(1.0).shrink().min_w(0.0).gap(1.0).child(name);
    if !subtitle.is_empty() {
        info = info.child(text(subtitle).font(t.ty.small).color(t.muted).truncate());
    }
    row()
        .key(format!("{key}/{}", actor.id))
        .w_full()
        .px(gutter(t, phone))
        .py(12.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .role("button")
        .label(actor.name.clone())
        .focusable(true)
        .hover_fill(t.hover)
        .on_press(move |s: &mut State| s.go(Route::Profile(id.clone())))
        .child(avatar(s, actor, t.size.avatar, t))
        .child(info)
        .child(icon(&glyphs::ARROW, 18.0).color(t.muted))
}

fn spaces(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let q = s.spaces_filter.text.trim().to_lowercase();
    let mut list = col().w_full().child(
        col().w_full().px(gutter(t, phone)).py(12.0).child(
            row()
                .key("spaces/search")
                .w_full()
                .h(40.0)
                .px(12.0)
                .gap(8.0)
                .center_y()
                .radius(12.0)
                .fill(t.raised)
                .child(icon(&glyphs::SEARCH, 16.0).color(t.muted))
                .child(
                    text_input(&s.spaces_filter, t.ty.body)
                        .key("spaces/search/input")
                        .single_line()
                        .label("Search spaces")
                        .placeholder("Search spaces", t.muted)
                        .color(t.text)
                        .grow(1.0)
                        .on_edit(|s: &mut State| &mut s.spaces_filter),
                ),
        ),
    );
    let shown: Vec<&Actor> = feed
        .spaces()
        .into_iter()
        .filter(|sp| {
            q.is_empty()
                || sp.name.to_lowercase().contains(&q)
                || sp.bio.to_lowercase().contains(&q)
        })
        .collect();
    if shown.is_empty() {
        return list.child(empty_note("No matching Spaces.", t));
    }
    for space in shown {
        list = list.child(actor_row(s, space, space.bio.clone(), t, phone, "spaces"));
    }
    list
}

fn contacts(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let q = s.contacts_filter.text.trim().to_lowercase();
    let mut list = col().w_full().child(
        col().w_full().px(gutter(t, phone)).py(12.0).child(
            row()
                .key("contacts/search")
                .w_full()
                .h(40.0)
                .px(12.0)
                .gap(8.0)
                .center_y()
                .radius(12.0)
                .fill(t.raised)
                .child(icon(&glyphs::SEARCH, 16.0).color(t.muted))
                .child(
                    text_input(&s.contacts_filter, t.ty.body)
                        .key("contacts/search/input")
                        .single_line()
                        .label("Search contacts")
                        .placeholder("Search contacts", t.muted)
                        .color(t.text)
                        .grow(1.0)
                        .on_edit(|s: &mut State| &mut s.contacts_filter),
                ),
        ),
    );
    let shown: Vec<&Actor> = feed
        .contacts()
        .into_iter()
        .filter(|a| {
            q.is_empty()
                || a.name.to_lowercase().contains(&q)
                || a.handle.to_lowercase().contains(&q)
        })
        .collect();

    // External channel contacts (iMessage, WhatsApp, Slack) — owner-only management & linking.
    let mut ext_contacts: Vec<&feed_model::ChannelContactSummary> = if feed.is_owner {
        feed.channel_contacts
            .iter()
            .filter(|c| {
                let h = c.handle.trim().to_lowercase();
                h != "me" && h != "__owner__"
            })
            .filter(|c| {
                q.is_empty()
                    || c.display_name.to_lowercase().contains(&q)
                    || c.handle.to_lowercase().contains(&q)
                    || c.phone
                        .as_deref()
                        .is_some_and(|p| p.to_lowercase().contains(&q))
                    || c.email
                        .as_deref()
                        .is_some_and(|e| e.to_lowercase().contains(&q))
            })
            .collect()
    } else {
        Vec::new()
    };

    if shown.is_empty() && ext_contacts.is_empty() {
        return list.child(empty_note("No matching contacts.", t));
    }

    for actor in shown {
        let subtitle = if actor.is_agent() {
            let mut parts = vec![format!("@{}", actor.handle)];
            if let Some(loc) = actor.agent_location.as_deref().filter(|s| !s.is_empty()) {
                parts.push(loc.to_owned());
            } else {
                parts.push("Agent".to_owned());
            }
            if actor.connected_now {
                parts.push("Online".to_owned());
            }
            parts.join(" · ")
        } else {
            format!("@{}", actor.handle)
        };
        list = list.child(actor_row(s, actor, subtitle, t, phone, "contacts"));
    }

    if feed.is_owner {
        ext_contacts.sort_by(|a, b| {
            let a_you = a.linked_person_id.as_deref() == Some(feed.me.id.as_str());
            let b_you = b.linked_person_id.as_deref() == Some(feed.me.id.as_str());
            b_you.cmp(&a_you).then_with(|| {
                a.display_name
                    .to_lowercase()
                    .cmp(&b.display_name.to_lowercase())
            })
        });
        if !ext_contacts.is_empty() {
            list = list.child(
                text("Channel contacts")
                    .font(t.ty.section)
                    .color(t.muted)
                    .px(gutter(t, phone))
                    .pt(18.0)
                    .pb(6.0),
            );
            for c in ext_contacts {
                let kind_label = match c.channel_kind.as_str() {
                    "imessage" => "iMessage",
                    "whatsapp" => "WhatsApp",
                    "slack" => "Slack",
                    other => other,
                };
                let mut details = vec![kind_label.to_owned()];
                if let Some(phone_no) = &c.phone
                    && !phone_no.is_empty()
                {
                    details.push(phone_no.clone());
                } else if !c.handle.is_empty() {
                    details.push(c.handle.clone());
                }
                if let Some(email) = &c.email
                    && !email.is_empty()
                    && details.last().map(String::as_str) != Some(email.as_str())
                {
                    details.push(email.clone());
                }
                let detail_line = details.join(" · ");
                let is_you = c.linked_person_id.as_deref() == Some(feed.me.id.as_str());
                let linked_other = !is_you && c.linked_person_id.is_some();

                let mut name_row = row().gap(6.0).center_y().child(
                    text(c.display_name.clone())
                        .font(t.ty.name)
                        .color(t.text)
                        .truncate(),
                );
                if is_you {
                    name_row = name_row.child(text("(you)").font(t.ty.small).color(t.muted));
                } else if linked_other {
                    let badge_label = match &c.linked_person_name {
                        Some(name) => format!("Workspace · {name}"),
                        None => "Workspace".into(),
                    };
                    name_row = name_row.child(
                        row()
                            .px(7.0)
                            .py(2.0)
                            .radius(99.0)
                            .fill(Theme::mix(t.success, 0.16, t.canvas))
                            .child(text(badge_label).font(t.ty.tiny).color(t.success)),
                    );
                } else {
                    name_row = name_row.child(
                        row()
                            .px(7.0)
                            .py(2.0)
                            .radius(99.0)
                            .fill(t.raised)
                            .child(text("Guest").font(t.ty.tiny).color(t.muted)),
                    );
                }

                let mut row_el = row()
                    .key(format!("contacts/channel/{}", c.id))
                    .w_full()
                    .px(gutter(t, phone))
                    .py(10.0)
                    .gap(12.0)
                    .center_y()
                    .child(
                        row()
                            .size(38.0, 38.0)
                            .radius(19.0)
                            .center()
                            .fill(t.raised)
                            .child(
                                text(
                                    c.display_name
                                        .chars()
                                        .next()
                                        .unwrap_or('?')
                                        .to_uppercase()
                                        .to_string(),
                                )
                                .font(t.ty.small_strong)
                                .color(t.text),
                            ),
                    )
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(2.0)
                            .child(name_row)
                            .child(
                                text(detail_line.clone())
                                    .font(t.ty.small)
                                    .color(t.muted)
                                    .truncate(),
                            ),
                    );

                if !is_you {
                    let cid = c.id.clone();
                    let cname = c.display_name.clone();
                    let cdetail = detail_line;
                    row_el = row_el.child(
                        row()
                            .key(format!("contacts/channel/{}/link", c.id))
                            .h(30.0)
                            .px(12.0)
                            .radius(8.0)
                            .center()
                            .fill(t.raised)
                            .hover_fill(t.hover)
                            .role("button")
                            .label(if linked_other { "Unlink" } else { "Link" })
                            .focusable(true)
                            .on_press(move |s: &mut State| {
                                if linked_other {
                                    s.link_channel_contact(&cid, None);
                                } else {
                                    s.open_link_channel_contact(&cid, &cname, &cdetail);
                                }
                            })
                            .child(
                                text(if linked_other { "Unlink" } else { "Link" })
                                    .font(t.ty.tiny)
                                    .color(t.text),
                            ),
                    );
                }
                list = list.child(row_el).child(rule(t));
            }
        }
    }
    list
}

fn channel_detail(s: &State, feed: &FeedState, channel_id: &str, t: &Theme, phone: bool) -> El {
    let g = gutter(t, phone);
    let Some(ch) = feed.channels.iter().find(|c| c.id == channel_id) else {
        return empty_note("This channel was removed.", t);
    };
    let status_color = match ch.status.as_str() {
        "connected" => rune::color::hex("#22c55e").unwrap_or(t.success),
        "paused" => t.muted,
        _ => rune::color::hex("#f59e0b").unwrap_or(t.warning),
    };
    let status_label = match ch.status.as_str() {
        "connected" => "Connected",
        "paused" => "Paused",
        "offline" => "Offline",
        _ => "Waiting for relay setup",
    };
    let kind_label = match ch.kind.as_str() {
        "imessage" => "iMessage",
        "whatsapp" => "WhatsApp",
        "slack" => "Slack",
        other => other,
    };

    let edit_id = ch.id.clone();
    let tag_edit_id = ch.id.clone();
    let pause_id = ch.id.clone();
    let del_id = ch.id.clone();
    let mut header_card = col()
        .w_full()
        .padding(16.0)
        .gap(10.0)
        .radius(16.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(crate::avatar::channel_badge(&ch.kind, 22.0))
                .child(el().size(8.0, 8.0).radius(4.0).fill(status_color))
                .child(text(status_label).font(t.ty.small_strong).color(t.text))
                .child(text("·").font(t.ty.small).color(t.muted))
                .child(text(kind_label).font(t.ty.small).color(t.muted))
                .child(el().grow(1.0))
                .child(
                    row()
                        .key(format!("channel/{}/tag", ch.id))
                        .px(9.0)
                        .py(3.0)
                        .radius(99.0)
                        .fill(t.mention_bg)
                        .hover_fill(t.mention_hover)
                        .role("button")
                        .label(format!("Edit trigger tag {}", ch.trigger_tag))
                        .focusable(feed.is_owner)
                        .on_press(move |s: &mut State| {
                            if s.feed.as_ref().is_some_and(|f| f.is_owner) {
                                s.open_edit_channel(&tag_edit_id);
                            }
                        })
                        .child(
                            text(ch.trigger_tag.clone())
                                .font(t.ty.small_strong)
                                .color(t.link),
                        ),
                ),
        )
        .child(
            col()
                .w_full()
                .gap(4.0)
                .child(
                    text(format!(
                        "Primary agent: {}{}",
                        ch.agent_name,
                        ch.fallback_agent_name
                            .as_deref()
                            .map(|f| format!(" · Fallback: {f}"))
                            .unwrap_or_default()
                    ))
                    .font(t.ty.body)
                    .color(t.text)
                    .wrap(),
                )
                .child(
                    text(if let Some(host) = &ch.host_name {
                        format!("Relay host: {host}")
                    } else if let Some(team) = &ch.team_name {
                        format!("Slack workspace: {team}")
                    } else {
                        "Run pronto-channel on your Mac or configure Slack Events to connect."
                            .into()
                    })
                    .font(t.ty.small)
                    .color(t.muted)
                    .wrap(),
                ),
        );

    if feed.is_owner {
        header_card = header_card.child(
            row()
                .w_full()
                .mt(4.0)
                .gap(8.0)
                .child(
                    row()
                        .key(format!("channel/{}/edit", ch.id))
                        .h(34.0)
                        .px(12.0)
                        .radius(10.0)
                        .center()
                        .fill(t.text)
                        .hover_fill(Theme::mix(t.canvas, 0.14, t.text))
                        .role("button")
                        .label("Edit tag & agents")
                        .focusable(true)
                        .on_press(move |s: &mut State| s.open_edit_channel(&edit_id))
                        .child(
                            text("Edit tag & agents")
                                .font(t.ty.small_strong)
                                .color(t.canvas),
                        ),
                )
                .child(
                    row()
                        .key(format!("channel/{}/pause", ch.id))
                        .h(34.0)
                        .px(12.0)
                        .radius(10.0)
                        .center()
                        .fill(t.raised)
                        .hover_fill(t.hover)
                        .role("button")
                        .label(if ch.paused { "Resume" } else { "Pause" })
                        .focusable(true)
                        .on_press(move |s: &mut State| s.toggle_channel_paused(&pause_id))
                        .child(
                            text(if ch.paused { "Resume" } else { "Pause" })
                                .font(t.ty.small_strong)
                                .color(t.text),
                        ),
                )
                .child(
                    row()
                        .key(format!("channel/{}/delete", ch.id))
                        .h(34.0)
                        .px(12.0)
                        .radius(10.0)
                        .center()
                        .fill(Theme::mix(t.danger, 0.12, t.canvas))
                        .hover_fill(Theme::mix(t.danger, 0.20, t.canvas))
                        .role("button")
                        .label("Remove channel")
                        .focusable(true)
                        .on_press(move |s: &mut State| s.delete_channel(&del_id))
                        .child(text("Remove").font(t.ty.small_strong).color(t.danger)),
                ),
        );
    }

    let mut page = col().w_full().px(g).py(16.0).gap(14.0).child(header_card);

    if feed.is_owner {
        if ch.kind == "imessage" && (s.mac_channels.supported || ch.connected_now) {
            page = page
                .child(text("Connection").font(t.ty.section).color(t.muted).mt(4.0))
                .child(crate::modals::imessage_mac_panel(
                    s,
                    &ch.id,
                    None,
                    None,
                    ch.connected_now,
                    ch.host_name.as_deref(),
                    true,
                    t,
                ));
        } else if ch.kind == "whatsapp"
            && (s.mac_channels.supported || ch.connected_now || ch.whatsapp_qr.is_some())
        {
            page = page
                .child(text("Connection").font(t.ty.section).color(t.muted).mt(4.0))
                .child(crate::modals::whatsapp_connect_panel(
                    s,
                    &ch.id,
                    None,
                    None,
                    ch.connected_now,
                    ch.host_name.as_deref(),
                    ch.whatsapp_qr.as_deref(),
                    t,
                ));
        }
    }

    page = page.child(
        text("Connected chats & Spaces")
            .font(t.ty.section)
            .color(t.muted)
            .mt(4.0),
    );

    let chats: Vec<&feed_model::ChannelChatSummary> = feed
        .channel_chats
        .iter()
        .filter(|chat| chat.channel_id == ch.id)
        .collect();
    if chats.is_empty() {
        page = page.child(empty_note(
            "No chats yet. Tag the channel in a DM or group chat to create its dedicated Space automatically.",
            t,
        ));
    } else {
        for chat in chats {
            let sp_id = chat.space_id.clone();
            let who = if chat.participants.is_empty() {
                format!("Space: {}", chat.space_name)
            } else {
                chat.participants
                    .iter()
                    .map(|p| p.display_name.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            };
            page = page.child(
                row()
                    .key(format!("channel/chat/{}", chat.id))
                    .w_full()
                    .padding(14.0)
                    .gap(12.0)
                    .center_y()
                    .radius(14.0)
                    .continuous_corners()
                    .fill(t.surface)
                    .border(1.0, t.line)
                    .hover_fill(t.hover)
                    .role("button")
                    .label(chat.title.clone())
                    .focusable(true)
                    .on_press(move |s: &mut State| s.go(Route::Profile(sp_id.clone())))
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(4.0)
                            .child(
                                row()
                                    .gap(8.0)
                                    .center_y()
                                    .child(
                                        text(chat.title.clone())
                                            .font(t.ty.name)
                                            .color(t.text)
                                            .truncate(),
                                    )
                                    .child(
                                        row()
                                            .px(7.0)
                                            .py(2.0)
                                            .radius(99.0)
                                            .fill(if chat.has_guests {
                                                Theme::mix(t.warning, 0.16, t.canvas)
                                            } else {
                                                Theme::mix(t.success, 0.16, t.canvas)
                                            })
                                            .child(
                                                text(if chat.has_guests {
                                                    "Guest contained"
                                                } else {
                                                    "Workspace"
                                                })
                                                .font(t.ty.tiny)
                                                .color(if chat.has_guests {
                                                    t.warning
                                                } else {
                                                    t.success
                                                }),
                                            ),
                                    ),
                            )
                            .child(
                                text(format!("{who} · Space #{}", chat.space_handle))
                                    .font(t.ty.small)
                                    .color(t.muted)
                                    .truncate(),
                            ),
                    )
                    .child(icon(&glyphs::ARROW, 15.0).color(t.muted)),
            );
        }
    }

    let channel_notifs: Vec<&feed_model::ChannelNotificationSummary> = feed
        .channel_notifications
        .iter()
        .filter(|n| n.channel_id == ch.id)
        .collect();
    page = page.child(custom_notifications_section(
        feed,
        &channel_notifs,
        s.now_ms,
        t,
        true,
    ));

    let _ = s;
    page
}

fn norm_tag_key(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(['#', '@'])
        .to_ascii_lowercase()
}

pub(crate) fn notifications_for_space<'a>(
    feed: &'a FeedState,
    space: &Actor,
) -> Vec<&'a feed_model::ChannelNotificationSummary> {
    let handle_key = norm_tag_key(&space.handle);
    let name_key = norm_tag_key(&space.name);
    feed.channel_notifications
        .iter()
        .filter(|n| {
            n.space_id.as_deref() == Some(space.id.as_str())
                || (!handle_key.is_empty()
                    && (n.space_handle.as_deref().map(norm_tag_key).as_deref()
                        == Some(handle_key.as_str())
                        || norm_tag_key(&n.tag) == handle_key))
                || (!name_key.is_empty() && norm_tag_key(&n.tag) == name_key)
        })
        .collect()
}

pub(crate) fn notifications_for_topic<'a>(
    feed: &'a FeedState,
    topic: &feed_model::Topic,
) -> Vec<&'a feed_model::ChannelNotificationSummary> {
    let mut keys: Vec<String> = topic.tags.iter().map(|tg| norm_tag_key(tg)).collect();
    keys.push(norm_tag_key(&topic.name));
    keys.retain(|k| !k.is_empty());
    feed.channel_notifications
        .iter()
        .filter(|n| {
            let tag_key = norm_tag_key(&n.tag);
            let trig_key = norm_tag_key(&n.trigger_tag);
            let sp_handle = n.space_handle.as_deref().map(norm_tag_key).unwrap_or_default();
            let sp_name = n.space_name.as_deref().map(norm_tag_key).unwrap_or_default();
            keys.iter()
                .any(|k| *k == tag_key || *k == trig_key || *k == sp_handle || *k == sp_name)
        })
        .collect()
}

pub(crate) fn custom_notifications_section(
    feed: &FeedState,
    items: &[&feed_model::ChannelNotificationSummary],
    now_ms: i64,
    t: &Theme,
    show_empty: bool,
) -> El {
    let mut section = col().key("custom-notifications/section").w_full().gap(10.0);
    section = section.child(
        row()
            .w_full()
            .center_y()
            .mt(4.0)
            .child(
                text("Custom notifications")
                    .font(t.ty.section)
                    .color(t.muted),
            )
            .child(el().grow(1.0))
            .child(
                text(format!("{}", items.len()))
                    .font(t.ty.tiny)
                    .color(t.muted),
            ),
    );
    if items.is_empty() {
        if show_empty {
            section = section.child(empty_note(
                "No custom notifications yet. Scheduled reminders and recaps wired to this channel appear here.",
                t,
            ));
        }
        return section;
    }

    for notif in items {
        let toggle_id = notif.id.clone();
        let ch_id = notif.channel_id.clone();
        let sp_id = notif.space_id.clone();
        let tag_display = if !notif.tag.is_empty() {
            notif.tag.clone()
        } else if !notif.trigger_tag.is_empty() {
            notif.trigger_tag.clone()
        } else {
            "@pronto".into()
        };
        let route_label = match (&notif.space_handle, &notif.chat_title) {
            (Some(handle), Some(chat)) if !handle.is_empty() => {
                format!("{} · {chat} (#{handle})", notif.channel_name)
            }
            (_, Some(chat)) => format!("{} · {chat}", notif.channel_name),
            (Some(handle), None) if !handle.is_empty() => {
                format!("{} · #{handle}", notif.channel_name)
            }
            _ => notif.channel_name.clone(),
        };
        let meta_line = match &notif.last_sent_at {
            Some(ts) => format!("{route_label} · Last sent {}", relative_time(ts, now_ms)),
            None => route_label,
        };

        let mut header_row = row().w_full().gap(10.0).center_y().child(
            text(notif.title.clone())
                .font(t.ty.name)
                .color(if notif.enabled { t.text } else { t.muted })
                .grow(1.0)
                .min_w(0.0)
                .truncate(),
        );

        if feed.is_owner {
            header_row = header_row.child(
                row()
                    .key(format!("custom-notif/{}/toggle", notif.id))
                    .h(26.0)
                    .px(10.0)
                    .radius(8.0)
                    .center()
                    .fill(if notif.enabled {
                        Theme::mix(t.success, 0.14, t.canvas)
                    } else {
                        t.raised
                    })
                    .hover_fill(t.hover)
                    .role("button")
                    .label(if notif.enabled {
                        "Pause notification"
                    } else {
                        "Resume notification"
                    })
                    .focusable(true)
                    .on_press(move |s: &mut State| s.toggle_channel_notification(&toggle_id))
                    .child(
                        text(if notif.enabled { "Active" } else { "Paused" })
                            .font(t.ty.tiny)
                            .color(if notif.enabled { t.success } else { t.muted }),
                    ),
            );
        } else {
            header_row = header_row.child(
                row()
                    .px(8.0)
                    .py(3.0)
                    .radius(99.0)
                    .fill(if notif.enabled {
                        Theme::mix(t.success, 0.14, t.canvas)
                    } else {
                        t.raised
                    })
                    .child(
                        text(if notif.enabled { "Active" } else { "Paused" })
                            .font(t.ty.tiny)
                            .color(if notif.enabled { t.success } else { t.muted }),
                    ),
            );
        }

        let badges_row = row()
            .w_full()
            .gap(6.0)
            .center_y()
            .wrap()
            .child(
                row()
                    .px(8.0)
                    .py(3.0)
                    .radius(99.0)
                    .fill(t.raised)
                    .child(
                        text(notif.schedule_label.clone())
                            .font(t.ty.tiny)
                            .color(t.text),
                    ),
            )
            .child(
                row()
                    .key(format!("custom-notif/{}/tag", notif.id))
                    .px(8.0)
                    .py(3.0)
                    .radius(99.0)
                    .fill(Theme::mix(t.link, 0.14, t.canvas))
                    .hover_fill(Theme::mix(t.link, 0.22, t.canvas))
                    .role("button")
                    .label(format!("Open {tag_display}"))
                    .focusable(true)
                    .on_press(move |s: &mut State| {
                        if let Some(sid) = &sp_id
                            && matches!(&s.route, Route::Channel(_))
                        {
                            s.go(Route::Profile(sid.clone()));
                        } else {
                            s.go(Route::Channel(ch_id.clone()));
                        }
                    })
                    .child(text(tag_display).font(t.ty.tiny).color(t.link)),
            );

        let mut card = col()
            .key(format!("custom-notif/{}", notif.id))
            .w_full()
            .padding(14.0)
            .gap(6.0)
            .radius(14.0)
            .continuous_corners()
            .fill(t.surface)
            .border(1.0, t.line)
            .child(header_row)
            .child(badges_row);

        if !notif.description.is_empty() {
            card = card.child(
                text(notif.description.clone())
                    .font(t.ty.body)
                    .color(if notif.enabled { t.text } else { t.muted })
                    .wrap(),
            );
        }
        card = card.child(
            text(meta_line)
                .font(t.ty.tiny)
                .color(t.muted)
                .truncate(),
        );

        section = section.child(card);
    }

    section
}

/// Instant local search across Spaces, contacts and loaded Posts, plus server-side
/// `studio.reference.search` when connected to a live workspace (press Enter or Search).
fn search(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let has_net = s.net.is_some();
    let mut field = row()
        .key("search/box")
        .w_full()
        .h(44.0)
        .px(14.0)
        .gap(10.0)
        .center_y()
        .radius(12.0)
        .fill(t.raised)
        .child(icon(&glyphs::SEARCH, 18.0).color(t.muted))
        .child(
            text_input(&s.search, t.ty.body)
                .key("search/input")
                .single_line()
                .label("Search")
                .placeholder("Search Spaces, people, #tags and Posts", t.muted)
                .color(t.text)
                .grow(1.0)
                .on_edit(|s: &mut State| &mut s.search)
                .on_submit(|s: &mut State, _| s.run_server_search()),
        );
    if has_net && !s.search.text.trim().is_empty() {
        field = field.child(
            row()
                .key("search/go")
                .h(28.0)
                .px(10.0)
                .radius(8.0)
                .center()
                .fill(t.canvas)
                .border(1.0, t.line)
                .hover_fill(t.hover)
                .role("button")
                .label("Search workspace")
                .focusable(!s.search_loading)
                .on_press(|s: &mut State| s.run_server_search())
                .child(
                    text(if s.search_loading { "…" } else { "Search" })
                        .font(t.ty.tiny)
                        .color(t.text),
                ),
        );
    }
    let mut page = col()
        .w_full()
        .child(col().w_full().px(gutter(t, phone)).py(16.0).child(field));

    let query = s.search.text.trim().to_lowercase();
    if query.is_empty() {
        return page;
    }
    let stripped = query.trim_start_matches(['@', '#']);
    let actors: Vec<&Actor> = feed
        .spaces()
        .into_iter()
        .chain(feed.contacts())
        .filter(|a| {
            a.name.to_lowercase().contains(stripped) || a.handle.to_lowercase().contains(stripped)
        })
        .collect();
    for actor in &actors {
        let subtitle = if actor.is_space() {
            "Space".to_owned()
        } else if actor.is_agent() {
            format!("@{} · Agent", actor.handle)
        } else {
            format!("@{}", actor.handle)
        };
        page = page.child(actor_row(s, actor, subtitle, t, phone, "search/actor"));
    }

    // Server search hits (Zo resources & Posts beyond what's loaded in feed).
    for hit in &s.search_hits {
        if hit.kind == "resource" {
            let (kind_label, glyph) = zo_resource_meta(hit.resource_type.as_deref());
            let href = hit.href.clone();
            let label = hit.label.clone();
            page = page.child(
                row()
                    .key(format!("search/res/{}", hit.id))
                    .w_full()
                    .px(gutter(t, phone))
                    .py(12.0)
                    .gap(12.0)
                    .center_y()
                    .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                    .hover_fill(t.hover)
                    .role("button")
                    .label(hit.label.clone())
                    .focusable(true)
                    .on_press_tx(move |s: &mut State, tx| {
                        if let Some(url) = &href
                            && url.starts_with("https://")
                        {
                            tx.open_url(url).ok();
                        } else {
                            s.notice = Some(format!("{label} opens in Zo."));
                        }
                    })
                    .child(
                        row()
                            .size(36.0, 36.0)
                            .radius(9.0)
                            .center()
                            .fill(t.raised)
                            .child(icon(glyph, 18.0).color(t.text)),
                    )
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .child(
                                text(hit.label.clone())
                                    .font(t.ty.name)
                                    .color(t.text)
                                    .truncate(),
                            )
                            .child(text(kind_label).font(t.ty.small).color(t.muted)),
                    )
                    .child(icon(&glyphs::ARROW, 18.0).color(t.muted)),
            );
        } else if hit.kind == "post" && feed.post(&hit.id).is_none() {
            let pid = hit.id.clone();
            page = page.child(
                row()
                    .key(format!("search/post/{}", hit.id))
                    .w_full()
                    .px(gutter(t, phone))
                    .py(12.0)
                    .gap(12.0)
                    .center_y()
                    .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                    .hover_fill(t.hover)
                    .role("button")
                    .label(hit.label.clone())
                    .focusable(true)
                    .on_press(move |s: &mut State| s.open_thread(&pid))
                    .child(icon(&glyphs::REPLY, 18.0).color(t.muted))
                    .child(
                        text(hit.label.clone())
                            .font(t.ty.body)
                            .color(t.text)
                            .max_lines(2)
                            .grow(1.0)
                            .shrink(),
                    )
                    .child(icon(&glyphs::ARROW, 18.0).color(t.muted)),
            );
        }
    }

    let found: Vec<&Post> = feed
        .posts
        .iter()
        .filter(|p| {
            p.text.to_lowercase().contains(&query)
                || p.text.to_lowercase().contains(stripped)
                || p.workspace_tags.iter().any(|tg| {
                    tg.name.to_lowercase().contains(stripped)
                        || tg
                            .token
                            .as_deref()
                            .is_some_and(|tok| tok.to_lowercase().contains(stripped))
                })
        })
        .collect();
    if actors.is_empty() && found.is_empty() && s.search_hits.is_empty() {
        let msg = if s.search_loading {
            "Searching workspace…"
        } else {
            "Nothing matches that."
        };
        return page.child(empty_note(msg, t));
    }
    page.child(posts(s, found, t, phone, ""))
}

/// Feed-shaped Settings screen: same column rhythm, hairline rules, and rounded controls as the feed.
fn settings(s: &State, feed: &FeedState, t: &Theme, phone: bool) -> El {
    let g = gutter(t, phone);
    let mut page = col().key("screen/settings").w_full();

    // 1. Account & Workspace row (matches a feed header item)
    let handle_line = if feed.me.handle.is_empty() {
        feed.studio_name.clone()
    } else {
        format!("@{} · {}", feed.me.handle, feed.studio_name)
    };
    let mut acct_actions = row().gap(8.0).center_y();
    if s.net.is_some() {
        acct_actions = acct_actions
            .child(
                row()
                    .key("settings/refresh")
                    .h(34.0)
                    .px(12.0)
                    .gap(6.0)
                    .radius(17.0)
                    .center_y()
                    .fill(t.raised)
                    .hover_fill(t.hover)
                    .border(1.0, t.line)
                    .role("button")
                    .label("Refresh workspace")
                    .focusable(true)
                    .on_press(|s: &mut State| {
                        link::reset_digest(s);
                        link::read_feed(s);
                        s.show_notice("Refreshing…");
                    })
                    .child(icon(&glyphs::REFRESH, 14.0).color(t.text))
                    .child(text("Refresh").font(t.ty.small_strong).color(t.text)),
            )
            .child(
                row()
                    .key("settings/sign-out")
                    .h(34.0)
                    .px(12.0)
                    .gap(6.0)
                    .radius(17.0)
                    .center_y()
                    .fill(t.raised)
                    .hover_fill(t.hover)
                    .border(1.0, t.line)
                    .role("button")
                    .label("Sign out")
                    .focusable(true)
                    .on_press(link::sign_out)
                    .child(icon(&glyphs::LOGOUT, 14.0).color(t.text))
                    .child(text("Sign out").font(t.ty.small_strong).color(t.text)),
            );
    }

    let mut account_section = col().w_full().px(g).py(18.0).gap(14.0).child(
        row()
            .w_full()
            .gap(12.0)
            .center_y()
            .child(avatar(s, &feed.me, 44.0, t))
            .child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(2.0)
                    .child(
                        text(feed.me.name.clone())
                            .font(t.ty.body_strong)
                            .color(t.text)
                            .truncate(),
                    )
                    .child(
                        text(handle_line)
                            .font(t.ty.small)
                            .color(t.muted)
                            .truncate(),
                    ),
            )
            .child(acct_actions),
    );

    // Optional workspace switcher when signed in with multiple ready workspaces.
    if let Some(net) = &s.net
        && let Some(session) = &net.session
    {
        let ready: Vec<_> = session.workspaces.iter().filter(|w| w.ready).collect();
        if ready.len() > 1 {
            let mut ws_list = col()
                .w_full()
                .radius(14.0)
                .continuous_corners()
                .clip_rounded(14.0)
                .border(1.0, t.line);
            for (idx, ws) in ready.iter().enumerate() {
                let active = net.client.id() == Some(ws.id.as_str());
                let wid = ws.id.clone();
                if idx > 0 {
                    ws_list = ws_list.child(rule(t));
                }
                ws_list = ws_list.child(
                    row()
                        .key(format!("settings/workspace/{}", ws.id))
                        .w_full()
                        .h(44.0)
                        .px(14.0)
                        .gap(10.0)
                        .center_y()
                        .fill(if active { t.raised } else { Color::TRANSPARENT })
                        .hover_fill(t.hover)
                        .role("button")
                        .label(format!("Switch to {}", ws.name))
                        .focusable(true)
                        .on_press(move |s: &mut State| {
                            link::switch_workspace(s, wid.clone());
                        })
                        .child(
                            text(ws.name.clone())
                                .font(if active {
                                    t.ty.small_strong
                                } else {
                                    t.ty.small
                                })
                                .color(t.text)
                                .grow(1.0)
                                .truncate(),
                        )
                        .child(if active {
                            icon(&glyphs::CHECK, 16.0).color(t.text)
                        } else {
                            el()
                        }),
                );
            }
            account_section = account_section.child(ws_list);
        }
    }
    if let Some(net) = &s.net {
        let url = format!("{}/?setup=1&manage=1", net.server.origin);
        let detail = match feed.protocol.version {
            0 => "Legacy adapter".to_owned(),
            version => format!(
                "Protocol {version} · {} features",
                feed.protocol.features.len()
            ),
        };
        account_section = account_section.child(
            row()
                .key("settings/workspace-health")
                .w_full()
                .h(46.)
                .center_y()
                .gap(8.)
                .role("button")
                .focusable(true)
                .label("Workspace health and updates")
                .on_press_tx(move |_: &mut State, tx| {
                    tx.open_url(&url).ok();
                })
                .child(
                    text("Workspace health")
                        .font(t.ty.small_strong)
                        .color(t.link),
                )
                .child(
                    text(detail)
                        .font(t.ty.small)
                        .color(t.muted)
                        .shrink()
                        .truncate(),
                ),
        );
    }
    page = page.child(account_section).child(rule(t));

    // 2. Appearance section
    let appearance_seg = |key: &str, glyph: Option<&'static Icon>, label: &str, mode: Appearance| {
        let on = s.appearance == mode;
        let mut btn = row()
            .key(key.to_owned())
            .grow(1.0)
            .h(36.0)
            .px(10.0)
            .gap(6.0)
            .radius(10.0)
            .continuous_corners()
            .center()
            .fill(if on { t.surface } else { Color::TRANSPARENT })
            .hover_fill(if on { t.surface } else { t.hover })
            .border(1.0, if on { t.line } else { Color::TRANSPARENT })
            .role("radio")
            .label(label.to_owned())
            .checked(on)
            .focusable(true)
            .on_press(move |s: &mut State| {
                s.appearance = mode;
            });
        if let Some(ic) = glyph {
            btn = btn.child(icon(ic, 15.0).color(if on { t.text } else { t.muted }));
        }
        btn.child(
            text(label.to_owned())
                .font(if on { t.ty.small_strong } else { t.ty.small })
                .color(if on { t.text } else { t.muted }),
        )
    };
    let appearance_section = col()
        .w_full()
        .px(g)
        .py(18.0)
        .gap(12.0)
        .child(
            col()
                .gap(2.0)
                .child(text("Appearance").font(t.ty.body_strong).color(t.text))
                .child(
                    text("Choose how Pronto looks on this device.")
                        .font(t.ty.small)
                        .color(t.muted),
                ),
        )
        .child(
            row()
                .w_full()
                .padding(4.0)
                .gap(4.0)
                .radius(13.0)
                .continuous_corners()
                .fill(t.raised)
                .border(1.0, t.line)
                .child(appearance_seg("settings/auto", None, "Auto", Appearance::System))
                .child(appearance_seg(
                    "settings/light",
                    Some(&glyphs::SUN),
                    "Light",
                    Appearance::Light,
                ))
                .child(appearance_seg(
                    "settings/dark",
                    Some(&glyphs::MOON),
                    "Dark",
                    Appearance::Dark,
                )),
        );
    page = page.child(appearance_section).child(rule(t));

    // 3. Desktop App Icon section (macOS)
    if cfg!(target_os = "macos") {
        let icon_option = |key: &str, style: AppIconStyle, title: &str, subtitle: &str| {
            let on = s.app_icon == style;
            let (tile_bg, tile_fg, tile_border) = match style {
                AppIconStyle::Light => (
                    Color::WHITE,
                    Color::p3(0.04, 0.04, 0.05),
                    Color::BLACK.alpha(0.12),
                ),
                AppIconStyle::Dark => (
                    Color::p3(0.055, 0.055, 0.065),
                    Color::WHITE,
                    Color::WHITE.alpha(0.18),
                ),
                AppIconStyle::Next => (
                    Color::p3(0.055, 0.525, 0.980),
                    Color::WHITE,
                    Color::WHITE.alpha(0.22),
                ),
            };
            let notice = format!("App icon set to {title}");
            row()
                .key(key.to_owned())
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .padding(14.0)
                .gap(12.0)
                .center_y()
                .radius(14.0)
                .continuous_corners()
                .fill(if on { t.raised } else { Color::TRANSPARENT })
                .hover_fill(t.hover)
                .border(if on { 1.5 } else { 1.0 }, if on { t.text } else { t.line })
                .role("radio")
                .label(format!("App icon: {title}"))
                .checked(on)
                .focusable(true)
                .on_press(move |s: &mut State| {
                    s.set_app_icon(style);
                    s.show_notice(notice.clone());
                })
                .child(
                    row()
                        .size(44.0, 44.0)
                        .radius(11.0)
                        .continuous_corners()
                        .center()
                        .fill(tile_bg)
                        .border(1.0, tile_border)
                        .child(icon(&glyphs::LOGO, 42.0).color(tile_fg)),
                )
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(2.0)
                        .child(
                            text(title.to_owned())
                                .font(t.ty.small_strong)
                                .color(t.text)
                                .truncate(),
                        )
                        .child(
                            text(subtitle.to_owned())
                                .font(t.ty.tiny)
                                .color(t.muted)
                                .truncate(),
                        ),
                )
                .child(if on {
                    icon(&glyphs::CHECK, 16.0).color(t.text)
                } else {
                    el()
                })
        };

        let mut icon_choices = row().w_full().gap(10.0);
        if crate::app_icon::is_next_channel() {
            icon_choices = icon_choices.child(icon_option(
                "settings/icon/next",
                AppIconStyle::Next,
                "Pronto Next",
                "White on blue",
            ));
        }
        icon_choices = icon_choices
            .child(icon_option(
                "settings/icon/light",
                AppIconStyle::Light,
                "Black on white",
                "Classic light tile",
            ))
            .child(icon_option(
                "settings/icon/dark",
                AppIconStyle::Dark,
                "White on black",
                "Obsidian dark tile",
            ));

        let app_icon_section = col()
            .w_full()
            .px(g)
            .py(18.0)
            .gap(12.0)
            .child(
                col()
                    .gap(2.0)
                    .child(text("App Icon").font(t.ty.body_strong).color(t.text))
                    .child(
                        text("Switch the Pronto Dock and app switcher icon.")
                            .font(t.ty.small)
                            .color(t.muted),
                    ),
            )
            .child(icon_choices);
        page = page.child(app_icon_section).child(rule(t));
    }

    // 4. This Mac — Channels & Menu Bar section (macOS)
    if s.mac_channels.supported {
        let host_title = match &s.mac_channels.local_host_name {
            Some(name) if !name.is_empty() => format!("This Mac · {name}"),
            _ => "This Mac".to_owned(),
        };
        let mut ch_list = col()
            .w_full()
            .radius(14.0)
            .continuous_corners()
            .clip_rounded(14.0)
            .border(1.0, t.line);
        let local_channels: Vec<_> = feed
            .channels
            .iter()
            .filter(|ch| ch.kind == "imessage" || ch.kind == "whatsapp")
            .collect();
        for (idx, ch) in local_channels.iter().enumerate() {
            if idx > 0 {
                ch_list = ch_list.child(rule(t));
            }
            let running = s.mac_channels.is_running_locally(&ch.id);
            let cid = ch.id.clone();
            let glyph = if ch.kind == "imessage" {
                &glyphs::IMESSAGE
            } else {
                &glyphs::WHATSAPP
            };
            ch_list = ch_list.child(
                row()
                    .key(format!("settings/channel/{}", ch.id))
                    .w_full()
                    .h(50.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .hover_fill(t.hover)
                    .role("button")
                    .label(format!("Open {} channel settings", ch.name))
                    .focusable(true)
                    .on_press(move |s: &mut State| s.go(Route::Channel(cid.clone())))
                    .child(icon(glyph, 20.0).color(t.text))
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(1.0)
                            .child(
                                text(ch.name.clone())
                                    .font(t.ty.small_strong)
                                    .color(t.text)
                                    .truncate(),
                            )
                            .child(
                                row()
                                    .gap(6.0)
                                    .center_y()
                                    .child(
                                        el().size(7.0, 7.0)
                                            .radius(3.5)
                                            .fill(if running { t.success } else { t.muted.alpha(0.45) }),
                                    )
                                    .child(
                                        text(if running {
                                            "Running on this Mac"
                                        } else {
                                            "Not running on this Mac"
                                        })
                                        .font(t.ty.tiny)
                                        .color(t.muted),
                                    ),
                            ),
                    )
                    .child(icon(&glyphs::FORWARD, 16.0).color(t.muted)),
            );
        }
        let mut mac_section = col()
            .w_full()
            .px(g)
            .py(18.0)
            .gap(12.0)
            .child(
                col()
                    .gap(2.0)
                    .child(text(host_title).font(t.ty.body_strong).color(t.text))
                    .child(
                        text("The menu bar icon shows unread notifications and live channel status.")
                            .font(t.ty.small)
                            .color(t.muted),
                    ),
            );
        if !local_channels.is_empty() {
            mac_section = mac_section.child(ch_list);
        }
        page = page.child(mac_section).child(rule(t));
    }

    // 5. Native app downloads (Web only)
    if cfg!(target_arch = "wasm32") {
        let apps_section = col()
            .w_full()
            .px(g)
            .py(18.0)
            .gap(12.0)
            .child(
                col()
                    .gap(2.0)
                    .child(text("Native apps").font(t.ty.body_strong).color(t.text))
                    .child(
                        text("Use Pronto natively on macOS and iPhone.")
                            .font(t.ty.small)
                            .color(t.muted),
                    ),
            )
            .child(
                row()
                    .key("settings/native-app")
                    .w_full()
                    .h(48.0)
                    .px(14.0)
                    .gap(12.0)
                    .center_y()
                    .radius(14.0)
                    .continuous_corners()
                    .fill(t.raised)
                    .hover_fill(t.hover)
                    .border(1.0, t.line)
                    .role("button")
                    .label("Download Pronto for Mac and iPhone")
                    .focusable(true)
                    .on_press(|s: &mut State| {
                        s.modal = Some(Modal::NativeApp);
                    })
                    .child(icon(&glyphs::DOWNLOAD, 18.0).color(t.text))
                    .child(
                        text("Get Pronto for Mac & iPhone")
                            .font(t.ty.small_strong)
                            .color(t.text)
                            .grow(1.0),
                    )
                    .child(icon(&glyphs::FORWARD, 16.0).color(t.muted)),
            );
        page = page.child(apps_section).child(rule(t));
    }

    // 6. Resources & About
    let mut about = col().w_full().px(g).py(18.0).gap(12.0);
    if let Some(update) = &s.available_update {
        let ver = update.version.clone();
        let (title_text, subtitle, cta_text) = match &s.update_install {
            crate::app_update::UpdateInstallState::Downloading => (
                "Updating Pronto",
                if ver.is_empty() {
                    "Downloading the latest update…".to_owned()
                } else {
                    format!("Downloading Pronto {ver}…")
                },
                "Downloading…",
            ),
            crate::app_update::UpdateInstallState::Installing => (
                "Installing update",
                "Replacing app bundle and restarting Pronto…".to_owned(),
                "Restarting…",
            ),
            crate::app_update::UpdateInstallState::Failed(err) => (
                "Update failed",
                err.clone(),
                "Retry",
            ),
            crate::app_update::UpdateInstallState::Idle => (
                "Update available",
                if ver.is_empty() {
                    "A newer version of Pronto is ready to install.".to_owned()
                } else {
                    format!("Pronto {ver} is ready to install and restart.")
                },
                "Update & restart",
            ),
        };
        about = about.child(
            row()
                .key("settings/update")
                .w_full()
                .px(14.0)
                .py(12.0)
                .gap(12.0)
                .center_y()
                .radius(14.0)
                .continuous_corners()
                .fill(t.raised)
                .hover_fill(t.hover)
                .border(1.0, t.line)
                .role("button")
                .label(if ver.is_empty() {
                    "Update and restart Pronto".to_owned()
                } else {
                    format!("Update and restart Pronto {ver}")
                })
                .focusable(true)
                .on_press(|s: &mut State| {
                    crate::app_update::install_update(s);
                })
                .child(icon(&glyphs::UPDATE, 19.0).color(t.link))
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(1.0)
                        .child(text(title_text).font(t.ty.small_strong).color(t.text))
                        .child(text(subtitle).font(t.ty.tiny).color(t.muted).truncate()),
                )
                .child(
                    row()
                        .h(30.0)
                        .px(12.0)
                        .radius(15.0)
                        .center()
                        .fill(if s.update_install.is_busy() {
                            t.hover
                        } else {
                            t.text
                        })
                        .child(text(cta_text).font(t.ty.tiny).color(if s.update_install.is_busy() {
                            t.muted
                        } else {
                            t.canvas
                        })),
                ),
        );
    }
    if let Some(net) = &s.net {
        let docs_url = format!("{}/docs", net.server.origin);
        about = about.child(
            row()
                .key("settings/docs")
                .w_full()
                .h(46.0)
                .px(14.0)
                .gap(12.0)
                .center_y()
                .radius(14.0)
                .continuous_corners()
                .fill(t.raised)
                .hover_fill(t.hover)
                .border(1.0, t.line)
                .role("button")
                .label("Open documentation")
                .focusable(true)
                .on_press_tx(move |_: &mut State, tx| {
                    tx.open_url(&docs_url).ok();
                })
                .child(icon(&glyphs::BOOK, 18.0).color(t.text))
                .child(
                    text("Documentation & MCP guide")
                        .font(t.ty.small_strong)
                        .color(t.text)
                        .grow(1.0),
                )
                .child(icon(&glyphs::EXTERNAL, 15.0).color(t.muted)),
        );
    }
    about = about.child(
        row()
            .w_full()
            .px(4.0)
            .gap(12.0)
            .center_y()
            .child(
                text(format!("Pronto {}", env!("CARGO_PKG_VERSION")))
                    .font(t.ty.tiny)
                    .color(t.muted),
            )
            .child(
                text("⌘N New post · ⌘K Search · ⌘, Settings · ⌘R Refresh")
                    .font(t.ty.tiny)
                    .color(t.muted),
            ),
    );
    page.child(about)
}
