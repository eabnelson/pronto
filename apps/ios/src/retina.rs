//! Native Retina scale-factor sync for Rune's `RuneView` on iOS.
//!
//! Rune's `RuneView` overrides `+layerClass` to return `CAMetalLayer` without implementing
//! `drawRect:` or setting `contentScaleFactor`, so UIKit leaves `contentScaleFactor` at `1.0`
//! and the GPU draws at 1x instead of the device's native 2x/3x Retina scale.
//!
//! Observing `UIWindowDidBecomeVisibleNotification` / `UIWindowDidBecomeKeyNotification` and
//! syncing `rootViewController.view.contentScaleFactor = window.screen.scale` triggers
//! `layoutSubviews`, which feeds the true native Retina scale into Rune's Metal layer and
//! renderer without modifying the pinned Rune revision.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_scale_sync() {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSOperationQueue, NSString};

    let center = NSNotificationCenter::defaultCenter();
    let main_queue = NSOperationQueue::mainQueue();

    for name_str in [
        "UIWindowDidBecomeVisibleNotification",
        "UIWindowDidBecomeKeyNotification",
    ] {
        let name = NSString::from_str(name_str);
        let block = RcBlock::new(|note: NonNull<NSNotification>| {
            // SAFETY: UIKit delivers window notifications on the main queue with a valid
            // `NSNotification` whose `object` is a `UIWindow`.
            unsafe {
                let note_ref = note.as_ref();
                let Some(window_obj) = note_ref.object() else {
                    return;
                };
                let window: *const AnyObject = &*window_obj;
                let screen: *mut AnyObject = msg_send![window, screen];
                let mut scale: f64 = if !screen.is_null() {
                    msg_send![screen, scale]
                } else {
                    0.0
                };
                if (!scale.is_finite() || scale <= 1.0)
                    && let Some(screen_cls) = AnyClass::get(c"UIScreen")
                {
                    let main_screen: *mut AnyObject = msg_send![screen_cls, mainScreen];
                    if !main_screen.is_null() {
                        scale = msg_send![main_screen, scale];
                    }
                }
                if !scale.is_finite() || scale <= 1.0 {
                    return;
                }
                let vc: *mut AnyObject = msg_send![window, rootViewController];
                if vc.is_null() {
                    return;
                }
                let view: *mut AnyObject = msg_send![vc, view];
                if view.is_null() {
                    return;
                }
                let current: f64 = msg_send![view, contentScaleFactor];
                if (current - scale).abs() > 0.01 {
                    let _: () = msg_send![view, setContentScaleFactor: scale];
                    let _: () = msg_send![view, setNeedsLayout];
                    let _: () = msg_send![view, layoutIfNeeded];
                }
            }
        });
        // SAFETY: Main-queue notification observer retained for the lifetime of the app process.
        let token = unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(&name),
                None,
                Some(&main_queue),
                &block,
            )
        };
        std::mem::forget(token);
    }
}

#[cfg(not(target_os = "ios"))]
pub fn install_scale_sync() {}
