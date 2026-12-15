//! Optional, per-window behavior supplied by the client launcher.
use crate::{State, Theme, Viewport, glyphs};
use rune::{El, Icon, col, text};

pub type Dialog = fn(&Theme, Viewport) -> El;

/// A client action displayed beside Settings in both sidebar layouts.
pub struct SidebarAction {
    pub id: &'static str,
    pub label: &'static str,
    pub description: String,
    pub icon: &'static Icon,
    pub run: fn(&mut State),
}

/// All hooks are optional. A plain ClientView has a neutral sign-in screen
/// and starts no client-specific background work.
pub trait ClientServices: std::any::Any {
    fn logo(&self) -> &'static Icon {
        &glyphs::APP
    }
    fn tagline(&self) -> &'static str {
        "Sign in to your Zo Cloud"
    }
    fn splash(&self, t: &Theme, _reduced_motion: bool) -> El {
        col()
            .key("status/connecting")
            .w_full()
            .h_full()
            .center()
            .fill(t.canvas)
            .child(text("Connecting…").font(t.ty.body).color(t.muted))
    }
    /// Opt in to running the local channel helper bundled by this host.
    fn local_channels(&self) -> bool {
        false
    }
    /// Called when a client starts, including when switching from sign-in to the sample.
    fn ready(&self, _state: &State) {}
    /// Runs on the UI thread during setup and polling. Keep this inexpensive.
    fn sync(&self, _state: &State) {}
    #[cfg(target_os = "ios")]
    fn sync_destinations(&self, _destinations: Option<serde_json::Value>) {}
    /// Customize a sample Cloud before it is displayed. Live reads bypass this hook.
    fn prepare_sample(&self, _feed: &mut crate::model::FeedState) {}
    fn sample_post(&self, _state: &State, _id: &str) {}
    fn settings(&self, page: El, _state: &State, _theme: &Theme, _gutter: f32) -> El {
        page
    }
    fn sidebar_action(&self) -> Option<SidebarAction> {
        None
    }
    fn downloads(&self) -> Option<Dialog> {
        None
    }
    fn docs_url(&self, _origin: &str) -> Option<String> {
        None
    }
}

impl ClientServices for () {}
