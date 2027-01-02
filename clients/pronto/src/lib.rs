//! Pronto's distribution and window services. The remixable home lives in view.rs.
#![forbid(unsafe_code)]

#[cfg(any(target_os = "macos", test))]
mod app_icon;
#[cfg(any(target_os = "macos", target_os = "ios", test))]
mod app_update;
mod demo_live;
mod loader;
mod logo;
#[cfg(target_os = "macos")]
mod mac_tray;
mod settings;
#[cfg(target_os = "ios")]
mod share;
#[cfg(test)]
mod tests;
#[cfg(any(test, target_arch = "wasm32"))]
mod tour;
mod view;

use feed_ui::{ClientServices, Config, Dialog, Layout, Link, State, Theme};
use logo::LOGO;
use rune::{El, Icon};
pub use view::View as Feed;

struct Product {
    #[cfg(any(target_os = "macos", test))]
    icon: app_icon::AppIconStyle,
    #[cfg(any(target_os = "macos", test))]
    available_update: Option<app_update::AvailableUpdate>,
    #[cfg(any(target_os = "macos", test))]
    update_install: app_update::UpdateInstallState,
    #[cfg(any(target_os = "ios", test))]
    ios_update: Option<app_update::IosUpdate>,
    #[cfg(target_os = "macos")]
    tray: std::cell::OnceCell<Option<std::cell::RefCell<mac_tray::MacTray>>>,
}

impl Default for Product {
    fn default() -> Self {
        Self {
            #[cfg(any(target_os = "macos", test))]
            icon: if cfg!(test) || rune::is_headless() {
                Default::default()
            } else {
                app_icon::apply_saved()
            },
            #[cfg(any(target_os = "macos", test))]
            available_update: None,
            #[cfg(any(target_os = "macos", test))]
            update_install: Default::default(),
            #[cfg(any(target_os = "ios", test))]
            ios_update: None,
            #[cfg(target_os = "macos")]
            tray: Default::default(),
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
fn product(state: &mut State) -> &mut Product {
    state
        .services_mut()
        .expect("installed by the product launcher")
}

impl ClientServices for Product {
    fn logo(&self) -> &'static Icon {
        &LOGO
    }

    fn tagline(&self) -> &'static str {
        "A private social feed for your people and your agents"
    }

    fn splash(&self, t: &Theme, reduced_motion: bool) -> El {
        // The web host draws the first frame before WebAssembly is ready.
        if cfg!(target_arch = "wasm32") {
            return rune::col().w_full().h_full().fill(if t.dark {
                rune::Color::BLACK
            } else {
                rune::Color::WHITE
            });
        }
        loader::splash_screen(t, reduced_motion)
    }

    fn local_channels(&self) -> bool {
        true
    }

    fn ready(&self, state: &State) {
        if state.link == Link::Sample {
            #[cfg(target_arch = "wasm32")]
            tour::install(state);
            demo_live::start(state);
        }
        #[cfg(target_os = "macos")]
        if state.origin().is_some() {
            app_update::check_for_updates(state);
        }
        #[cfg(target_os = "ios")]
        if state.origin().is_some() {
            app_update::check_for_ios_updates(state);
        }
    }

    #[cfg(target_os = "macos")]
    fn sync(&self, state: &State) {
        let Some(handle) = &state.handle else { return };
        if let Some(tray) = self.tray.get_or_init(|| {
            mac_tray::MacTray::install(handle.clone(), state).map(std::cell::RefCell::new)
        }) {
            tray.borrow_mut().sync(state);
        }
    }

    #[cfg(target_os = "ios")]
    fn sync_destinations(&self, destinations: Option<serde_json::Value>) {
        share::sync_destinations(destinations);
    }

    fn prepare_sample(&self, feed: &mut feed_ui::model::FeedState) {
        demo_live::prepare(feed);
    }

    fn sample_post(&self, s: &State, id: &str) {
        demo_live::on_user_post(s, id);
    }

    fn settings(&self, page: El, state: &State, theme: &Theme, gutter: f32) -> El {
        settings::sections(self, page, state, theme, gutter)
    }

    #[cfg(any(target_os = "macos", test))]
    fn sidebar_action(&self) -> Option<feed_ui::SidebarAction> {
        settings::sidebar_action(self)
    }

    fn downloads(&self) -> Option<Dialog> {
        Some(settings::native_app_dialog)
    }

    fn docs_url(&self, origin: &str) -> Option<String> {
        Some(format!("{origin}/docs"))
    }
}

fn layout() -> Layout {
    Layout::of::<Feed>().with_services::<Product>()
}

pub fn run(config: Config) {
    #[cfg(target_os = "macos")]
    if config.origin.is_some() && !rune::is_headless() && !app_icon::is_next_channel() {
        app_update::apply_on_launch();
    }
    #[cfg(not(target_os = "macos"))]
    let title = "Pronto";
    #[cfg(target_os = "macos")]
    let title = if app_icon::is_next_channel() {
        "Pronto Next"
    } else {
        "Pronto"
    };
    feed_ui::run_named(config, layout(), title);
}
