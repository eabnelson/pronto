//! `UIWindowSceneDelegate` bridge for iOS 27+ UIScene lifecycle enforcement.
//!
//! Apps linked against the iOS 27 SDK must declare `UIApplicationSceneManifest` in `Info.plist`.
//! Rune already registers `RuneIosSceneDelegate` to create the scene-backed `UIWindow` and attach
//! `RuneView`, but does not declare Objective-C protocol conformance to `UIWindowSceneDelegate` /
//! `UISceneDelegate`, which UIKit checks before instantiating `UISceneDelegateClassName`.
//!
//! In addition, when a user upgrades in-place from an older non-scene TestFlight build, iOS reuses
//! the cached `UISceneSession` whose archived configuration had `delegateClass = nil`. Observing
//! `UISceneWillConnectNotification` and attaching `ProntoSceneDelegate` whenever `scene.delegate`
//! is not already a `ProntoSceneDelegate` ensures both fresh installs and in-place TestFlight
//! upgrades render immediately.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_scene_delegate() {
    use std::cell::RefCell;
    use std::ptr::{self, NonNull};

    use block2::RcBlock;
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, NSObject};
    use objc2::{ClassType, DefinedClass, MainThreadOnly, define_class, ffi, msg_send};
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSOperationQueue, NSString};

    #[derive(Default)]
    struct SceneIvars {
        inner: RefCell<Option<Retained<AnyObject>>>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ProntoSceneDelegate"]
        #[ivars = SceneIvars]
        struct ProntoSceneDelegate;

        impl ProntoSceneDelegate {
            #[unsafe(method_id(init))]
            fn init(this: Allocated<Self>) -> Option<Retained<Self>> {
                let this = this.set_ivars(SceneIvars::default());
                // SAFETY: `NSObject`'s `init` initializes a freshly allocated instance.
                unsafe { msg_send![super(this), init] }
            }

            #[unsafe(method(window))]
            fn window(&self) -> *mut AnyObject {
                let inner = self.ivars().inner.borrow();
                let Some(inner) = inner.as_ref() else {
                    return ptr::null_mut();
                };
                // SAFETY: `inner` is a live `RuneIosSceneDelegate` instance.
                unsafe { msg_send![&**inner, window] }
            }

            #[unsafe(method(setWindow:))]
            fn set_window(&self, window: *mut AnyObject) {
                let inner = self.ivars().inner.borrow();
                if let Some(inner) = inner.as_ref() {
                    // SAFETY: `inner` is a live `RuneIosSceneDelegate` instance.
                    let _: () = unsafe { msg_send![&**inner, setWindow: window] };
                }
            }

            #[unsafe(method(scene:willConnectToSession:options:))]
            fn will_connect_to_session(
                &self,
                scene: *mut AnyObject,
                session: *mut AnyObject,
                options: *mut AnyObject,
            ) {
                let inner = {
                    let mut slot = self.ivars().inner.borrow_mut();
                    if slot.is_none()
                        && let Some(cls) = AnyClass::get(c"RuneIosSceneDelegate")
                    {
                        // SAFETY: `RuneIosSceneDelegate` is registered by Rune before `UIApplicationMain`.
                        let alloc: *mut AnyObject = unsafe { msg_send![cls, alloc] };
                        let raw: *mut AnyObject = unsafe { msg_send![alloc, init] };
                        *slot = unsafe { Retained::from_raw(raw) };
                    }
                    slot.clone()
                };
                if let Some(inner) = inner {
                    // SAFETY: forwards UIKit's main-thread scene connect callback to Rune.
                    let _: () = unsafe {
                        msg_send![&*inner, scene: scene, willConnectToSession: session, options: options]
                    };
                }
            }

            #[unsafe(method(scene:openURLContexts:))]
            fn open_url_contexts(&self, scene: *mut AnyObject, contexts: *mut AnyObject) {
                let inner = self.ivars().inner.borrow().clone();
                if let Some(inner) = inner {
                    // SAFETY: forwards UIKit's URL context callback to Rune.
                    let _: () =
                        unsafe { msg_send![&*inner, scene: scene, openURLContexts: contexts] };
                }
            }

            #[unsafe(method(scene:continueUserActivity:))]
            fn continue_user_activity(&self, scene: *mut AnyObject, activity: *mut AnyObject) {
                let inner = self.ivars().inner.borrow().clone();
                if let Some(inner) = inner {
                    // SAFETY: forwards UIKit's user activity callback to Rune.
                    let _: () =
                        unsafe { msg_send![&*inner, scene: scene, continueUserActivity: activity] };
                }
            }
        }
    );

    let cls = ProntoSceneDelegate::class();
    let cls_ptr = (cls as *const AnyClass).cast_mut();
    for proto_name in [c"UISceneDelegate", c"UIWindowSceneDelegate"] {
        if let Some(proto) = AnyProtocol::get(proto_name) {
            // SAFETY: adding UIKit scene delegate protocol conformance to our own class before `UIApplicationMain`.
            unsafe {
                let _ = ffi::class_addProtocol(cls_ptr, proto as *const AnyProtocol);
            }
        }
    }

    // Fallback for in-place upgrades over older non-scene builds where iOS reuses a cached
    // `UISceneSession` without instantiating `ProntoSceneDelegate`.
    let center = NSNotificationCenter::defaultCenter();
    let main_queue = NSOperationQueue::mainQueue();
    let name = NSString::from_str("UISceneWillConnectNotification");
    let block = RcBlock::new(|note: NonNull<NSNotification>| {
        // SAFETY: UIKit delivers `UISceneWillConnectNotification` on the main queue with a `UIScene`.
        unsafe {
            let Some(scene_obj) = note.as_ref().object() else {
                return;
            };
            let scene: *mut AnyObject = (&*scene_obj as *const AnyObject).cast_mut();
            let is_window_scene = AnyClass::get(c"UIWindowScene").is_some_and(|ws_cls| {
                let ok: Bool = msg_send![scene, isKindOfClass: ws_cls];
                ok.as_bool()
            });
            if !is_window_scene {
                return;
            }
            let delegate_cls = ProntoSceneDelegate::class();
            let existing: *mut AnyObject = msg_send![scene, delegate];
            let already_pronto = !existing.is_null() && {
                let ok: Bool = msg_send![existing, isKindOfClass: delegate_cls];
                ok.as_bool()
            };
            if already_pronto {
                return;
            }
            let alloc: *mut AnyObject = msg_send![delegate_cls, alloc];
            let delegate_raw: *mut AnyObject = msg_send![alloc, init];
            let Some(delegate) = Retained::from_raw(delegate_raw) else {
                return;
            };
            let session: *mut AnyObject = msg_send![scene, session];
            let _: () = msg_send![scene, setDelegate: &*delegate];
            let _: () = msg_send![
                &*delegate,
                scene: scene,
                willConnectToSession: session,
                options: ptr::null_mut::<AnyObject>()
            ];
            std::mem::forget(delegate);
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

#[cfg(not(target_os = "ios"))]
pub fn install_scene_delegate() {}
