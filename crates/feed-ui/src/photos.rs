//! Pictures (avatars) by address. In the browser the cache fetches them; natively they are
//! downloaded here and handed to the cache, which decodes them off the UI thread.

use crate::State;

/// Asks for every picture the feed shows that isn't asked for yet.
pub fn want(s: &mut State) {
    let Some(feed) = &s.feed else { return };
    let mut wanted: Vec<String> = feed
        .actors
        .iter()
        .chain(&feed.agents)
        .chain(std::iter::once(&feed.me))
        .chain(feed.posts.iter().map(|p| &p.author))
        .filter_map(|a| match crate::avatar::badge(a.avatar_url.as_deref()) {
            crate::avatar::Badge::Picture(url) => Some(url.to_owned()),
            _ => None,
        })
        .filter(|url| !s.photos_asked.contains(url))
        .collect();
    wanted.sort();
    wanted.dedup();
    for url in wanted {
        request(s, url);
    }
}

fn request(s: &mut State, url: String) {
    let Some(cache) = &s.images else { return };
    s.photos_asked.insert(url.clone());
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
        let image = cache.url(&url, 84.0, 2.0);
        s.photos.insert(url, image);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let Some(net) = &s.net else { return };
        // Until it lands, the avatar draws its letter.
        let handle = net.handle.clone();
        feed_client::fetch_bytes(&url.clone(), move |bytes| {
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
    let ready = s.photos.values().filter(|p| p.size().is_some()).count();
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
