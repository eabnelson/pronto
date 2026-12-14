//! Clears any stale iOS Home Screen icon badge on launch and foreground resume.
//!
//! Users upgrading in-place over an earlier Pronto build that received APNs push badges can keep
//! a lingering red badge on the app icon because the Rune iOS client does not manage APNs badges
//! itself yet. Resetting the badge count whenever the app becomes active clears any leftover
//! Home Screen badge and stale delivered notifications.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_badge_clear() {
    use std::ptr::{self, NonNull};

    use block2::RcBlock;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{msg_send, sel};
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSOperationQueue, NSString};

    #[link(name = "UserNotifications", kind = "framework")]
    unsafe extern "C" {}

    fn clear_now() {
        // SAFETY: called on the main thread when the application becomes active.
        unsafe {
            if let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") {
                let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
                if !center.is_null() {
                    let can_set_badge: Bool = msg_send![
                        center,
                        respondsToSelector: sel!(setBadgeCount:withCompletionHandler:)
                    ];
                    if can_set_badge.as_bool() {
                        let _: () = msg_send![
                            center,
                            setBadgeCount: 0isize,
                            withCompletionHandler: ptr::null_mut::<AnyObject>()
                        ];
                    }
                    let _: () = msg_send![center, removeAllDeliveredNotifications];
                }
            }
            if let Some(app_cls) = AnyClass::get(c"UIApplication") {
                let app: *mut AnyObject = msg_send![app_cls, sharedApplication];
                if !app.is_null() {
                    let _: () = msg_send![app, setApplicationIconBadgeNumber: 0isize];
                }
            }
        }
    }

    let center = NSNotificationCenter::defaultCenter();
    let main_queue = NSOperationQueue::mainQueue();
    let name = NSString::from_str("UIApplicationDidBecomeActiveNotification");
    let block = RcBlock::new(|_note: NonNull<NSNotification>| {
        clear_now();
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

#[cfg(not(target_os = "ios"))]
pub fn install_badge_clear() {}
