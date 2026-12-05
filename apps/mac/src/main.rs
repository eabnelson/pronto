//! Zo Feed for Mac: the shared screens in a window.
//!
//! `cargo run -p zo-feed-mac` opens it; `-- --snap feed.png --scene dark` renders it headless.

#![forbid(unsafe_code)]

fn main() {
    rune::run(feed_ui::spec());
}
