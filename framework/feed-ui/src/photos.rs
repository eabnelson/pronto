//! Pictures (avatars and Post media) by address, with bounded active-feed pixel eviction and
//! windowed lookahead prefetching.
//!
//! In the browser the cache fetches them; natively they are downloaded here (sending the app's
//! Bearer token only to its own origin for relative `/…` paths) and handed to the cache, which
//! decodes them off the UI thread.

use std::collections::{BTreeMap, HashSet};

use crate::{Modal, State};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};

/// Active decoded-photo pixel cap (width × height; ~4 bytes/px RGBA).
/// Keeps memory bounded during extended photo-feed scrolling while letting recently viewed rows
/// stay hot. Smaller on iOS where memory limits are tighter.
#[cfg(target_os = "ios")]
pub(crate) const ACTIVE_PHOTO_PIXELS: u64 = 20 * 1024 * 1024;
#[cfg(not(target_os = "ios"))]
pub(crate) const ACTIVE_PHOTO_PIXELS: u64 = 48 * 1024 * 1024;

/// How many posts below the mounted row to prefetch media for without cancelling in-flight loads.
const LOOKAHEAD_POSTS: usize = 3;
const MAX_LOOKAHEAD_URLS: usize = 6;

#[derive(Default)]
pub(crate) struct PhotoLru {
    tick: u64,
    last_used: BTreeMap<String, u64>,
    pub(crate) evictions: u64,
}

impl PhotoLru {
    pub(crate) fn touch(&mut self, url: &str) {
        self.tick = self.tick.wrapping_add(1);
        self.last_used.insert(url.to_owned(), self.tick);
    }

    pub(crate) fn remove(&mut self, url: &str) {
        self.last_used.remove(url);
    }

    pub(crate) fn clear(&mut self) {
        self.last_used.clear();
    }
}

/// Static artwork is shared. Post media is requested when the row mounts.
pub fn want(s: &mut State) {
    for icon in [
        "/agent-icons/gemini.png",
        "/agent-icons/claude.png",
        "/agent-icons/codex.png",
        "/agent-icons/muse.png",
    ] {
        request(s, icon);
    }
    crate::video::want(s);
}

pub(crate) fn is_static_asset(url: &str) -> bool {
    url.starts_with("/agent-icons/")
}

/// Appends `?w=<workspace>` (or `&w=<workspace>`) to relative `/artifacts/...` paths so the
/// gateway routes straight to the active Cloud instead of fanning out across every Cloud.
pub(crate) fn artifact_url_with_workspace(url: &str, workspace: Option<&str>) -> String {
    let Some(ws) = workspace.map(str::trim).filter(|w| !w.is_empty()) else {
        return url.to_owned();
    };
    if !url.starts_with("/artifacts/") {
        return url.to_owned();
    }
    let (before_hash, frag) = match url.split_once('#') {
        Some((b, f)) => (b, Some(f)),
        None => (url, None),
    };
    if let Some((_, query)) = before_hash.split_once('?')
        && query
            .split('&')
            .any(|pair| pair == "w" || pair.starts_with("w="))
    {
        return url.to_owned();
    }
    let sep = if before_hash.contains('?') { '&' } else { '?' };
    let mut out = format!("{before_hash}{sep}w={ws}");
    if let Some(frag) = frag {
        out.push('#');
        out.push_str(frag);
    }
    out
}

pub(crate) fn bundled_asset_bytes(url: &str) -> Option<&'static [u8]> {
    match url {
        "/agent-icons/gemini.png" => Some(include_bytes!(
            "../../../adapter/web/public/agent-icons/gemini.png"
        )),
        "/agent-icons/claude.png" => Some(include_bytes!(
            "../../../adapter/web/public/agent-icons/claude.png"
        )),
        "/agent-icons/codex.png" => Some(include_bytes!(
            "../../../adapter/web/public/agent-icons/codex.png"
        )),
        "/agent-icons/muse.png" => Some(include_bytes!(
            "../../../adapter/web/public/agent-icons/muse.png"
        )),
        // Demo images (~415 KB) are served statically from `adapter/web/public/demo-*` on Web;
        // only bake them into native binaries so `app_bg.wasm` stays lean for signed-in users.
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-avatars/alex.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/alex.jpg"
        )),
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-avatars/maya.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/maya.jpg"
        )),
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-avatars/devon.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/devon.jpg"
        )),
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-avatars/tessa.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/tessa.jpg"
        )),
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-avatars/sam.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/sam.jpg"
        )),
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-media/savor-cards.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-media/savor-cards.jpg"
        )),
        #[cfg(not(target_arch = "wasm32"))]
        "/demo-media/studio-desk.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-media/studio-desk.jpg"
        )),
        _ => None,
    }
}

fn track(s: &mut State, url: String, image: rune::Image) {
    s.photo_lru.touch(&url);
    s.decoding_photos.push(image.clone());
    s.photos.insert(url, image);
}

pub(crate) fn request(s: &mut State, url: &str) {
    if url.is_empty() {
        return;
    }
    s.photo_lru.touch(url);
    if s.photos_asked.contains(url) {
        return;
    }
    let Some(cache) = &s.images else { return };
    let url = url.to_owned();
    s.photos_asked.insert(url.clone());
    if let Some(bytes) = bundled_asset_bytes(&url) {
        let image = cache.load(bytes.to_vec());
        track(s, url, image);
        return;
    }
    if let Some(data) = url.strip_prefix("data:") {
        if let Some(bytes) = data.split_once(";base64,").and_then(|(_, b)| {
            let engine = if b.ends_with('=') {
                STANDARD
            } else {
                STANDARD_NO_PAD
            };
            engine.decode(b).ok()
        }) {
            let image = cache.load(bytes);
            track(s, url, image);
        }
        return;
    }
    #[cfg(target_arch = "wasm32")]
    {
        let ws = s.net.as_ref().and_then(|n| n.client.id());
        let fetch_url = artifact_url_with_workspace(&url, ws);
        let size = if url.starts_with('/') { 1080.0 } else { 160.0 };
        let image = cache.url(&fetch_url, size, 2.0);
        track(s, url, image);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let Some(net) = &s.net else { return };
        let handle = net.handle.clone();
        let server = net.server.clone();
        let generation = net.generation;
        let canonical = url.clone();
        let ws = net.client.id().or_else(|| net.preflight_workspace_id());
        let fetch_url = artifact_url_with_workspace(&canonical, ws);
        feed_client::media_cache::fetch(&server, &canonical, &fetch_url, move |res| {
            handle.update(move |s, _| {
                if !s.net.as_ref().is_some_and(|net| net.generation == generation) {
                    return;
                }
                match res {
                    Ok(bytes) => {
                        if let Some(cache) = &s.images {
                            let image = cache.load(bytes);
                            track(s, url, image);
                        }
                    }
                    Err(_) => {
                        // Allow transient network or queue-full errors to retry on next mount.
                        s.photos_asked.remove(&url);
                    }
                }
            });
        });
    }
}

/// Prefetches image attachments from the next few posts below `post_id` in the active feed
/// without cancelling any already in-flight downloads.
pub(crate) fn prefetch_lookahead(s: &mut State, post_id: &str) {
    let urls: Vec<String> = {
        let Some(feed) = &s.feed else { return };
        let Some(pos) = feed.posts.iter().position(|p| p.id == post_id) else {
            return;
        };
        feed.posts
            .iter()
            .skip(pos + 1)
            .filter(|p| !p.is_reply())
            .take(LOOKAHEAD_POSTS)
            .flat_map(|post| post.attachments())
            .filter_map(|a| {
                a.poster
                    .as_ref()
                    .filter(|u| !u.is_empty())
                    .or_else(|| a.is_image().then_some(&a.url))
            })
            .filter(|url| !url.is_empty() && !s.photos_asked.contains(*url))
            .take(MAX_LOOKAHEAD_URLS)
            .cloned()
            .collect()
    };
    for url in urls {
        request(s, &url);
    }
}

/// Total decoded pixels currently held in `s.photos`.
pub(crate) fn decoded_pixels(s: &State) -> u64 {
    s.photos
        .values()
        .filter_map(|img| img.size())
        .map(|[w, h]| u64::from(w) * u64::from(h))
        .sum()
}

/// Evicts the least-recently-used decoded photos when active decoded pixels exceed `budget`.
/// Static icons, pending uploads, and currently open lightbox media are never evicted.
pub(crate) fn evict_over_budget(s: &mut State, budget: u64) -> usize {
    let mut total = decoded_pixels(s);
    if total <= budget {
        return 0;
    }
    let mut pinned: HashSet<&str> = HashSet::new();
    if let Some(Modal::Media { items, .. }) = &s.modal {
        for item in items {
            pinned.insert(item.url.as_str());
            if let Some(poster) = item.poster.as_deref() {
                pinned.insert(poster);
            }
        }
    }
    // Evict large feed photos ahead of tiny avatars (≤160×160) so persistent sidebar/header
    // avatars stay hot while offscreen photos release memory first.
    const SMALL_AVATAR_PIXELS: u64 = 160 * 160;
    let mut candidates: Vec<(bool, u64, u64, String)> = s
        .photos
        .iter()
        .filter_map(|(url, image)| {
            if is_static_asset(url)
                || url.starts_with("pending:")
                || pinned.contains(url.as_str())
                || !image.is_ready()
            {
                return None;
            }
            let [w, h] = image.size()?;
            let pixels = u64::from(w) * u64::from(h);
            let tick = s.photo_lru.last_used.get(url).copied().unwrap_or(0);
            Some((pixels <= SMALL_AVATAR_PIXELS, tick, pixels, url.clone()))
        })
        .collect();
    candidates.sort_unstable_by_key(|(is_small, tick, _, _)| (*is_small, *tick));

    let mut evicted = 0usize;
    for (_, _, pixels, url) in candidates {
        if total <= budget {
            break;
        }
        s.photos.remove(&url);
        s.photos_asked.remove(&url);
        s.photo_lru.remove(&url);
        total = total.saturating_sub(pixels);
        evicted += 1;
    }
    s.photo_lru.evictions += evicted as u64;
    evicted
}

/// Only poll outstanding decodes, even after scrolling through a long feed.
pub fn poll(s: &mut State) -> bool {
    let composer_ready = s.composer.as_ref().map_or(0, |c| {
        c.attachments
            .iter()
            .filter(|a| a.preview.as_ref().is_some_and(|p| p.size().is_some()))
            .count()
    });
    let pending = s.decoding_photos.len();
    s.decoding_photos.retain(|image| !image.is_ready());
    let decoded_now = pending != s.decoding_photos.len();
    if decoded_now {
        evict_over_budget(s, ACTIVE_PHOTO_PIXELS);
    }
    let changed = decoded_now || composer_ready != s.composer_photos_ready;
    s.composer_photos_ready = composer_ready;
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modals::MediaItem;

    #[test]
    fn evicts_oldest_offscreen_photo_while_keeping_static_and_lightbox_pinned() {
        let mut s = State::sample();
        let cache = rune::ImageCache::new(std::sync::Arc::new(|| {}));
        let png = bundled_asset_bytes("/agent-icons/gemini.png").expect("bundled png");
        let load_ready = |cache: &rune::ImageCache| -> rune::Image {
            let img = cache.load(png.to_vec());
            for _ in 0..200 {
                if img.is_ready() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            assert!(img.is_ready());
            img
        };

        let static_img = load_ready(&cache);
        let old_img = load_ready(&cache);
        let lightbox_img = load_ready(&cache);
        let new_img = load_ready(&cache);
        let [w, h] = old_img.size().expect("decoded dims");
        let one_px = u64::from(w) * u64::from(h);

        s.photos.insert("/agent-icons/gemini.png".into(), static_img);
        s.photos_asked.insert("/agent-icons/gemini.png".into());
        s.photo_lru.touch("/agent-icons/gemini.png");

        s.photos.insert("/artifacts/old.png".into(), old_img);
        s.photos_asked.insert("/artifacts/old.png".into());
        s.photo_lru.touch("/artifacts/old.png");

        s.photos.insert("/artifacts/lightbox.png".into(), lightbox_img);
        s.photos_asked.insert("/artifacts/lightbox.png".into());
        s.photo_lru.touch("/artifacts/lightbox.png");

        s.photos.insert("/artifacts/new.png".into(), new_img);
        s.photos_asked.insert("/artifacts/new.png".into());
        s.photo_lru.touch("/artifacts/new.png");

        s.modal = Some(Modal::Media {
            items: vec![MediaItem {
                url: "/artifacts/lightbox.png".into(),
                name: "lightbox.png".into(),
                is_video: false,
                mime_type: Some("image/png".into()),
                poster: None,
            }],
            index: 0,
        });

        // Budget fits 3 of the 4 images -> only `/artifacts/old.png` may be evicted.
        let evicted = evict_over_budget(&mut s, one_px * 3);
        assert_eq!(evicted, 1);
        assert!(!s.photos.contains_key("/artifacts/old.png"));
        assert!(!s.photos_asked.contains("/artifacts/old.png"));
        assert!(s.photos.contains_key("/agent-icons/gemini.png"));
        assert!(s.photos.contains_key("/artifacts/lightbox.png"));
        assert!(s.photos.contains_key("/artifacts/new.png"));
    }

    #[test]
    fn artifact_url_appends_workspace_hint_once() {
        assert_eq!(
            artifact_url_with_workspace("/artifacts/a1", Some("wsp_1")),
            "/artifacts/a1?w=wsp_1"
        );
        assert_eq!(
            artifact_url_with_workspace("/artifacts/a1?v=preview", Some("wsp_1")),
            "/artifacts/a1?v=preview&w=wsp_1"
        );
        assert_eq!(
            artifact_url_with_workspace("/artifacts/a1?w=wsp_old", Some("wsp_1")),
            "/artifacts/a1?w=wsp_old"
        );
        assert_eq!(
            artifact_url_with_workspace("https://example.test/a.png", Some("wsp_1")),
            "https://example.test/a.png"
        );
    }
}
