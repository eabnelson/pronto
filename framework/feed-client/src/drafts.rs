//! Persisted composer and reply drafts, scoped per `(origin, reader, workspace)`.
//!
//! - **Native (macOS / iOS)**: encrypted with AES-256-GCM using a key derived from the bearer
//!   token (so sign-out or token rotation invalidates drafts automatically), written atomically
//!   via a serialized background writer with per-key latest-value coalescing (so clearing a draft
//!   after post submit can never be undone by an earlier queued save) and a `.previous` backup
//!   for crash recovery.
//! - **Web (`wasm32`)**: stored per-scope in `sessionStorage` and wiped on sign-out.

use std::collections::BTreeMap;

use crate::{Server, Session};

const MAX_BYTES: usize = 256 * 1024;
const MAX_ENTRIES: usize = 64;
const MAX_TEXT_BYTES: usize = 32 * 1024;

/// A signed-in workspace scope for persisting drafts.
#[derive(Clone)]
pub struct DraftStore {
    scope: String,
    #[cfg(not(target_arch = "wasm32"))]
    key: [u8; 32],
}

enum EncodedDrafts {
    Empty,
    Bytes(Vec<u8>),
}

impl DraftStore {
    const PREFIX: &'static str = "zo-feed-drafts-v1-";

    pub fn new(server: &Server, session: &Session, workspace: &str) -> Option<Self> {
        if !session.signed_in
            || !session
                .workspaces
                .iter()
                .any(|w| w.ready && w.id == workspace)
        {
            return None;
        }
        let scope =
            serde_json::to_string(&(&server.origin, &session.person.as_ref()?.id, workspace))
                .ok()?;
        Some(Self {
            scope,
            #[cfg(not(target_arch = "wasm32"))]
            key: {
                use sha2::{Digest, Sha256};
                Sha256::new()
                    .chain_update(b"zo-feed-drafts-v1")
                    .chain_update(server.token.as_ref()?)
                    .finalize()
                    .into()
            },
        })
    }

    pub fn file_name(&self) -> String {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        self.scope.hash(&mut h);
        format!("{}{:016x}", Self::PREFIX, h.finish())
    }

    fn encode(&self, entries: &BTreeMap<String, String>) -> EncodedDrafts {
        let mut cleaned = BTreeMap::new();
        for (k, v) in entries.iter().take(MAX_ENTRIES) {
            if !v.trim().is_empty() && v.len() <= MAX_TEXT_BYTES {
                cleaned.insert(k.clone(), v.clone());
            }
        }
        if cleaned.is_empty() {
            return EncodedDrafts::Empty;
        }
        // Trim excess entries until serialized payload fits `MAX_BYTES` instead of deleting
        // all saved drafts on overflow.
        while !cleaned.is_empty() {
            if let Ok(bytes) = serde_json::to_vec(&(&self.scope, &cleaned))
                && bytes.len() <= MAX_BYTES
            {
                return EncodedDrafts::Bytes(bytes);
            }
            // Drop the largest draft entry first to keep as many drafts as possible.
            let Some(drop_key) = cleaned
                .iter()
                .max_by_key(|(_, v)| v.len())
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            cleaned.remove(&drop_key);
        }
        EncodedDrafts::Empty
    }

    fn decode(&self, bytes: &[u8]) -> Option<BTreeMap<String, String>> {
        if bytes.len() > MAX_BYTES {
            return None;
        }
        let (scope, entries): (String, BTreeMap<String, String>) =
            serde_json::from_slice(bytes).ok()?;
        (scope == self.scope).then_some(entries)
    }

    /// Loads saved drafts for this scope asynchronously.
    pub fn load(self, done: impl FnOnce(BTreeMap<String, String>) + Send + 'static) {
        #[cfg(target_arch = "wasm32")]
        {
            let map = Self::storage()
                .and_then(|s| s.get_item(&self.file_name()).ok().flatten())
                .and_then(|raw| self.decode(raw.as_bytes()))
                .unwrap_or_default();
            done(map);
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            native::enqueue_read(self, done);
        }
    }

    /// Coalesced background save (or delete when `entries` has no non-empty drafts).
    pub fn save(&self, entries: &BTreeMap<String, String>) {
        let payload = self.encode(entries);
        #[cfg(target_arch = "wasm32")]
        {
            if let Some(storage) = Self::storage() {
                let key = self.file_name();
                match payload {
                    EncodedDrafts::Bytes(b) => {
                        if let Ok(text) = String::from_utf8(b) {
                            let _ = storage.set_item(&key, &text);
                        }
                    }
                    EncodedDrafts::Empty => {
                        let _ = storage.remove_item(&key);
                    }
                }
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            let name = self.file_name();
            match payload {
                EncodedDrafts::Empty => native::enqueue_write(name, None),
                EncodedDrafts::Bytes(plain) => {
                    if let Some(sealed) = self.seal_bytes(plain) {
                        native::enqueue_write(name, Some(sealed));
                    }
                }
            }
        }
    }

    /// Removes all persisted drafts across scopes (called on sign-out).
    pub fn clear_all() {
        #[cfg(target_arch = "wasm32")]
        {
            if let Some(storage) = Self::storage()
                && let Ok(len) = storage.length()
            {
                let mut remove = Vec::new();
                for i in 0..len {
                    if let Ok(Some(k)) = storage.key(i)
                        && k.starts_with(Self::PREFIX)
                    {
                        remove.push(k);
                    }
                }
                for k in remove {
                    let _ = storage.remove_item(&k);
                }
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            native::clear_all();
        }
    }

    #[cfg(target_arch = "wasm32")]
    fn storage() -> Option<web_sys::Storage> {
        web_sys::window()?.session_storage().ok()?
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::*;
    use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
    use std::collections::{HashMap, VecDeque};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::{Condvar, LazyLock, Mutex};

    #[derive(Clone)]
    pub(super) enum Op {
        Write(Vec<u8>),
        Delete,
    }

    /// Per-key coalescing background queue: a newer write/delete for the same key replaces any
    /// still-queued older write so clearing a draft on post submit can never be raced.
    pub(super) struct CoalescingQueue {
        order: VecDeque<String>,
        pending: HashMap<String, Op>,
        reads: VecDeque<(DraftStore, Box<dyn FnOnce(BTreeMap<String, String>) + Send>)>,
        clear_all: bool,
    }

    impl CoalescingQueue {
        pub(super) fn new() -> Self {
            Self {
                order: VecDeque::new(),
                pending: HashMap::new(),
                reads: VecDeque::new(),
                clear_all: false,
            }
        }

        pub(super) fn push_write(&mut self, key: String, payload: Option<Vec<u8>>) {
            let op = match payload {
                Some(bytes) => Op::Write(bytes),
                None => Op::Delete,
            };
            if !self.pending.contains_key(&key) {
                self.order.push_back(key.clone());
            }
            self.pending.insert(key, op);
        }

        pub(super) fn pop_write(&mut self) -> Option<(String, Op)> {
            while let Some(key) = self.order.pop_front() {
                if let Some(op) = self.pending.remove(&key) {
                    return Some((key, op));
                }
            }
            None
        }
    }

    static WORKER: LazyLock<(Mutex<CoalescingQueue>, Condvar)> = LazyLock::new(|| {
        let pair = (Mutex::new(CoalescingQueue::new()), Condvar::new());
        pair
    });
    static STARTED: std::sync::Once = std::sync::Once::new();

    fn ensure_worker() {
        STARTED.call_once(|| {
            let _ = std::thread::Builder::new()
                .name("zo-feed-drafts".into())
                .spawn(|| {
                    let (lock, cv) = &*WORKER;
                    loop {
                        let (clear_all, write_item, read_item) = {
                            let mut q = lock.lock().unwrap_or_else(|e| e.into_inner());
                            while !q.clear_all && q.pending.is_empty() && q.reads.is_empty() {
                                q = cv.wait(q).unwrap_or_else(|e| e.into_inner());
                            }
                            if q.clear_all {
                                q.clear_all = false;
                                q.order.clear();
                                q.pending.clear();
                                (true, None, None)
                            } else if let Some(w) = q.pop_write() {
                                (false, Some(w), None)
                            } else {
                                (false, None, q.reads.pop_front())
                            }
                        };
                        if clear_all {
                            if let Some(dir) = directory() {
                                clear_dir(&dir);
                            }
                        } else if let Some((name, op)) = write_item {
                            if let Some(dir) = directory() {
                                apply_op(&dir, &name, op);
                            }
                        } else if let Some((store, done)) = read_item {
                            let map = directory()
                                .and_then(|dir| read_and_decode_with_backup(&dir, &store))
                                .unwrap_or_default();
                            done(map);
                        }
                    }
                });
        });
    }

    pub(super) fn enqueue_write(name: String, bytes: Option<Vec<u8>>) {
        ensure_worker();
        let (lock, cv) = &*WORKER;
        let mut q = lock.lock().unwrap_or_else(|e| e.into_inner());
        q.push_write(name, bytes);
        cv.notify_one();
    }

    pub(super) fn enqueue_read(
        store: DraftStore,
        done: impl FnOnce(BTreeMap<String, String>) + Send + 'static,
    ) {
        ensure_worker();
        let (lock, cv) = &*WORKER;
        let mut q = lock.lock().unwrap_or_else(|e| e.into_inner());
        q.reads.push_back((store, Box::new(done)));
        cv.notify_one();
    }

    pub(super) fn clear_all() {
        ensure_worker();
        let (lock, cv) = &*WORKER;
        let mut q = lock.lock().unwrap_or_else(|e| e.into_inner());
        q.clear_all = true;
        q.order.clear();
        q.pending.clear();
        cv.notify_one();
    }

    fn directory() -> Option<PathBuf> {
        Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Caches/zo-feed/drafts"))
    }

    fn clear_dir(dir: &Path) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let _ = fs::remove_file(entry.path());
        }
    }

    pub(super) fn apply_op(dir: &Path, name: &str, op: Op) {
        let primary = dir.join(format!("{name}.bin"));
        let backup = dir.join(format!("{name}.previous"));
        match op {
            Op::Delete => {
                let _ = fs::remove_file(&primary);
                let _ = fs::remove_file(&backup);
            }
            Op::Write(bytes) => {
                if fs::create_dir_all(dir).is_err() {
                    return;
                }
                if primary.exists() {
                    let _ = fs::copy(&primary, &backup);
                }
                let temp = dir.join(format!("{name}.tmp.{}", std::process::id()));
                if fs::write(&temp, &bytes).is_ok() {
                    let _ = fs::rename(&temp, &primary);
                }
            }
        }
    }

    pub(super) fn read_and_decode_with_backup(
        dir: &Path,
        store: &DraftStore,
    ) -> Option<BTreeMap<String, String>> {
        let name = store.file_name();
        let primary = dir.join(format!("{name}.bin"));
        let backup = dir.join(format!("{name}.previous"));
        for candidate in [&primary, &backup] {
            if let Ok(meta) = fs::metadata(candidate)
                && meta.len() > 28
                && meta.len() <= (MAX_BYTES + 28) as u64
                && let Ok(bytes) = fs::read(candidate)
                && let Some(plain) = store.open_bytes(bytes)
                && let Some(decoded) = store.decode(&plain)
            {
                return Some(decoded);
            }
        }
        None
    }

    impl DraftStore {
        fn cipher(&self) -> Option<LessSafeKey> {
            Some(LessSafeKey::new(
                UnboundKey::new(&AES_256_GCM, &self.key).ok()?,
            ))
        }

        pub(super) fn seal_bytes(&self, mut plain: Vec<u8>) -> Option<Vec<u8>> {
            let mut nonce = [0u8; 12];
            getrandom::fill(&mut nonce).ok()?;
            self.cipher()?
                .seal_in_place_append_tag(
                    Nonce::assume_unique_for_key(nonce),
                    Aad::from(self.scope.as_bytes()),
                    &mut plain,
                )
                .ok()?;
            let mut out = Vec::with_capacity(12 + plain.len());
            out.extend_from_slice(&nonce);
            out.extend_from_slice(&plain);
            Some(out)
        }

        pub(super) fn open_bytes(&self, mut sealed: Vec<u8>) -> Option<Vec<u8>> {
            let (nonce, data) = sealed.split_at_mut_checked(12)?;
            let plain = self
                .cipher()?
                .open_in_place(
                    Nonce::try_assume_unique_for_key(nonce).ok()?,
                    Aad::from(self.scope.as_bytes()),
                    data,
                )
                .ok()?;
            Some(plain.to_vec())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        fn test_store(workspace: &str) -> DraftStore {
            let server = Server {
                origin: "https://feed.example.test".into(),
                token: Some("tok_example_draft".into()),
            };
            let session: Session = serde_json::from_value(json!({
                "signedIn": true,
                "person": { "id": "usr_alex", "name": "Alex Rivera" },
                "workspaces": [{ "id": workspace, "name": "Test", "ready": true }]
            }))
            .expect("session");
            DraftStore::new(&server, &session, workspace).expect("draft store")
        }

        #[test]
        fn coalescing_queue_lets_clear_supersede_queued_save() {
            let mut q = CoalescingQueue::new();
            q.push_write("scope-a".into(), Some(b"first draft".to_vec()));
            q.push_write("scope-a".into(), Some(b"updated draft".to_vec()));
            q.push_write("scope-a".into(), None);

            let (key, op) = q.pop_write().expect("one coalesced op");
            assert_eq!(key, "scope-a");
            assert!(matches!(op, Op::Delete));
            assert!(q.pop_write().is_none());
        }

        #[test]
        fn encrypted_drafts_recover_from_backup_and_isolate_workspaces() {
            let dir = std::env::temp_dir().join(format!(
                "zo-feed-draft-test-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            let store_a = test_store("wsp_a");
            let store_b = test_store("wsp_b");

            let mut map = BTreeMap::new();
            map.insert("post:home".into(), "Launch checklist draft".into());
            let EncodedDrafts::Bytes(plain_v1) = store_a.encode(&map) else {
                panic!("expected encoded bytes");
            };
            let sealed_v1 = store_a.seal_bytes(plain_v1).unwrap();
            apply_op(&dir, &store_a.file_name(), Op::Write(sealed_v1));

            map.insert("post:home".into(), "Launch checklist draft v2".into());
            let EncodedDrafts::Bytes(plain_v2) = store_a.encode(&map) else {
                panic!("expected encoded bytes");
            };
            let sealed_v2 = store_a.seal_bytes(plain_v2).unwrap();
            apply_op(&dir, &store_a.file_name(), Op::Write(sealed_v2));

            // Corrupt primary file with >28 garbage bytes to simulate mid-write corruption;
            // decryption failure must fall back to `.previous` and recover v1.
            let primary = dir.join(format!("{}.bin", store_a.file_name()));
            fs::write(&primary, vec![0xABu8; 64]).unwrap();

            let recovered = read_and_decode_with_backup(&dir, &store_a).expect("backup decode");
            assert_eq!(
                recovered.get("post:home").map(String::as_str),
                Some("Launch checklist draft")
            );
            // Another workspace cannot decrypt or decode scope A's payload.
            let backup_raw = fs::read(dir.join(format!("{}.previous", store_a.file_name()))).unwrap();
            assert!(store_b.open_bytes(backup_raw).is_none());

            let _ = fs::remove_dir_all(&dir);
        }
    }
}
