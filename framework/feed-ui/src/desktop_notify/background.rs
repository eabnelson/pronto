//! Inactive Clouds check Activity on the hour without holding a stream open,
//! but never mutate the selected feed, navigation, snapshots or outbox.
use super::{NOTIFIER, State, link};
use feed_client::live::{self, Updates};
use std::sync::Arc;
use std::time::Duration;

pub(super) struct Watch {
    // A fresh allocation for every activation. A late callback must not match a
    // new watch for the same Cloud after switching twice or signing back in.
    key: Arc<str>,
    updates: Updates,
}

pub(super) fn watch(s: &mut State) {
    let Some(net) = &s.net else { return };
    let Some(session) = &net.session else { return };
    let ids: Vec<_> = session
        .workspaces
        .iter()
        .filter(|w| w.ready && Some(w.id.as_str()) != net.client.id())
        .map(|w| w.id.clone())
        .collect();
    s.desktop_notify.watches.retain(|id, _| ids.contains(id));
    for id in ids {
        if s.desktop_notify.watches.contains_key(&id) {
            continue;
        }
        let key = Arc::<str>::from(id.as_str());
        s.desktop_notify.watches.insert(
            id,
            Watch {
                key: key.clone(),
                updates: Updates::default(),
            },
        );
        // Seed the inbox silently before its first hourly check.
        schedule(s, &key, live::BURST_MS);
    }
}

fn current<'a>(s: &'a mut State, key: &Arc<str>) -> Option<&'a mut Updates> {
    let watch = s.desktop_notify.watches.get_mut(key.as_ref())?;
    Arc::ptr_eq(&watch.key, key).then_some(&mut watch.updates)
}

fn schedule(s: &mut State, key: &Arc<str>, delay: i64) {
    let now = link::now_ms();
    let Some(due) = current(s, key).and_then(|u| u.schedule(now, delay)) else {
        return;
    };
    let Some(net) = &s.net else { return };
    let handle = net.handle.clone();
    let name = key.clone();
    let wait = rune::task::spawn_after(
        "notification-refresh",
        // Native timers hold a worker until they fire. Release abandoned watches
        // within a minute even if their next check is an hour away.
        Duration::from_millis((due - now).min(60_000) as u64),
        move || {
            handle.update_if(move |s, _| {
                if current(s, &name).is_some_and(|u| u.take_wake(delay, due)) {
                    let remaining = due - link::now_ms();
                    if remaining > 0 {
                        schedule(s, &name, remaining);
                    } else {
                        read(s, name);
                    }
                }
                false
            });
        },
    );
    if wait.is_err()
        && let Some(updates) = current(s, key)
    {
        updates.take_wake(delay, due);
    }
}

fn read(s: &mut State, key: Arc<str>) {
    // Leave request workers free for foreground actions during a large sign-in.
    if s.desktop_notify
        .watches
        .values()
        .filter(|w| w.updates.is_reading())
        .count()
        >= 2
    {
        schedule(s, &key, 500);
        return;
    }
    let Some(updates) = current(s, &key) else {
        return;
    };
    updates.begin();
    let Some(net) = &s.net else { return };
    let handle = net.handle.clone();
    let request = feed_client::notification_page_request(&key);
    feed_client::send(&net.server, request, move |reply| {
        let denied = reply
            .as_ref()
            .is_ok_and(|r| matches!(r.status, 401 | 403 | 404));
        let page = reply
            .as_ref()
            .ok()
            .and_then(feed_client::parse_notifications);
        handle.update_if(move |s, _| {
            let Some(updates) = current(s, &key) else {
                return false;
            };
            updates.finish();
            let delay = link::until_next_hour(link::now_ms());
            let before = s.desktop_notify.unread(&key);
            if let Some(notifier) = NOTIFIER.get() {
                if denied {
                    s.desktop_notify.deny(&key);
                    link::forget_background_view(s, &key);
                } else if let Some(page) = page
                    && page.studio_id == key.as_ref()
                    && s.desktop_notify
                        .owner
                        .as_ref()
                        .is_some_and(|(_, reader)| *reader == page.me.id)
                {
                    s.desktop_notify.observe(
                        notifier.as_ref(),
                        &page.studio_id,
                        &page.studio_name,
                        &page.notifications,
                        None,
                    );
                }
            }
            schedule(s, &key, delay);
            before != s.desktop_notify.unread(&key)
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn late_activity_cannot_reach_a_reopened_watch() {
        let mut s = State::sample();
        let old = Arc::<str>::from("two");
        let new = Arc::<str>::from("two");
        s.desktop_notify.watches.insert(
            "two".into(),
            Watch {
                key: new.clone(),
                updates: Updates::default(),
            },
        );
        assert!(current(&mut s, &old).is_none());
        assert!(current(&mut s, &new).is_some());
        super::super::disconnect(&mut s);
        assert!(current(&mut s, &new).is_none());
    }
}
