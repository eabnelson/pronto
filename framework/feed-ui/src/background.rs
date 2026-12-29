//! Whether something the person sent is still on its way, for hosts that can ask the system
//! for time to finish it.
use std::sync::atomic::{AtomicUsize, Ordering};

static RUNNING: AtomicUsize = AtomicUsize::new(0);

/// True while a post or its files are being sent.
pub fn sending() -> bool {
    RUNNING.load(Ordering::Acquire) > 0
}

/// Held for as long as the work runs.
pub(crate) struct Work(());

impl Work {
    pub(crate) fn start() -> Self {
        if RUNNING.fetch_add(1, Ordering::AcqRel) == 0 {
            #[cfg(target_arch = "wasm32")]
            leaving::warn(true);
        }
        Self(())
    }
}

impl Drop for Work {
    fn drop(&mut self) {
        if RUNNING.fetch_sub(1, Ordering::AcqRel) == 1 {
            #[cfg(target_arch = "wasm32")]
            leaving::warn(false);
        }
    }
}

/// A closed tab takes the files with it, so the browser asks first.
#[cfg(target_arch = "wasm32")]
mod leaving {
    use wasm_bindgen::{JsCast, closure::Closure};

    thread_local! {
        static ASK: Closure<dyn Fn(web_sys::Event)> =
            Closure::new(|event: web_sys::Event| event.prevent_default());
    }

    pub(super) fn warn(on: bool) {
        if let Some(window) = web_sys::window() {
            ASK.with(|ask| {
                window.set_onbeforeunload(on.then(|| ask.as_ref().unchecked_ref()));
            });
        }
    }
}
