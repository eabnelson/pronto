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
fn params() -> Option<web_sys::UrlSearchParams> {
    let search = web_sys::window()?.location().search().ok()?;
    web_sys::UrlSearchParams::new_with_str(&search).ok()
}

#[cfg(target_arch = "wasm32")]
fn origin() -> Option<String> {
    (!params()?.has("sample")).then(String::new)
}

#[cfg(not(target_arch = "wasm32"))]
fn origin() -> Option<String> {
    None
}

#[cfg(target_arch = "wasm32")]
fn initial_appearance() -> feed_ui::Appearance {
    match params().and_then(|query| query.get("theme")).as_deref() {
        Some("light") => feed_ui::Appearance::Light,
        Some("dark") => feed_ui::Appearance::Dark,
        _ => feed_ui::Appearance::System,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn initial_appearance() -> feed_ui::Appearance {
    feed_ui::Appearance::System
}
