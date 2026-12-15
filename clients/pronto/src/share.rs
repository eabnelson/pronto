pub(super) fn sync_destinations(value: Option<serde_json::Value>) {
    // One ordered writer keeps Keychain I/O off the render thread and skips identical snapshots.
    use std::sync::{OnceLock, mpsc};
    type Update = Option<serde_json::Value>;
    static WRITER: OnceLock<mpsc::Sender<Update>> = OnceLock::new();
    let writer = WRITER.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Update>();
        std::thread::spawn(move || {
            let store = rune::credentials::Credentials::system();
            let mut last = None;
            for next in rx {
                if next.is_some() && next == last {
                    continue;
                }
                let service = "Zo Feed (share destinations)";
                let ok = match &next {
                    Some(value) => store
                        .write(service, "spaces", value.to_string().as_bytes())
                        .is_ok(),
                    None => store.delete(service).is_ok(),
                };
                last = if ok { next } else { None };
            }
        });
        tx
    });
    let _ = writer.send(value);
}
