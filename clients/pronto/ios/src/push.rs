//! Native iOS APNs registration, shared Keychain storage (`AfterFirstUnlockThisDeviceOnly`)
//! for `NotifyExtension/NotificationService.swift`, and background quiet-push clearing.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_ios_push() {
    use std::ffi::c_void;
    use std::ptr::{self, NonNull};
    use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};
    use std::sync::{Arc, Mutex, Once, OnceLock};

    use block2::{DynBlock, RcBlock};
    use feed_ui::push::{ApnsDeviceToken, NativePush, register_app_build_number, register_native_push};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{ffi, msg_send, sel};
    use objc2_foundation::{NSBundle, NSNotification, NSNotificationCenter, NSOperationQueue, NSString};

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecClass: *const AnyObject;
        static kSecClassGenericPassword: *const AnyObject;
        static kSecAttrService: *const AnyObject;
        static kSecAttrAccount: *const AnyObject;
        static kSecAttrAccessible: *const AnyObject;
        static kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly: *const AnyObject;
        static kSecValueData: *const AnyObject;
        static kSecReturnData: *const AnyObject;
        static kSecRandomDefault: *const c_void;

        fn SecItemCopyMatching(query: *const AnyObject, result: *mut *const AnyObject) -> i32;
        fn SecItemAdd(attributes: *const AnyObject, result: *mut *const AnyObject) -> i32;
        fn SecItemUpdate(query: *const AnyObject, attributes: *const AnyObject) -> i32;
        fn SecItemDelete(query: *const AnyObject) -> i32;
        fn SecRandomCopyBytes(rnd: *const c_void, count: usize, bytes: *mut u8) -> i32;
    }

    #[link(name = "UIKit", kind = "framework")]
    unsafe extern "C" {}

    #[link(name = "UserNotifications", kind = "framework")]
    unsafe extern "C" {}

    const ERR_SEC_SUCCESS: i32 = 0;
    const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
    // `UNAuthorizationOptionBadge | UNAuthorizationOptionSound | UNAuthorizationOptionAlert`
    const AUTH_OPTIONS: usize = (1 << 0) | (1 << 1) | (1 << 2);
    // `UIBackgroundFetchResultNoData`
    const BG_FETCH_NO_DATA: usize = 1;

    type TokenCallback = Arc<dyn Fn(ApnsDeviceToken) + Send + Sync>;
    type SetDelegateFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject);

    #[derive(Default)]
    struct TokenState {
        callback: Option<TokenCallback>,
        pending: Option<ApnsDeviceToken>,
    }

    static TOKEN_STATE: OnceLock<Mutex<TokenState>> = OnceLock::new();
    static SWIZZLE_ONCE: Once = Once::new();
    static ORIG_SET_DELEGATE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static DELEGATE_HOOKED: AtomicBool = AtomicBool::new(false);

    fn token_slot() -> &'static Mutex<TokenState> {
        TOKEN_STATE.get_or_init(Default::default)
    }

    fn bundle_identifier() -> String {
        NSBundle::mainBundle()
            .bundleIdentifier()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "ooo.pronto.app".into())
    }

    fn register_bundle_build() {
        let bundle = NSBundle::mainBundle();
        let key = NSString::from_str("CFBundleVersion");
        // SAFETY: `objectForInfoDictionaryKey:` handles both XML and binary `Info.plist` files
        // and returns an ObjC `NSString` or `NSNumber` (or null).
        let raw: *mut AnyObject = unsafe { msg_send![&bundle, objectForInfoDictionaryKey: &*key] };
        if !raw.is_null() {
            let desc: Option<Retained<NSString>> = unsafe { msg_send![raw, description] };
            if let Some(build) = desc.and_then(|s| s.to_string().trim().parse::<u64>().ok()) {
                register_app_build_number(build);
            }
        }
    }

    fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
        if needle.is_empty() || needle.len() > haystack.len() {
            return None;
        }
        haystack.windows(needle.len()).position(|w| w == needle)
    }

    fn apns_environment() -> &'static str {
        // Search raw bytes of `embedded.mobileprovision` (CMS/DER wrapper around XML plist)
        // directly so multi-byte sequences can never cause a UTF-8 char-boundary slice panic.
        if let Ok(exe) = std::env::current_exe()
            && let Some(dir) = exe.parent()
            && let Ok(bytes) = std::fs::read(dir.join("embedded.mobileprovision"))
            && let Some(pos) = find_subslice(&bytes, b"<key>aps-environment</key>")
        {
            let tail = &bytes[pos..bytes.len().min(pos + 256)];
            if find_subslice(tail, b"<string>development</string>").is_some() {
                return "sandbox";
            }
            if find_subslice(tail, b"<string>production</string>").is_some() {
                return "production";
            }
        }
        if cfg!(debug_assertions) {
            "sandbox"
        } else {
            "production"
        }
    }

    fn hex_encode(bytes: &[u8]) -> String {
        const HEX: &[u8; 16] = b"0123456789abcdef";
        let mut out = String::with_capacity(bytes.len() * 2);
        for &b in bytes {
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0f) as usize] as char);
        }
        out
    }

    unsafe fn clear_delivered_and_badge() {
        // SAFETY: Called on the main thread from UIKit notification/push callbacks.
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

    unsafe extern "C" fn did_register_token(
        _this: *mut AnyObject,
        _cmd: Sel,
        _app: *mut AnyObject,
        device_token: *mut AnyObject,
    ) {
        if device_token.is_null() {
            return;
        }
        // SAFETY: UIKit passes a live `NSData *` device token on the main thread.
        let bytes: Vec<u8> = unsafe {
            let len: usize = msg_send![device_token, length];
            let ptr: *const u8 = msg_send![device_token, bytes];
            if ptr.is_null() || len == 0 || len > 128 {
                return;
            }
            std::slice::from_raw_parts(ptr, len).to_vec()
        };
        let tok = ApnsDeviceToken {
            token_hex: hex_encode(&bytes),
            env: apns_environment().to_owned(),
            app: bundle_identifier(),
        };
        if let Ok(mut guard) = token_slot().lock() {
            if let Some(cb) = guard.callback.clone() {
                drop(guard);
                cb(tok);
            } else {
                guard.pending = Some(tok);
            }
        }
    }

    unsafe extern "C" fn did_receive_remote_notification(
        _this: *mut AnyObject,
        _cmd: Sel,
        _app: *mut AnyObject,
        user_info: *mut AnyObject,
        completion_handler: *mut DynBlock<dyn Fn(usize)>,
    ) {
        // Quiet push (`aps.content-available != 0`): clear delivered notifications and app badge
        // so read activity on another device removes stale lock-screen alerts here too.
        // SAFETY: UIKit delivers `userInfo` NSDictionary and completion block on the main thread.
        unsafe {
            let is_quiet = !user_info.is_null() && {
                let aps_key = NSString::from_str("aps");
                let aps: *mut AnyObject = msg_send![user_info, objectForKey: &*aps_key];
                let is_dict = !aps.is_null()
                    && AnyClass::get(c"NSDictionary").is_some_and(|dict_cls| {
                        let ok: Bool = msg_send![aps, isKindOfClass: dict_cls];
                        ok.as_bool()
                    });
                if is_dict {
                    let ca_key = NSString::from_str("content-available");
                    let ca: *mut AnyObject = msg_send![aps, objectForKey: &*ca_key];
                    if !ca.is_null() {
                        let responds: Bool = msg_send![ca, respondsToSelector: sel!(intValue)];
                        if responds.as_bool() {
                            let val: i32 = msg_send![ca, intValue];
                            val != 0
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                }
            };
            if is_quiet {
                clear_delivered_and_badge();
            }
            if !completion_handler.is_null() {
                (*completion_handler).call((BG_FETCH_NO_DATA,));
            }
        }
    }

    /// Attaches APNs delegate methods to `delegate`'s class. Returns `true` if either method was
    /// newly added (indicating UIKit's cached `_delegateFlags` would need a refresh if the
    /// delegate was already attached).
    unsafe fn attach_delegate_methods(delegate: *mut AnyObject) -> bool {
        if delegate.is_null() {
            return false;
        }
        type RegFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject);
        type RecvFn = unsafe extern "C" fn(
            *mut AnyObject,
            Sel,
            *mut AnyObject,
            *mut AnyObject,
            *mut DynBlock<dyn Fn(usize)>,
        );
        // SAFETY: `delegate` is a live `UIApplicationDelegate` object on the main thread; the
        // ObjC type encodings match `RegFn` (`v@:@@`) and `RecvFn` (`v@:@@@?`).
        unsafe {
            let cls = (*delegate).class() as *const AnyClass as *mut AnyClass;
            let added_reg = ffi::class_addMethod(
                cls,
                sel!(application:didRegisterForRemoteNotificationsWithDeviceToken:),
                std::mem::transmute::<RegFn, Imp>(did_register_token),
                c"v@:@@".as_ptr(),
            );
            let added_recv = ffi::class_addMethod(
                cls,
                sel!(application:didReceiveRemoteNotification:fetchCompletionHandler:),
                std::mem::transmute::<RecvFn, Imp>(did_receive_remote_notification),
                c"v@:@@@?".as_ptr(),
            );
            DELEGATE_HOOKED.store(true, Ordering::Release);
            added_reg.as_bool() || added_recv.as_bool()
        }
    }

    unsafe extern "C" fn swizzled_set_delegate(
        this: *mut AnyObject,
        cmd: Sel,
        delegate: *mut AnyObject,
    ) {
        if !delegate.is_null() {
            // Attach APNs methods BEFORE UIKit's `setDelegate:` caches `_delegateFlags`.
            unsafe {
                let _ = attach_delegate_methods(delegate);
            }
        }
        let orig_ptr = ORIG_SET_DELEGATE.load(Ordering::Acquire);
        if !orig_ptr.is_null() {
            // SAFETY: `orig_ptr` was saved from `-[UIApplication setDelegate:]`.
            let orig: SetDelegateFn = unsafe { std::mem::transmute(orig_ptr) };
            unsafe { orig(this, cmd, delegate) };
        }
    }

    fn install_set_delegate_swizzle() {
        SWIZZLE_ONCE.call_once(|| {
            let Some(app_cls) = AnyClass::get(c"UIApplication") else {
                return;
            };
            // SAFETY: Swizzling `-[UIApplication setDelegate:]` once before `UIApplicationMain`.
            unsafe {
                let method =
                    ffi::class_getInstanceMethod(app_cls as *const AnyClass, sel!(setDelegate:));
                if method.is_null() {
                    return;
                }
                let prev = ffi::method_getImplementation(method);
                ORIG_SET_DELEGATE.store(
                    std::mem::transmute::<Option<Imp>, *mut c_void>(prev),
                    Ordering::Release,
                );
                let replacement = std::mem::transmute::<SetDelegateFn, Imp>(swizzled_set_delegate);
                ffi::method_setImplementation(method.cast_mut(), replacement);
            }
        });
    }

    fn ensure_delegate_hooked() {
        if DELEGATE_HOOKED.load(Ordering::Acquire) {
            return;
        }
        // SAFETY: Fallback when a delegate was already installed before swizzling.
        unsafe {
            let Some(app_cls) = AnyClass::get(c"UIApplication") else {
                return;
            };
            let app: *mut AnyObject = msg_send![app_cls, sharedApplication];
            if app.is_null() {
                return;
            }
            let delegate: *mut AnyObject = msg_send![app, delegate];
            if delegate.is_null() {
                return;
            }
            if attach_delegate_methods(delegate)
                && let Some(retained) = Retained::retain(delegate)
            {
                // Re-setting forces UIKit to rebuild its cached `_delegateFlags` bitmask.
                let _: () = msg_send![app, setDelegate: ptr::null_mut::<AnyObject>()];
                let _: () = msg_send![app, setDelegate: &*retained];
            }
        }
    }

    fn keychain_query(service: &str, account: &str) -> Option<Retained<AnyObject>> {
        // SAFETY: Builds an `NSMutableDictionary` query for `SecItem*` APIs.
        unsafe {
            let dict_cls = AnyClass::get(c"NSMutableDictionary")?;
            let query: Option<Retained<AnyObject>> = msg_send![dict_cls, dictionary];
            let query = query?;
            let svc = NSString::from_str(service);
            let acct = NSString::from_str(account);
            let _: () = msg_send![&*query, setObject: kSecClassGenericPassword, forKey: kSecClass];
            let _: () = msg_send![&*query, setObject: &*svc, forKey: kSecAttrService];
            let _: () = msg_send![&*query, setObject: &*acct, forKey: kSecAttrAccount];
            Some(query)
        }
    }

    struct IosPushDriver;

    impl NativePush for IosPushDriver {
        fn request_token(&self, on_token: Arc<dyn Fn(ApnsDeviceToken) + Send + Sync>) {
            if let Ok(mut guard) = token_slot().lock() {
                if let Some(pending) = guard.pending.take() {
                    guard.callback = Some(on_token.clone());
                    drop(guard);
                    on_token(pending);
                    return;
                }
                guard.callback = Some(on_token);
            }
            let block = RcBlock::new(|| {
                ensure_delegate_hooked();
                // SAFETY: Requests notification authorization and registers with APNs on main thread.
                unsafe {
                    if let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") {
                        let center: *mut AnyObject =
                            msg_send![center_cls, currentNotificationCenter];
                        if !center.is_null() {
                            let auth_cb = RcBlock::new(|granted: Bool, _err: *mut AnyObject| {
                                if granted.as_bool() {
                                    let reg_block = RcBlock::new(|| {
                                        if let Some(app_cls) = AnyClass::get(c"UIApplication") {
                                            let app: *mut AnyObject =
                                                msg_send![app_cls, sharedApplication];
                                            if !app.is_null() {
                                                let _: () =
                                                    msg_send![app, registerForRemoteNotifications];
                                            }
                                        }
                                    });
                                    NSOperationQueue::mainQueue().addOperationWithBlock(&reg_block);
                                }
                            });
                            let _: () = msg_send![
                                center,
                                requestAuthorizationWithOptions: AUTH_OPTIONS,
                                completionHandler: &*auth_cb
                            ];
                        }
                    }
                }
            });
            // SAFETY: Runs on UIKit's main queue.
            unsafe {
                NSOperationQueue::mainQueue().addOperationWithBlock(&block);
            }
        }

        fn random_hex(&self, num_bytes: usize) -> Option<String> {
            let mut buf = vec![0u8; num_bytes];
            // SAFETY: `SecRandomCopyBytes` writes `buf.len()` cryptographically random bytes.
            let status =
                unsafe { SecRandomCopyBytes(kSecRandomDefault, buf.len(), buf.as_mut_ptr()) };
            (status == ERR_SEC_SUCCESS).then(|| hex_encode(&buf))
        }

        fn keychain_read(&self, service: &str, account: &str) -> Option<Vec<u8>> {
            let query = keychain_query(service, account)?;
            // SAFETY: Calls `SecItemCopyMatching` with `kSecReturnData = @YES`.
            unsafe {
                let num_cls = AnyClass::get(c"NSNumber")?;
                let yes: Option<Retained<AnyObject>> =
                    msg_send![num_cls, numberWithBool: Bool::YES];
                let yes = yes?;
                let _: () = msg_send![&*query, setObject: &*yes, forKey: kSecReturnData];
                let mut result: *const AnyObject = ptr::null();
                let status = SecItemCopyMatching(Retained::as_ptr(&query), &mut result);
                if status != ERR_SEC_SUCCESS || result.is_null() {
                    return None;
                }
                let data = Retained::from_raw(result.cast_mut())?;
                let len: usize = msg_send![&*data, length];
                let ptr: *const u8 = msg_send![&*data, bytes];
                if ptr.is_null() {
                    return None;
                }
                Some(std::slice::from_raw_parts(ptr, len).to_vec())
            }
        }

        fn keychain_write(&self, service: &str, account: &str, bytes: &[u8]) -> bool {
            let Some(query) = keychain_query(service, account) else {
                return false;
            };
            // SAFETY: Writes/updates a generic password item accessible after first unlock.
            unsafe {
                let Some(data_cls) = AnyClass::get(c"NSData") else {
                    return false;
                };
                let Some(dict_cls) = AnyClass::get(c"NSMutableDictionary") else {
                    return false;
                };
                let ns_data: Option<Retained<AnyObject>> = msg_send![
                    data_cls,
                    dataWithBytes: bytes.as_ptr() as *const c_void,
                    length: bytes.len()
                ];
                let Some(ns_data) = ns_data else {
                    return false;
                };

                let update_dict: Option<Retained<AnyObject>> = msg_send![dict_cls, dictionary];
                let Some(update_dict) = update_dict else {
                    return false;
                };
                let _: () = msg_send![&*update_dict, setObject: &*ns_data, forKey: kSecValueData];
                let _: () = msg_send![
                    &*update_dict,
                    setObject: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
                    forKey: kSecAttrAccessible
                ];
                let status =
                    SecItemUpdate(Retained::as_ptr(&query), Retained::as_ptr(&update_dict));
                if status == ERR_SEC_SUCCESS {
                    return true;
                }
                if status == ERR_SEC_ITEM_NOT_FOUND {
                    let _: () = msg_send![&*query, setObject: &*ns_data, forKey: kSecValueData];
                    let _: () = msg_send![
                        &*query,
                        setObject: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
                        forKey: kSecAttrAccessible
                    ];
                    return SecItemAdd(Retained::as_ptr(&query), ptr::null_mut())
                        == ERR_SEC_SUCCESS;
                }
                false
            }
        }

        fn keychain_delete(&self, service: &str, account: &str) {
            if let Some(query) = keychain_query(service, account) {
                // SAFETY: Deletes matching Keychain item if present.
                unsafe {
                    let _ = SecItemDelete(Retained::as_ptr(&query));
                }
            }
        }

        fn clear_delivered(&self) {
            let block = RcBlock::new(|| {
                // SAFETY: Clears delivered notifications and badge on the main thread.
                unsafe {
                    clear_delivered_and_badge();
                }
            });
            // SAFETY: Runs on UIKit's main queue.
            unsafe {
                NSOperationQueue::mainQueue().addOperationWithBlock(&block);
            }
        }
    }

    register_bundle_build();
    install_set_delegate_swizzle();

    // Backup observer in case a delegate was already set before swizzling.
    let center = NSNotificationCenter::defaultCenter();
    let main_queue = NSOperationQueue::mainQueue();
    let name = NSString::from_str("UIApplicationDidFinishLaunchingNotification");
    let block = RcBlock::new(|_note: NonNull<NSNotification>| {
        ensure_delegate_hooked();
    });
    // SAFETY: Main-queue observer retained for process lifetime.
    let observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(&name),
            None,
            Some(&main_queue),
            &block,
        )
    };
    std::mem::forget(observer);

    register_native_push(Arc::new(IosPushDriver));
}

#[cfg(not(target_os = "ios"))]
pub fn install_ios_push() {}
