//! The last server-confirmed first page. Local drafts never enter this snapshot.
use crate::{Answer, Problem, Reply, Server, Session, parse_answer};
use feed_model::FeedState;
use serde_json::Value;
use std::collections::HashMap;

const MAX_BYTES: usize = 2 * 1024 * 1024;
pub const LIFETIME_MS: i64 = 300_000;
const MAX_PAGES: usize = 5;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_delta_reorders_and_removes_posts_and_rejects_missing_versions() {
        let data: Value = serde_json::from_str(feed_model::SAMPLE_FEED).unwrap();
        let original = data["posts"][0].clone();
        let mut second = original.clone();
        second["id"] = json!("second");
        let reply = |posts: Value, versions: Value| {
            let mut data = data.clone();
            data["posts"] = posts;
            data["postVersions"] = versions;
            Reply {
                status: 200,
                token: None,
                server_timing: None,
                body: json!({"ok":true,"value":{"data":data}}).to_string(),
            }
        };
        let mut page = Page::default();
        page.apply(&reply(json!([original]), json!(["a"]))).unwrap();
        let updated = page
            .apply(&reply(json!([second, null]), json!(["b", "a"])))
            .unwrap()
            .0
            .unwrap();
        assert_eq!(updated.posts[0].id, "second");
        assert_eq!(updated.posts[1].id, original["id"]);
        assert!(
            page.apply(&reply(json!([null]), json!(["missing"])))
                .is_err()
        );
        let removed = page
            .apply(&reply(json!([null]), json!(["a"])))
            .unwrap()
            .0
            .unwrap();
        assert_eq!(removed.posts.len(), 1);
        assert_eq!(removed.posts[0].id, original["id"]);
    }

    #[test]
    fn startup_pages_expire_and_cannot_cross_accounts_or_workspaces() {
        let server = Server {
            origin: "https://app.example.test".into(),
            token: Some("example".into()),
        };
        let cache = |person: &str, workspace: &str| {
            let session = serde_json::from_value(
                json!({"signedIn":true,"person":{"name":"Alex","id":person},
                "workspaces":[{"name":"Sample","id":workspace,"ready":true}]}),
            )
            .unwrap();
            Cache::new(&server, &session, workspace).unwrap()
        };
        let a = cache("usr_alex", "wsp_local");
        assert_ne!(a.name(), cache("sam", "wsp_local").name());
        assert_ne!(a.name(), cache("usr_alex", "two").name());
        let mut data: Value = serde_json::from_str(feed_model::SAMPLE_FEED).unwrap();
        data["channelContacts"] = json!([{"id":"sample-contact"}]);
        let bytes = a.encode(&Page(data), 100).unwrap();
        assert!(!a.decode(&bytes, 101).unwrap().posts.is_empty());
        assert!(
            !std::str::from_utf8(&bytes)
                .unwrap()
                .contains("channelContacts")
        );
        assert!(a.decode(&bytes, 100 + LIFETIME_MS).is_none());
        assert!(cache("sam", "wsp_local").decode(&bytes, 101).is_none());
        assert!(cache("usr_alex", "two").decode(&bytes, 101).is_none());
    }
}

#[derive(Default)]
pub struct Page(Value);

impl Page {
    pub fn directory_version(&self) -> Option<&str> {
        self.0["directoryVersion"].as_str()
    }

    pub fn versions(&self) -> &[Value] {
        self.0["postVersions"].as_array().map_or(&[], Vec::as_slice)
    }

    pub fn apply(&mut self, reply: &Reply) -> Result<(Option<FeedState>, Option<String>), Problem> {
        self.apply_rows(reply, "posts")
    }

    pub fn apply_thread(
        &mut self,
        reply: &Reply,
    ) -> Result<(Option<feed_model::ThreadData>, Option<String>), Problem> {
        self.apply_rows(reply, "replies")
    }

    /// Reconstruct an owned thread only after the server confirmed its digest.
    pub fn confirmed_thread(&self) -> Result<feed_model::ThreadData, Problem> {
        serde::Deserialize::deserialize(&self.0)
            .map_err(|_| Problem::Unreachable("Missing thread".into()))
    }

    fn apply_rows<T: serde::de::DeserializeOwned>(
        &mut self,
        reply: &Reply,
        field: &str,
    ) -> Result<(Option<T>, Option<String>), Problem> {
        match parse_answer(reply)? {
            Answer::Unchanged { digest } => Ok((None, digest)),
            Answer::Data { mut data, digest } => {
                let invalid = || Problem::Unreachable("Incomplete feed update".into());
                let reuse_directory =
                    data.get("actors").is_none() && data.get("directoryVersion").is_some();
                if reuse_directory
                    && (self.directory_version().is_none()
                        || data["directoryVersion"] != self.0["directoryVersion"])
                {
                    return Err(invalid());
                }
                if let Some(versions) = data.get("postVersions") {
                    let versions = versions.as_array().ok_or_else(invalid)?;
                    let posts = data[field].as_array().ok_or_else(invalid)?;
                    if versions.len() != posts.len() {
                        return Err(invalid());
                    }
                    if posts.iter().any(Value::is_null) {
                        // Validate the entire mapping before moving rows. Cloning a long thread
                        // here used to allocate every message and attachment on each edit.
                        let mut previous: HashMap<_, _> = self
                            .versions()
                            .iter()
                            .enumerate()
                            .filter_map(|(index, version)| Some((version.as_str()?, index)))
                            .collect();
                        let mut reuse = Vec::with_capacity(posts.len());
                        for (index, (slot, version)) in posts.iter().zip(versions).enumerate() {
                            if slot.is_null() {
                                let old = previous
                                    .remove(version.as_str().ok_or_else(invalid)?)
                                    .ok_or_else(invalid)?;
                                if self.0[field][old].is_null() {
                                    return Err(invalid());
                                }
                                reuse.push((index, old));
                            }
                        }
                        for (index, old) in reuse {
                            data[field][index] = self.0[field][old].take();
                        }
                    }
                }
                if reuse_directory {
                    for key in ["actors", "agents", "topics"] {
                        if let Some(value) = self.0.get_mut(key) {
                            data[key] = value.take();
                        }
                    }
                }
                let state = T::deserialize(&data).map_err(|e| Problem::Refused(e.to_string()))?;
                self.0 = data;
                Ok((Some(state), digest))
            }
        }
    }
}

/// One short-lived snapshot per Cloud. A fresh, signed-in session must
/// select the same person, origin and ready workspace before it may be drawn.
pub struct Cache {
    scope: String,
    #[cfg(not(target_arch = "wasm32"))]
    key: [u8; 32],
}

impl Cache {
    const PREFIX: &str = "zo-feed-page-v2-";

    fn name(&self) -> String {
        // This is a storage locator only. Always verify the full scope on read.
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        self.scope.hash(&mut h);
        format!("{}{:016x}", Self::PREFIX, h.finish())
    }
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
                    .chain_update(b"zo-feed-page-v1")
                    .chain_update(server.token.as_ref()?)
                    .finalize()
                    .into()
            },
        })
    }

    fn decode(&self, bytes: &[u8], now: i64) -> Option<FeedState> {
        if bytes.len() > MAX_BYTES {
            return None;
        }
        let (scope, saved, data): (String, i64, FeedState) = serde_json::from_slice(bytes).ok()?;
        let (_, person, workspace): (String, String, String) = serde_json::from_str(&scope).ok()?;
        (scope == self.scope
            && data.me.id == person
            && data.studio_id == workspace
            && (0..LIFETIME_MS).contains(&now.saturating_sub(saved)))
        .then_some(data)
    }

    fn encode(&self, page: &Page, now: i64) -> Option<Vec<u8>> {
        // Only the startup view. Contacts, channel configuration, notification
        // history and pagination always come from the fresh response.
        let fields: HashMap<_, _> = [
            "studioId",
            "studioName",
            "me",
            "homeId",
            "actors",
            "agents",
            "topics",
            "posts",
            "postParents",
        ]
        .into_iter()
        .filter_map(|key| Some((key, page.0.get(key)?)))
        .collect();
        let bytes = serde_json::to_vec(&(&self.scope, now, fields)).ok()?;
        (bytes.len() <= MAX_BYTES).then_some(bytes)
    }

    pub fn save(self, page: &Page, now: i64) {
        if let Some(bytes) = self.encode(page, now) {
            self.write(bytes);
        } else {
            self.remove();
        }
    }
}

#[cfg(target_arch = "wasm32")]
impl Cache {
    const INDEX: &str = "zo-feed-pages-v2";
    fn storage() -> Option<web_sys::Storage> {
        web_sys::window()?.session_storage().ok()?
    }
    pub fn load(self, now: i64, done: impl FnOnce(FeedState) + Send + 'static) {
        if let Some(value) = Self::storage().and_then(|s| s.get_item(&self.name()).ok().flatten())
            && let Some(feed) = self.decode(value.as_bytes(), now)
        {
            done(feed);
        }
    }
    fn write(self, bytes: Vec<u8>) {
        if let (Some(storage), Ok(value)) = (Self::storage(), String::from_utf8(bytes)) {
            let name = self.name();
            let mut pages = Self::pages(&storage);
            pages.retain(|key| key != &name);
            pages.insert(0, name.clone());
            for old in pages.iter().skip(MAX_PAGES) {
                let _ = storage.remove_item(old);
            }
            pages.truncate(MAX_PAGES);
            if storage
                .set_item(Self::INDEX, &serde_json::to_string(&pages).unwrap())
                .is_ok()
            {
                let _ = storage.set_item(&name, &value);
            }
        }
    }
    fn pages(storage: &web_sys::Storage) -> Vec<String> {
        let mut pages: Vec<String> = storage
            .get_item(Self::INDEX)
            .ok()
            .flatten()
            .and_then(|value| serde_json::from_str(&value).ok())
            .unwrap_or_default();
        pages.retain(|name| name.starts_with(Self::PREFIX));
        pages
    }
    pub fn remove(&self) {
        if let Some(storage) = Self::storage() {
            let _ = storage.remove_item(&self.name());
        }
    }
    pub fn clear() {
        if let Some(storage) = Self::storage() {
            for name in Self::pages(&storage) {
                let _ = storage.remove_item(&name);
            }
            let _ = storage.remove_item(Self::INDEX);
            let _ = storage.remove_item("zo-feed-page-v1");
        }
    }
}

// On Apple platforms the opaque sign-in lives in Keychain. Rotating it
// automatically invalidates the encrypted page in the app's cache directory.
#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::*;
    use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::{Arc, LazyLock, Mutex},
    };
    // Each write owns its own marker. Replacing or removing it cancels older writes of that Cloud.
    static WRITES: LazyLock<Mutex<HashMap<PathBuf, Arc<()>>>> = LazyLock::new(Default::default);
    fn directory() -> Option<PathBuf> {
        Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Caches/zo-feed"))
    }
    fn prune(dir: &Path, keep: usize) {
        let Ok(files) = fs::read_dir(dir) else { return };
        let mut pages: Vec<_> = files
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(Cache::PREFIX)
            })
            .map(|entry| {
                (
                    entry.metadata().and_then(|m| m.modified()).ok(),
                    entry.path(),
                )
            })
            .collect();
        pages.sort_unstable_by(|a, b| b.cmp(a));
        for (_, path) in pages.into_iter().skip(keep) {
            let _ = fs::remove_file(path);
        }
    }
    impl Cache {
        fn cipher(&self) -> Option<LessSafeKey> {
            Some(LessSafeKey::new(
                UnboundKey::new(&AES_256_GCM, &self.key).ok()?,
            ))
        }
        fn read(&self, now: i64) -> Option<FeedState> {
            let path = directory()?.join(self.name());
            if fs::metadata(&path).ok()?.len() > (MAX_BYTES + 28) as u64 {
                return None;
            }
            let mut bytes = fs::read(path).ok()?;
            let (nonce, data) = bytes.split_at_mut_checked(12)?;
            let plain = self
                .cipher()?
                .open_in_place(
                    Nonce::try_assume_unique_for_key(nonce).ok()?,
                    Aad::from(self.scope.as_bytes()),
                    data,
                )
                .ok()?;
            self.decode(plain, now)
        }
        pub fn load(self, now: i64, done: impl FnOnce(FeedState) + Send + 'static) {
            std::thread::spawn(move || {
                if let Some(feed) = self.read(now) {
                    done(feed);
                }
            });
        }
        pub(super) fn write(self, mut bytes: Vec<u8>) {
            let Some(dir) = directory() else { return };
            let path = dir.join(self.name());
            let version = Arc::new(());
            let Ok(mut writes) = WRITES.lock() else {
                return;
            };
            writes.insert(path.clone(), version.clone());
            drop(writes);
            std::thread::spawn(move || {
                let mut nonce = [0u8; 12];
                if getrandom::fill(&mut nonce).is_err() {
                    return;
                }
                let Some(key) = self.cipher() else { return };
                if key
                    .seal_in_place_append_tag(
                        Nonce::assume_unique_for_key(nonce),
                        Aad::from(self.scope.as_bytes()),
                        &mut bytes,
                    )
                    .is_err()
                {
                    return;
                }
                let Ok(mut writes) = WRITES.lock() else {
                    return;
                };
                if !writes
                    .get(&path)
                    .is_some_and(|current| Arc::ptr_eq(current, &version))
                {
                    return;
                }
                writes.remove(&path);
                if fs::create_dir_all(&dir).is_err() {
                    return;
                }
                let temp = path.with_extension(std::process::id().to_string());
                if fs::write(&temp, [nonce.as_slice(), &bytes].concat()).is_ok() {
                    if fs::rename(temp, path).is_ok() {
                        prune(&dir, MAX_PAGES);
                    }
                }
            });
        }
        pub fn remove(&self) {
            if let Ok(mut writes) = WRITES.lock()
                && let Some(dir) = directory()
            {
                let path = dir.join(self.name());
                writes.remove(&path);
                let _ = fs::remove_file(path);
            }
        }
        pub fn clear() {
            if let Ok(mut writes) = WRITES.lock()
                && let Some(dir) = directory()
            {
                writes.clear();
                prune(&dir, 0);
                let _ = fs::remove_file(dir.join("page-v1"));
                if let Ok(entries) = fs::read_dir(&dir) {
                    for entry in entries.flatten() {
                        if entry
                            .file_name()
                            .to_string_lossy()
                            .starts_with("zo-feed-last-v1-")
                        {
                            let _ = fs::remove_file(entry.path());
                        }
                    }
                }
            }
        }

        fn last_cloud_locator(server: &Server) -> Option<(PathBuf, String, [u8; 32])> {
            use sha2::{Digest, Sha256};
            use std::hash::{DefaultHasher, Hash, Hasher};
            let token = server.token.as_deref()?;
            let dir = directory()?;
            let mut h = DefaultHasher::new();
            server.origin.hash(&mut h);
            let path = dir.join(format!("zo-feed-last-v1-{:016x}", h.finish()));
            let key: [u8; 32] = Sha256::new()
                .chain_update(b"zo-feed-last-v1")
                .chain_update(token.as_bytes())
                .finalize()
                .into();
            Some((path, server.origin.clone(), key))
        }

        /// Remembers the last active `(person_id, workspace_id)` encrypted under the bearer token
        /// so native cold launch can decrypt the startup snapshot and start `read_feed` in parallel
        /// with `GET /api/session`. Serialized via `WRITES` so rapid switches and `Cache::clear()`
        /// never race on the temp file or resurrect state after sign-out.
        pub fn save_last_cloud(server: &Server, person_id: &str, workspace_id: &str) {
            let Some((path, origin, key)) = Self::last_cloud_locator(server) else {
                return;
            };
            let Ok(mut bytes) = serde_json::to_vec(&(person_id, workspace_id)) else {
                return;
            };
            let version = Arc::new(());
            let Ok(mut writes) = WRITES.lock() else {
                return;
            };
            writes.insert(path.clone(), version.clone());
            drop(writes);
            std::thread::spawn(move || {
                let mut nonce = [0u8; 12];
                if getrandom::fill(&mut nonce).is_err() {
                    return;
                }
                let Ok(unbound) = UnboundKey::new(&AES_256_GCM, &key) else {
                    return;
                };
                let cipher = LessSafeKey::new(unbound);
                if cipher
                    .seal_in_place_append_tag(
                        Nonce::assume_unique_for_key(nonce),
                        Aad::from(origin.as_bytes()),
                        &mut bytes,
                    )
                    .is_err()
                {
                    return;
                }
                let Ok(mut writes) = WRITES.lock() else {
                    return;
                };
                if !writes
                    .get(&path)
                    .is_some_and(|current| Arc::ptr_eq(current, &version))
                {
                    return;
                }
                writes.remove(&path);
                if let Some(dir) = path.parent()
                    && fs::create_dir_all(dir).is_err()
                {
                    return;
                }
                let temp = path.with_extension(std::process::id().to_string());
                if fs::write(&temp, [nonce.as_slice(), &bytes].concat()).is_ok() {
                    let _ = fs::rename(temp, path);
                }
            });
        }

        /// Decrypts the last active `(person_id, workspace_id)` and (when fresh) its startup page
        /// synchronously on the caller's background startup thread.
        pub fn load_last_cloud_and_page(
            server: &Server,
            now: i64,
        ) -> Option<(String, String, Option<FeedState>)> {
            use sha2::{Digest, Sha256};
            let (path, origin, key) = Self::last_cloud_locator(server)?;
            let mut bytes = fs::read(&path).ok()?;
            if bytes.len() <= 28 || bytes.len() > 4096 {
                return None;
            }
            let (nonce, data) = bytes.split_at_mut_checked(12)?;
            let cipher = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &key).ok()?);
            let plain = cipher
                .open_in_place(
                    Nonce::try_assume_unique_for_key(nonce).ok()?,
                    Aad::from(origin.as_bytes()),
                    data,
                )
                .ok()?;
            let (person_id, workspace_id): (String, String) = serde_json::from_slice(plain).ok()?;
            let scope = serde_json::to_string(&(&server.origin, &person_id, &workspace_id)).ok()?;
            let page_key: [u8; 32] = Sha256::new()
                .chain_update(b"zo-feed-page-v1")
                .chain_update(server.token.as_ref()?)
                .finalize()
                .into();
            let cache = Cache {
                scope,
                key: page_key,
            };
            let page = cache.read(now);
            Some((person_id, workspace_id, page))
        }
    }
}
