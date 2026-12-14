//! Pronto in the browser: the shared screens on a canvas, served by the web app at
//! `/app`, so it reads the workspace with the page's own sign-in. `/app?sample` shows the
//! made-up Studio Four sample workspace instead.
//!
//! `scripts/web-build.sh zo-feed-canvas --out adapter/web/public/app` builds it.

#![forbid(unsafe_code)]

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen(start))]
pub fn start() {
    client_views::run(feed_ui::Config {
        origin: origin(),
        share_dir: None,
        appearance: initial_appearance(),
    });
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

#[cfg(target_arch = "wasm32")]
fn initial_appearance() -> feed_ui::Appearance {
    let Some(search) = web_sys::window().and_then(|w| w.location().search().ok()) else {
        return feed_ui::Appearance::System;
    };
    if search.contains("theme=light") {
        feed_ui::Appearance::Light
    } else if search.contains("theme=dark") {
        feed_ui::Appearance::Dark
    } else {
        feed_ui::Appearance::System
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn initial_appearance() -> feed_ui::Appearance {
    feed_ui::Appearance::System
}
