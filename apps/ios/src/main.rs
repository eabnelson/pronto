//! Zo Feed for iPhone and iPad: the shared screens, full screen.
//!
//! `scripts/ios-app apps/ios --target sim` bundles it for the Simulator. Signing in, photos and
//! notifications will move it into a SwiftUI host (`rune::ios::view_app`) that owns those.

#![forbid(unsafe_code)]

fn main() {
    rune::run(feed_ui::spec());
}
