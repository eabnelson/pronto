//! Fixes `CADisplayLink` run-loop registration for Rune's iOS host on physical devices.
//!
//! Pinned Rune registers `CADisplayLink` with `NSString::from_str("kCFRunLoopCommonModes")`,
//! allocating a fresh `NSString` instance instead of using Foundation's `NSRunLoopCommonModes`
//! (`kCFRunLoopCommonModes`) constant pointer. CoreFoundation's `CFRunLoopAddSource` checks
//! `mode == kCFRunLoopCommonModes` by pointer identity, so the display link is registered on an
//! unused custom run-loop mode and never fires on real iOS devices (Simulator builds only masked
//! this via a `target_abi = "sim"` fallback timer).
//!
//! Swizzling `-[CADisplayLink addToRunLoop:forMode:]` at startup to substitute the canonical
//! `NSRunLoopCommonModes` pointer whenever an equal-but-distinct string is passed restores native
//! 60/120 Hz `CADisplayLink` delivery on both physical devices and Simulators without patching the
//! pinned Rune revision.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_common_modes_fix() {
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::Once;
    use std::sync::atomic::{AtomicPtr, Ordering};

    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{ffi, msg_send, sel};

    #[link(name = "Foundation", kind = "framework")]
    unsafe extern "C" {
        static NSRunLoopCommonModes: *mut AnyObject;
    }

    #[link(name = "QuartzCore", kind = "framework")]
    unsafe extern "C" {}

    type AddToRunLoopFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject);

    static ONCE: Once = Once::new();
    static ORIG_ADD: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());

    unsafe extern "C" fn hooked_add_to_run_loop(
        this: *mut AnyObject,
        cmd: Sel,
        run_loop: *mut AnyObject,
        mut mode: *mut AnyObject,
    ) {
        // SAFETY: `NSRunLoopCommonModes` is a process-lifetime Foundation `NSString *` constant.
        let common = unsafe { NSRunLoopCommonModes };
        if !mode.is_null() && !common.is_null() && mode != common {
            // SAFETY: `mode` and `common` are valid `NSString *` instances on the caller's thread.
            let equal: Bool = unsafe { msg_send![mode, isEqualToString: common] };
            if equal.as_bool() {
                mode = common;
            }
        }
        let orig_ptr = ORIG_ADD.load(Ordering::Acquire);
        if !orig_ptr.is_null() {
            // SAFETY: `orig_ptr` was saved from `method_setImplementation` for `addToRunLoop:forMode:`.
            let orig: AddToRunLoopFn = unsafe { std::mem::transmute(orig_ptr) };
            unsafe { orig(this, cmd, run_loop, mode) };
        }
    }

    ONCE.call_once(|| {
        let Some(dl_cls) = AnyClass::get(c"CADisplayLink") else {
            return;
        };
        // SAFETY: swizzling `-[CADisplayLink addToRunLoop:forMode:]` once on the main thread
        // before `UIApplicationMain` starts any display links.
        unsafe {
            let method = ffi::class_getInstanceMethod(
                dl_cls as *const AnyClass,
                sel!(addToRunLoop:forMode:),
            );
            if method.is_null() {
                return;
            }
            let replacement: Imp =
                std::mem::transmute::<AddToRunLoopFn, Imp>(hooked_add_to_run_loop);
            let prev = ffi::method_setImplementation(method.cast_mut(), replacement);
            ORIG_ADD.store(
                std::mem::transmute::<Option<Imp>, *mut c_void>(prev),
                Ordering::Release,
            );
        }
    });
}

#[cfg(not(target_os = "ios"))]
pub fn install_common_modes_fix() {}
