//! Recovery for interrupted posts and replies. Drafts and upload bytes stay
//! in memory. A restored item requires an explicit retry.
use crate::{State, link::Net};
use feed_core::{Outbox, Shelf, Unsaved, Unstored, retry_delay};
use rune::AppHandle;
use std::{
    sync::{LazyLock, Mutex},
    time::Duration,
};

/// Snapshots on their way to the store, kept until they get there.
static SHELF: LazyLock<Mutex<Shelf>> = LazyLock::new(Mutex::default);

pub(crate) struct Recovery {
    store: Outbox,
    /// Each pending id with the files it still waits for.
    saved: Vec<(String, usize)>,
}

pub(crate) fn open(net: &mut Net, client: &str) {
    net.recovery = None;
    read(net, client.to_owned(), 0);
}

fn read(net: &mut Net, client: String, failures: u32) {
    let (Some(session), Some(id)) = (&net.session, net.client.id()) else {
        return;
    };
    let Some(store) = Outbox::new(&client, &net.server, session, id) else {
        return;
    };
    let generation = net.generation;
    let handle = net.handle.clone();
    let key = store.key().to_owned();
    // Serialize reads with writes so switching away and back sees the last save.
    run(move || {
        let snapshot = load(&key);
        handle.update_if(move |s: &mut State, _| {
            let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                return false;
            };
            let bytes = match snapshot {
                Ok(bytes) => bytes,
                Err(why) => {
                    // Saving now could replace messages we couldn't read, so
                    // read the store again first.
                    let failures = failures + 1;
                    let handle = net.handle.clone();
                    if why == Unstored::Failed {
                        later(retry_delay(failures), move || {
                            handle.update_if(move |s, _| {
                                if let Some(net) =
                                    s.net.as_mut().filter(|n| n.generation == generation)
                                {
                                    read(net, client, failures);
                                }
                                false
                            });
                        });
                    }
                    if failures == 1 {
                        s.show_notice("Couldn’t open local storage for unsent messages.");
                    }
                    return failures == 1;
                }
            };
            let restored = bytes
                .as_ref()
                .is_some_and(|bytes| store.restore(&mut net.client, bytes) > 0);
            if restored && let Some(feed) = &s.feed {
                for post in &feed.posts {
                    if let Some(id) = &post.client_id {
                        net.client.dismiss_failed(id);
                    }
                }
            }
            net.recovery = Some(Recovery {
                store,
                saved: Vec::new(),
            });
            // Include any new sends that raced the load.
            if restored && net.client.submissions().is_empty() {
                store_later(key, None, net.handle.clone());
            } else {
                save(net);
            }
            crate::link::uploads::rejoin(s);
            restored
        });
    });
}

pub(crate) fn save(net: &mut Net) {
    let Some(recovery) = &mut net.recovery else {
        return;
    };
    let pending = net
        .client
        .submissions()
        .iter()
        .filter(|item| !item.accepted)
        .map(|item| (item.id.clone(), item.waiting_files()));
    if pending.clone().eq(recovery.saved.iter().cloned()) {
        return;
    }
    recovery.saved = pending.collect();
    let bytes = recovery.store.snapshot(&net.client);
    store_later(recovery.store.key().to_owned(), bytes, net.handle.clone());
}

/// Runs after the saves so far, but only once this device holds them. A failed save, or a store
/// that couldn't be read yet, leaves the job for a later call.
#[cfg(target_os = "ios")]
pub(crate) fn once_saved(net: &Net, job: impl FnOnce() + Send + 'static) {
    let Some(recovery) = &net.recovery else { return };
    let key = recovery.store.key().to_owned();
    run(move || {
        let saved = shelf().unsaved(&key).is_none();
        if saved {
            job();
        }
    });
}

pub(crate) fn clear(net: &Net, client: &str) {
    let Some(session) = &net.session else { return };
    for cloud in &session.workspaces {
        if let Some(store) = Outbox::new(client, &net.server, session, &cloud.id) {
            store_later(store.key().to_owned(), None, net.handle.clone());
        }
    }
}

fn store_later(key: String, bytes: Option<Vec<u8>>, handle: AppHandle<State>) {
    run(move || {
        let unsaved = shelf().save(&key, bytes, storage::write);
        follow_up(unsaved, handle);
    });
}

/// Keep trying even if the workspace closes, since only the shelf has these.
fn follow_up(unsaved: Option<Unsaved>, handle: AppHandle<State>) {
    let Some(unsaved) = unsaved else { return };
    if unsaved.first {
        handle.update(|s, _| {
            s.show_notice("Couldn’t save unsent messages on this device.");
        });
    }
    if let Some(delay) = unsaved.retry {
        later(delay, move || {
            run(move || {
                let unsaved = shelf().retry(storage::write);
                follow_up(unsaved, handle);
            });
        });
    }
}

fn load(key: &str) -> Result<Option<Vec<u8>>, Unstored> {
    if let Some(bytes) = shelf().unsaved(key) {
        return Ok(bytes.map(<[u8]>::to_vec));
    }
    storage::read(key)
}

fn shelf() -> std::sync::MutexGuard<'static, Shelf> {
    SHELF.lock().unwrap_or_else(|e| e.into_inner())
}

fn later(delay: u64, job: impl FnOnce() + Send + 'static) {
    let wait = rune::task::spawn_after("outbox-retry", Duration::from_millis(delay), job);
    if let Err(e) = wait {
        eprintln!("zo-feed: couldn't schedule an outbox retry: {e}");
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn run(job: impl FnOnce() + Send + 'static) {
    use std::sync::mpsc;
    type Job = Box<dyn FnOnce() + Send>;
    static WORK: LazyLock<mpsc::Sender<Job>> = LazyLock::new(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            for job in rx {
                job();
            }
        });
        tx
    });
    let _ = WORK.send(Box::new(job));
}

#[cfg(not(target_arch = "wasm32"))]
mod storage {
    use feed_core::Unstored;
    use rune::credentials::{CredentialError, Credentials};
    fn why(error: CredentialError) -> Unstored {
        match error {
            CredentialError::Failed(_) => Unstored::Failed,
            _ => Unstored::Refused,
        }
    }
    pub fn read(key: &str) -> Result<Option<Vec<u8>>, Unstored> {
        let saved = Credentials::system().read(key).map_err(why)?;
        Ok(saved.map(|c| c.secret().to_vec()))
    }
    pub fn write(key: &str, bytes: Option<&[u8]>) -> Result<(), Unstored> {
        let store = Credentials::system();
        match bytes {
            Some(bytes) => store.write(key, "pending", bytes),
            None => store.delete(key),
        }
        .map_err(why)
    }
}

#[cfg(target_arch = "wasm32")]
fn run(job: impl FnOnce()) {
    job();
}

#[cfg(target_arch = "wasm32")]
mod storage {
    use feed_core::Unstored;
    fn tab() -> Result<web_sys::Storage, Unstored> {
        web_sys::window()
            .ok_or(Unstored::Failed)?
            .session_storage()
            .map_err(|_| Unstored::Failed)?
            .ok_or(Unstored::Failed)
    }
    pub fn read(key: &str) -> Result<Option<Vec<u8>>, Unstored> {
        Ok(tab()?
            .get_item(key)
            .map_err(|_| Unstored::Failed)?
            .map(String::into_bytes))
    }
    pub fn write(key: &str, bytes: Option<&[u8]>) -> Result<(), Unstored> {
        match bytes {
            Some(bytes) => tab()?.set_item(
                key,
                std::str::from_utf8(bytes).map_err(|_| Unstored::Failed)?,
            ),
            None => tab()?.remove_item(key),
        }
        .map_err(|_| Unstored::Failed)
    }
}
