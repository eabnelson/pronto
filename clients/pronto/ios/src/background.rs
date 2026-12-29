//! Asks iOS for time to finish sending a post after the person leaves the app.

#![allow(unsafe_code)]

#[cfg(target_os = "ios")]
pub fn install() {
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSOperationQueue, NSString};

    // `UIBackgroundTaskInvalid`.
    const NONE: usize = 0;
    static TASK: AtomicUsize = AtomicUsize::new(NONE);

    fn application() -> Option<*mut AnyObject> {
        // SAFETY: `sharedApplication` is a process-lifetime singleton once the app has launched.
        let app: *mut AnyObject =
            unsafe { msg_send![AnyClass::get(c"UIApplication")?, sharedApplication] };
        (!app.is_null()).then_some(app)
    }

    /// iOS ends the whole app if a task is still open when its time is up.
    fn end(app: *mut AnyObject) {
        let task = TASK.swap(NONE, Ordering::AcqRel);
        if task != NONE {
            // SAFETY: UIKit documents this call as safe from any thread.
            unsafe { msg_send![app, endBackgroundTask: task] }
        }
    }

    fn begin() {
        let Some(app) = application() else { return };
        if !feed_ui::background::sending() || TASK.load(Ordering::Acquire) != NONE {
            return;
        }
        let name = NSString::from_str("Finish posting");
        let expired = RcBlock::new(move || end(app));
        // SAFETY: called on the main thread; UIKit copies the block.
        let task: usize = unsafe {
            msg_send![app, beginBackgroundTaskWithName: &*name, expirationHandler: &*expired]
        };
        if task == NONE {
            return;
        }
        TASK.store(task, Ordering::Release);
        let app = app as usize;
        std::thread::spawn(move || {
            while TASK.load(Ordering::Acquire) == task && feed_ui::background::sending() {
                std::thread::sleep(Duration::from_millis(250));
            }
            if TASK.load(Ordering::Acquire) == task {
                end(app as *mut AnyObject);
            }
        });
    }

    let center = NSNotificationCenter::defaultCenter();
    let name = NSString::from_str("UIApplicationDidEnterBackgroundNotification");
    let block = RcBlock::new(|_: NonNull<NSNotification>| begin());
    // SAFETY: Main-queue notification observer retained for the lifetime of the app process.
    let token = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(&name),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &block,
        )
    };
    std::mem::forget(token);
}

#[cfg(not(target_os = "ios"))]
pub fn install() {}
