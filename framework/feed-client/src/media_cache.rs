//! Bounded encrypted on-disk media cache for native clients (macOS & iOS).
//!
//! Browsers already honor `Cache-Control: private, max-age=31536000, immutable` on `/artifacts/:id`.
//! Native clients keep an AES-256-GCM encrypted LRU cache in `Library/Caches/zo-feed/media/` keyed
//! by the active bearer token, so cold launches and post-eviction scroll-back load photos and avatars
//! from local SSD in ~1–2 ms with zero network round-trips, while sign-out or token rotation
//! invalidates every cached file immediately.

#[cfg(not(target_arch = "wasm32"))]
use crate::Server;

#[cfg(not(target_arch = "wasm32"))]
const MAX_CACHE_BYTES: u64 = if cfg!(target_os = "ios") {
    80 * 1024 * 1024
} else {
    200 * 1024 * 1024
};

#[cfg(not(target_arch = "wasm32"))]
const MAX_ENTRY_BYTES: usize = if cfg!(target_os = "ios") {
    8 * 1024 * 1024
} else {
    12 * 1024 * 1024
};

/// Fetches `fetch_url` using the encrypted on-disk media cache keyed by `canonical_url`.
/// Falls back cleanly to a direct network fetch if the cache is unavailable or misses.
#[cfg(not(target_arch = "wasm32"))]
pub fn fetch(
    server: &Server,
    canonical_url: &str,
    fetch_url: &str,
    done: impl FnOnce(Result<Vec<u8>, String>) + Send + 'static,
) {
    let Some(entry) = native::Entry::new(server, canonical_url) else {
        zo_client::fetch_bytes_with_server(Some(server), fetch_url, done);
        return;
    };
    let epoch = native::current_epoch();
    let server = server.clone();
    let fetch_url = fetch_url.to_owned();
    native::run_io(move || {
        if native::current_epoch() != epoch {
            done(Err("Cache cleared.".into()));
            return;
        }
        if let Some(bytes) = entry.read() {
            done(Ok(bytes));
            return;
        }
        zo_client::fetch_bytes_with_server(Some(&server), &fetch_url, move |res| {
            if let Ok(bytes) = &res
                && !bytes.is_empty()
                && bytes.len() <= MAX_ENTRY_BYTES
                && native::current_epoch() == epoch
            {
                let copy = bytes.clone();
                native::run_io(move || {
                    if native::current_epoch() == epoch {
                        entry.write(copy);
                    }
                });
            }
            done(res);
        });
    });
}

/// Deletes every cached media file on disk (called on sign-out).
pub fn clear_all() {
    #[cfg(not(target_arch = "wasm32"))]
    native::clear_all();
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::*;
    use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
    use sha2::{Digest, Sha256};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
    use std::sync::{LazyLock, mpsc};
    use std::time::{SystemTime, UNIX_EPOCH};

    static WRITE_COUNT: AtomicU32 = AtomicU32::new(0);
    static EPOCH: AtomicU64 = AtomicU64::new(0);

    pub(super) fn current_epoch() -> u64 {
        EPOCH.load(Ordering::Acquire)
    }

    type IoJob = Box<dyn FnOnce() + Send>;
    static IO_QUEUE: LazyLock<mpsc::Sender<IoJob>> = LazyLock::new(|| {
        let (tx, rx) = mpsc::channel::<IoJob>();
        let _ = std::thread::Builder::new()
            .name("zo-feed-media-cache".into())
            .spawn(move || {
                for job in rx {
                    job();
                }
            });
        tx
    });

    pub(super) fn run_io(job: impl FnOnce() + Send + 'static) {
        let _ = IO_QUEUE.send(Box::new(job));
    }

    pub(super) fn directory() -> Option<PathBuf> {
        Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Caches/zo-feed/media"))
    }

    pub(super) fn clear_all() {
        EPOCH.fetch_add(1, Ordering::AcqRel);
        run_io(|| {
            if let Some(dir) = directory() {
                let _ = fs::remove_dir_all(dir);
            }
        });
    }

    #[derive(Clone)]
    pub(super) struct Entry {
        scope: String,
        file_name: String,
        key: [u8; 32],
    }

    impl Entry {
        pub(super) fn new(server: &Server, canonical_url: &str) -> Option<Self> {
            let token = server.token.as_deref()?;
            if canonical_url.is_empty() || canonical_url.starts_with("pending:") {
                return None;
            }
            let scope = format!("{}\n{}", server.origin, canonical_url);
            let digest = Sha256::digest(scope.as_bytes());
            let mut file_name = String::with_capacity(36);
            for b in &digest[..16] {
                use std::fmt::Write;
                let _ = write!(&mut file_name, "{b:02x}");
            }
            file_name.push_str(".bin");
            let key: [u8; 32] = Sha256::new()
                .chain_update(b"zo-feed-media-v1")
                .chain_update(token.as_bytes())
                .finalize()
                .into();
            Some(Self {
                scope,
                file_name,
                key,
            })
        }

        fn cipher(&self) -> Option<LessSafeKey> {
            Some(LessSafeKey::new(
                UnboundKey::new(&AES_256_GCM, &self.key).ok()?,
            ))
        }

        pub(super) fn read(&self) -> Option<Vec<u8>> {
            self.read_from(&directory()?)
        }

        pub(super) fn read_from(&self, dir: &Path) -> Option<Vec<u8>> {
            let path = dir.join(&self.file_name);
            let meta = fs::metadata(&path).ok()?;
            if meta.len() <= 28 || meta.len() > (MAX_ENTRY_BYTES + 28) as u64 {
                return None;
            }
            let mut bytes = fs::read(&path).ok()?;
            let (nonce, data) = bytes.split_at_mut_checked(12)?;
            let plain = self
                .cipher()?
                .open_in_place(
                    Nonce::try_assume_unique_for_key(nonce).ok()?,
                    Aad::from(self.scope.as_bytes()),
                    data,
                )
                .ok()?;
            // Touch mtime on cache hit so `prune_dir` evicts by true LRU rather than FIFO.
            if let Ok(file) = fs::File::options().write(true).open(&path) {
                let _ = file.set_modified(SystemTime::now());
            }
            Some(plain.to_vec())
        }

        pub(super) fn write(&self, plain: Vec<u8>) {
            if let Some(dir) = directory() {
                self.write_to(&dir, plain, MAX_CACHE_BYTES);
            }
        }

        pub(super) fn write_to(&self, dir: &Path, mut plain: Vec<u8>, max_bytes: u64) {
            let mut nonce = [0u8; 12];
            if getrandom::fill(&mut nonce).is_err() {
                return;
            }
            let Some(cipher) = self.cipher() else { return };
            if cipher
                .seal_in_place_append_tag(
                    Nonce::assume_unique_for_key(nonce),
                    Aad::from(self.scope.as_bytes()),
                    &mut plain,
                )
                .is_err()
            {
                return;
            }
            if fs::create_dir_all(dir).is_err() {
                return;
            }
            let mut out = Vec::with_capacity(12 + plain.len());
            out.extend_from_slice(&nonce);
            out.extend_from_slice(&plain);
            let path = dir.join(&self.file_name);
            let temp = dir.join(format!("{}.tmp.{}", self.file_name, std::process::id()));
            if fs::write(&temp, &out).is_ok() && fs::rename(&temp, &path).is_ok() {
                let n = WRITE_COUNT.fetch_add(1, Ordering::Relaxed);
                if n % 32 == 0 || max_bytes < 1024 * 1024 {
                    prune_dir(dir, max_bytes);
                }
            }
        }
    }

    pub(super) fn prune_dir(dir: &Path, max_bytes: u64) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut files: Vec<(std::time::SystemTime, u64, PathBuf)> = entries
            .flatten()
            .filter_map(|e| {
                let meta = e.metadata().ok()?;
                if !meta.is_file() {
                    return None;
                }
                Some((
                    meta.modified().unwrap_or(UNIX_EPOCH),
                    meta.len(),
                    e.path(),
                ))
            })
            .collect();
        let mut total: u64 = files.iter().map(|(_, len, _)| *len).sum();
        if total <= max_bytes {
            return;
        }
        files.sort_unstable_by_key(|(t, _, _)| *t);
        for (_, len, path) in files {
            if total <= max_bytes {
                break;
            }
            if fs::remove_file(path).is_ok() {
                total = total.saturating_sub(len);
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn encrypted_media_cache_roundtrips_invalidates_on_token_rotation_and_prunes() {
            let dir = std::env::temp_dir().join(format!("zo-feed-media-test-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            let s1 = Server {
                origin: "https://feed.example.test".into(),
                token: Some("tok_alpha".into()),
            };
            let s2 = Server {
                origin: "https://feed.example.test".into(),
                token: Some("tok_beta".into()),
            };
            let a = Entry::new(&s1, "/artifacts/photo-1?v=preview").unwrap();
            let b = Entry::new(&s1, "/artifacts/photo-2?v=preview").unwrap();
            let a_rotated = Entry::new(&s2, "/artifacts/photo-1?v=preview").unwrap();

            a.write_to(&dir, vec![7u8; 400], 1024);
            assert_eq!(a.read_from(&dir).as_deref(), Some(&[7u8; 400][..]));
            // Token rotation must invalidate previously cached encrypted bytes.
            assert!(a_rotated.read_from(&dir).is_none());

            // Writing a second entry over the 500-byte test ceiling evicts the older entry.
            std::thread::sleep(std::time::Duration::from_millis(15));
            b.write_to(&dir, vec![9u8; 400], 500);
            assert!(a.read_from(&dir).is_none());
            assert_eq!(b.read_from(&dir).as_deref(), Some(&[9u8; 400][..]));

            let _ = fs::remove_dir_all(&dir);
        }
    }
}
