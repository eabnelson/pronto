//! Pastes from the edit menu without iOS's "Allow Paste?" alert.
//!
//! Pinned Rune builds its edit menu from `UIAction`s, so choosing Paste reads `UIPasteboard` from
//! app code. iOS 16+ asks permission for such a read: the alert takes the app out of the active
//! state, which ends the keyboard session, and the keyboard closes and reopens around it. The
//! system's own `paste:` command counts as the person's permission and shows no alert.
//!
//! This replaces the menu's Paste with that command. `RuneView` already implements `paste:`; the
//! hook around it first closes a text menu Rune still holds open, as the replaced action did.
//! Rune registers its menu delegate class with the first menu, so the hooks go in when that
//! delegate is first given to a `UIEditMenuInteraction`. Newer Rune does the same itself; remove
//! this when the pinned revision moves past it.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_system_paste() {
    use std::ffi::{CStr, c_void};
    use std::ptr;
    use std::sync::Once;
    use std::sync::atomic::{AtomicPtr, Ordering};

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{ffi, msg_send, sel};
    use objc2_foundation::NSString;

    const MAX_MENU_DEPTH: usize = 8;

    type InitFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject) -> *mut AnyObject;
    type MenuFn = unsafe extern "C" fn(
        *mut AnyObject,
        Sel,
        *mut AnyObject,
        *mut AnyObject,
        *mut AnyObject,
    ) -> *mut AnyObject;
    type PasteFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject);

    static INSTALL: Once = Once::new();
    static INSTALL_RUNE: Once = Once::new();
    static ORIG_INIT: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_MENU: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_PASTE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());

    /// Replaces `class`'s own `method`, keeping the previous implementation in `original`.
    ///
    /// # Safety
    /// `replacement` must have the method's signature, and `original` must be read as it.
    unsafe fn hook(
        class: &CStr,
        method: Sel,
        replacement: Imp,
        original: &AtomicPtr<c_void>,
    ) -> bool {
        let Some(class) = AnyClass::get(class) else {
            return false;
        };
        // SAFETY: `class` is registered, and the caller vouches for `replacement`'s signature.
        unsafe {
            let found = ffi::class_getInstanceMethod(class as *const AnyClass, method);
            if found.is_null() {
                return false;
            }
            // Stored first, so the replacement never runs without it.
            let previous = ffi::method_getImplementation(found);
            original.store(
                std::mem::transmute::<Option<Imp>, *mut c_void>(previous),
                Ordering::Release,
            );
            ffi::method_setImplementation(found.cast_mut(), replacement);
        }
        true
    }

    unsafe fn is_kind_of(object: *mut AnyObject, class: &CStr) -> bool {
        if object.is_null() {
            return false;
        }
        AnyClass::get(class).is_some_and(|class| {
            // SAFETY: `object` is a live `NSObject`.
            let yes: Bool = unsafe { msg_send![object, isKindOfClass: class] };
            yes.as_bool()
        })
    }

    /// The system's `paste:` command among UIKit's suggested menu elements.
    unsafe fn suggested_paste(
        elements: *mut AnyObject,
        depth: usize,
    ) -> Option<Retained<AnyObject>> {
        // SAFETY: UIKit hands over a live `NSArray<UIMenuElement *>` on the main thread.
        unsafe {
            if depth >= MAX_MENU_DEPTH || !is_kind_of(elements, c"NSArray") {
                return None;
            }
            let count: usize = msg_send![elements, count];
            for index in 0..count {
                let element: *mut AnyObject = msg_send![elements, objectAtIndex: index];
                if is_kind_of(element, c"UICommand") {
                    let action: Option<Sel> = msg_send![element, action];
                    if action == Some(sel!(paste:)) {
                        return Retained::retain(element);
                    }
                } else if is_kind_of(element, c"UIMenu") {
                    let children: *mut AnyObject = msg_send![element, children];
                    if let Some(found) = suggested_paste(children, depth + 1) {
                        return Some(found);
                    }
                }
            }
        }
        None
    }

    unsafe fn plain_paste() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"UICommand")?;
        let title = NSString::from_str("Paste");
        // SAFETY: `commandWithTitle:image:action:propertyList:` takes a nullable image and list.
        unsafe {
            msg_send![
                class,
                commandWithTitle: &*title,
                image: ptr::null_mut::<AnyObject>(),
                action: sel!(paste:),
                propertyList: ptr::null_mut::<AnyObject>()
            ]
        }
    }

    /// `menu` with its Paste replaced, or `None` when it has none.
    unsafe fn with_system_paste(
        menu: *mut AnyObject,
        suggested: *mut AnyObject,
    ) -> Option<Retained<AnyObject>> {
        // SAFETY: `menu` is the live `UIMenu` Rune just built, on the main thread.
        unsafe {
            if !is_kind_of(menu, c"UIMenu") {
                return None;
            }
            let children: *mut AnyObject = msg_send![menu, children];
            let title = NSString::from_str("Paste");
            let count: usize = msg_send![children, count];
            let index = (0..count).find(|&index| {
                let element: *mut AnyObject = msg_send![children, objectAtIndex: index];
                let name: *mut AnyObject = msg_send![element, title];
                if name.is_null() {
                    return false;
                }
                let same: Bool = msg_send![name, isEqualToString: &*title];
                same.as_bool()
            })?;
            let paste = suggested_paste(suggested, 0).or_else(|| plain_paste())?;
            let replaced: Option<Retained<AnyObject>> = msg_send![children, mutableCopy];
            let replaced = replaced?;
            let _: () = msg_send![&*replaced, replaceObjectAtIndex: index, withObject: &*paste];
            msg_send![menu, menuByReplacingChildren: &*replaced]
        }
    }

    unsafe extern "C" fn menu_for_configuration(
        this: *mut AnyObject,
        cmd: Sel,
        interaction: *mut AnyObject,
        configuration: *mut AnyObject,
        suggested: *mut AnyObject,
    ) -> *mut AnyObject {
        let original = ORIG_MENU.load(Ordering::Acquire);
        if original.is_null() {
            return ptr::null_mut();
        }
        // SAFETY: `original` is the implementation `hook` replaced, with the same signature.
        unsafe {
            let original: MenuFn = std::mem::transmute(original);
            let menu = original(this, cmd, interaction, configuration, suggested);
            with_system_paste(menu, suggested).map_or(menu, Retained::autorelease_return)
        }
    }

    unsafe extern "C" fn paste(this: *mut AnyObject, cmd: Sel, sender: *mut AnyObject) {
        let original = ORIG_PASTE.load(Ordering::Acquire);
        if this.is_null() || original.is_null() {
            return;
        }
        // SAFETY: UIKit sends `paste:` on the main thread to a live `RuneView`, and `original` is
        // the implementation `hook` replaced, with the same signature.
        unsafe {
            let interactions: *mut AnyObject = msg_send![this, interactions];
            let count: usize = if interactions.is_null() {
                0
            } else {
                msg_send![interactions, count]
            };
            for index in 0..count {
                let interaction: *mut AnyObject = msg_send![interactions, objectAtIndex: index];
                if !is_kind_of(interaction, c"UIEditMenuInteraction") {
                    continue;
                }
                let delegate: *mut AnyObject = msg_send![interaction, delegate];
                if is_kind_of(delegate, c"RuneEditMenuDelegate") {
                    let none = ptr::null_mut::<AnyObject>();
                    let _: () = msg_send![
                        delegate,
                        editMenuInteraction: interaction,
                        willDismissMenuForConfiguration: none,
                        animator: none
                    ];
                }
            }
            let original: PasteFn = std::mem::transmute(original);
            original(this, cmd, sender);
        }
    }

    unsafe extern "C" fn init_with_delegate(
        this: *mut AnyObject,
        cmd: Sel,
        delegate: *mut AnyObject,
    ) -> *mut AnyObject {
        // SAFETY: `delegate` is a live object or nil. The replacements match the signatures Rune
        // registered these methods with.
        unsafe {
            if is_kind_of(delegate, c"RuneEditMenuDelegate") {
                INSTALL_RUNE.call_once(|| {
                    // Without the view's own `paste:` the menu keeps Rune's action.
                    if hook(
                        c"RuneView",
                        sel!(paste:),
                        std::mem::transmute::<PasteFn, Imp>(paste),
                        &ORIG_PASTE,
                    ) {
                        hook(
                            c"RuneEditMenuDelegate",
                            sel!(editMenuInteraction:menuForConfiguration:suggestedActions:),
                            std::mem::transmute::<MenuFn, Imp>(menu_for_configuration),
                            &ORIG_MENU,
                        );
                    }
                });
            }
            let original: InitFn = std::mem::transmute(ORIG_INIT.load(Ordering::Acquire));
            original(this, cmd, delegate)
        }
    }

    INSTALL.call_once(|| {
        // SAFETY: runs once on the main thread before `UIApplicationMain`; the replacement matches
        // `-[UIEditMenuInteraction initWithDelegate:]`. The class is missing before iOS 16, where
        // there is no alert to avoid.
        unsafe {
            hook(
                c"UIEditMenuInteraction",
                sel!(initWithDelegate:),
                std::mem::transmute::<InitFn, Imp>(init_with_delegate),
                &ORIG_INIT,
            );
        }
    });
}

#[cfg(not(target_os = "ios"))]
pub fn install_system_paste() {}
