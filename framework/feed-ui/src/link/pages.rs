//! History for the profiles and Spaces on screen. The live feed holds only the newest
//! items across the whole Cloud, so each of these views reads and pages its own Posts.
use super::{CloudHandle, Link, keep_renewed_token, now_ms, read_feed};
use crate::{FeedColumn, ProfileTab, Route, State};
use feed_client::{Problem, ProfilePosts, Reply, Request};
use feed_core::{Scope, Ticket, Workspace};
use feed_model::{Actor, FeedState, Post};
use std::collections::HashSet;

/// Views kept after leaving them, so that going back draws the same list at once.
const MAX_INACTIVE: usize = 2;

pub(crate) struct Page {
    scope: Scope,
    client: Workspace,
    pub(crate) feed: Option<FeedState>,
    reading: bool,
    /// Another refresh was asked for while a request was in flight.
    again: bool,
    /// Older Posts arrived during a refresh, whose shorter answer must not replace them.
    outgrown: bool,
    loading_more: bool,
    failed: bool,
}

impl Page {
    pub(super) fn invalidate(&mut self) {
        self.client.invalidate();
    }
}

/// What the end of a list offers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum End {
    Reached,
    Loading,
    More,
    Failed,
}

pub(crate) fn tab_scope(actor: &Actor, tab: ProfileTab) -> Scope {
    let posts = match (actor.is_space(), tab) {
        (_, ProfileTab::Media) => ProfilePosts::Media,
        (true, ProfileTab::Resources) => ProfilePosts::Files,
        (false, ProfileTab::Replies) => ProfilePosts::Replies,
        _ => ProfilePosts::Roots,
    };
    Scope::Profile(actor.id.clone(), posts)
}

/// A person's column lists their replies too. A Space's column lists its conversations.
pub(crate) fn column_scope(actor: &Actor) -> Scope {
    let posts = if actor.is_space() {
        ProfilePosts::Roots
    } else {
        ProfilePosts::All
    };
    Scope::Profile(actor.id.clone(), posts)
}

fn visible(s: &State) -> Vec<Scope> {
    let Some(feed) = &s.feed else {
        return Vec::new();
    };
    // Keep the list behind an open thread current for the way back.
    let route = std::iter::once(&s.route)
        .chain(s.back.iter().rev())
        .find(|route| !matches!(route, Route::Thread(_)));
    let mut scopes = Vec::new();
    if let Some(Route::Profile(id)) = route
        && let Some(actor) = feed.actor(id)
    {
        scopes.push(tab_scope(actor, s.profile_tab));
    }
    for column in &s.extra_columns {
        if let FeedColumn::Profile(id) = &column.kind
            && let Some(actor) = feed.actor(id)
        {
            let scope = column_scope(actor);
            if !scopes.contains(&scope) {
                scopes.push(scope);
            }
        }
    }
    scopes
}

fn page<'a>(s: &'a State, scope: &Scope) -> Option<&'a Page> {
    s.net.as_ref()?.pages.iter().find(|p| &p.scope == scope)
}

fn page_mut<'a>(s: &'a mut State, scope: &Scope) -> Option<&'a mut Page> {
    s.net.as_mut()?.pages.iter_mut().find(|p| &p.scope == scope)
}

/// Opens a page for every view on screen and lets go of the ones left long ago.
fn open(s: &mut State) -> Vec<Scope> {
    let scopes = visible(s);
    let Some(net) = &mut s.net else {
        return Vec::new();
    };
    let (Some(session), Some(id)) = (&net.session, net.client.id()) else {
        return Vec::new();
    };
    for scope in scopes.iter().rev() {
        let page = if let Some(i) = net.pages.iter().position(|p| &p.scope == scope) {
            net.pages.remove(i)
        } else {
            let mut client = Workspace::default();
            if client.connect(session, Some(id)) != Some(id) {
                return Vec::new();
            }
            Page {
                scope: scope.clone(),
                client,
                feed: None,
                reading: false,
                again: false,
                outgrown: false,
                loading_more: false,
                failed: false,
            }
        };
        net.pages.insert(0, page);
    }
    let mut index = 0;
    net.pages.retain(|page| {
        index += 1;
        // A late answer must find the page that asked for it.
        index <= scopes.len() + MAX_INACTIVE || page.reading || page.loading_more
    });
    scopes
}

/// Reads the views on screen. Runs on navigation and after each read of the live feed.
pub(crate) fn sync(s: &mut State) {
    if s.link != Link::Live {
        return;
    }
    for scope in open(s) {
        read(s, scope);
    }
}

fn begin(page: &mut Page) -> Option<(Ticket, Request)> {
    if page.reading || page.loading_more {
        page.again = true;
        return None;
    }
    page.again = false;
    let started = page
        .client
        .read(page.scope.clone(), page.feed.as_ref(), now_ms())?;
    page.reading = true;
    Some(started)
}

fn read(s: &mut State, scope: Scope) {
    let Some((ticket, request)) = page_mut(s, &scope).and_then(begin) else {
        return;
    };
    send(s, request, move |s, reply| {
        on_read(s, &scope, ticket, reply)
    });
}

fn send(
    s: &State,
    request: Request,
    done: impl FnOnce(&mut State, Result<Reply, String>) + Send + 'static,
) {
    let Some(net) = &s.net else { return };
    let handle: CloudHandle = net.cloud_handle();
    feed_client::send(&net.server, request, move |reply| {
        handle.update(move |s, _| done(s, reply));
    });
}

fn on_read(s: &mut State, scope: &Scope, ticket: Ticket, reply: Result<Reply, String>) {
    if let Ok(reply) = &reply {
        keep_renewed_token(s, reply);
    }
    let Some(page) = page_mut(s, scope) else {
        return;
    };
    page.reading = false;
    if !std::mem::take(&mut page.outgrown) {
        let answer = page.client.apply(
            ticket,
            reply.as_ref().map_err(Clone::clone),
            now_ms(),
            false,
        );
        match answer {
            Ok(feed) => {
                page.failed = false;
                if let Some(feed) = feed {
                    let posts = feed.posts.clone();
                    page.feed = Some(feed);
                    s.seed_form_inputs_from_posts(&posts);
                }
            }
            Err(_) => {
                if reply.is_ok_and(|r| matches!(r.status, 401 | 403 | 404)) {
                    page.feed = None;
                }
                page.failed = page.feed.is_none();
                // The client dropped a partial answer it couldn't use and wants a full one.
                page.again |= page.client.updates.is_dirty();
            }
        }
    }
    follow_up(s, scope);
    settle(s);
}

fn follow_up(s: &mut State, scope: &Scope) {
    if page(s, scope).is_some_and(|p| p.again) {
        read(s, scope.clone());
    }
}

/// Drops optimistic answers once every list on screen has been read after them.
pub(super) fn settle(s: &mut State) {
    let settled = s.net.as_ref().is_some_and(|net| {
        net.pending_actions == 0
            && !net.client.updates.is_reading()
            && !net.pages.iter().any(|p| p.reading)
    });
    if settled {
        s.liked.clear();
        s.votes.clear();
        s.widget_multi.clear();
        s.widget_checks.clear();
    }
}

/// Appends the next older Posts, or tries again when the first read failed.
pub(crate) fn more(s: &mut State, scope: &Scope) {
    let Some(page) = page_mut(s, scope) else {
        return read_feed(s);
    };
    if page.loading_more {
        return;
    }
    let Some(cursor) = page.feed.as_ref().and_then(|f| f.next_cursor.as_deref()) else {
        return read_feed(s);
    };
    let Some((ticket, request)) = page.client.older(cursor) else {
        return;
    };
    page.loading_more = true;
    let scope = scope.clone();
    send(s, request, move |s, reply| {
        on_older(s, &scope, ticket, reply)
    });
}

fn on_older(s: &mut State, scope: &Scope, ticket: Ticket, reply: Result<Reply, String>) {
    let result = reply.map_err(Problem::Unreachable).and_then(|reply| {
        keep_renewed_token(s, &reply);
        feed_client::parse_feed(&reply)
    });
    let Some(page) = page_mut(s, scope) else {
        return;
    };
    page.loading_more = false;
    match result {
        Ok((Some(older), _)) => {
            let posts = older.posts.clone();
            if let Some(feed) = &mut page.feed {
                page.client.append(ticket, feed, older);
            }
            if page.reading {
                page.outgrown = true;
                page.again = true;
            }
            s.seed_form_inputs_from_posts(&posts);
        }
        Ok((None, _)) => {}
        Err(problem) => s.notice = Some(problem.to_string()),
    }
    if !page_mut(s, scope).is_some_and(|p| p.reading) {
        follow_up(s, scope);
    }
}

pub(crate) fn end(s: &State, scope: &Scope) -> End {
    if s.net.is_none() {
        return End::Reached;
    }
    match page(s, scope) {
        Some(Page {
            feed: Some(feed),
            loading_more,
            ..
        }) => match (&feed.next_cursor, loading_more) {
            (_, true) => End::Loading,
            (Some(_), _) => End::More,
            _ => End::Reached,
        },
        Some(page) if page.failed => End::Failed,
        None if matches!(s.link, Link::Offline(_)) => End::Failed,
        _ => End::Loading,
    }
}

/// Adds a view's own history to its matches from the live feed, which stays the
/// authority on every Post it holds.
pub(crate) fn merged<'a>(
    s: &'a State,
    feed: &'a FeedState,
    scope: &Scope,
    mut list: Vec<&'a Post>,
) -> Vec<&'a Post> {
    let Some(history) = page(s, scope).and_then(|p| p.feed.as_ref()) else {
        return list;
    };
    // Arrivals held behind the "New posts" pill stay there until the reader reveals them.
    let known: HashSet<_> = feed
        .posts
        .iter()
        .chain(&s.pending_new_posts)
        .map(|p| p.id.as_str())
        .collect();
    list.extend(
        history
            .posts
            .iter()
            .filter(|p| !known.contains(p.id.as_str())),
    );
    list.sort_by(|a, b| (&b.created_at, &b.id).cmp(&(&a.created_at, &a.id)));
    if matches!(
        scope,
        Scope::Profile(_, ProfilePosts::Roots | ProfilePosts::All)
    ) {
        // A reply stands alone only while its root is not listed.
        let roots: HashSet<_> = list
            .iter()
            .filter(|p| !p.is_reply())
            .map(|p| p.id.as_str())
            .collect();
        list.retain(|p| !p.is_reply() || !roots.contains(p.root_id.as_str()));
    }
    list
}

#[cfg(test)]
mod tests {
    use super::super::Net;
    use super::*;
    use serde_json::{Value, json};

    fn state() -> State {
        let app = rune::App::new(crate::spec("Feed"));
        let mut net = Net::new(app.handle(), "https://feed.example.test".into());
        net.session = Some(
            serde_json::from_value(json!({
                "signedIn":true, "person":{"id":"usr_alex","name":"Alex Rivera"},
                "workspaces":[{"id":"wsp_local","name":"Launch","ready":true}]
            }))
            .unwrap(),
        );
        net.reset_workspace(Some("wsp_local".into()));
        let mut s = State::sample();
        s.net = Some(net);
        s
    }

    /// A read's answer: the sample Cloud with only these Posts, newest first.
    fn answer(space: &str, posts: &[(&str, u32)], cursor: Option<&str>) -> Reply {
        let mut data: Value = serde_json::from_str(feed_model::SAMPLE_FEED).unwrap();
        let destination = data["actors"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["id"] == space)
            .unwrap()
            .clone();
        let row = data["posts"][0].clone();
        data["posts"] = posts
            .iter()
            .map(|(id, day)| {
                let mut post = row.clone();
                post["id"] = json!(id);
                post["rootId"] = json!(id);
                post["parentId"] = Value::Null;
                post["destination"] = destination.clone();
                post["author"] = data["me"].clone();
                post["createdAt"] = json!(format!("2025-11-{day:02}T09:00:00.000Z"));
                post
            })
            .collect();
        data["postParents"] = json!([]);
        data["nextCursor"] = json!(cursor);
        data["protocol"] = json!({"version":1,"features":["historyWindow"]});
        Reply {
            status: 200,
            token: None,
            server_timing: None,
            body: json!({"ok":true,"value":{"data":data}}).to_string(),
        }
    }

    fn space(s: &State) -> String {
        s.feed.as_ref().unwrap().spaces()[0].id.clone()
    }

    fn start(s: &mut State, scope: &Scope) -> (Ticket, Value) {
        let (ticket, request) = page_mut(s, scope).and_then(begin).unwrap();
        let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
        (ticket, body)
    }

    fn shown(s: &State, scope: &Scope, id: &str) -> Vec<String> {
        let feed = s.feed.as_ref().unwrap();
        merged(s, feed, scope, feed.threads(Some(id)))
            .iter()
            .map(|p| p.id.clone())
            .collect()
    }

    #[test]
    fn a_space_lists_posts_that_are_missing_from_the_live_feed() {
        let mut s = state();
        let id = space(&s);
        s.feed.as_mut().unwrap().posts.clear();
        s.go(Route::Profile(id.clone()));
        let scope = open(&mut s).remove(0);
        assert_eq!(end(&s, &scope), End::Loading);
        let (ticket, body) = start(&mut s, &scope);
        assert_eq!(body["input"]["scopeId"], id.as_str());
        assert_eq!(body["input"]["postFilter"], "posts");
        let reply = answer(&id, &[("b", 12), ("a", 11)], Some("next"));
        on_read(&mut s, &scope, ticket, Ok(reply));
        assert_eq!(shown(&s, &scope, &id), ["b", "a"]);
        assert_eq!(end(&s, &scope), End::More);
        assert!(s.post("a").is_some());

        let ticket = {
            let page = page_mut(&mut s, &scope).unwrap();
            page.loading_more = true;
            page.client.older("next").unwrap().0
        };
        let reply = answer(&id, &[("a", 11), ("old", 2)], None);
        on_older(&mut s, &scope, ticket, Ok(reply));
        assert_eq!(shown(&s, &scope, &id), ["b", "a", "old"]);
        assert_eq!(end(&s, &scope), End::Reached);

        // The live feed decides about the Posts it holds, such as one moved elsewhere.
        let mut moved = s.post("a").unwrap().clone();
        moved.destination.id = "elsewhere".into();
        s.feed.as_mut().unwrap().posts.push(moved);
        assert_eq!(shown(&s, &scope, &id), ["b", "old"]);
    }

    #[test]
    fn a_refresh_that_started_before_load_more_cannot_drop_older_posts() {
        let mut s = state();
        let id = space(&s);
        s.feed.as_mut().unwrap().posts.clear();
        s.go(Route::Profile(id.clone()));
        let scope = open(&mut s).remove(0);
        let (ticket, _) = start(&mut s, &scope);
        on_read(
            &mut s,
            &scope,
            ticket,
            Ok(answer(&id, &[("a", 9)], Some("next"))),
        );
        let (refresh, _) = start(&mut s, &scope);
        let older = {
            let page = page_mut(&mut s, &scope).unwrap();
            page.loading_more = true;
            page.client.older("next").unwrap().0
        };
        on_older(&mut s, &scope, older, Ok(answer(&id, &[("old", 2)], None)));
        let page = page_mut(&mut s, &scope).unwrap();
        assert!(page.again);
        page.again = false; // Stay off the network here.
        on_read(
            &mut s,
            &scope,
            refresh,
            Ok(answer(&id, &[("a", 9)], Some("next"))),
        );
        assert_eq!(shown(&s, &scope, &id), ["a", "old"]);
    }

    #[test]
    fn likes_on_older_posts_last_until_their_list_is_read() {
        let mut s = state();
        let id = space(&s);
        s.go(Route::Profile(id.clone()));
        let scope = open(&mut s).remove(0);
        s.liked.insert("a".into(), true);
        let (ticket, _) = start(&mut s, &scope);
        settle(&mut s);
        assert!(!s.liked.is_empty());
        on_read(&mut s, &scope, ticket, Ok(answer(&id, &[("a", 9)], None)));
        assert!(s.liked.is_empty());
    }

    #[test]
    fn lost_access_and_failures_never_look_like_an_empty_space() {
        let mut s = state();
        let id = space(&s);
        s.go(Route::Profile(id.clone()));
        let scope = open(&mut s).remove(0);
        let (ticket, _) = start(&mut s, &scope);
        on_read(&mut s, &scope, ticket, Ok(answer(&id, &[("a", 9)], None)));
        let (ticket, _) = start(&mut s, &scope);
        on_read(&mut s, &scope, ticket, Err("Offline".into()));
        assert!(s.post("a").is_some());
        let (ticket, _) = start(&mut s, &scope);
        let denied = Reply {
            status: 404,
            token: None,
            server_timing: None,
            body: json!({"ok":false,"message":"Unavailable"}).to_string(),
        };
        on_read(&mut s, &scope, ticket, Ok(denied));
        assert!(s.post("a").is_none());
        assert_eq!(end(&s, &scope), End::Failed);
    }

    #[test]
    fn each_tab_and_column_reads_its_own_posts_and_old_views_are_dropped() {
        let mut s = state();
        let me = s.feed.as_ref().unwrap().me.id.clone();
        let id = space(&s);
        let scope = |id: &str, posts| Scope::Profile(id.to_owned(), posts);
        s.go(Route::Profile(me.clone()));
        assert_eq!(open(&mut s), [scope(&me, ProfilePosts::Roots)]);
        s.select_profile_tab(ProfileTab::Replies, None);
        assert_eq!(open(&mut s), [scope(&me, ProfilePosts::Replies)]);
        s.select_profile_tab(ProfileTab::Media, None);
        assert_eq!(open(&mut s), [scope(&me, ProfilePosts::Media)]);
        s.go(Route::Thread("p".into()));
        assert_eq!(open(&mut s), [scope(&me, ProfilePosts::Media)]);
        s.go(Route::Feed);
        s.add_feed_column(0, FeedColumn::Profile(id.clone()));
        s.add_feed_column(1, FeedColumn::Profile(me.clone()));
        assert_eq!(
            open(&mut s),
            [
                scope(&id, ProfilePosts::Roots),
                scope(&me, ProfilePosts::All)
            ]
        );
        assert_eq!(s.net.as_ref().unwrap().pages.len(), 2 + MAX_INACTIVE);
    }

    #[test]
    fn a_long_space_draws_history_rows_and_offers_more() {
        for size in [(390., 780.), (1440., 850.)] {
            let mut s = state();
            let id = space(&s);
            s.feed.as_mut().unwrap().posts.clear();
            s.go(Route::Profile(id.clone()));
            let scope = open(&mut s).remove(0);
            let (ticket, _) = start(&mut s, &scope);
            let names: Vec<_> = (0..14).map(|i| format!("history{i}")).collect();
            let posts: Vec<_> = names
                .iter()
                .enumerate()
                .map(|(i, name)| (name.as_str(), 28 - i as u32))
                .collect();
            on_read(
                &mut s,
                &scope,
                ticket,
                Ok(answer(&id, &posts, Some("next"))),
            );
            let mut rt = rune::Runtime::new(s, crate::view, size, rune::Env::new(false, 2.));
            for _ in 0..30 {
                rt.frame(1. / 60.);
            }
            assert!(rt.presented("post/history0/like").is_some(), "{size:?}");
            rt.pointer_move(size.0 / 2., 500.);
            for _ in 0..40 {
                rt.wheel(size.0 / 2., 500., -600.);
                for _ in 0..4 {
                    rt.frame(1. / 60.);
                }
            }
            assert!(rt.presented("post/history13/like").is_some(), "{size:?}");
            assert!(rt.presented("profile/load-more").is_some(), "{size:?}");
        }
    }
}
