//! Native macOS media clipboard backend (`NSPasteboard`).
//!
//! Copies animated GIFs (`com.compuserve.gif` + `public.file-url` + PNG fallback), videos
//! (`public.file-url` + UTI data when ≤32 MB), and raw image bytes cleanly onto `generalPasteboard`
//! so pasting into Messages, Slack, Finder, Discord, Notes, and Pronto preserves animation and files.

#![allow(unsafe_code)]

#[cfg(target_os = "macos")]
pub fn install_mac_clipboard() {
    use std::ffi::c_void;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex, mpsc};
    use std::time::{SystemTime, UNIX_EPOCH};

    use block2::RcBlock;
    use feed_ui::media_copy::{MediaKind, NativeMediaClipboard, register_media_clipboard};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{MainThreadMarker, msg_send};
    use objc2_foundation::{NSOperationQueue, NSString, NSURL};

    #[link(name = "AppKit", kind = "framework")]
    unsafe extern "C" {}

    const MAX_INLINE_VIDEO_BYTES: usize = 32 * 1024 * 1024;
    const MAX_TEMP_FILES: usize = 12;

    fn temp_clipboard_dir() -> Result<PathBuf, String> {
        let dir = std::env::temp_dir().join("pronto-clipboard");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // Prune oldest temp files beyond `MAX_TEMP_FILES` so repeated copies stay bounded.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            let mut files: Vec<(SystemTime, PathBuf)> = entries
                .filter_map(|e| e.ok())
                .filter_map(|e| {
                    let meta = e.metadata().ok()?;
                    if meta.is_file() {
                        Some((meta.modified().unwrap_or(UNIX_EPOCH), e.path()))
                    } else {
                        None
                    }
                })
                .collect();
            if files.len() >= MAX_TEMP_FILES {
                files.sort_by_key(|(t, _)| *t);
                let drop_count = files.len().saturating_sub(MAX_TEMP_FILES - 1);
                for (_, path) in files.into_iter().take(drop_count) {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
        Ok(dir)
    }

    fn extension_for(kind: MediaKind, mime: &str, name: &str) -> &'static str {
        let lower = name.to_ascii_lowercase();
        for (ext, clean) in [
            (".gif", "gif"),
            (".mp4", "mp4"),
            (".mov", "mov"),
            (".webm", "webm"),
            (".m4v", "m4v"),
            (".png", "png"),
            (".jpg", "jpg"),
            (".jpeg", "jpg"),
            (".webp", "webp"),
        ] {
            if lower.ends_with(ext) {
                return clean;
            }
        }
        match (kind, mime) {
            (MediaKind::Gif, _) | (_, "image/gif") => "gif",
            (MediaKind::Video, "video/quicktime") => "mov",
            (MediaKind::Video, "video/webm") => "webm",
            (MediaKind::Video, _) => "mp4",
            (MediaKind::Image, "image/jpeg") => "jpg",
            (MediaKind::Image, "image/webp") => "webp",
            (MediaKind::Image, _) => "png",
        }
    }

    fn write_clipboard_file(
        kind: MediaKind,
        name: &str,
        mime: &str,
        bytes: &[u8],
    ) -> Result<PathBuf, String> {
        let dir = temp_clipboard_dir()?;
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let base_stem = name
            .rsplit_once('.')
            .map(|(s, _)| s)
            .unwrap_or(name)
            .trim();
        let stem = if base_stem.is_empty() {
            match kind {
                MediaKind::Gif => "image",
                MediaKind::Video => "video",
                MediaKind::Image => "image",
            }
        } else {
            base_stem
        };
        let ext = extension_for(kind, mime, name);
        let path = dir.join(format!("{stem}-{stamp}.{ext}"));
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(path)
    }

    fn uti_for(kind: MediaKind, mime: &str) -> &'static str {
        match (kind, mime) {
            (MediaKind::Gif, _) | (_, "image/gif") => "com.compuserve.gif",
            (MediaKind::Video, "video/quicktime") => "com.apple.quicktime-movie",
            (MediaKind::Video, "video/webm") => "org.webmproject.webm",
            (MediaKind::Video, _) => "public.mpeg-4",
            (MediaKind::Image, "image/jpeg") => "public.jpeg",
            (MediaKind::Image, "image/webp") => "org.webmproject.webp",
            (MediaKind::Image, _) => "public.png",
        }
    }

    /// Runs on the AppKit main thread and atomically writes `NSPasteboardItem` onto `generalPasteboard`.
    fn write_pasteboard_on_main(
        kind: MediaKind,
        mime: &str,
        bytes: &[u8],
        file_path: &PathBuf,
    ) -> Result<(), String> {
        // SAFETY: Invoked only on the AppKit main thread with valid Foundation/AppKit classes.
        unsafe {
            let pb_cls = AnyClass::get(c"NSPasteboard").ok_or("NSPasteboard unavailable")?;
            let item_cls =
                AnyClass::get(c"NSPasteboardItem").ok_or("NSPasteboardItem unavailable")?;
            let data_cls = AnyClass::get(c"NSData").ok_or("NSData unavailable")?;
            let array_cls = AnyClass::get(c"NSArray").ok_or("NSArray unavailable")?;

            let pb: *mut AnyObject = msg_send![pb_cls, generalPasteboard];
            if pb.is_null() {
                return Err("NSPasteboard.generalPasteboard returned nil".into());
            }

            let alloc_item: *mut AnyObject = msg_send![item_cls, alloc];
            let raw_item: *mut AnyObject = msg_send![alloc_item, init];
            let item = Retained::from_raw(raw_item).ok_or("NSPasteboardItem init failed")?;

            let path_str = NSString::from_str(&file_path.to_string_lossy());
            let file_url = NSURL::fileURLWithPath(&path_str);
            let url_string = file_url.absoluteString();
            if let Some(url_str) = url_string {
                let file_uti = NSString::from_str("public.file-url");
                let _: Bool = msg_send![&*item, setString: &*url_str, forType: &*file_uti];
            }

            let include_inline_data =
                kind != MediaKind::Video || bytes.len() <= MAX_INLINE_VIDEO_BYTES;
            if include_inline_data {
                let ns_data: Option<Retained<AnyObject>> = msg_send![
                    data_cls,
                    dataWithBytes: bytes.as_ptr() as *const c_void,
                    length: bytes.len()
                ];
                if let Some(ns_data) = ns_data {
                    let primary_uti = NSString::from_str(uti_for(kind, mime));
                    let _: Bool = msg_send![&*item, setData: &*ns_data, forType: &*primary_uti];

                    // For GIFs and non-PNG images, also attach a first-frame `public.png` fallback
                    // via `NSBitmapImageRep` so apps without GIF/WebP paste support still accept it.
                    if matches!(kind, MediaKind::Gif | MediaKind::Image)
                        && uti_for(kind, mime) != "public.png"
                        && let Some(rep_cls) = AnyClass::get(c"NSBitmapImageRep")
                        && let Some(dict_cls) = AnyClass::get(c"NSDictionary")
                    {
                        let rep: Option<Retained<AnyObject>> =
                            msg_send![rep_cls, imageRepWithData: &*ns_data];
                        if let Some(rep) = rep {
                            let empty_props: *mut AnyObject = msg_send![dict_cls, dictionary];
                            // `NSBitmapImageFileTypePNG` == 4.
                            let png_data: Option<Retained<AnyObject>> = msg_send![
                                &*rep,
                                representationUsingType: 4usize,
                                properties: empty_props
                            ];
                            if let Some(png_data) = png_data {
                                let png_uti = NSString::from_str("public.png");
                                let _: Bool =
                                    msg_send![&*item, setData: &*png_data, forType: &*png_uti];
                            }
                        }
                    }
                }
            }

            let _: isize = msg_send![pb, clearContents];
            let objects: Option<Retained<AnyObject>> =
                msg_send![array_cls, arrayWithObject: &*item];
            let objects = objects.ok_or("NSArray creation failed")?;
            let ok: Bool = msg_send![pb, writeObjects: &*objects];
            if ok.as_bool() {
                Ok(())
            } else {
                Err("NSPasteboard writeObjects failed".into())
            }
        }
    }

    struct MacMediaClipboard;

    impl NativeMediaClipboard for MacMediaClipboard {
        fn copy_media(
            &self,
            kind: MediaKind,
            name: &str,
            mime: &str,
            bytes: &[u8],
        ) -> Result<(), String> {
            let file_path = write_clipboard_file(kind, name, mime, bytes)?;
            if MainThreadMarker::new().is_some() {
                return write_pasteboard_on_main(kind, mime, bytes, &file_path);
            }
            let mime = mime.to_owned();
            let owned_bytes = bytes.to_vec();
            let (tx, rx) = mpsc::sync_channel(1);
            let slot = Mutex::new(Some((tx, mime, owned_bytes, file_path)));
            let block = RcBlock::new(move || {
                if let Ok(mut guard) = slot.lock()
                    && let Some((tx, mime, owned_bytes, file_path)) = guard.take()
                {
                    let res = write_pasteboard_on_main(kind, &mime, &owned_bytes, &file_path);
                    let _ = tx.send(res);
                }
            });
            // SAFETY: Dispatches pasteboard update onto AppKit's main thread.
            unsafe {
                let main_queue = NSOperationQueue::mainQueue();
                main_queue.addOperationWithBlock(&block);
            }
            rx.recv()
                .unwrap_or_else(|_| Err("Clipboard update cancelled".into()))
        }
    }

    register_media_clipboard(Arc::new(MacMediaClipboard));
}

#[cfg(not(target_os = "macos"))]
pub fn install_mac_clipboard() {}
