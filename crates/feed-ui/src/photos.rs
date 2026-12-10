//! Pictures (avatars and Post media) by address. In the browser the cache fetches them;
//! natively they are downloaded here (sending the app's Bearer token only to its own origin
//! for relative `/…` paths) and handed to the cache, which decodes them off the UI thread.

use feed_model::{Actor, Post};

use crate::State;

/// Asks for every picture the feed or open thread shows that isn't asked for yet.
pub fn want(s: &mut State) {
    let mut wanted: Vec<String> = Vec::new();
    let collect_actor = |a: &Actor, out: &mut Vec<String>| {
        if let crate::avatar::Badge::Picture(url) = crate::avatar::badge(a.avatar_url.as_deref()) {
            out.push(url.to_owned());
        }
    };
    let collect_post = |p: &Post, out: &mut Vec<String>| {
        collect_actor(&p.author, out);
        for a in p.attachments() {
            if (a.is_image() || a.poster.is_some()) && !a.url.is_empty() {
                if let Some(poster) = &a.poster
                    && !poster.is_empty()
                {
                    out.push(poster.clone());
                } else if a.is_image() {
                    out.push(a.url.clone());
                }
            }
        }
        for w in p.widgets() {
            for person in &w.participants {
                if let crate::avatar::Badge::Picture(url) =
                    crate::avatar::badge(person.avatar_url.as_deref())
                {
                    out.push(url.to_owned());
                }
            }
            if let Some(dec) = &w.decision
                && let crate::avatar::Badge::Picture(url) =
                    crate::avatar::badge(dec.by.avatar_url.as_deref())
            {
                out.push(url.to_owned());
            }
        }
    };
    if let Some(feed) = &s.feed {
        for a in feed
            .actors
            .iter()
            .chain(&feed.agents)
            .chain(std::iter::once(&feed.me))
        {
            collect_actor(a, &mut wanted);
        }
        for p in feed.posts.iter().chain(&feed.post_parents) {
            collect_post(p, &mut wanted);
        }
        for n in &feed.notifications {
            if let Some(a) = &n.actor {
                collect_actor(a, &mut wanted);
            }
            if let Some(a) = &n.visual_actor {
                collect_actor(a, &mut wanted);
            }
        }
        for c in &feed.channel_contacts {
            if let crate::avatar::Badge::Picture(url) =
                crate::avatar::badge(c.avatar_url.as_deref())
            {
                wanted.push(url.to_owned());
            }
        }
    }
    for p in &s.pending_new_posts {
        collect_post(p, &mut wanted);
    }
    if let Some(thread) = &s.loaded_thread {
        collect_post(&thread.root, &mut wanted);
        collect_post(&thread.post, &mut wanted);
        for r in &thread.replies {
            collect_post(r, &mut wanted);
        }
    }
    for state in s.link_previews.values() {
        if let crate::LinkPreviewState::Ready(preview) = state {
            if let Some(img) = &preview.image
                && !img.is_empty()
            {
                wanted.push(img.clone());
            }
            if let Some(avatar_img) = &preview.author_avatar
                && !avatar_img.is_empty()
            {
                wanted.push(avatar_img.clone());
            }
        }
    }
    for icon in [
        "/agent-icons/gemini.png",
        "/agent-icons/claude.png",
        "/agent-icons/codex.png",
        "/agent-icons/muse.png",
    ] {
        wanted.push(icon.to_owned());
    }
    wanted.retain(|url| !s.photos_asked.contains(url));
    wanted.sort();
    wanted.dedup();
    for url in wanted {
        request(s, url);
    }
    crate::video::want(s);
}

fn bundled_asset(url: &str) -> Option<&'static [u8]> {
    match url {
        "/agent-icons/gemini.png" => Some(include_bytes!(
            "../../../apps/web/public/agent-icons/gemini.png"
        )),
        "/agent-icons/claude.png" => Some(include_bytes!(
            "../../../apps/web/public/agent-icons/claude.png"
        )),
        "/agent-icons/codex.png" => Some(include_bytes!(
            "../../../apps/web/public/agent-icons/codex.png"
        )),
        "/agent-icons/muse.png" => Some(include_bytes!(
            "../../../apps/web/public/agent-icons/muse.png"
        )),
        "/demo-avatars/alex.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-avatars/alex.jpg"
        )),
        "/demo-avatars/maya.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-avatars/maya.jpg"
        )),
        "/demo-avatars/devon.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-avatars/devon.jpg"
        )),
        "/demo-avatars/tessa.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-avatars/tessa.jpg"
        )),
        "/demo-avatars/sam.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-avatars/sam.jpg"
        )),
        "/demo-media/savor-cards.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-media/savor-cards.jpg"
        )),
        "/demo-media/studio-desk.jpg" => Some(include_bytes!(
            "../../../apps/web/public/demo-media/studio-desk.jpg"
        )),
        _ => None,
    }
}

fn request(s: &mut State, url: String) {
    let Some(cache) = &s.images else { return };
    s.photos_asked.insert(url.clone());
    if let Some(bytes) = bundled_asset(&url) {
        let image = cache.load(bytes.to_vec());
        s.photos.insert(url, image);
        return;
    }
    if let Some(data) = url.strip_prefix("data:") {
        if let Some(bytes) = data
            .split_once(";base64,")
            .and_then(|(_, b)| decode_base64(b))
        {
            let image = cache.load(bytes);
            s.photos.insert(url, image);
        }
        return;
    }
    #[cfg(target_arch = "wasm32")]
    {
        let size = if url.starts_with('/') { 1080.0 } else { 160.0 };
        let image = cache.url(&url, size, 2.0);
        s.photos.insert(url, image);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let Some(net) = &s.net else { return };
        let handle = net.handle.clone();
        let server = net.server.clone();
        feed_client::fetch_bytes_with_server(Some(&server), &url.clone(), move |bytes| {
            let Ok(bytes) = bytes else { return };
            handle.update(move |s, _| {
                if let Some(cache) = &s.images {
                    let image = cache.load(bytes);
                    s.photos.insert(url, image);
                }
            });
        });
    }
}

/// True once more pictures finished loading than last time, so the view draws them.
pub fn poll(s: &mut State) -> bool {
    let composer_ready = s.composer.as_ref().map_or(0, |c| {
        c.attachments
            .iter()
            .filter(|a| a.preview.as_ref().is_some_and(|p| p.size().is_some()))
            .count()
    });
    let ready = s.photos.values().filter(|p| p.size().is_some()).count() + composer_ready;
    let changed = ready != s.photos_ready;
    s.photos_ready = ready;
    changed
}

fn decode_base64(s: &str) -> Option<Vec<u8>> {
    let value = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let bytes: Vec<u8> = s.bytes().filter(|&c| c != b'=').collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= value(c)? << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_base64() {
        assert_eq!(super::decode_base64("aGk=").unwrap(), b"hi");
        assert_eq!(super::decode_base64("aGV5").unwrap(), b"hey");
        assert!(super::decode_base64("a$b=").is_none());
    }
}
