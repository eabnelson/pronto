//! Pronto for Mac. Use `bun run dev:mac` for the separate Pronto Next app.
//!
//! It opens the workspace through the Zo Feed web app at `ZO_FEED_URL` (read when it starts,
//! or baked in when it was built), signing in through the browser. Without one, or with
//! `ZO_FEED_SAMPLE=1`, it shows the made-up sample workspace.
//!
//! `ZO_FEED_URL=https://… cargo run -p zo-feed-mac` opens it; `-- --snap feed.png --scene dark`
//! renders the sample headless.

#![deny(unsafe_code)]

mod clipboard;
mod notify;
mod video;

fn in_app_bundle() -> bool {
    std::env::current_exe().ok().is_some_and(|p| {
        p.components()
            .any(|c| c.as_os_str().to_string_lossy().ends_with(".app"))
    })
}

fn main() {
    clipboard::install_mac_clipboard();
    notify::install_mac_notifications();
    video::install_mac_video();
    let sample = std::env::var_os("ZO_FEED_SAMPLE").is_some();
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
            .or_else(|| in_app_bundle().then(|| "https://pronto.ooo".to_owned()))
    };
    client_views::run(feed_ui::Config {
        origin,
        share_dir: None,
        ..Default::default()
    });
}
