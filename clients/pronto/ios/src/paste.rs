//! Pastes from the edit menu without iOS's "Allow Paste?" alert, and from the keyboard.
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
//! this part when the pinned revision moves past it.
//!
//! The keyboard also offers what was just copied, above the keys. Tapping it asks the first
//! responder whether it can `paste:`, without trying the views behind it. That responder is Rune's
//! hidden `RuneTextInput`, which has no `paste:`, so the tap did nothing. Here it gets one that
//! hands over to its `RuneView`, before it first takes the keyboard.
//!
//! Rune also tells the keyboard that the selection *will* change only after changing it. The
//! keyboard then finishes a pending correction, which first collapses what it finds selected. After
//! a paste, holding a word would select it, collapse it and close the menu it had just opened. Edits
//! the keyboard makes during that call are for text that has already moved on, so they are dropped.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install_system_paste() {
    use std::ffi::{CStr, c_void};
    use std::ptr;
    use std::sync::Once;
    use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};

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
    type CanPerformFn = unsafe extern "C" fn(*mut AnyObject, Sel, Sel, *mut AnyObject) -> Bool;
    type FocusFn = unsafe extern "C" fn(*mut AnyObject, Sel) -> Bool;
    type DeleteFn = unsafe extern "C" fn(*mut AnyObject, Sel);
    type ObjectFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject);
    type ReplaceFn = unsafe extern "C" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject);

    static INSTALL: Once = Once::new();
    static INSTALL_RUNE: Once = Once::new();
    static INSTALL_INPUT: Once = Once::new();
    static INSTALL_KEYBOARD: Once = Once::new();
    static ORIG_INIT: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_MENU: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_PASTE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_FOCUS: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_SET_DELEGATE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_WILL_CHANGE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_SELECT: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_INSERT: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_DELETE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());
    static ORIG_REPLACE: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());

    /// Set while the keyboard hears of a change Rune has already made. Main thread only.
    static CHANGED: AtomicBool = AtomicBool::new(false);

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
        // SAFETY: the caller vouches for the replacement.
        AnyClass::get(class)
            .is_some_and(|class| unsafe { hook_class(class, method, replacement, original) })
    }

    /// # Safety
    /// As for [`hook`].
    unsafe fn hook_class(
        class: &AnyClass,
        method: Sel,
        replacement: Imp,
        original: &AtomicPtr<c_void>,
    ) -> bool {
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

    /// The `RuneView` a `RuneTextInput` types into, until Rune retires the input.
    unsafe fn rune_view(input: *mut AnyObject) -> Option<*mut AnyObject> {
        if input.is_null() {
            return None;
        }
        // SAFETY: `input` is a live `UIView` on the main thread.
        unsafe {
            let view: *mut AnyObject = msg_send![input, superview];
            is_kind_of(view, c"RuneView").then_some(view)
        }
    }

    unsafe extern "C" fn input_paste(this: *mut AnyObject, _cmd: Sel, sender: *mut AnyObject) {
        // SAFETY: UIKit sends `paste:` on the main thread, and `RuneView` implements it.
        unsafe {
            if let Some(view) = rune_view(this) {
                let _: () = msg_send![view, paste: sender];
            }
        }
    }

    unsafe extern "C" fn input_can_perform(
        this: *mut AnyObject,
        _cmd: Sel,
        action: Sel,
        sender: *mut AnyObject,
    ) -> Bool {
        // SAFETY: UIKit asks on the main thread about a live `RuneTextInput`, whose superclass is
        // `UIView`.
        unsafe {
            if action == sel!(paste:) {
                return rune_view(this).map_or(
                    Bool::NO,
                    |view| msg_send![view, canPerformAction: action, withSender: sender],
                );
            }
            match AnyClass::get(c"UIView") {
                Some(superclass) if !this.is_null() => {
                    msg_send![super(&*this, superclass), canPerformAction: action, withSender: sender]
                }
                _ => Bool::NO,
            }
        }
    }

    unsafe extern "C" fn selection_will_change(
        this: *mut AnyObject,
        cmd: Sel,
        input: *mut AnyObject,
    ) {
        // SAFETY: UIKit's own signature, on the main thread; other text inputs pass straight through.
        unsafe {
            let original: ObjectFn = std::mem::transmute(ORIG_WILL_CHANGE.load(Ordering::Acquire));
            let rune = is_kind_of(input, c"RuneTextInput");
            let before = CHANGED.swap(rune, Ordering::Relaxed);
            original(this, cmd, input);
            CHANGED.store(before, Ordering::Relaxed);
        }
    }

    unsafe extern "C" fn set_input_delegate(
        this: *mut AnyObject,
        cmd: Sel,
        delegate: *mut AnyObject,
    ) {
        // SAFETY: UIKit passes a live `UITextInputDelegate` or nil, and `selectionWillChange:` is
        // required by that protocol.
        unsafe {
            if !delegate.is_null() {
                INSTALL_KEYBOARD.call_once(|| {
                    hook_class(
                        (*delegate).class(),
                        sel!(selectionWillChange:),
                        std::mem::transmute::<ObjectFn, Imp>(selection_will_change),
                        &ORIG_WILL_CHANGE,
                    );
                });
            }
            let original: ObjectFn = std::mem::transmute(ORIG_SET_DELEGATE.load(Ordering::Acquire));
            original(this, cmd, delegate);
        }
    }

    unsafe extern "C" fn select_range(this: *mut AnyObject, cmd: Sel, range: *mut AnyObject) {
        if !CHANGED.load(Ordering::Relaxed) {
            // SAFETY: the implementation `hook` replaced, with the same signature.
            unsafe {
                let original: ObjectFn = std::mem::transmute(ORIG_SELECT.load(Ordering::Acquire));
                original(this, cmd, range);
            }
        }
    }

    unsafe extern "C" fn insert_text(this: *mut AnyObject, cmd: Sel, text: *mut AnyObject) {
        if !CHANGED.load(Ordering::Relaxed) {
            // SAFETY: the implementation `hook` replaced, with the same signature.
            unsafe {
                let original: ObjectFn = std::mem::transmute(ORIG_INSERT.load(Ordering::Acquire));
                original(this, cmd, text);
            }
        }
    }

    unsafe extern "C" fn delete_backward(this: *mut AnyObject, cmd: Sel) {
        if !CHANGED.load(Ordering::Relaxed) {
            // SAFETY: the implementation `hook` replaced, with the same signature.
            unsafe {
                let original: DeleteFn = std::mem::transmute(ORIG_DELETE.load(Ordering::Acquire));
                original(this, cmd);
            }
        }
    }

    unsafe extern "C" fn replace_range(
        this: *mut AnyObject,
        cmd: Sel,
        range: *mut AnyObject,
        text: *mut AnyObject,
    ) {
        if !CHANGED.load(Ordering::Relaxed) {
            // SAFETY: the implementation `hook` replaced, with the same signature.
            unsafe {
                let original: ReplaceFn = std::mem::transmute(ORIG_REPLACE.load(Ordering::Acquire));
                original(this, cmd, range, text);
            }
        }
    }

    unsafe extern "C" fn become_first_responder(this: *mut AnyObject, cmd: Sel) -> Bool {
        // SAFETY: `this` is a live `UIView`. The added methods match the signatures and encodings
        // of `UIResponder`'s, and adding does nothing if a newer Rune has its own.
        unsafe {
            if !INSTALL_INPUT.is_completed() && is_kind_of(this, c"RuneTextInput") {
                INSTALL_INPUT.call_once(|| {
                    let Some(class) = AnyClass::get(c"RuneTextInput") else {
                        return;
                    };
                    let class = (class as *const AnyClass).cast_mut();
                    ffi::class_addMethod(
                        class,
                        sel!(paste:),
                        std::mem::transmute::<PasteFn, Imp>(input_paste),
                        c"v@:@".as_ptr(),
                    );
                    ffi::class_addMethod(
                        class,
                        sel!(canPerformAction:withSender:),
                        std::mem::transmute::<CanPerformFn, Imp>(input_can_perform),
                        c"B@::@".as_ptr(),
                    );
                    let hooks = [
                        (
                            sel!(setSelectedTextRange:),
                            std::mem::transmute::<ObjectFn, Imp>(select_range),
                            &ORIG_SELECT,
                        ),
                        (
                            sel!(insertText:),
                            std::mem::transmute::<ObjectFn, Imp>(insert_text),
                            &ORIG_INSERT,
                        ),
                        (
                            sel!(deleteBackward),
                            std::mem::transmute::<DeleteFn, Imp>(delete_backward),
                            &ORIG_DELETE,
                        ),
                        (
                            sel!(replaceRange:withText:),
                            std::mem::transmute::<ReplaceFn, Imp>(replace_range),
                            &ORIG_REPLACE,
                        ),
                        (
                            sel!(setInputDelegate:),
                            std::mem::transmute::<ObjectFn, Imp>(set_input_delegate),
                            &ORIG_SET_DELEGATE,
                        ),
                    ];
                    for (method, replacement, original) in hooks {
                        hook(c"RuneTextInput", method, replacement, original);
                    }
                });
            }
            let original: FocusFn = std::mem::transmute(ORIG_FOCUS.load(Ordering::Acquire));
            original(this, cmd)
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
        // SAFETY: runs once on the main thread before `UIApplicationMain`; the replacements match
        // `-[UIEditMenuInteraction initWithDelegate:]` and `-[UIView becomeFirstResponder]`. The
        // first class is missing before iOS 16, where there is no alert to avoid.
        unsafe {
            hook(
                c"UIEditMenuInteraction",
                sel!(initWithDelegate:),
                std::mem::transmute::<InitFn, Imp>(init_with_delegate),
                &ORIG_INIT,
            );
            hook(
                c"UIView",
                sel!(becomeFirstResponder),
                std::mem::transmute::<FocusFn, Imp>(become_first_responder),
                &ORIG_FOCUS,
            );
        }
    });
}

#[cfg(not(target_os = "ios"))]
pub fn install_system_paste() {}
