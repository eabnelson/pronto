//! Zo Feed in the browser: the shared screens on a canvas, served by the Next.js app.
//!
//! `scripts/web-build.sh zo-feed-canvas --out target/web/canvas` builds it.

#![forbid(unsafe_code)]

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen(start))]
pub fn start() {
    rune::run(feed_ui::spec());
}
