//! Zo Feed for iPhone and iPad: the shared screens, full screen.
//!
//! `scripts/ios-app apps/ios --target sim` bundles it for the Simulator. It shows the sample
//! workspace for now: signing in needs `ASWebAuthenticationSession`, which comes with the
//! SwiftUI host (`rune::ios::view_app`) that will also own photos and notifications.

#![forbid(unsafe_code)]

fn main() {
    feed_ui::run(feed_ui::Config::default());
}
