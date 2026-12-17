//! Native macOS desktop notifications (`UNUserNotificationCenter`) and Dock badge sync.
//!
//! Only activates when running inside a signed `.app` bundle, since Apple's
//! `UNUserNotificationCenter.currentNotificationCenter` requires a bundle identifier.

#![allow(unsafe_code)]

#[cfg(target_os = "macos")]
pub fn install_mac_notifications() {
    use std::ptr::{self, NonNull};
    use std::sync::{Arc, Mutex, OnceLock};

    use block2::{DynBlock, RcBlock};
    use feed_ui::desktop_notify::{
        ClickHandler, DesktopNotification, DesktopNotifier, Destination, register_notifier,
    };
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject, Bool, NSObject};
    use objc2::{AnyThread, define_class, msg_send};
    use objc2_foundation::{NSOperationQueue, NSString};

    #[link(name = "UserNotifications", kind = "framework")]
    unsafe extern "C" {}

    #[link(name = "AppKit", kind = "framework")]
    unsafe extern "C" {}

    // `UNAuthorizationOptionBadge | UNAuthorizationOptionSound | UNAuthorizationOptionAlert`
    const AUTH_OPTIONS: usize = (1 << 0) | (1 << 1) | (1 << 2);
    // `UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound`
    const PRESENT_OPTIONS: usize = (1 << 4) | (1 << 3) | (1 << 1);

    #[derive(Default)]
    struct Clicks {
        handler: Option<ClickHandler>,
        pending: Option<Destination>,
    }
    static CLICK_HANDLER: OnceLock<Mutex<Clicks>> = OnceLock::new();
    static DELEGATE: OnceLock<usize> = OnceLock::new();

    fn click_slot() -> &'static Mutex<Clicks> {
        CLICK_HANDLER.get_or_init(Default::default)
    }

    fn in_app_bundle() -> bool {
        std::env::current_exe().ok().is_some_and(|p| {
            p.components()
                .any(|c| c.as_os_str().to_string_lossy().ends_with(".app"))
        })
    }

    fn run_on_main(f: impl FnOnce() + Send + 'static) {
        let slot = Mutex::new(Some(f));
        let block = RcBlock::new(move || {
            if let Ok(mut guard) = slot.lock()
                && let Some(cb) = guard.take()
            {
                cb();
            }
        });
        // SAFETY: `NSOperationQueue::mainQueue` runs blocks on AppKit's main thread.
        unsafe {
            let main_queue = NSOperationQueue::mainQueue();
            main_queue.addOperationWithBlock(&block);
        }
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = AnyThread]
        #[name = "ProntoNotificationDelegate"]
        struct ProntoNotificationDelegate;

        impl ProntoNotificationDelegate {
            #[unsafe(method_id(init))]
            fn init(this: Allocated<Self>) -> Option<Retained<Self>> {
                let this = this.set_ivars(());
                // SAFETY: `NSObject`'s `init` initializes a freshly allocated delegate.
                unsafe { msg_send![super(this), init] }
            }

            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: *mut AnyObject,
                _notification: *mut AnyObject,
                completion_handler: NonNull<DynBlock<dyn Fn(usize)>>,
            ) {
                // SAFETY: UserNotifications passes a valid completion block expecting `UNNotificationPresentationOptions`.
                unsafe {
                    completion_handler.as_ref().call((PRESENT_OPTIONS,));
                }
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive_response(
                &self,
                _center: *mut AnyObject,
                response: *mut AnyObject,
                completion_handler: NonNull<DynBlock<dyn Fn()>>,
            ) {
                // SAFETY: read the string stored in the notification's userInfo.
                let target = unsafe {
                    (|| {
                        if response.is_null() {
                            return None;
                        }
                        let note: *mut AnyObject = msg_send![response, notification];
                        if note.is_null() {
                            return None;
                        }
                        let req: *mut AnyObject = msg_send![note, request];
                        if req.is_null() {
                            return None;
                        }
                        let content: *mut AnyObject = msg_send![req, content];
                        if content.is_null() {
                            return None;
                        }
                        let info: *mut AnyObject = msg_send![content, userInfo];
                        if info.is_null() {
                            return None;
                        }
                        let key = NSString::from_str("destination");
                        let val: *const NSString = msg_send![info, objectForKey: &*key];
                        if val.is_null() {
                            return None;
                        }
                        Destination::decode(&(*val).to_string())
                    })()
                };

                if let Some(target) = target && let Ok(mut slot) = click_slot().lock() {
                    if let Some(cb) = slot.handler.clone() {
                        drop(slot);
                        cb(target);
                    } else {
                        slot.pending = Some(target);
                    }
                }

                // SAFETY: UserNotifications requires calling the completion handler once handled.
                unsafe {
                    completion_handler.as_ref().call(());
                }
            }
        }
    );

    struct MacNotifier;

    impl MacNotifier {
        fn ensure_setup() {
            if DELEGATE.get().is_some() {
                return;
            }
            run_on_main(|| {
                if DELEGATE.get().is_some() {
                    return;
                }
                // SAFETY: called on the main queue inside a bundled macOS app with `UserNotifications` linked.
                unsafe {
                    let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") else {
                        return;
                    };
                    let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
                    if center.is_null() {
                        return;
                    }
                    let delegate: Option<Retained<ProntoNotificationDelegate>> =
                        msg_send![ProntoNotificationDelegate::alloc(), init];
                    let Some(delegate) = delegate else {
                        return;
                    };
                    let delegate_ptr: *mut ProntoNotificationDelegate =
                        Retained::into_raw(delegate);
                    let _ = DELEGATE.set(delegate_ptr as usize);
                    let _: () = msg_send![center, setDelegate: delegate_ptr as *mut AnyObject];

                    let auth_cb = RcBlock::new(|_granted: Bool, _err: *mut AnyObject| {});
                    let _: () = msg_send![
                        center,
                        requestAuthorizationWithOptions: AUTH_OPTIONS,
                        completionHandler: &*auth_cb
                    ];
                }
            });
        }
    }

    impl DesktopNotifier for MacNotifier {
        fn is_active(&self) -> Option<bool> {
            // A background launch need not generate a focus transition.
            let _main = objc2::MainThreadMarker::new()?;
            // SAFETY: query NSApplication on the AppKit main thread.
            unsafe {
                let cls = AnyClass::get(c"NSApplication")?;
                let app: *mut AnyObject = msg_send![cls, sharedApplication];
                let active: Bool = msg_send![app, isActive];
                Some(active.as_bool())
            }
        }

        fn deliver(&self, note: DesktopNotification) {
            Self::ensure_setup();
            run_on_main(move || {
                // SAFETY: constructs `UNMutableNotificationContent` and submits a `UNNotificationRequest`.
                unsafe {
                    let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") else {
                        return;
                    };
                    let Some(content_cls) = AnyClass::get(c"UNMutableNotificationContent") else {
                        return;
                    };
                    let Some(req_cls) = AnyClass::get(c"UNNotificationRequest") else {
                        return;
                    };
                    let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
                    if center.is_null() {
                        return;
                    }
                    let alloc: *mut AnyObject = msg_send![content_cls, alloc];
                    let content_raw: *mut AnyObject = msg_send![alloc, init];
                    let Some(content) = Retained::from_raw(content_raw) else {
                        return;
                    };

                    let title = NSString::from_str(&note.title);
                    let _: () = msg_send![&*content, setTitle: &*title];

                    if let Some(sub) = &note.subtitle {
                        let ns_sub = NSString::from_str(sub);
                        let _: () = msg_send![&*content, setSubtitle: &*ns_sub];
                    }

                    let body = NSString::from_str(&note.body);
                    let _: () = msg_send![&*content, setBody: &*body];

                    if let Some(sound_cls) = AnyClass::get(c"UNNotificationSound") {
                        let sound: *mut AnyObject = msg_send![sound_cls, defaultSound];
                        if !sound.is_null() {
                            let _: () = msg_send![&*content, setSound: sound];
                        }
                    }

                    if let Some(dict_cls) = AnyClass::get(c"NSDictionary") {
                        let val = NSString::from_str(&note.destination.encode());
                        let key = NSString::from_str("destination");
                        let info: *mut AnyObject = msg_send![
                            dict_cls,
                            dictionaryWithObject: &*val,
                            forKey: &*key
                        ];
                        if !info.is_null() {
                            let _: () = msg_send![&*content, setUserInfo: info];
                        }
                    }

                    let ident = NSString::from_str(&format!("pronto.{}", note.id));
                    let req: *mut AnyObject = msg_send![
                        req_cls,
                        requestWithIdentifier: &*ident,
                        content: &*content,
                        trigger: ptr::null_mut::<AnyObject>()
                    ];
                    if req.is_null() {
                        return;
                    }
                    let done_cb = RcBlock::new(|_err: *mut AnyObject| {});
                    let _: () = msg_send![
                        center,
                        addNotificationRequest: req,
                        withCompletionHandler: &*done_cb
                    ];
                }
            });
        }

        fn set_badge_count(&self, count: usize) {
            run_on_main(move || {
                // SAFETY: updates `NSApplication.sharedApplication.dockTile.badgeLabel` on main thread.
                unsafe {
                    let Some(app_cls) = AnyClass::get(c"NSApplication") else {
                        return;
                    };
                    let app: *mut AnyObject = msg_send![app_cls, sharedApplication];
                    if app.is_null() {
                        return;
                    }
                    let tile: *mut AnyObject = msg_send![app, dockTile];
                    if tile.is_null() {
                        return;
                    }
                    let label = if count == 0 {
                        NSString::from_str("")
                    } else {
                        NSString::from_str(&count.to_string())
                    };
                    let _: () = msg_send![tile, setBadgeLabel: &*label];
                }
            });
        }

        fn set_click_handler(&self, handler: ClickHandler) {
            if let Ok(mut slot) = click_slot().lock() {
                slot.handler = Some(handler.clone());
                let pending = slot.pending.take();
                drop(slot);
                if let Some(target) = pending {
                    handler(target);
                }
            }
        }
    }

    if !in_app_bundle() {
        return;
    }

    MacNotifier::ensure_setup();
    register_notifier(Arc::new(MacNotifier));
}

#[cfg(not(target_os = "macos"))]
pub fn install_mac_notifications() {}
