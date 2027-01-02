//! Zo Feed for iPhone and iPad: the shared screens, full screen.
//!
//! The Share Extension reads the current writable Spaces and session from the app Keychain.

#![deny(unsafe_code)]

mod background;
mod badge;
mod clipboard;
mod display_link;
mod paste;
mod push;
mod retina;
mod scene;
mod video;

fn main() {
    background::install();
    badge::install_badge_clear();
    clipboard::install_ios_clipboard();
    display_link::install_common_modes_fix();
    paste::install_system_paste();
    push::install_ios_push();
    retina::install_scale_sync();
    scene::install_scene_delegate();
    video::install_ios_video();
    let sample = std::env::var_os("ZO_FEED_SAMPLE").is_some()
        || (cfg!(all(debug_assertions, target_abi = "sim"))
            && std::env::args().any(|arg| arg == "--sample"));
    let origin = if sample {
        None
    } else {
        std::env::var("ZO_FEED_URL")
            .ok()
            .or_else(|| option_env!("ZO_FEED_URL").map(str::to_owned))
            .map(|url| url.trim_end_matches('/').to_owned())
            .filter(|url| {
                url.starts_with("https://")
                    || url.starts_with("http://127.0.0.1")
                    || url.starts_with("http://localhost")
            })
            .or_else(|| Some("https://pronto.ooo".to_owned()))
    };
    client_views::run(feed_ui::Config {
        origin,
        ..Default::default()
    });
}
