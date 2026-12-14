//! Pictures (avatars and Post media) by address. In the browser the cache fetches them;
//! natively they are downloaded here (sending the app's Bearer token only to its own origin
//! for relative `/…` paths) and handed to the cache, which decodes them off the UI thread.

use crate::State;
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};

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

fn bundled_asset(url: &str) -> Option<&'static [u8]> {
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
        "/demo-avatars/alex.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/alex.jpg"
        )),
        "/demo-avatars/maya.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/maya.jpg"
        )),
        "/demo-avatars/devon.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/devon.jpg"
        )),
        "/demo-avatars/tessa.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/tessa.jpg"
        )),
        "/demo-avatars/sam.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-avatars/sam.jpg"
        )),
        "/demo-media/savor-cards.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-media/savor-cards.jpg"
        )),
        "/demo-media/studio-desk.jpg" => Some(include_bytes!(
            "../../../adapter/web/public/demo-media/studio-desk.jpg"
        )),
        _ => None,
    }
}

fn track(s: &mut State, url: String, image: rune::Image) {
    s.decoding_photos.push(image.clone());
    s.photos.insert(url, image);
}

pub(crate) fn request(s: &mut State, url: &str) {
    if url.is_empty() || s.photos_asked.contains(url) {
        return;
    }
    let Some(cache) = &s.images else { return };
    let url = url.to_owned();
    s.photos_asked.insert(url.clone());
    if let Some(bytes) = bundled_asset(&url) {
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
        let size = if url.starts_with('/') { 1080.0 } else { 160.0 };
        let image = cache.url(&url, size, 2.0);
        track(s, url, image);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let Some(net) = &s.net else { return };
        let handle = net.handle.clone();
        let server = net.server.clone();
        let generation = net.generation;
        feed_client::fetch_bytes_with_server(Some(&server), &url.clone(), move |bytes| {
            let Ok(bytes) = bytes else { return };
            handle.update(move |s, _| {
                if s.net.as_ref().is_some_and(|net| net.generation == generation)
                    && let Some(cache) = &s.images
                {
                    let image = cache.load(bytes);
                    track(s, url, image);
                }
            });
        });
    }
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
    let changed = pending != s.decoding_photos.len() || composer_ready != s.composer_photos_ready;
    s.composer_photos_ready = composer_ready;
    changed
}
