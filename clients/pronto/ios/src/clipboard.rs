//! Native iOS media clipboard backend (`UIPasteboard`).
//!
//! Atomically writes animated GIFs (`com.compuserve.gif` + `public.png` fallback), videos
//! (`public.mpeg-4` / `com.apple.quicktime-movie` / `public.movie`), and raw images to
//! `UIPasteboard.generalPasteboard` on the main queue.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_ios_clipboard() {
    use std::ffi::c_void;
    use std::sync::{Arc, Mutex, mpsc};

    use block2::RcBlock;
    use feed_ui::media_copy::{MediaKind, NativeMediaClipboard, register_media_clipboard};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{MainThreadMarker, msg_send};
    use objc2_foundation::{NSOperationQueue, NSString};

    #[link(name = "UIKit", kind = "framework")]
    unsafe extern "C" {
        fn UIImagePNGRepresentation(image: *mut AnyObject) -> *mut AnyObject;
    }

    fn uti_for(kind: MediaKind, mime: &str) -> &'static str {
        match (kind, mime) {
            (MediaKind::Gif, _) | (_, "image/gif") => "com.compuserve.gif",
            (MediaKind::Video, "video/quicktime") => "com.apple.quicktime-movie",
            (MediaKind::Video, "video/mp4") | (MediaKind::Video, "video/x-m4v") => "public.mpeg-4",
            (MediaKind::Video, _) => "public.movie",
            (MediaKind::Image, "image/jpeg") => "public.jpeg",
            (MediaKind::Image, "image/webp") => "org.webmproject.webp",
            (MediaKind::Image, _) => "public.png",
        }
    }

    fn write_pasteboard_on_main(kind: MediaKind, mime: &str, bytes: &[u8]) -> Result<(), String> {
        // SAFETY: Invoked only on the UIKit main thread with valid UIKit/Foundation classes.
        unsafe {
            let pb_cls = AnyClass::get(c"UIPasteboard").ok_or("UIPasteboard unavailable")?;
            let data_cls = AnyClass::get(c"NSData").ok_or("NSData unavailable")?;
            let dict_cls =
                AnyClass::get(c"NSMutableDictionary").ok_or("NSMutableDictionary unavailable")?;
            let array_cls = AnyClass::get(c"NSArray").ok_or("NSArray unavailable")?;
            let empty_dict_cls = AnyClass::get(c"NSDictionary").ok_or("NSDictionary unavailable")?;

            let pb: *mut AnyObject = msg_send![pb_cls, generalPasteboard];
            if pb.is_null() {
                return Err("UIPasteboard.generalPasteboard returned nil".into());
            }

            let ns_data: Option<Retained<AnyObject>> = msg_send![
                data_cls,
                dataWithBytes: bytes.as_ptr() as *const c_void,
                length: bytes.len()
            ];
            let ns_data = ns_data.ok_or("NSData allocation failed")?;

            let item_dict: Option<Retained<AnyObject>> = msg_send![dict_cls, dictionary];
            let item_dict = item_dict.ok_or("NSMutableDictionary creation failed")?;

            let primary_uti = uti_for(kind, mime);
            let primary_key = NSString::from_str(primary_uti);
            let _: () = msg_send![&*item_dict, setObject: &*ns_data, forKey: &*primary_key];

            // For GIFs and non-PNG images, attach a first-frame `public.png` fallback so apps that
            // don't handle `com.compuserve.gif` or WebP still paste cleanly.
            if matches!(kind, MediaKind::Gif | MediaKind::Image)
                && primary_uti != "public.png"
                && let Some(ui_image_cls) = AnyClass::get(c"UIImage")
            {
                let img: Option<Retained<AnyObject>> =
                    msg_send![ui_image_cls, imageWithData: &*ns_data];
                if let Some(img) = img {
                    let png_ptr = UIImagePNGRepresentation(Retained::as_ptr(&img) as *mut AnyObject);
                    if !png_ptr.is_null() {
                        let png_key = NSString::from_str("public.png");
                        let _: () = msg_send![&*item_dict, setObject: png_ptr, forKey: &*png_key];
                    }
                }
            }

            let items: Option<Retained<AnyObject>> =
                msg_send![array_cls, arrayWithObject: &*item_dict];
            let items = items.ok_or("NSArray creation failed")?;
            let options: *mut AnyObject = msg_send![empty_dict_cls, dictionary];
            let _: () = msg_send![pb, setItems: &*items, options: options];
            Ok(())
        }
    }

    struct IosMediaClipboard;

    impl NativeMediaClipboard for IosMediaClipboard {
        fn copy_media(
            &self,
            kind: MediaKind,
            _name: &str,
            mime: &str,
            bytes: &[u8],
        ) -> Result<(), String> {
            if MainThreadMarker::new().is_some() {
                return write_pasteboard_on_main(kind, mime, bytes);
            }
            let mime = mime.to_owned();
            let owned_bytes = bytes.to_vec();
            let (tx, rx) = mpsc::sync_channel(1);
            let slot = Mutex::new(Some((tx, mime, owned_bytes)));
            let block = RcBlock::new(move || {
                if let Ok(mut guard) = slot.lock()
                    && let Some((tx, mime, owned_bytes)) = guard.take()
                {
                    let res = write_pasteboard_on_main(kind, &mime, &owned_bytes);
                    let _ = tx.send(res);
                }
            });
            // SAFETY: Dispatches pasteboard update onto UIKit's main thread.
            unsafe {
                let main_queue = NSOperationQueue::mainQueue();
                main_queue.addOperationWithBlock(&block);
            }
            rx.recv()
                .unwrap_or_else(|_| Err("Clipboard update cancelled".into()))
        }
    }

    register_media_clipboard(Arc::new(IosMediaClipboard));
}

#[cfg(not(target_os = "ios"))]
pub fn install_ios_clipboard() {}
