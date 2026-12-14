//! Zo Feed for iPhone and iPad: the shared screens, full screen.
//!
//! `scripts/ios-app clients/pronto/ios --target sim` bundles it for the Simulator together with the inline
//! native Share Extension (`PlugIns/ZoFeedShare.appex`). Both share the `group.<bundle-id>` App
//! Group container so the Share Sheet lists your real Spaces and posts without leaving the app
//! you are sharing from.

#![deny(unsafe_code)]

mod badge;
mod display_link;
mod retina;
mod scene;
mod video;

#[cfg(target_os = "ios")]
fn app_group_share_dir() -> Option<std::path::PathBuf> {
    use objc2_foundation::{NSBundle, NSFileManager, NSString};

    let bundle_id = NSBundle::mainBundle().bundleIdentifier()?.to_string();
    let group_id = NSString::from_str(&format!("group.{bundle_id}"));
    let url = NSFileManager::defaultManager()
        .containerURLForSecurityApplicationGroupIdentifier(&group_id)?;
    let path = url.path()?.to_string();
    Some(
        std::path::PathBuf::from(path)
            .join("Library")
            .join("Application Support")
            .join("ZoFeedShare"),
    )
}

#[cfg(not(target_os = "ios"))]
fn app_group_share_dir() -> Option<std::path::PathBuf> {
    None
}

fn main() {
    badge::install_badge_clear();
    display_link::install_common_modes_fix();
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
        share_dir: app_group_share_dir(),
        ..Default::default()
    });
}
