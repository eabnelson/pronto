//! Workspace change hints. Only the normal authenticated reads return content.
use crate::Server;

pub enum Event {
    /// A native sign-in can be renewed when opening the stream.
    Opened(Option<String>),
    Changed,
    Closed,
}

pub use platform::Stream;

#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
fn native_hints_arrive_before_the_stream_closes() {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::time::Duration;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let server = Server {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        token: Some("example".into()),
    };
    let (tx, rx) = mpsc::channel();
    let _stream = subscribe(&server, "wsp_test", move |event| {
        let _ = tx.send(event);
    })
    .unwrap();
    let (mut client, _) = listener.accept().unwrap();
    let request = BufReader::new(&client)
        .lines()
        .map_while(Result::ok)
        .take_while(|line| !line.is_empty())
        .collect::<Vec<_>>();
    assert!(request[0].starts_with("GET /api/live/events?workspace=wsp_test "));
    assert!(
        request
            .iter()
            .any(|line| line.eq_ignore_ascii_case("authorization: bearer example"))
    );
    client.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nConnection: close\r\n\r\nretry: 3000\n: connected\n\n").unwrap();
    let next = || rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(matches!(next(), Event::Opened(None)));
    client.write_all(b": here\n\nda").unwrap();
    client.write_all(b"ta: {\"type\":\"feed\"}\n\n").unwrap();
    assert!(matches!(next(), Event::Changed));
    drop(client);
    assert!(matches!(next(), Event::Closed));
}

/// Opens one stream. The app reconnects with the latest credentials after closure.
pub fn subscribe(
    server: &Server,
    workspace: &str,
    notify: impl Fn(Event) + Send + 'static,
) -> Option<Stream> {
    if workspace.is_empty()
        || !workspace
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return None;
    }
    let url = format!("{}/api/live/events?workspace={workspace}", server.origin);
    platform::open(url, server, notify)
}

#[cfg(not(target_arch = "wasm32"))]
mod platform {
    use super::*;
    use std::io::{BufRead, BufReader, Read};
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };
    use std::time::Duration;

    pub struct Stream(Arc<AtomicBool>);

    impl Drop for Stream {
        fn drop(&mut self) {
            self.0.store(true, Ordering::Relaxed);
        }
    }

    pub fn open(
        url: String,
        server: &Server,
        notify: impl Fn(Event) + Send + 'static,
    ) -> Option<Stream> {
        let stopped = Arc::new(AtomicBool::new(false));
        let stream = Stream(stopped.clone());
        let token = server.token.clone();
        std::thread::Builder::new()
            .name("zo-feed-live".into())
            .spawn(move || {
                let mut req = ureq::get(&url)
                    .config()
                    .max_redirects(0)
                    .timeout_global(Some(Duration::from_secs(125)))
                    .timeout_recv_response(Some(Duration::from_secs(15)))
                    .build()
                    .header("accept", "text/event-stream");
                if let Some(token) = token {
                    req = req.header("authorization", format!("Bearer {token}"));
                }
                if let Ok(mut response) = req.call()
                    && response.status() == 200
                    && response.body().mime_type() == Some("text/event-stream")
                    && !stopped.load(Ordering::Relaxed)
                {
                    let renewed = response
                        .headers()
                        .get(crate::TOKEN_HEADER)
                        .and_then(|v| v.to_str().ok())
                        .map(str::to_owned);
                    notify(Event::Opened(renewed));
                    // Our route sends one data line per hint, plus retry and keepalive lines.
                    let input = BufReader::new(response.body_mut().as_reader().take(1024 * 1024));
                    for line in input.lines().map_while(Result::ok) {
                        if stopped.load(Ordering::Relaxed) {
                            return;
                        }
                        if line.starts_with("data:") {
                            notify(Event::Changed);
                        }
                    }
                }
                if !stopped.load(Ordering::Relaxed) {
                    notify(Event::Closed);
                }
            })
            .ok()?;
        Some(stream)
    }
}

#[cfg(target_arch = "wasm32")]
mod platform {
    use super::*;
    use std::rc::Rc;
    use wasm_bindgen::{JsCast, closure::Closure};
    use web_sys::EventSource;

    pub struct Stream {
        source: EventSource,
        _callbacks: [Closure<dyn Fn()>; 3],
    }

    impl Drop for Stream {
        fn drop(&mut self) {
            self.source.close();
            self.source.set_onopen(None);
            self.source.set_onmessage(None);
            self.source.set_onerror(None);
        }
    }

    pub fn open(url: String, _: &Server, notify: impl Fn(Event) + 'static) -> Option<Stream> {
        let source = EventSource::new(&url).ok()?;
        let notify = Rc::new(notify);
        let callback = |event: fn() -> Event| {
            let notify = notify.clone();
            Closure::wrap(Box::new(move || notify(event())) as Box<dyn Fn()>)
        };
        let opened = callback(|| Event::Opened(None));
        let changed = callback(|| Event::Changed);
        let closed = callback(|| Event::Closed);
        source.set_onopen(Some(opened.as_ref().unchecked_ref()));
        source.set_onmessage(Some(changed.as_ref().unchecked_ref()));
        source.set_onerror(Some(closed.as_ref().unchecked_ref()));
        Some(Stream {
            source,
            _callbacks: [opened, changed, closed],
        })
    }
}
