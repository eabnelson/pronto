//! Cross-platform desktop notification hook (`UNUserNotificationCenter` on macOS).
//!
//! `clients/pronto/mac` registers a native [`DesktopNotifier`] at startup. On the first feed load for a
//! workspace, existing notifications are marked as seen without firing banners; any new unread
//! notification arriving afterwards is delivered as a native OS banner + sound, and the Dock
//! badge stays synced with the live unread count.

use std::collections::BTreeSet;
use std::sync::{Arc, OnceLock};

use crate::{Route, State};

/// Payload delivered to the host platform's native notification center.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopNotification {
    pub id: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub body: String,
    pub post_id: Option<String>,
}

/// Platform desktop notification backend (implemented by `clients/pronto/mac`).
pub trait DesktopNotifier: Send + Sync {
    fn deliver(&self, notification: DesktopNotification);
    fn set_badge_count(&self, count: usize);
    fn set_click_handler(&self, handler: Arc<dyn Fn(Option<String>) + Send + Sync>);
}

static NOTIFIER: OnceLock<Arc<dyn DesktopNotifier>> = OnceLock::new();

/// Registers the native desktop notification backend (called once at startup by `clients/pronto/mac`).
pub fn register_notifier(notifier: Arc<dyn DesktopNotifier>) {
    let _ = NOTIFIER.set(notifier);
}

/// Per-`State` tracking for seen notifications and Dock badge state.
#[derive(Default)]
pub struct DesktopNotifyState {
    workspace_id: Option<String>,
    seen: BTreeSet<String>,
    last_badge: Option<usize>,
    click_bound: bool,
}

fn sync_with(s: &mut State, notifier: &dyn DesktopNotifier) {
    if !s.desktop_notify.click_bound
        && let Some(handle) = s.handle.clone()
    {
        s.desktop_notify.click_bound = true;
        notifier.set_click_handler(Arc::new(move |post_id| {
            handle.show();
            handle.focus();
            handle.update(move |s, _| {
                s.close_modal();
                s.close_popovers();
                if let Some(pid) = post_id.filter(|id| !id.is_empty()) {
                    s.open_thread(&pid);
                } else {
                    s.go(Route::Activity);
                }
            });
        }));
    }

    let Some(feed) = s.feed.as_ref() else {
        s.desktop_notify.workspace_id = None;
        s.desktop_notify.seen.clear();
        if s.desktop_notify.last_badge != Some(0) {
            s.desktop_notify.last_badge = Some(0);
            notifier.set_badge_count(0);
        }
        return;
    };

    let unread = s.unread_notifications(feed);
    if s.desktop_notify.last_badge != Some(unread) {
        s.desktop_notify.last_badge = Some(unread);
        notifier.set_badge_count(unread);
    }

    // Seed existing notifications on first load (or after switching workspaces) so launching the
    // app never replays old unread banners.
    if s.desktop_notify.workspace_id.as_deref() != Some(feed.studio_id.as_str()) {
        s.desktop_notify.workspace_id = Some(feed.studio_id.clone());
        s.desktop_notify.seen.clear();
        for n in &feed.notifications {
            s.desktop_notify.seen.insert(n.id.clone());
        }
        return;
    }

    let mut to_deliver: Vec<DesktopNotification> = Vec::new();
    for n in &feed.notifications {
        if s.desktop_notify.seen.contains(&n.id) {
            continue;
        }
        s.desktop_notify.seen.insert(n.id.clone());
        if n.read || s.read_notifications.contains(&n.id) {
            continue;
        }
        let title = if n.title.trim().is_empty() {
            n.actor
                .as_ref()
                .map(|a| a.name.clone())
                .unwrap_or_else(|| s.layout.name.to_owned())
        } else {
            n.display_title().trim().to_owned()
        };
        let subtitle = n
            .space_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let body = n
            .body
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .to_owned();
        to_deliver.push(DesktopNotification {
            id: n.id.clone(),
            title,
            subtitle,
            body,
            post_id: n.post_id.clone(),
        });
    }

    // Deliver oldest-first so stacked banners appear in chronological order.
    for note in to_deliver.into_iter().rev() {
        notifier.deliver(note);
    }
}

/// Syncs desktop notification delivery and Dock badge count with current `State`.
pub fn sync(s: &mut State) {
    // The startup snapshot has no notification history. Seed only from a live read.
    if rune::is_headless() || matches!(s.link, crate::Link::Connecting | crate::Link::Offline(_)) {
        return;
    }
    let Some(notifier) = NOTIFIER.get() else {
        return;
    };
    sync_with(s, notifier.as_ref());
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

        fn set_click_handler(&self, _handler: Arc<dyn Fn(Option<String>) + Send + Sync>) {}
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
            assert_eq!(delivered[0].id, "notif_live_test");
            assert_eq!(delivered[0].title, "Alex Rivera mentioned you");
            assert_eq!(delivered[0].subtitle.as_deref(), Some("General"));
            assert_eq!(delivered[0].post_id.as_deref(), Some("post_123"));
        }

        // Subsequent syncs do not re-deliver the same notification.
        sync_with(&mut s, &mock);
        assert_eq!(mock.delivered.lock().unwrap().len(), 1);
    }
}
