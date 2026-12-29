//! Recovery for interrupted posts and replies. Drafts and upload bytes stay
//! in memory. A restored item requires an explicit retry.
use crate::{State, link::Net};
use feed_core::Outbox;

pub(crate) struct Recovery {
    store: Outbox,
    /// Each pending id with the files it still waits for.
    saved: Vec<(String, usize)>,
}

pub(crate) fn open(net: &mut Net, client: &str) {
    net.recovery = None;
    let (Some(session), Some(id)) = (&net.session, net.client.id()) else {
        return;
    };
    let Some(store) = Outbox::new(client, &net.server, session, id) else {
        return;
    };
    let generation = net.generation;
    let handle = net.handle.clone();
    let key = store.key().to_owned();
    // Serialize reads with writes so switching away and back sees the last save.
    run(move || {
        let snapshot = storage::read(&key);
        handle.update_if(move |s: &mut State, _| {
            let Some(net) = s.net.as_mut().filter(|n| n.generation == generation) else {
                return false;
            };
            let Ok(bytes) = snapshot else {
                s.show_notice("Couldn’t open local storage for unsent messages.");
                return true;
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
                run(move || {
                    let _ = storage::write(&key, None);
                });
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
    let key = recovery.store.key().to_owned();
    let generation = net.generation;
    let handle = net.handle.clone();
    run(move || {
        if storage::write(&key, bytes.as_deref()).is_err() {
            handle.update_if(move |s, _| {
                if !s.net.as_ref().is_some_and(|n| n.generation == generation) {
                    return false;
                }
                s.show_notice("Couldn’t save unsent messages on this device.");
                true
            });
        }
    });
}

pub(crate) fn clear(net: &Net, client: &str) {
    let Some(session) = &net.session else { return };
    for cloud in &session.workspaces {
        if let Some(store) = Outbox::new(client, &net.server, session, &cloud.id) {
            run(move || {
                let _ = storage::write(store.key(), None);
            });
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn run(job: impl FnOnce() + Send + 'static) {
    use std::sync::{LazyLock, mpsc};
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
    use rune::credentials::{CredentialError, Credentials};
    pub fn read(key: &str) -> Result<Option<Vec<u8>>, CredentialError> {
        Ok(Credentials::system()
            .read(key)?
            .map(|c| c.secret().to_vec()))
    }
    pub fn write(key: &str, bytes: Option<&[u8]>) -> Result<(), CredentialError> {
        let store = Credentials::system();
        match bytes {
            Some(bytes) => store.write(key, "pending", bytes),
            None => store.delete(key),
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn run(job: impl FnOnce()) {
    job();
}

#[cfg(target_arch = "wasm32")]
mod storage {
    fn tab() -> Result<web_sys::Storage, ()> {
        web_sys::window()
            .ok_or(())?
            .session_storage()
            .map_err(|_| ())?
            .ok_or(())
    }
    pub fn read(key: &str) -> Result<Option<Vec<u8>>, ()> {
        Ok(tab()?
            .get_item(key)
            .map_err(|_| ())?
            .map(String::into_bytes))
    }
    pub fn write(key: &str, bytes: Option<&[u8]>) -> Result<(), ()> {
        match bytes {
            Some(bytes) => tab()?.set_item(key, std::str::from_utf8(bytes).map_err(|_| ())?),
            None => tab()?.remove_item(key),
        }
        .map_err(|_| ())
    }
}
