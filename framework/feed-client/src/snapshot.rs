//! The last server-confirmed first page. Local drafts never enter this snapshot.
use crate::{Answer, Problem, Reply, Server, Session, parse_answer};
use feed_model::FeedState;
use serde_json::Value;
use std::collections::HashMap;

const MAX_BYTES: usize = 2 * 1024 * 1024;
const LIFETIME_MS: i64 = 300_000;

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
        let a = cache("alex", "one");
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
        assert!(cache("sam", "one").decode(&bytes, 101).is_none());
        assert!(cache("alex", "two").decode(&bytes, 101).is_none());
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

/// One short-lived snapshot per application. A fresh, signed-in session must
/// select the same person, origin and ready workspace before it may be drawn.
pub struct Cache {
    scope: String,
    #[cfg(not(target_arch = "wasm32"))]
    key: [u8; 32],
}

impl Cache {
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
        (scope == self.scope && (0..LIFETIME_MS).contains(&now.saturating_sub(saved)))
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
            Self::clear();
        }
    }
}

#[cfg(target_arch = "wasm32")]
impl Cache {
    const NAME: &str = "zo-feed-page-v1";
    fn storage() -> Option<web_sys::Storage> {
        web_sys::window()?.session_storage().ok()?
    }
    pub fn load(self, now: i64, done: impl FnOnce(FeedState) + Send + 'static) {
        if let Some(value) = Self::storage().and_then(|s| s.get_item(Self::NAME).ok().flatten())
            && let Some(feed) = self.decode(value.as_bytes(), now)
        {
            done(feed);
        }
    }
    fn write(self, bytes: Vec<u8>) {
        if let (Some(storage), Ok(value)) = (Self::storage(), String::from_utf8(bytes)) {
            let _ = storage.set_item(Self::NAME, &value);
        }
    }
    pub fn clear() {
        if let Some(storage) = Self::storage() {
            let _ = storage.remove_item(Self::NAME);
        }
    }
}

// On Apple platforms the opaque sign-in lives in Keychain. Rotating it
// automatically invalidates the encrypted page in the app's cache directory.
#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::*;
    use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
    use std::{fs, path::PathBuf, sync::Mutex};
    static FILE: Mutex<u64> = Mutex::new(0);
    fn path() -> Option<PathBuf> {
        Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Caches/zo-feed/page-v1"))
    }
    impl Cache {
        fn cipher(&self) -> Option<LessSafeKey> {
            Some(LessSafeKey::new(
                UnboundKey::new(&AES_256_GCM, &self.key).ok()?,
            ))
        }
        fn read(&self, now: i64) -> Option<FeedState> {
            let path = path()?;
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
            let Some(path) = path() else { return };
            let Ok(mut guard) = FILE.lock() else { return };
            *guard += 1;
            let version = *guard;
            drop(guard);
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
                let Ok(guard) = FILE.lock() else { return };
                if *guard != version {
                    return;
                }
                let Some(dir) = path.parent() else { return };
                if fs::create_dir_all(dir).is_err() {
                    return;
                }
                let temp = path.with_extension(std::process::id().to_string());
                if fs::write(&temp, [nonce.as_slice(), &bytes].concat()).is_ok() {
                    let _ = fs::rename(temp, path);
                }
            });
        }
        pub fn clear() {
            if let Ok(mut guard) = FILE.lock() {
                *guard += 1;
                if let Some(path) = path() {
                    let _ = fs::remove_file(path);
                }
            }
        }
    }
}
