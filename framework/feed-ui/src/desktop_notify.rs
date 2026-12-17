//! Desktop notifications follow the signed-in reader across ready Clouds. The
//! foreground uses the normal feed. Background readers only retain IDs and counts.
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::{Arc, OnceLock};

use crate::{Link, Route, State, link};
use feed_model::Notification;

#[cfg(not(target_arch = "wasm32"))]
mod background;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Destination {
    origin: String,
    reader: String,
    workspace: String,
    notification: String,
    post: Option<String>,
    space: Option<String>,
}

impl Destination {
    pub fn encode(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    pub fn decode(value: &str) -> Option<Self> {
        serde_json::from_str(value).ok()
    }

    fn allowed(&self, s: &State) -> bool {
        let Some(net) = &s.net else { return false };
        !s.desktop_notify.denied.contains(&self.workspace)
            && net.server.origin == self.origin
            && net.session.as_ref().is_some_and(|session| {
                session.signed_in
                    && session.person.as_ref().is_some_and(|p| p.id == self.reader)
                    && session
                        .workspaces
                        .iter()
                        .any(|w| w.ready && w.id == self.workspace)
            })
    }

    fn route(&self, s: &State) -> Route {
        if let Some(id) = self.post.as_ref().filter(|id| !id.is_empty()) {
            let root = s
                .feed
                .as_ref()
                .filter(|f| f.studio_id == self.workspace)
                .and_then(|f| f.post(id))
                .map_or(id, |p| &p.root_id);
            Route::Thread(root.clone())
        } else if let Some(id) = self.space.as_ref().filter(|id| !id.is_empty()) {
            Route::Profile(id.clone())
        } else {
            Route::Activity
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopNotification {
    pub id: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub body: String,
    pub destination: Destination,
}

pub type ClickHandler = Arc<dyn Fn(Destination) + Send + Sync>;

pub trait DesktopNotifier: Send + Sync {
    fn is_active(&self) -> Option<bool> {
        None
    }
    fn deliver(&self, notification: DesktopNotification);
    fn set_badge_count(&self, count: usize);
    fn set_click_handler(&self, handler: ClickHandler);
}

static NOTIFIER: OnceLock<Arc<dyn DesktopNotifier>> = OnceLock::new();

pub(crate) fn is_active() -> Option<bool> {
    NOTIFIER.get()?.is_active()
}

pub fn register_notifier(notifier: Arc<dyn DesktopNotifier>) {
    let _ = NOTIFIER.set(notifier);
}

#[derive(Default)]
struct Inbox {
    seeded: bool,
    seen: BTreeSet<String>,
    recent: VecDeque<String>,
    unread: usize,
}

#[derive(Default)]
pub struct DesktopNotifyState {
    owner: Option<(String, String)>,
    inboxes: BTreeMap<String, Inbox>,
    denied: BTreeSet<String>,
    #[cfg(not(target_arch = "wasm32"))]
    watches: BTreeMap<String, background::Watch>,
    last_badge: Option<usize>,
    click_bound: bool,
    pending: Option<Destination>,
}

impl DesktopNotifyState {
    pub(crate) fn unread(&self, workspace: &str) -> usize {
        self.inboxes.get(workspace).map_or(0, |inbox| inbox.unread)
    }

    fn badge(&mut self, notifier: &dyn DesktopNotifier) {
        let count = self.inboxes.values().map(|i| i.unread).sum();
        if self.last_badge != Some(count) {
            self.last_badge = Some(count);
            notifier.set_badge_count(count);
        }
    }

    pub(crate) fn deny(&mut self, id: &str) {
        if self.owner.is_some() {
            self.denied.insert(id.to_owned());
            self.inboxes.remove(id);
            if let Some(notifier) = NOTIFIER.get() {
                self.badge(notifier.as_ref());
            }
        }
    }

    fn observe(
        &mut self,
        notifier: &dyn DesktopNotifier,
        workspace: &str,
        name: &str,
        notes: &[Notification],
        read: Option<&BTreeSet<String>>,
    ) {
        let Some((origin, reader)) = &self.owner else {
            return;
        };
        self.denied.remove(workspace);
        let inbox = match self.inboxes.get_mut(workspace) {
            Some(inbox) => inbox,
            None => self.inboxes.entry(workspace.to_owned()).or_default(),
        };
        inbox.unread = 0;
        for n in notes.iter().rev() {
            let unread = !n.read && !read.is_some_and(|ids| ids.contains(&n.id));
            inbox.unread += usize::from(unread);
            if inbox.seen.contains(&n.id) {
                continue;
            }
            inbox.seen.insert(n.id.clone());
            inbox.recent.push_back(n.id.clone());
            if inbox.recent.len() > 512
                && let Some(old) = inbox.recent.pop_front()
            {
                inbox.seen.remove(&old);
            }
            if !inbox.seeded || !unread {
                continue;
            }
            let title = if n.title.trim().is_empty() {
                n.actor
                    .as_ref()
                    .map_or_else(|| name.to_owned(), |a| a.name.clone())
            } else {
                n.display_title().trim().to_owned()
            };
            let subtitle = n
                .space_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or_else(|| name.to_owned(), |space| format!("{name} · {space}"));
            notifier.deliver(DesktopNotification {
                id: serde_json::json!([origin, reader, workspace, n.id]).to_string(),
                title,
                subtitle: Some(subtitle),
                body: n.body.as_deref().unwrap_or("").trim().to_owned(),
                destination: Destination {
                    origin: origin.clone(),
                    reader: reader.clone(),
                    workspace: workspace.to_owned(),
                    notification: n.id.clone(),
                    post: n.post_id.clone(),
                    space: n.space_actor_id.clone(),
                },
            });
        }
        inbox.seeded = true;
        self.badge(notifier);
    }
}

fn clicked(s: &mut State, tx: &mut rune::Tx, target: Destination) {
    if s.net.as_ref().is_some_and(|n| n.session.is_none()) && s.link == Link::Connecting {
        s.desktop_notify.pending = Some(target);
        return;
    }
    if !target.allowed(s) {
        return;
    }
    if s.net.as_ref().and_then(|net| net.client.id()) != Some(&target.workspace)
        && !link::select_workspace(s, &target.workspace, tx)
    {
        return;
    }
    s.close_modal();
    s.close_popovers();
    match target.route(s) {
        Route::Thread(id) => s.open_thread(&id),
        route => s.go(route),
    }
    tx.scroll_to_y("panel/scroll", 0.0);
    tx.scroll_to_y("page/scroll", 0.0);
    s.mark_notification_read(Some(&target.notification));
}

pub(crate) fn resume_click(s: &mut State, tx: &mut rune::Tx) {
    if let Some(target) = s.desktop_notify.pending.take() {
        clicked(s, tx, target);
    }
}

pub(crate) fn disconnect(s: &mut State) {
    let bound = s.desktop_notify.click_bound;
    s.desktop_notify = DesktopNotifyState {
        click_bound: bound,
        ..Default::default()
    };
    if let Some(notifier) = NOTIFIER.get() {
        s.desktop_notify.badge(notifier.as_ref());
    }
}

pub(crate) fn watch_workspaces(s: &mut State) {
    let Some(notifier) = NOTIFIER.get().filter(|_| !rune::is_headless()) else {
        return;
    };
    let Some(net) = &s.net else { return };
    let Some(session) = net.session.as_ref().filter(|ss| ss.signed_in) else {
        return;
    };
    let Some(person) = &session.person else {
        return disconnect(s);
    };
    let owner = (net.server.origin.clone(), person.id.clone());
    let state = &mut s.desktop_notify;
    if state.owner.as_ref() != Some(&owner) {
        state.inboxes.clear();
        state.denied.clear();
        #[cfg(not(target_arch = "wasm32"))]
        state.watches.clear();
        state.owner = Some(owner);
    }
    state
        .inboxes
        .retain(|id, _| session.workspaces.iter().any(|w| w.ready && w.id == *id));
    state.badge(notifier.as_ref());
    #[cfg(not(target_arch = "wasm32"))]
    background::watch(s);
}

/// Bind early so a click that launches a closed app can wait for session validation.
/// Startup snapshots and warm previews must never seed notification history.
pub fn sync(s: &mut State) {
    let Some(notifier) = NOTIFIER.get().filter(|_| !rune::is_headless()) else {
        return;
    };
    if !s.desktop_notify.click_bound
        && let Some(handle) = s.handle.clone()
    {
        s.desktop_notify.click_bound = true;
        notifier.set_click_handler(Arc::new(move |target| {
            handle.show();
            handle.focus();
            handle.update(move |s, tx| clicked(s, tx, target));
        }));
    }
    if s.link == Link::Live
        && let (Some(feed), Some(net)) = (&s.feed, &s.net)
        && net.client.id() == Some(&feed.studio_id)
        && s.desktop_notify
            .owner
            .as_ref()
            .is_some_and(|(origin, reader)| *origin == net.server.origin && *reader == feed.me.id)
    {
        s.desktop_notify.observe(
            notifier.as_ref(),
            &feed.studio_id,
            &feed.studio_name,
            &feed.notifications,
            Some(&s.read_notifications),
        );
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use feed_model::Notification;

    use super::*;

    #[derive(Default)]
    struct MockNotifier {
        delivered: Mutex<Vec<DesktopNotification>>,
        badges: Mutex<Vec<usize>>,
    }

    impl DesktopNotifier for MockNotifier {
        fn deliver(&self, notification: DesktopNotification) {
            self.delivered.lock().unwrap().push(notification);
        }

        fn set_badge_count(&self, count: usize) {
            self.badges.lock().unwrap().push(count);
        }

        fn set_click_handler(&self, _handler: ClickHandler) {}
    }

    fn sync_with(s: &mut State, mock: &MockNotifier) {
        let feed = s.feed.as_ref().unwrap();
        s.desktop_notify.owner = Some(("https://feed.example.test".into(), feed.me.id.clone()));
        s.desktop_notify.observe(
            mock,
            &feed.studio_id,
            &feed.studio_name,
            &feed.notifications,
            Some(&s.read_notifications),
        );
    }

    #[test]
    fn independent_baselines_aggregate_counts_and_never_replay_on_switch() {
        let mock = MockNotifier::default();
        let mut state = DesktopNotifyState {
            owner: Some(("https://feed.example.test".into(), "reader".into())),
            ..Default::default()
        };
        let note = |id: &str, read: bool| -> Notification {
            serde_json::from_value(serde_json::json!({
                "kind":"mention", "title":"A mention", "id":id, "read":read, "postId":"post_1",
                "spaceName":"Launch", "createdAt":"2026-12-01T10:00:00Z"
            }))
            .unwrap()
        };
        state.observe(&mock, "one", "Design", &[note("old", false)], None);
        state.observe(&mock, "two", "Research", &[note("old", false)], None);
        assert!(mock.delivered.lock().unwrap().is_empty());
        assert_eq!(mock.badges.lock().unwrap().last(), Some(&2));
        let notes = [note("read", true), note("new", false), note("old", false)];
        state.observe(&mock, "two", "Research", &notes, None);
        state.observe(&mock, "one", "Design", &notes, None);
        state.observe(
            &mock,
            "two",
            "Research",
            &notes,
            Some(&BTreeSet::from(["new".into()])),
        );
        let banners = mock.delivered.lock().unwrap();
        assert_eq!(banners.len(), 2);
        assert_ne!(banners[0].id, banners[1].id);
        assert_eq!(banners[0].subtitle.as_deref(), Some("Research · Launch"));
        assert_eq!(banners[0].destination.workspace, "two");
        assert_eq!(banners[1].destination.workspace, "one");
        assert_eq!(state.unread("two"), 1);
        assert_eq!(mock.badges.lock().unwrap().last(), Some(&3));
        let target = &banners[0].destination;
        assert_eq!(Destination::decode(&target.encode()).as_ref(), Some(target));
    }

    #[test]
    fn banner_waits_for_session_and_rejects_wrong_reader_origin_or_unavailable_cloud() {
        let app = rune::App::new(crate::spec("Feed"));
        let origin = "https://feed.example.test";
        let mut s = State::sample();
        s.net = Some(link::Net::new(app.handle(), origin.into()));
        s.link = Link::Connecting;
        let mut target = Destination {
            origin: origin.into(),
            reader: "reader".into(),
            workspace: "two".into(),
            notification: "note".into(),
            post: Some("thread".into()),
            space: Some("space".into()),
        };
        clicked(&mut s, &mut rune::Tx::default(), target.clone());
        assert_eq!(s.desktop_notify.pending, Some(target.clone()));
        let session: feed_client::Session = serde_json::from_value(serde_json::json!({
            "signedIn":true, "person":{"id":"reader","name":"Alex Rivera"},
            "workspaces":[{"id":"one","name":"Design","ready":true},
                          {"id":"two","name":"Research","ready":true},
                          {"id":"off","name":"Waiting","ready":false}]
        }))
        .unwrap();
        let net = s.net.as_mut().unwrap();
        net.client.connect(&session, Some("one"));
        net.session = Some(session);
        assert!(target.allowed(&s));
        s.desktop_notify.owner = Some((origin.into(), target.reader.clone()));
        s.desktop_notify.deny("two");
        assert!(!target.allowed(&s));
        s.desktop_notify
            .observe(&MockNotifier::default(), "two", "Research", &[], None);
        assert!(target.allowed(&s));
        assert_eq!(target.route(&s), Route::Thread("thread".into()));
        target.post = None;
        assert_eq!(target.route(&s), Route::Profile("space".into()));
        target.space = None;
        assert_eq!(target.route(&s), Route::Activity);
        for bad in [
            Destination {
                reader: "other".into(),
                ..target.clone()
            },
            Destination {
                workspace: "off".into(),
                ..target.clone()
            },
            Destination {
                origin: "https://other.example.test".into(),
                ..target.clone()
            },
        ] {
            clicked(&mut s, &mut rune::Tx::default(), bad);
            assert_eq!(s.net.as_ref().unwrap().client.id(), Some("one"));
            assert!(s.read_notifications.is_empty());
        }
        disconnect(&mut s);
        assert!(s.desktop_notify.pending.is_none());
    }

    #[test]
    fn seeds_existing_notifications_and_delivers_only_new_unread() {
        let mut s = State::sample();
        let mock = MockNotifier::default();

        // First sync seeds existing notifications without delivering banners.
        sync_with(&mut s, &mock);
        assert!(mock.delivered.lock().unwrap().is_empty());

        // Adding a new unread notification delivers it once and updates badge.
        if let Some(feed) = s.feed.as_mut() {
            feed.notifications.insert(
                0,
                Notification {
                    id: "notif_live_test".into(),
                    kind: "mention".into(),
                    title: "Alex Rivera mentioned you".into(),
                    body: Some("Checking desktop notifications".into()),
                    body_mentions: None,
                    actor: None,
                    visual_actor: None,
                    space_name: Some("General".into()),
                    space_actor_id: None,
                    post_id: Some("post_123".into()),
                    read: false,
                    created_at: "2026-12-09T12:00:00Z".into(),
                },
            );
        }

        sync_with(&mut s, &mock);
        {
            let delivered = mock.delivered.lock().unwrap();
            assert_eq!(delivered.len(), 1);
            assert_eq!(delivered[0].destination.notification, "notif_live_test");
            assert_eq!(delivered[0].title, "Alex Rivera mentioned you");
            assert_eq!(
                delivered[0].subtitle.as_deref(),
                Some(format!("{} · General", s.feed.as_ref().unwrap().studio_name).as_str())
            );
            assert_eq!(delivered[0].destination.post.as_deref(), Some("post_123"));
        }

        // Subsequent syncs do not re-deliver the same notification.
        sync_with(&mut s, &mock);
        assert_eq!(mock.delivered.lock().unwrap().len(), 1);
    }
}
