//! Cross-platform media context menu (right-click on macOS/Web, long-press on iOS) and
//! full-fidelity media clipboard copying (images, animated GIFs, and videos).
//!
//! - **macOS**: opens a native `NSMenu` via `Tx::popup_menu`, and uses the registered
//!   `NSPasteboard` backend to copy animated GIFs (`com.compuserve.gif` + `public.file-url` +
//!   PNG fallback) and videos (`public.file-url` + UTI data) natively alongside `Tx::copy_image_then`
//!   for decoded static images.
//! - **iOS**: long-pressing any image, GIF, or video fires Rune's `on_secondary_press`, opening
//!   an anchored in-app menu; copies animated GIFs (`com.compuserve.gif` + PNG fallback) and
//!   videos (`public.mpeg-4` / `com.apple.quicktime-movie`) via the registered `UIPasteboard`
//!   backend and static images via `Tx::copy_image_then`.
//! - **Web (`wasm32`)**: right-clicking opens the anchored context menu; copies static images via
//!   `Tx::copy_image_then`, animated GIFs via `ClipboardItem` (`image/gif` when supported, falling
//!   back to PNG), and videos via `ClipboardItem` when supported or shareable original URL +
//!   optional `"Copy Video Frame"`.

use std::sync::{Arc, OnceLock};

#[cfg(not(target_arch = "wasm32"))]
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};
use feed_model::Artifact;
use rune::{
    Color, El, Haptic, Icon, PointerPress, PopupItem, PopupMenu, Tx, col, el, icon, row, text,
};

use crate::modals::{MediaItem, Viewport};
use crate::{State, Theme, glyphs};

/// Media category for copy-to-clipboard handling and context menu labels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MediaKind {
    Image,
    Gif,
    Video,
}

impl MediaKind {
    pub fn copy_label(self) -> &'static str {
        match self {
            Self::Image => "Copy Image",
            Self::Gif => "Copy GIF",
            Self::Video => "Copy Video",
        }
    }

    pub fn copied_notice(self) -> &'static str {
        match self {
            Self::Image => "Copied image",
            Self::Gif => "Copied GIF",
            Self::Video => "Copied video",
        }
    }

    pub fn default_mime(self) -> &'static str {
        match self {
            Self::Image => "image/png",
            Self::Gif => "image/gif",
            Self::Video => "video/mp4",
        }
    }
}

/// Platform backend registered by `zo-feed-mac` (`NSPasteboard`) and `zo-feed-ios` (`UIPasteboard`)
/// to place animated GIFs, video files/UTIs, and raw image bytes onto the system clipboard.
pub trait NativeMediaClipboard: Send + Sync {
    fn copy_media(
        &self,
        kind: MediaKind,
        name: &str,
        mime: &str,
        bytes: &[u8],
    ) -> Result<(), String>;
}

static NATIVE_CLIPBOARD: OnceLock<Arc<dyn NativeMediaClipboard>> = OnceLock::new();

pub fn register_media_clipboard(clipboard: Arc<dyn NativeMediaClipboard>) {
    let _ = NATIVE_CLIPBOARD.set(clipboard);
}

/// Describes one image, GIF, or video that can be copied, downloaded, or opened.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CopyTarget {
    pub url: String,
    pub name: String,
    pub mime: Option<String>,
    pub kind: MediaKind,
    pub poster_url: Option<String>,
}

impl CopyTarget {
    pub fn from_artifact(a: &Artifact) -> Self {
        let kind = classify_media_kind(a.is_video(), a.mime_type.as_deref(), &a.name, &a.url);
        Self {
            url: a.url.clone(),
            name: a.name.clone(),
            mime: a.mime_type.clone(),
            kind,
            poster_url: a.poster.clone(),
        }
    }

    pub fn from_media_item(item: &MediaItem) -> Self {
        let kind = classify_media_kind(
            item.is_video,
            item.mime_type.as_deref(),
            &item.name,
            &item.url,
        );
        Self {
            url: item.url.clone(),
            name: item.name.clone(),
            mime: item.mime_type.clone(),
            kind,
            poster_url: item.poster.clone(),
        }
    }

    pub fn from_image_url(url: &str, name: &str) -> Self {
        let kind = classify_media_kind(false, None, name, url);
        Self {
            url: url.to_owned(),
            name: name.to_owned(),
            mime: None,
            kind,
            poster_url: None,
        }
    }

    pub fn effective_mime(&self) -> String {
        if let Some(m) = self
            .mime
            .as_deref()
            .map(|raw| raw.split(';').next().unwrap_or("").trim())
            .filter(|m| !m.is_empty())
        {
            return m.to_ascii_lowercase();
        }
        let lower_name = self.name.to_ascii_lowercase();
        let path_lower = self
            .url
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        let check = |ext: &str| lower_name.ends_with(ext) || path_lower.ends_with(ext);
        match self.kind {
            MediaKind::Gif => "image/gif".into(),
            MediaKind::Video => {
                if check(".mov") {
                    "video/quicktime".into()
                } else if check(".webm") {
                    "video/webm".into()
                } else if check(".m4v") {
                    "video/x-m4v".into()
                } else {
                    "video/mp4".into()
                }
            }
            MediaKind::Image => {
                if check(".png") {
                    "image/png".into()
                } else if check(".jpg") || check(".jpeg") {
                    "image/jpeg".into()
                } else if check(".webp") {
                    "image/webp".into()
                } else {
                    self.kind.default_mime().into()
                }
            }
        }
    }
}

/// Anchored in-app context menu state for platforms without a native `PopupMenu` (iOS & Web).
#[derive(Clone, Debug, PartialEq)]
pub struct MediaContextMenu {
    pub target: CopyTarget,
    pub x: f32,
    pub y: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MenuAction {
    CopyMedia,
    CopyFrame,
    Download,
    Open,
}

impl MenuAction {
    fn id(self) -> &'static str {
        match self {
            Self::CopyMedia => "copy_media",
            Self::CopyFrame => "copy_frame",
            Self::Download => "download",
            Self::Open => "open",
        }
    }

    fn from_id(id: &str) -> Option<Self> {
        match id {
            "copy_media" => Some(Self::CopyMedia),
            "copy_frame" => Some(Self::CopyFrame),
            "download" => Some(Self::Download),
            "open" => Some(Self::Open),
            _ => None,
        }
    }

    fn label(self, kind: MediaKind) -> &'static str {
        match self {
            Self::CopyMedia => kind.copy_label(),
            Self::CopyFrame => "Copy Video Frame",
            Self::Download => "Download Original",
            Self::Open => "Open Original",
        }
    }

    fn sf_symbol(self) -> &'static str {
        match self {
            Self::CopyMedia => "doc.on.doc",
            Self::CopyFrame => "photo",
            Self::Download => "arrow.down.circle",
            Self::Open => "arrow.up.right.square",
        }
    }

    fn glyph(self) -> &'static Icon {
        match self {
            Self::CopyMedia => &glyphs::COPY,
            Self::CopyFrame => &glyphs::IMAGE,
            Self::Download => &glyphs::DOWNLOAD,
            Self::Open => &glyphs::EXTERNAL,
        }
    }
}

/// Classifies an attachment as static Image, animated GIF, or Video.
pub fn classify_media_kind(
    is_video: bool,
    mime: Option<&str>,
    name: &str,
    url: &str,
) -> MediaKind {
    let mime_lower = mime.map(|m| m.split(';').next().unwrap_or("").trim().to_ascii_lowercase());
    if is_video
        || mime_lower
            .as_deref()
            .is_some_and(|m| m.starts_with("video/"))
    {
        return MediaKind::Video;
    }
    if mime_lower.as_deref() == Some("image/gif") {
        return MediaKind::Gif;
    }
    let path = url.split(['?', '#']).next().unwrap_or("");
    if name.to_ascii_lowercase().ends_with(".gif") || path.to_ascii_lowercase().ends_with(".gif") {
        return MediaKind::Gif;
    }
    MediaKind::Image
}

/// Sniffs magic bytes to upgrade mislabeled GIFs to `MediaKind::Gif` on copy.
#[cfg(any(not(target_arch = "wasm32"), test))]
pub(crate) fn refine_kind_from_bytes(kind: MediaKind, bytes: &[u8]) -> MediaKind {
    if kind == MediaKind::Image && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        MediaKind::Gif
    } else {
        kind
    }
}

/// Resolves an attachment URL to its full-resolution original URL (stripping `v=preview`).
pub(crate) fn original_fetch_url_for_origin(origin: &str, raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.starts_with("pending:") {
        return None;
    }
    if trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("data:")
    {
        return Some(trimmed.to_owned());
    }
    if !trimmed.starts_with('/') {
        return None;
    }
    let (without_hash, fragment) = match trimmed.split_once('#') {
        Some((before, frag)) => (before, Some(frag)),
        None => (trimmed, None),
    };
    let (path, query) = match without_hash.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (without_hash, None),
    };
    let params: Vec<&str> = query
        .map(|q| {
            q.split('&')
                .filter(|pair| !pair.is_empty() && *pair != "v=preview")
                .collect()
        })
        .unwrap_or_default();
    let mut full = String::with_capacity(origin.len() + path.len() + 24);
    full.push_str(origin);
    full.push_str(path);
    if !params.is_empty() {
        full.push('?');
        full.push_str(&params.join("&"));
    }
    if let Some(frag) = fragment {
        full.push('#');
        full.push_str(frag);
    }
    Some(full)
}

pub(crate) fn menu_actions_for(
    target: &CopyTarget,
    has_poster_image: bool,
    can_download: bool,
    can_open: bool,
) -> Vec<MenuAction> {
    let mut actions = vec![MenuAction::CopyMedia];
    if target.kind == MediaKind::Video && has_poster_image {
        actions.push(MenuAction::CopyFrame);
    }
    if can_download {
        actions.push(MenuAction::Download);
    }
    if can_open {
        actions.push(MenuAction::Open);
    }
    actions
}

fn actions_for_state(s: &State, target: &CopyTarget) -> Vec<MenuAction> {
    let has_poster = target
        .poster_url
        .as_deref()
        .and_then(|u| s.photos.get(u))
        .is_some_and(|p| p.size().is_some());
    let can_download = crate::download::original_download_url(s, &target.url).is_some();
    let can_open = crate::download::open_original_url(s, &target.url).is_some();
    menu_actions_for(target, has_poster, can_download, can_open)
}

/// Opens the context menu for a media element (native `NSMenu` on macOS, anchored overlay on
/// iOS/Web). Wired directly to `El::on_secondary_press`.
pub fn open_menu(s: &mut State, target: CopyTarget, press: PointerPress, tx: &mut Tx) {
    if target.url.trim().is_empty() {
        return;
    }
    let actions = actions_for_state(s, &target);
    if rune::popup_menu_supported() {
        let mut menu = PopupMenu::new();
        for (i, action) in actions.iter().enumerate() {
            if i == 1 && matches!(action, MenuAction::Download | MenuAction::Open) {
                menu = menu.separator();
            }
            if i == 2 && *action == MenuAction::Download {
                menu = menu.separator();
            }
            menu = menu.item(
                PopupItem::new(action.id(), action.label(target.kind)).symbol(action.sf_symbol()),
            );
        }
        tx.popup_menu(menu, press, move |s: &mut State, picked, tx| {
            if let Some(action) = picked.and_then(MenuAction::from_id) {
                execute_action(s, action, &target, tx);
            }
        });
    } else {
        tx.haptic(Haptic::Selection);
        s.media_menu = Some(MediaContextMenu {
            target,
            x: press.x,
            y: press.y,
        });
    }
}

/// Renders the anchored floating context menu on iOS and Web (mounted above modals so it works
/// inside the full-screen media lightbox too).
pub fn overlay(s: &State, t: &Theme, vp: Viewport) -> El {
    let Some(menu) = &s.media_menu else {
        return el();
    };
    let actions = actions_for_state(s, &menu.target);
    let menu_w: f32 = 216.0;
    let row_h: f32 = 42.0;
    let menu_h = (actions.len() as f32) * row_h + 12.0;

    let min_x = 12.0;
    let max_x = (vp.width - menu_w - 12.0).max(min_x);
    let left = menu.x.clamp(min_x, max_x);

    let min_y = vp.top + 12.0;
    let max_y = (vp.height - vp.bottom.max(12.0) - menu_h - 12.0).max(min_y);
    // Prefer opening slightly above a touch press on phones so the user's finger doesn't cover it.
    let preferred_y = if vp.width < t.size.wide_from && menu.y > min_y + menu_h + 20.0 {
        menu.y - menu_h - 16.0
    } else {
        menu.y
    };
    let top = preferred_y.clamp(min_y, max_y);

    let mut card = col()
        .key("media-context-menu")
        .w(menu_w)
        .padding(6.0)
        .gap(2.0)
        .radius(14.0)
        .continuous_corners()
        .fill(t.surface)
        .border(1.0, t.line)
        .shadow(12.0, 32.0, Color::BLACK.alpha(if t.dark { 0.52 } else { 0.18 }))
        .absolute(left, top)
        .on_press(|_: &mut State| {});

    for (idx, action) in actions.into_iter().enumerate() {
        let target = menu.target.clone();
        let label = action.label(target.kind);
        let glyph = action.glyph();
        card = card.child(
            row()
                .key(format!("media-menu/{idx}/{}", action.id()))
                .w_full()
                .h(row_h)
                .px(12.0)
                .gap(10.0)
                .center_y()
                .radius(9.0)
                .hover_fill(t.raised)
                .role("button")
                .label(label)
                .focusable(true)
                .on_press_tx(move |s: &mut State, tx| {
                    s.media_menu = None;
                    execute_action(s, action, &target, tx);
                })
                .child(icon(glyph, 17.0).color(t.text))
                .child(text(label).font(t.ty.small_strong).color(t.text).truncate()),
        );
    }

    el().key("media-context-backdrop")
        .w_full()
        .h_full()
        .absolute(0.0, 0.0)
        .fill(Color::BLACK.alpha(if vp.width < t.size.wide_from { 0.16 } else { 0.01 }))
        .on_press(|s: &mut State| {
            s.media_menu = None;
        })
        .on_secondary_press(|s: &mut State, _, _| {
            s.media_menu = None;
        })
        .child(card)
}

fn execute_action(s: &mut State, action: MenuAction, target: &CopyTarget, tx: &mut Tx) {
    match action {
        MenuAction::CopyMedia => copy_media(s, target, tx),
        MenuAction::CopyFrame => copy_poster_frame(s, target, tx),
        MenuAction::Download => {
            crate::download::start(
                s,
                vec![crate::download::DownloadItem {
                    url: target.url.clone(),
                    name: target.name.clone(),
                    is_video: target.kind == MediaKind::Video,
                }],
                "media-menu/download".into(),
                tx,
            );
        }
        MenuAction::Open => {
            crate::download::open_original(s, &target.url, tx);
        }
    }
}

fn copy_poster_frame(s: &mut State, target: &CopyTarget, tx: &mut Tx) {
    let Some(poster) = target
        .poster_url
        .as_deref()
        .and_then(|u| s.photos.get(u))
        .filter(|p| p.size().is_some())
        .cloned()
    else {
        s.show_notice("Video frame isn't loaded yet.");
        return;
    };
    tx.copy_image_then(&poster, |s: &mut State, res, _| match res {
        Ok(()) => s.show_notice("Copied video frame"),
        Err(e) => s.show_notice(format!("Couldn't copy frame: {e}")),
    });
}

#[cfg(not(target_arch = "wasm32"))]
fn inline_bytes(url: &str) -> Option<Vec<u8>> {
    if let Some(bytes) = crate::photos::bundled_asset_bytes(url) {
        return Some(bytes.to_vec());
    }
    if let Some(data) = url.strip_prefix("data:") {
        return data.split_once(";base64,").and_then(|(_, b)| {
            let engine = if b.ends_with('=') {
                STANDARD
            } else {
                STANDARD_NO_PAD
            };
            engine.decode(b).ok()
        });
    }
    None
}

/// Copies an image, animated GIF, or video to the system clipboard on macOS, iOS, or Web.
pub fn copy_media(s: &mut State, target: &CopyTarget, tx: &mut Tx) {
    // 1. Static decoded image (never an animated GIF mislabeled as a plain image): fast,
    // universal path via Rune's cross-platform image clipboard.
    if target.kind == MediaKind::Image
        && let Some(photo) = s
            .photos
            .get(&target.url)
            .filter(|p| p.size().is_some() && !p.is_animated())
            .cloned()
    {
        tx.copy_image_then(&photo, |s: &mut State, res, _| match res {
            Ok(()) => s.show_notice("Copied image"),
            Err(e) => s.show_notice(format!("Couldn't copy image: {e}")),
        });
        return;
    }

    #[cfg(target_arch = "wasm32")]
    {
        copy_media_web(s, target, tx);
    }

    #[cfg(not(target_arch = "wasm32"))]
    {
        copy_media_native(s, target, tx);
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn copy_media_native(s: &mut State, target: &CopyTarget, tx: &mut Tx) {
    let name = crate::download::sanitize_filename(&target.name, target.kind == MediaKind::Video);
    let mime = target.effective_mime();
    let kind = target.kind;

    // Inline bytes (bundled sample assets or `data:` URLs) copy immediately without network.
    if let Some(bytes) = inline_bytes(&target.url) {
        let refined = refine_kind_from_bytes(kind, &bytes);
        let final_mime = if refined == MediaKind::Gif {
            "image/gif"
        } else {
            &mime
        };
        if let Some(cb) = NATIVE_CLIPBOARD.get() {
            match cb.copy_media(refined, &name, final_mime, &bytes) {
                Ok(()) => s.show_notice(refined.copied_notice()),
                Err(e) => s.show_notice(format!("Couldn't copy: {e}")),
            }
            return;
        }
        if let Some(photo) = s
            .photos
            .get(&target.url)
            .filter(|p| p.size().is_some())
            .cloned()
        {
            tx.copy_image_then(&photo, |s: &mut State, res, _| match res {
                Ok(()) => s.show_notice("Copied image"),
                Err(e) => s.show_notice(format!("Couldn't copy: {e}")),
            });
            return;
        }
        s.show_notice("Clipboard media copy isn't available here.");
        return;
    }

    // Keep relative `/artifacts/...` paths relative so `fetch_media_with_server` attaches
    // the app's Bearer token (and supports local dev origins).
    let ws = s.net.as_ref().and_then(|n| n.client.id());
    let fetch_raw = crate::photos::artifact_url_with_workspace(&target.url, ws);
    let Some(fetch_url) = original_fetch_url_for_origin("", &fetch_raw) else {
        s.show_notice("Media isn't available to copy yet.");
        return;
    };

    let Some(cb) = NATIVE_CLIPBOARD.get().cloned() else {
        // Fallback if no platform media clipboard hook is installed (e.g. headless/Linux tests).
        if let Some(photo) = s
            .photos
            .get(&target.url)
            .filter(|p| p.size().is_some())
            .cloned()
        {
            tx.copy_image_then(&photo, |s: &mut State, res, _| match res {
                Ok(()) => s.show_notice("Copied image"),
                Err(e) => s.show_notice(format!("Couldn't copy: {e}")),
            });
        } else if let Some(open) = crate::download::open_original_url(s, &target.url) {
            tx.copy(open);
            s.show_notice("Copied media link");
        }
        return;
    };

    let server = s.net.as_ref().map(|n| n.server.clone());
    let Some(handle) = s.handle.clone() else {
        return;
    };

    s.show_notice(match kind {
        MediaKind::Gif => "Copying GIF…",
        MediaKind::Video => "Copying video…",
        MediaKind::Image => "Copying image…",
    });

    #[cfg(target_os = "ios")]
    const MAX_CLIPBOARD_BYTES: usize = 64 * 1024 * 1024;
    #[cfg(not(target_os = "ios"))]
    const MAX_CLIPBOARD_BYTES: usize = 128 * 1024 * 1024;

    feed_client::fetch_media_with_server(
        server.as_ref(),
        &fetch_url,
        (MAX_CLIPBOARD_BYTES + 1) as u64,
        move |res| {
            let outcome = match res {
                Ok(bytes) => {
                    if bytes.is_empty() {
                        Err("File is empty.".to_owned())
                    } else if bytes.len() > MAX_CLIPBOARD_BYTES {
                        Err("File is too large for the clipboard — use Download Original."
                            .to_owned())
                    } else {
                        let refined = refine_kind_from_bytes(kind, &bytes);
                        let final_mime = if refined == MediaKind::Gif {
                            "image/gif".to_owned()
                        } else {
                            mime
                        };
                        cb.copy_media(refined, &name, &final_mime, &bytes)
                            .map(|()| refined.copied_notice())
                    }
                }
                Err(e) => Err(format!("Couldn't fetch file: {e}")),
            };
            handle.update(move |s, _| match outcome {
                Ok(msg) => s.show_notice(msg),
                Err(msg) => s.show_notice(msg),
            });
        },
    );
}

#[cfg(target_arch = "wasm32")]
fn copy_media_web(s: &mut State, target: &CopyTarget, tx: &mut Tx) {
    let origin = s
        .net
        .as_ref()
        .map(|n| n.server.origin.as_str())
        .unwrap_or("");
    let ws = s.net.as_ref().and_then(|n| n.client.id());
    let fetch_raw = crate::photos::artifact_url_with_workspace(&target.url, ws);
    let mime = target.effective_mime();
    let fetch_url = original_fetch_url_for_origin(origin, &fetch_raw);

    // Only attempt raw `ClipboardItem` fetch for explicit binary formats (never re-typing an
    // unknown/JPEG image into a fake `image/png` Blob).
    let explicit_png = target.mime.as_deref().is_some_and(|m| {
        m.split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("image/png")
    }) || target.name.to_ascii_lowercase().ends_with(".png")
        || target
            .url
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .ends_with(".png");
    let allow_raw_blob = target.kind != MediaKind::Image || explicit_png;

    // Try writing the exact MIME type (e.g. `image/gif`, `video/mp4`, `image/png`) directly using
    // `ClipboardItem` with a Promise<Blob> started synchronously inside the user gesture.
    if allow_raw_blob
        && let Some(url) = fetch_url.as_deref()
        && web_clipboard_supports(&mime)
        && let Some(promise) = web_write_fetched_blob(url, &mime)
    {
        let label = target.kind.copied_notice();
        let fallback_url = web_absolute_open_url(s, &target.url);
        let handle = s.handle.clone();
        s.show_notice(match target.kind {
            MediaKind::Gif => "Copying GIF…",
            MediaKind::Video => "Copying video…",
            MediaKind::Image => "Copying image…",
        });
        wasm_bindgen_futures::spawn_local(async move {
            let ok = wasm_bindgen_futures::JsFuture::from(promise).await.is_ok();
            let copied_link = if !ok && let Some(link) = fallback_url.as_deref() {
                web_write_text(link).await
            } else {
                false
            };
            if let Some(handle) = handle {
                handle.update(move |s, _| {
                    if ok {
                        s.show_notice(label);
                    } else if copied_link {
                        s.show_notice("Copied link instead (browser blocked binary clipboard)");
                    } else {
                        s.show_notice("Couldn't copy media in this browser.");
                    }
                });
            }
        });
        return;
    }

    // GIF fallback: if the browser doesn't support `image/gif` in `ClipboardItem`, copy the
    // decoded image as PNG via Rune's image clipboard if ready.
    if target.kind == MediaKind::Gif
        && let Some(photo) = s
            .photos
            .get(&target.url)
            .filter(|p| p.size().is_some())
            .cloned()
    {
        tx.copy_image_then(&photo, |s: &mut State, res, _| match res {
            Ok(()) => s.show_notice("Copied image (browser clipboard doesn't support animated GIF)"),
            Err(e) => s.show_notice(format!("Couldn't copy GIF: {e}")),
        });
        return;
    }

    // Video or un-decoded fallback: copy a full shareable URL so the user always gets a working
    // clipboard item on web.
    if let Some(full) = web_absolute_open_url(s, &target.url) {
        tx.copy(full);
        s.show_notice(match target.kind {
            MediaKind::Video => "Copied video link",
            MediaKind::Gif => "Copied GIF link",
            MediaKind::Image => "Copied image link",
        });
    } else {
        s.show_notice("Media isn't available to copy yet.");
    }
}

#[cfg(target_arch = "wasm32")]
fn web_absolute_open_url(s: &State, raw_url: &str) -> Option<String> {
    let rel_or_abs = crate::download::open_original_url(s, raw_url)?;
    if rel_or_abs.starts_with("https://") || rel_or_abs.starts_with("http://") {
        return Some(rel_or_abs);
    }
    let origin = web_sys::window()
        .and_then(|w| w.location().origin().ok())
        .unwrap_or_default();
    if origin.is_empty() {
        Some(rel_or_abs)
    } else {
        Some(format!("{}{rel_or_abs}", origin.trim_end_matches('/')))
    }
}

#[cfg(target_arch = "wasm32")]
fn web_clipboard_supports(mime: &str) -> bool {
    use js_sys::{Function, Reflect};
    use wasm_bindgen::JsValue;

    let global = js_sys::global();
    let Ok(ci_ctor) = Reflect::get(&global, &JsValue::from_str("ClipboardItem")) else {
        return false;
    };
    if ci_ctor.is_undefined() || ci_ctor.is_null() {
        return false;
    }
    let Ok(supports) = Reflect::get(&ci_ctor, &JsValue::from_str("supports")) else {
        return mime == "image/png";
    };
    if !supports.is_function() {
        return mime == "image/png";
    }
    Function::from(supports)
        .call1(&ci_ctor, &JsValue::from_str(mime))
        .ok()
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

#[cfg(target_arch = "wasm32")]
fn web_write_fetched_blob(url: &str, mime: &str) -> Option<js_sys::Promise> {
    use js_sys::{Array, Function, Object, Promise, Reflect};
    use wasm_bindgen::JsValue;

    let global = js_sys::global();
    let navigator = Reflect::get(&global, &JsValue::from_str("navigator")).ok()?;
    let clipboard = Reflect::get(&navigator, &JsValue::from_str("clipboard")).ok()?;
    let write_fn = Reflect::get(&clipboard, &JsValue::from_str("write")).ok()?;
    if !write_fn.is_function() {
        return None;
    }
    let ci_ctor = Reflect::get(&global, &JsValue::from_str("ClipboardItem")).ok()?;
    if !ci_ctor.is_function() {
        return None;
    }

    let url_owned = url.to_owned();
    let mime_owned = mime.to_owned();
    let blob_promise = wasm_bindgen_futures::future_to_promise(async move {
        let g = js_sys::global();
        let fetch_fn = Reflect::get(&g, &JsValue::from_str("fetch"))
            .map_err(|_| JsValue::from_str("fetch unavailable"))?;
        let opts = Object::new();
        let _ = Reflect::set(
            &opts,
            &JsValue::from_str("credentials"),
            &JsValue::from_str("same-origin"),
        );
        let fetch_promise: Promise = Function::from(fetch_fn)
            .call2(&g, &JsValue::from_str(&url_owned), &opts)?
            .into();
        let resp = wasm_bindgen_futures::JsFuture::from(fetch_promise).await?;
        let ok = Reflect::get(&resp, &JsValue::from_str("ok"))
            .ok()
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if !ok {
            return Err(JsValue::from_str("fetch failed"));
        }
        let blob_fn = Reflect::get(&resp, &JsValue::from_str("blob"))?;
        let blob_p: Promise = Function::from(blob_fn).call0(&resp)?.into();
        let blob = wasm_bindgen_futures::JsFuture::from(blob_p).await?;
        let actual_type = Reflect::get(&blob, &JsValue::from_str("type"))
            .ok()
            .and_then(|v| v.as_string())
            .map(|t| t.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
            .unwrap_or_default();
        if !actual_type.is_empty() && actual_type != mime_owned {
            return Err(JsValue::from_str("mime mismatch"));
        }
        if actual_type.is_empty()
            && let Ok(blob_ctor) = Reflect::get(&g, &JsValue::from_str("Blob"))
            && blob_ctor.is_function()
        {
            let parts = Array::of1(&blob);
            let bag = Object::new();
            let _ = Reflect::set(
                &bag,
                &JsValue::from_str("type"),
                &JsValue::from_str(&mime_owned),
            );
            let args = Array::of2(&parts, &bag);
            if let Ok(retyped) = Reflect::construct(&Function::from(blob_ctor), &args) {
                return Ok(retyped);
            }
        }
        Ok(blob)
    });

    let map = Object::new();
    Reflect::set(&map, &JsValue::from_str(mime), &blob_promise).ok()?;
    let ci_args = Array::of1(&map);
    let item = Reflect::construct(&Function::from(ci_ctor), &ci_args).ok()?;
    let items = Array::of1(&item);
    let write_promise = Function::from(write_fn).call1(&clipboard, &items).ok()?;
    Some(write_promise.into())
}

#[cfg(target_arch = "wasm32")]
async fn web_write_text(text: &str) -> bool {
    use js_sys::{Function, Promise, Reflect};
    use wasm_bindgen::JsValue;

    let global = js_sys::global();
    let Ok(navigator) = Reflect::get(&global, &JsValue::from_str("navigator")) else {
        return false;
    };
    let Ok(clipboard) = Reflect::get(&navigator, &JsValue::from_str("clipboard")) else {
        return false;
    };
    let Ok(write_text) = Reflect::get(&clipboard, &JsValue::from_str("writeText")) else {
        return false;
    };
    if !write_text.is_function() {
        return false;
    }
    let Ok(promise) = Function::from(write_text).call1(&clipboard, &JsValue::from_str(text)) else {
        return false;
    };
    wasm_bindgen_futures::JsFuture::from(Promise::from(promise))
        .await
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_images_gifs_and_videos() {
        assert_eq!(
            classify_media_kind(false, Some("image/gif"), "cat.bin", "/artifacts/1"),
            MediaKind::Gif
        );
        assert_eq!(
            classify_media_kind(false, None, "party.GIF", "/artifacts/2"),
            MediaKind::Gif
        );
        assert_eq!(
            classify_media_kind(false, None, "anim", "/artifacts/3/loop.gif?v=preview"),
            MediaKind::Gif
        );
        assert_eq!(
            classify_media_kind(true, Some("video/mp4"), "clip.mp4", "/artifacts/4"),
            MediaKind::Video
        );
        assert_eq!(
            classify_media_kind(false, Some("image/png"), "shot.png", "/artifacts/5"),
            MediaKind::Image
        );
        assert_eq!(
            refine_kind_from_bytes(MediaKind::Image, b"GIF89a\x01\x00"),
            MediaKind::Gif
        );
    }

    #[test]
    fn original_fetch_url_strips_preview_param() {
        assert_eq!(
            original_fetch_url_for_origin("https://feed.example.test", "/artifacts/a1?v=preview"),
            Some("https://feed.example.test/artifacts/a1".into())
        );
        assert_eq!(
            original_fetch_url_for_origin("", "/artifacts/a1?v=preview&w=100"),
            Some("/artifacts/a1?w=100".into())
        );
        assert_eq!(
            original_fetch_url_for_origin("", "pending:123"),
            None
        );
    }

    #[test]
    fn menu_actions_include_video_frame_only_when_poster_ready() {
        let video = CopyTarget {
            url: "/artifacts/v1".into(),
            name: "clip.mp4".into(),
            mime: Some("video/mp4".into()),
            kind: MediaKind::Video,
            poster_url: Some("/artifacts/v1?poster=1".into()),
        };
        assert_eq!(
            menu_actions_for(&video, true, true, true),
            vec![
                MenuAction::CopyMedia,
                MenuAction::CopyFrame,
                MenuAction::Download,
                MenuAction::Open,
            ]
        );
        assert_eq!(
            menu_actions_for(&video, false, true, false),
            vec![MenuAction::CopyMedia, MenuAction::Download]
        );
    }
}
