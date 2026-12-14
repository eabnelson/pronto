//! Incoming deep links (`zofeed://share`, `zofeed://p/<id>`, `zofeed://space/<id>`) and
//! handoff payloads from the native iOS Share Extension.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SharedFile {
    pub name: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct IncomingShare {
    pub title: Option<String>,
    pub text: Option<String>,
    pub url: Option<String>,
    pub space: Option<String>,
    pub files: Vec<SharedFile>,
}

impl IncomingShare {
    pub fn is_empty(&self) -> bool {
        self.title.as_deref().is_none_or(|s| s.trim().is_empty())
            && self.text.as_deref().is_none_or(|s| s.trim().is_empty())
            && self.url.as_deref().is_none_or(|s| s.trim().is_empty())
            && self.files.is_empty()
    }

    /// Formats shared text, page title, and URL into a clean starting draft for the composer.
    pub fn initial_post_text(&self) -> String {
        let title = self
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let text = self
            .text
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let url = self.url.as_deref().map(str::trim).filter(|s| !s.is_empty());

        match (text, title, url) {
            (Some(t), _, Some(u)) if t.contains(u) => t.to_owned(),
            (Some(t), _, Some(u)) => format!("{t}\n\n{u}"),
            (Some(t), _, None) => t.to_owned(),
            (None, Some(ti), Some(u)) if ti != u => format!("{ti}\n{u}"),
            (None, _, Some(u)) => u.to_owned(),
            (None, Some(ti), None) => ti.to_owned(),
            (None, None, None) => String::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DeepLink {
    Share(IncomingShare),
    Post(String),
    Space(String),
}

/// Parses a `zofeed://` deep link arriving from the iOS Share Extension or another app.
pub fn parse_deep_link(raw: &str) -> Option<DeepLink> {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("zofeed://")
        .or_else(|| trimmed.strip_prefix("ZOFEED://"))?;
    let (path, query) = match rest.split_once('?') {
        Some((p, q)) => (p.trim_matches('/'), Some(q)),
        None => (rest.trim_matches('/'), None),
    };

    if path.eq_ignore_ascii_case("share") {
        #[cfg(not(target_arch = "wasm32"))]
        let mut dir: Option<String> = None;
        let mut share = IncomingShare::default();
        if let Some(q) = query {
            for pair in q.split('&') {
                if pair.is_empty() {
                    continue;
                }
                let (k, v) = match pair.split_once('=') {
                    Some((k, v)) => (k, percent_decode(v)),
                    None => (pair, String::new()),
                };
                if v.trim().is_empty() {
                    continue;
                }
                match k {
                    #[cfg(not(target_arch = "wasm32"))]
                    "dir" => dir = Some(v),
                    "text" => share.text = Some(v),
                    "url" => share.url = Some(v),
                    "title" => share.title = Some(v),
                    "space" => share.space = Some(v),
                    _ => {}
                }
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(payload_dir) = dir
            && let Some(loaded) = read_payload_dir(&payload_dir)
        {
            // Prefer the richer App Group payload (which may include images & files),
            // preserving any explicit space override from the query string.
            let space_override = share.space;
            share = loaded;
            if share.space.is_none() {
                share.space = space_override;
            }
        }
        return Some(DeepLink::Share(share));
    }

    if let Some(id) = path.strip_prefix("p/")
        && !id.is_empty()
    {
        return Some(DeepLink::Post(percent_decode(id)));
    }
    if let Some(id) = path.strip_prefix("space/")
        && !id.is_empty()
    {
        return Some(DeepLink::Space(percent_decode(id)));
    }
    None
}

#[cfg(not(target_arch = "wasm32"))]
fn read_payload_dir(raw_dir: &str) -> Option<IncomingShare> {
    use std::path::{Component, Path};

    use serde_json::Value;

    const MAX_FILES: usize = 10;
    const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;

    let dir = Path::new(raw_dir);
    if !dir.is_absolute()
        || !dir
            .components()
            .any(|c| c == Component::Normal("ZoFeedShare".as_ref()))
    {
        return None;
    }
    let manifest_path = dir.join("share.json");
    let raw = std::fs::read_to_string(&manifest_path).ok()?;
    let manifest: Value = serde_json::from_str(&raw).ok()?;
    let str_field = |key: &str| {
        manifest
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };

    let mut files = Vec::new();
    if let Some(entries) = manifest.get("files").and_then(Value::as_array) {
        for entry in entries.iter().take(MAX_FILES) {
            let Some(file_str) = entry.get("file").and_then(Value::as_str) else {
                continue;
            };
            let Some(name_str) = entry.get("name").and_then(Value::as_str) else {
                continue;
            };
            // Strictly allow single filename components inside the handoff directory.
            let rel = Path::new(file_str);
            let mut comps = rel.components();
            let Some(Component::Normal(file_name)) = comps.next() else {
                continue;
            };
            if comps.next().is_some() {
                continue;
            }
            let file_path = dir.join(file_name);
            let Ok(meta) = std::fs::metadata(&file_path) else {
                continue;
            };
            if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_FILE_BYTES {
                continue;
            }
            if let Ok(bytes) = std::fs::read(&file_path) {
                let mime = entry
                    .get("mimeType")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("application/octet-stream")
                    .to_owned();
                files.push(SharedFile {
                    name: name_str.to_owned(),
                    mime_type: mime,
                    bytes,
                });
            }
        }
    }

    // Clean up the one-shot handoff folder after reading it into memory.
    let _ = std::fs::remove_dir_all(dir);

    Some(IncomingShare {
        title: str_field("title"),
        text: str_field("text"),
        url: str_field("url"),
        space: str_field("space"),
        files,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutboxPost {
    pub space_id: String,
    pub text: String,
    pub files: Vec<SharedFile>,
}

/// Only the destination picker is cached. The extension reads the live session separately.
#[cfg(not(target_arch = "wasm32"))]
pub fn destinations(
    feed: &feed_model::FeedState,
    origin: Option<&str>,
    workspace_id: Option<&str>,
    recent: &[String],
) -> serde_json::Value {
    use serde_json::json;

    let writable = feed.writable_spaces();
    let default_space = recent
        .iter()
        .find(|id| writable.iter().any(|sp| sp.id == **id))
        .map(String::as_str)
        .or_else(|| {
            writable
                .iter()
                .find(|sp| sp.id == feed.home_id)
                .map(|sp| sp.id.as_str())
        })
        .or_else(|| writable.first().map(|sp| sp.id.as_str()));
    let spaces: Vec<serde_json::Value> = writable
        .iter()
        .map(|sp| {
            json!({
                "id": sp.id,
                "name": sp.name,
                "emoji": sp.emoji,
            })
        })
        .collect();
    json!({
        "origin": origin,
        "workspaceId": workspace_id,
        "workspaceName": feed.studio_name,
        "defaultSpaceId": default_space,
        "spaces": spaces,
    })
}

#[cfg(target_os = "ios")]
pub fn sync_destinations(value: Option<serde_json::Value>) {
    // One ordered writer keeps Keychain I/O off the render thread and skips identical snapshots.
    use std::sync::{OnceLock, mpsc};
    type Update = Option<serde_json::Value>;
    static WRITER: OnceLock<mpsc::Sender<Update>> = OnceLock::new();
    let writer = WRITER.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Update>();
        std::thread::spawn(move || {
            let store = rune::credentials::Credentials::system();
            let mut last = None;
            for next in rx {
                if next.is_some() && next == last {
                    continue;
                }
                let service = "Zo Feed (share destinations)";
                let ok = match &next {
                    Some(value) => store
                        .write(service, "spaces", value.to_string().as_bytes())
                        .is_ok(),
                    None => store.delete(service).is_ok(),
                };
                last = if ok { next } else { None };
            }
        });
        tx
    });
    let _ = writer.send(value);
}

#[cfg(not(target_arch = "wasm32"))]
pub fn write_share_context(
    dir: &std::path::Path,
    feed: &feed_model::FeedState,
    origin: Option<&str>,
    _token: Option<&str>,
    workspace_id: Option<&str>,
    recent: &[String],
) {
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let payload = destinations(feed, origin, workspace_id, recent);
    let Ok(bytes) = serde_json::to_vec(&payload) else {
        return;
    };
    let tmp = dir.join("context.json.tmp");
    let final_path = dir.join("context.json");
    if std::fs::write(&tmp, bytes).is_ok() {
        let _ = std::fs::rename(tmp, final_path);
    }
}

#[cfg(target_arch = "wasm32")]
pub fn write_share_context(
    _dir: &std::path::Path,
    _feed: &feed_model::FeedState,
    _origin: Option<&str>,
    _token: Option<&str>,
    _workspace_id: Option<&str>,
    _recent: &[String],
) {
}

/// Reads and removes any queued posts saved by the inline Share Extension while offline or in
/// sample mode.
#[cfg(not(target_arch = "wasm32"))]
pub fn drain_outbox(dir: &std::path::Path) -> Vec<OutboxPost> {
    use std::path::{Component, Path};

    use serde_json::Value;

    const MAX_FILES: usize = 10;
    const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;

    let outbox = dir.join("outbox");
    let Ok(entries) = std::fs::read_dir(&outbox) else {
        return Vec::new();
    };
    let mut dirs: Vec<std::path::PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();

    let mut posts = Vec::new();
    for item_dir in dirs {
        let manifest_path = item_dir.join("post.json");
        let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<Value>(&raw) else {
            let _ = std::fs::remove_dir_all(&item_dir);
            continue;
        };
        let space_id = manifest
            .get("spaceId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let text = manifest
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let mut files = Vec::new();
        if let Some(arr) = manifest.get("files").and_then(Value::as_array) {
            for entry in arr.iter().take(MAX_FILES) {
                let Some(file_str) = entry.get("file").and_then(Value::as_str) else {
                    continue;
                };
                let Some(name_str) = entry.get("name").and_then(Value::as_str) else {
                    continue;
                };
                let rel = Path::new(file_str);
                let mut comps = rel.components();
                let Some(Component::Normal(file_name)) = comps.next() else {
                    continue;
                };
                if comps.next().is_some() {
                    continue;
                }
                let file_path = item_dir.join(file_name);
                let Ok(meta) = std::fs::metadata(&file_path) else {
                    continue;
                };
                if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_FILE_BYTES {
                    continue;
                }
                if let Ok(bytes) = std::fs::read(&file_path) {
                    let mime = entry
                        .get("mimeType")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("application/octet-stream")
                        .to_owned();
                    files.push(SharedFile {
                        name: name_str.to_owned(),
                        mime_type: mime,
                        bytes,
                    });
                }
            }
        }
        let _ = std::fs::remove_dir_all(&item_dir);
        if !text.trim().is_empty() || !files.is_empty() {
            posts.push(OutboxPost {
                space_id,
                text,
                files,
            });
        }
    }
    posts
}

#[cfg(target_arch = "wasm32")]
pub fn drain_outbox(_dir: &std::path::Path) -> Vec<OutboxPost> {
    Vec::new()
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                    out.push((hi << 4) | lo);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_inline_share_url_and_text() {
        let link = parse_deep_link(
            "zofeed://share?title=Launch+Checklist&url=https%3A%2F%2Fexample.test%2Flaunch&text=Check%20this%20out",
        )
        .expect("should parse share link");
        let DeepLink::Share(share) = link else {
            panic!("expected Share variant");
        };
        assert_eq!(share.title.as_deref(), Some("Launch Checklist"));
        assert_eq!(share.url.as_deref(), Some("https://example.test/launch"));
        assert_eq!(share.text.as_deref(), Some("Check this out"));
        assert_eq!(
            share.initial_post_text(),
            "Check this out\n\nhttps://example.test/launch"
        );
    }

    #[test]
    fn avoids_duplicating_url_already_in_text() {
        let share = IncomingShare {
            text: Some("Read https://example.test/post".into()),
            url: Some("https://example.test/post".into()),
            ..Default::default()
        };
        assert_eq!(share.initial_post_text(), "Read https://example.test/post");
    }

    #[test]
    fn parses_post_and_space_deep_links() {
        assert_eq!(
            parse_deep_link("zofeed://p/post_123"),
            Some(DeepLink::Post("post_123".into()))
        );
        assert_eq!(
            parse_deep_link("zofeed://space/spc_launch"),
            Some(DeepLink::Space("spc_launch".into()))
        );
    }

    #[test]
    fn reads_and_cleans_handoff_payload_dir() {
        let base = std::env::temp_dir()
            .join("ZoFeedShare")
            .join(format!("test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("photo.jpg"), b"\xff\xd8\xff\xe0demo").unwrap();
        std::fs::write(
            base.join("share.json"),
            r#"{"title":"Sunset","url":"https://example.test","files":[{"file":"photo.jpg","name":"sunset.jpg","mimeType":"image/jpeg"}]}"#,
        )
        .unwrap();

        let encoded_dir = base
            .to_string_lossy()
            .replace('/', "%2F")
            .replace(' ', "%20");
        let link = parse_deep_link(&format!("zofeed://share?dir={encoded_dir}")).unwrap();
        let DeepLink::Share(share) = link else {
            panic!("expected Share");
        };
        assert_eq!(share.title.as_deref(), Some("Sunset"));
        assert_eq!(share.files.len(), 1);
        assert_eq!(share.files[0].name, "sunset.jpg");
        assert_eq!(share.files[0].mime_type, "image/jpeg");
        assert_eq!(share.files[0].bytes, b"\xff\xd8\xff\xe0demo");
        assert!(!base.exists(), "handoff dir should be cleaned up");
    }

    #[test]
    fn writes_share_context_and_drains_outbox() {
        let dir = std::env::temp_dir().join(format!("zofeed-ctx-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let feed = feed_model::FeedState::from_json(feed_model::SAMPLE_FEED).unwrap();
        write_share_context(
            &dir,
            &feed,
            Some("https://example.test"),
            None,
            Some("std_sample"),
            &[],
        );
        let ctx_raw = std::fs::read_to_string(dir.join("context.json")).unwrap();
        let ctx: serde_json::Value = serde_json::from_str(&ctx_raw).unwrap();
        assert_eq!(ctx["origin"], "https://example.test");
        assert!(ctx.get("token").is_none());
        assert_eq!(ctx["workspaceId"], "std_sample");
        assert_eq!(
            ctx["spaces"].as_array().unwrap().len(),
            feed.writable_spaces().len()
        );
        assert!(ctx["spaces"].as_array().is_some_and(|a| !a.is_empty()));

        let item = dir.join("outbox").join("001");
        std::fs::create_dir_all(&item).unwrap();
        std::fs::write(item.join("file-0.png"), b"\x89PNG").unwrap();
        std::fs::write(
            item.join("post.json"),
            r#"{"spaceId":"spc_design","text":"Saved from Safari","files":[{"file":"file-0.png","name":"shot.png","mimeType":"image/png"}]}"#,
        )
        .unwrap();

        let drained = drain_outbox(&dir);
        assert_eq!(drained.len(), 1);
        assert_eq!(drained[0].space_id, "spc_design");
        assert_eq!(drained[0].text, "Saved from Safari");
        assert_eq!(drained[0].files.len(), 1);
        assert_eq!(drained[0].files[0].name, "shot.png");
        assert!(drain_outbox(&dir).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
