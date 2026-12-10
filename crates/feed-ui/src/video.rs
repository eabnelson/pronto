//! Unified inline video playback across macOS, Web (`wasm32`), and iOS.
//!
//! - **macOS & Web**: backed directly by `rune::Player` (zero-copy `AVPlayer` + `IOSurface` on
//!   macOS, detached `<video>` + GPU texture upload on Web via `rune/web-video`).
//! - **iOS**: backed by a native `AVPlayer` + `AVPlayerItemVideoOutput` driver registered at
//!   startup by `apps/ios`, pushing hardware-decoded NV12 frames into `rune::NativeSurface`.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, OnceLock};

use rune::{NativeSurface, Player, PlayerState, Waker};

use crate::State;

/// Normalized playback state shared by Rune's `Player` and the iOS native driver.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VideoState {
    Loading,
    Ready,
    Playing,
    Ended,
    Failed(String),
}

impl From<PlayerState> for VideoState {
    fn from(value: PlayerState) -> Self {
        match value {
            PlayerState::Loading => Self::Loading,
            PlayerState::Ready => Self::Ready,
            PlayerState::Playing => Self::Playing,
            PlayerState::Ended => Self::Ended,
            PlayerState::Failed(msg) => Self::Failed(msg),
            _ => Self::Loading,
        }
    }
}

/// Platform video driver hook (used by `apps/ios` to feed `NativeSurface` via `AVPlayer`).
pub trait NativeVideoPlayer: Send + Sync {
    fn surface(&self) -> &NativeSurface;
    fn state(&self) -> VideoState;
    fn is_playing(&self) -> bool;
    fn muted(&self) -> bool;
    fn time(&self) -> f64;
    fn duration(&self) -> Option<f64>;
    fn natural_size(&self) -> Option<(u32, u32)>;
    fn play(&self);
    fn pause(&self);
    fn set_muted(&self, muted: bool);
    fn set_looping(&self, looping: bool);
    fn seek(&self, seconds: f64);
    fn seek_fast(&self, seconds: f64);
    fn preload(&self);
    fn set_waker(&self, waker: Waker);
}

pub type NativeVideoFactory =
    Arc<dyn Fn(&str, Option<&str>) -> Arc<dyn NativeVideoPlayer> + Send + Sync>;

static NATIVE_FACTORY: OnceLock<NativeVideoFactory> = OnceLock::new();
static FALLBACK_FACTORY: OnceLock<NativeVideoFactory> = OnceLock::new();

/// Registers the platform-native video player factory (called once at startup on iOS).
pub fn register_native_backend(factory: NativeVideoFactory) {
    let _ = NATIVE_FACTORY.set(factory);
}

/// Registers a platform-native fallback video factory used automatically when Rune's
/// built-in player rejects a clip's color metadata or pixel format (e.g. macOS videos
/// with BT.2020, unspecified YCbCr matrix, or HDR transfer functions).
pub fn register_fallback_backend(factory: NativeVideoFactory) {
    let _ = FALLBACK_FACTORY.set(factory);
}

/// Returns `true` when a Rune `PlayerState::Failed` error indicates unsupported color
/// metadata or pixel format that a native BGRA `AVPlayer` fallback can decode and tone-map.
pub fn should_use_fallback_error(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("unsupported ycbcr matrix")
        || lower.contains("unsupported transfer function")
        || lower.contains("unsupported color primaries")
        || lower.contains("unsupported cvpixelbuffer format")
}

#[derive(Clone)]
enum Backend {
    Rune(Player),
    Native(Arc<dyn NativeVideoPlayer>),
}

/// Cheaply cloneable handle to an inline video clip.
#[derive(Clone)]
pub struct VideoClip {
    backend: Backend,
}

impl VideoClip {
    pub fn open(url: &str, bearer: Option<&str>, waker: Option<Waker>) -> Self {
        let clip = if let Some(factory) = NATIVE_FACTORY.get() {
            Self {
                backend: Backend::Native(factory(url, bearer)),
            }
        } else {
            let player = Self::open_rune_player(url, bearer);
            Self {
                backend: Backend::Rune(player),
            }
        };
        clip.set_looping(true);
        if let Some(w) = waker {
            clip.set_waker(w);
        }
        clip
    }

    pub fn open_fallback(url: &str, bearer: Option<&str>, waker: Option<Waker>) -> Option<Self> {
        let factory = FALLBACK_FACTORY.get()?;
        let clip = Self {
            backend: Backend::Native(factory(url, bearer)),
        };
        clip.set_looping(true);
        if let Some(w) = waker {
            clip.set_waker(w);
        }
        Some(clip)
    }

    pub fn is_rune_backend(&self) -> bool {
        matches!(self.backend, Backend::Rune(_))
    }

    #[cfg(target_arch = "wasm32")]
    fn open_rune_player(url: &str, _bearer: Option<&str>) -> Player {
        // Browsers carry same-origin cookies automatically and reject custom headers on `<video>`.
        Player::url(url)
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn open_rune_player(url: &str, bearer: Option<&str>) -> Player {
        if let Some(token) = bearer {
            Player::request(url)
                .header("Authorization", format!("Bearer {token}"))
                .video()
        } else {
            Player::url(url)
        }
    }

    pub fn surface(&self) -> &NativeSurface {
        match &self.backend {
            Backend::Rune(p) => p.surface(),
            Backend::Native(n) => n.surface(),
        }
    }

    pub fn state(&self) -> VideoState {
        match &self.backend {
            Backend::Rune(p) => p.state().into(),
            Backend::Native(n) => n.state(),
        }
    }

    pub fn is_playing(&self) -> bool {
        match &self.backend {
            Backend::Rune(p) => p.is_playing(),
            Backend::Native(n) => n.is_playing(),
        }
    }

    pub fn muted(&self) -> bool {
        match &self.backend {
            Backend::Rune(p) => p.muted(),
            Backend::Native(n) => n.muted(),
        }
    }

    pub fn time(&self) -> f64 {
        match &self.backend {
            Backend::Rune(p) => p.time(),
            Backend::Native(n) => n.time(),
        }
    }

    pub fn duration(&self) -> Option<f64> {
        let d = match &self.backend {
            Backend::Rune(p) => p.duration(),
            Backend::Native(n) => n.duration(),
        };
        d.filter(|v| v.is_finite() && *v > 0.0)
    }

    pub fn natural_size(&self) -> Option<(u32, u32)> {
        let sz = match &self.backend {
            Backend::Rune(p) => p.natural_size(),
            Backend::Native(n) => n.natural_size(),
        };
        sz.filter(|(w, h)| *w > 0 && *h > 0)
    }

    pub fn has_frame(&self) -> bool {
        self.surface().latest().is_some()
    }

    pub fn play(&self) {
        match &self.backend {
            Backend::Rune(p) => p.play(),
            Backend::Native(n) => n.play(),
        }
    }

    pub fn pause(&self) {
        match &self.backend {
            Backend::Rune(p) => p.pause(),
            Backend::Native(n) => n.pause(),
        }
    }

    pub fn set_muted(&self, muted: bool) {
        match &self.backend {
            Backend::Rune(p) => p.set_muted(muted),
            Backend::Native(n) => n.set_muted(muted),
        }
    }

    pub fn set_looping(&self, looping: bool) {
        match &self.backend {
            Backend::Rune(p) => p.set_looping(looping),
            Backend::Native(n) => n.set_looping(looping),
        }
    }

    pub fn seek(&self, seconds: f64) {
        let clamped = seconds.max(0.0);
        match &self.backend {
            Backend::Rune(p) => p.seek(clamped),
            Backend::Native(n) => n.seek(clamped),
        }
    }

    pub fn seek_fast(&self, seconds: f64) {
        let clamped = seconds.max(0.0);
        match &self.backend {
            Backend::Rune(p) => p.seek_fast(clamped),
            Backend::Native(n) => n.seek_fast(clamped),
        }
    }

    pub fn preload(&self) {
        match &self.backend {
            Backend::Rune(p) => p.preload(),
            Backend::Native(n) => n.preload(),
        }
    }

    pub fn set_waker(&self, waker: Waker) {
        match &self.backend {
            Backend::Rune(p) => p.set_waker(waker),
            Backend::Native(n) => n.set_waker(waker),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct PollSnapshot {
    state: VideoState,
    time_quarter: u64,
    duration_quarter: Option<u64>,
    size: Option<(u32, u32)>,
    has_frame: bool,
    muted: bool,
}

/// Manages all inline video clips in `State`, enforcing single active playback and efficient polling.
#[derive(Default)]
pub struct VideoPool {
    clips: BTreeMap<String, VideoClip>,
    /// URL currently playing (at most one inline video plays at a time).
    active: Option<String>,
    /// Clips the user explicitly interacted with (controls & unmute preference).
    engaged: BTreeSet<String>,
    /// Clips the user explicitly muted so subsequent plays respect their mute toggle.
    user_muted: BTreeSet<String>,
    /// Live scrub target (seconds) while dragging a clip's timeline.
    scrubbing: BTreeMap<String, f64>,
    /// URLs already switched to the native fallback backend so we never retry in a loop.
    fallback_attempted: BTreeSet<String>,
    snapshots: BTreeMap<String, PollSnapshot>,
    pub waker: Option<Waker>,
}

impl VideoPool {
    pub fn get(&self, raw_url: &str) -> Option<&VideoClip> {
        self.clips.get(raw_url)
    }

    pub fn is_engaged(&self, raw_url: &str) -> bool {
        self.engaged.contains(raw_url)
    }

    pub fn scrub_target(&self, raw_url: &str) -> Option<f64> {
        self.scrubbing.get(raw_url).copied()
    }

    pub fn set_scrub(&mut self, raw_url: &str, seconds: Option<f64>) {
        if let Some(secs) = seconds {
            self.scrubbing.insert(raw_url.to_owned(), secs.max(0.0));
        } else {
            self.scrubbing.remove(raw_url);
        }
    }

    pub fn active_url(&self) -> Option<&str> {
        self.active.as_deref()
    }

    pub fn pause_all(&mut self) {
        if let Some(prev) = self.active.take()
            && let Some(clip) = self.clips.get(&prev)
        {
            clip.pause();
        }
        for clip in self.clips.values() {
            if clip.is_playing() {
                clip.pause();
            }
        }
    }

    pub fn clear(&mut self) {
        self.pause_all();
        self.clips.clear();
        self.engaged.clear();
        self.user_muted.clear();
        self.scrubbing.clear();
        self.fallback_attempted.clear();
        self.snapshots.clear();
    }
}

/// Resolves a raw attachment URL plus optional Bearer token for native same-origin requests.
fn resolve_media_target(s: &State, raw_url: &str) -> Option<(String, Option<String>)> {
    if raw_url.starts_with("https://")
        || raw_url.starts_with("http://")
        || raw_url.starts_with("file://")
        || raw_url.starts_with("data:")
        || raw_url.starts_with("blob:")
    {
        Some((raw_url.to_owned(), None))
    } else if raw_url.starts_with('/') {
        let Some(net) = &s.net else {
            return Some((raw_url.to_owned(), None));
        };
        let url = if net.server.origin.is_empty() {
            raw_url.to_owned()
        } else {
            format!("{}{}", net.server.origin, raw_url)
        };
        Some((url, net.server.token.clone()))
    } else {
        None
    }
}

/// Ensures a `VideoClip` exists in `s.videos` for `raw_url`.
pub fn ensure(s: &mut State, raw_url: &str) -> Option<VideoClip> {
    if let Some(existing) = s.videos.clips.get(raw_url) {
        return Some(existing.clone());
    }
    let (resolved, bearer) = resolve_media_target(s, raw_url)?;
    let clip = VideoClip::open(&resolved, bearer.as_deref(), s.videos.waker.clone());
    s.videos.clips.insert(raw_url.to_owned(), clip.clone());
    Some(clip)
}

/// Preloads poster/metadata for visible videos on the current feed/thread (capped so scrolling stays light).
pub fn want(s: &mut State) {
    const MAX_PRELOAD: usize = 6;
    let mut urls: Vec<String> = Vec::new();
    if let Some(feed) = &s.feed {
        for p in feed.posts.iter().take(24) {
            for a in p.attachments() {
                if a.is_video() && !a.url.is_empty() {
                    urls.push(a.url.clone());
                }
            }
        }
    }
    if let Some(thread) = &s.loaded_thread {
        for p in std::iter::once(&thread.root)
            .chain(std::iter::once(&thread.post))
            .chain(thread.replies.iter())
        {
            for a in p.attachments() {
                if a.is_video() && !a.url.is_empty() {
                    urls.push(a.url.clone());
                }
            }
        }
    }
    if let Some(composer) = &s.composer {
        for att in &composer.attachments {
            if let Some(url) = &att.video_preview_url
                && !url.is_empty()
            {
                urls.push(url.clone());
            }
        }
    }
    let mut seen = BTreeSet::new();
    for url in urls.into_iter().filter(|u| seen.insert(u.clone())).take(MAX_PRELOAD) {
        if !s.videos.clips.contains_key(&url)
            && let Some(clip) = ensure(s, &url)
        {
            clip.preload();
        }
    }
}

/// Starts or resumes playback for `raw_url`, pausing any other playing inline video first.
pub fn play(s: &mut State, raw_url: &str) {
    if let Some(prev) = s.videos.active.clone()
        && prev != raw_url
        && let Some(clip) = s.videos.clips.get(&prev)
    {
        clip.pause();
    }
    let Some(clip) = ensure(s, raw_url) else {
        return;
    };
    let should_mute = s.videos.user_muted.contains(raw_url);
    clip.set_muted(should_mute);
    if clip.state() == VideoState::Ended {
        clip.seek(0.0);
    }
    clip.play();
    s.videos.engaged.insert(raw_url.to_owned());
    s.videos.active = Some(raw_url.to_owned());
}

/// Pauses playback for `raw_url`.
pub fn pause(s: &mut State, raw_url: &str) {
    if let Some(clip) = s.videos.clips.get(raw_url) {
        clip.pause();
    }
    if s.videos.active.as_deref() == Some(raw_url) {
        s.videos.active = None;
    }
}

/// Pauses and evicts a video clip (used when removing a local draft video preview).
pub fn remove(s: &mut State, raw_url: &str) {
    pause(s, raw_url);
    s.videos.clips.remove(raw_url);
    s.videos.engaged.remove(raw_url);
    s.videos.user_muted.remove(raw_url);
    s.videos.scrubbing.remove(raw_url);
    s.videos.fallback_attempted.remove(raw_url);
    s.videos.snapshots.remove(raw_url);
}

/// Toggles Play / Pause for `raw_url`.
pub fn toggle_play(s: &mut State, raw_url: &str) {
    let playing = s
        .videos
        .clips
        .get(raw_url)
        .is_some_and(|c| c.is_playing());
    if playing {
        pause(s, raw_url);
    } else {
        play(s, raw_url);
    }
}

/// Toggles Mute / Unmute for `raw_url`.
pub fn toggle_mute(s: &mut State, raw_url: &str) {
    let Some(clip) = ensure(s, raw_url) else {
        return;
    };
    let next = !clip.muted();
    clip.set_muted(next);
    if next {
        s.videos.user_muted.insert(raw_url.to_owned());
    } else {
        s.videos.user_muted.remove(raw_url);
    }
    s.videos.engaged.insert(raw_url.to_owned());
}

/// Seeks `raw_url` to `seconds` (fast keyframe preview while scrubbing, exact on release).
pub fn seek(s: &mut State, raw_url: &str, seconds: f64, fast: bool) {
    let Some(clip) = ensure(s, raw_url) else {
        return;
    };
    let max = clip.duration().unwrap_or(seconds.max(0.0));
    let clamped = seconds.clamp(0.0, max);
    if fast {
        s.videos.set_scrub(raw_url, Some(clamped));
        clip.seek_fast(clamped);
    } else {
        s.videos.set_scrub(raw_url, None);
        clip.seek(clamped);
    }
    s.videos.engaged.insert(raw_url.to_owned());
}

/// Polls active video clips and returns `true` when UI state (time, loading, aspect, frame) changed.
pub fn poll(s: &mut State) -> bool {
    let mut changed = false;
    let keys: Vec<String> = s.videos.clips.keys().cloned().collect();
    for key in keys {
        let Some(clip) = s.videos.clips.get(&key) else {
            continue;
        };
        let state = clip.state();

        // Automatically switch to the native BGRA fallback (macOS) if Rune's player rejected
        // the clip's color matrix, transfer function, primaries, or pixel format.
        if let VideoState::Failed(ref msg) = state
            && clip.is_rune_backend()
            && should_use_fallback_error(msg)
            && !s.videos.fallback_attempted.contains(&key)
            && let Some((resolved, bearer)) = resolve_media_target(s, &key)
            && let Some(fallback) =
                VideoClip::open_fallback(&resolved, bearer.as_deref(), s.videos.waker.clone())
        {
            let was_playing =
                s.videos.active.as_deref() == Some(key.as_str()) || clip.is_playing();
            let was_muted = s.videos.user_muted.contains(&key) || clip.muted();
            let resume_time = clip.time();
            clip.pause();
            fallback.set_muted(was_muted);
            if resume_time > 0.1 {
                fallback.seek(resume_time);
            }
            if was_playing {
                fallback.play();
            } else {
                fallback.preload();
            }
            s.videos.fallback_attempted.insert(key.clone());
            s.videos.clips.insert(key.clone(), fallback);
            s.videos.snapshots.remove(&key);
            changed = true;
            continue;
        }

        let snap = PollSnapshot {
            state: state.clone(),
            time_quarter: (clip.time().max(0.0) * 4.0) as u64,
            duration_quarter: clip.duration().map(|d| (d.max(0.0) * 4.0) as u64),
            size: clip.natural_size(),
            has_frame: clip.has_frame(),
            muted: clip.muted(),
        };
        if s.videos.snapshots.get(&key) != Some(&snap) {
            s.videos.snapshots.insert(key.clone(), snap);
            changed = true;
        }
        if state == VideoState::Ended && s.videos.active.as_deref() == Some(key.as_str()) {
            s.videos.active = None;
            changed = true;
        }
    }
    changed
}

/// Formats seconds as `m:ss` or `h:mm:ss` for inline player timestamps.
pub fn format_time(seconds: f64) -> String {
    if !seconds.is_finite() || seconds < 0.0 {
        return "0:00".into();
    }
    let total = seconds.floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_matcher_catches_rune_color_metadata_rejections() {
        assert!(should_use_fallback_error(
            "unsupported YCbCr matrix; use BT.601 or BT.709"
        ));
        assert!(should_use_fallback_error(
            "unsupported transfer function; use sRGB or BT.709 (HDR is not supported)"
        ));
        assert!(should_use_fallback_error(
            "unsupported color primaries; use BT.709, SMPTE-C, EBU-3213 or Display P3 (HDR is not supported)"
        ));
        assert!(should_use_fallback_error(
            "unsupported CVPixelBuffer format 0x78343230; use BGRA, 420v or 420f"
        ));
        assert!(!should_use_fallback_error("network error while loading media"));
        assert!(!should_use_fallback_error("Video failed to load"));
    }
}
