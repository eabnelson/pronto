//! Zo Feed in the browser: the shared screens on a canvas, served by the Zo Feed web app at
//! `/app`, so it reads the workspace with the page's own sign-in. `/app?sample` shows the
//! made-up sample workspace instead.
//!
//! `scripts/web-build.sh zo-feed-canvas --out apps/web/public/app` builds it.

#![forbid(unsafe_code)]

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen(start))]
pub fn start() {
    feed_ui::run(feed_ui::Config { origin: origin() });
}

#[cfg(target_arch = "wasm32")]
fn origin() -> Option<String> {
    let search = web_sys::window()?.location().search().ok()?;
    (!search.contains("sample")).then(String::new)
}

#[cfg(not(target_arch = "wasm32"))]
fn origin() -> Option<String> {
    None
}
