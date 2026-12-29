//! Workspace change hints. Only the normal authenticated reads return content.
use zo_client::Server;

pub enum Event {
    /// A native sign-in can be renewed when opening the stream.
    Opened(Option<String>),
    Changed,
    Typing,
    Closed,
}

pub use platform::Stream;

fn hint(data: &str) -> Event {
    if data.trim() == r#"{"type":"typing"}"# {
        Event::Typing
    } else {
        Event::Changed
    }
}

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
    client
        .write_all(b"data: {\"type\":\"typing\"}\n\n")
        .unwrap();
    assert!(matches!(next(), Event::Typing));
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
                        .get(zo_client::TOKEN_HEADER)
                        .and_then(|v| v.to_str().ok())
                        .map(str::to_owned);
                    notify(Event::Opened(renewed));
                    // Our route sends one data line per hint, plus retry and keepalive lines.
                    let input = BufReader::new(response.body_mut().as_reader().take(1024 * 1024));
                    for line in input.lines().map_while(Result::ok) {
                        if stopped.load(Ordering::Relaxed) {
                            return;
                        }
                        if let Some(data) = line.strip_prefix("data:") {
                            notify(hint(data));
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
        _callbacks: [Closure<dyn Fn()>; 2],
        _message: Closure<dyn Fn(web_sys::MessageEvent)>,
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
        let listener = notify.clone();
        let changed = Closure::wrap(Box::new(move |event: web_sys::MessageEvent| {
            listener(hint(&event.data().as_string().unwrap_or_default()));
        }) as Box<dyn Fn(web_sys::MessageEvent)>);
        let closed = callback(|| Event::Closed);
        source.set_onopen(Some(opened.as_ref().unchecked_ref()));
        source.set_onmessage(Some(changed.as_ref().unchecked_ref()));
        source.set_onerror(Some(closed.as_ref().unchecked_ref()));
        Some(Stream {
            source,
            _callbacks: [opened, closed],
            _message: changed,
        })
    }
}

pub const FALLBACK_MS: i64 = 15_000;
pub const RECONCILE_MS: i64 = 60_000;
pub const AGENT_MS: i64 = 3_000;
pub const BURST_MS: i64 = 40;

#[derive(Default)]
pub struct Updates {
    pub stream: Option<Stream>,
    pub connected: bool,
    reading: bool,
    dirty: bool,
    burst: Option<i64>,
    last_burst: Option<i64>,
    next: Option<i64>,
}

impl Updates {
    pub fn is_reading(&self) -> bool {
        self.reading
    }

    // Keep the periodic timer alive through bursts. On native platforms
    // each scheduled wake holds a sleeping worker until its deadline.
    fn timer(&mut self, delay: i64) -> &mut Option<i64> {
        if delay == BURST_MS {
            &mut self.burst
        } else {
            &mut self.next
        }
    }

    /// Returns an absolute deadline. Start immediately after idle, then limit
    /// refresh starts during continuous traffic without postponing the last one.
    pub fn schedule(&mut self, now: i64, delay: i64) -> Option<i64> {
        if self.reading {
            self.dirty |= delay == BURST_MS;
            return None;
        }
        let due = if delay == BURST_MS {
            self.last_burst
                .filter(|last| *last <= now)
                .map_or(now, |last| now.max(last + BURST_MS))
        } else {
            now + delay
        };
        let slot = self.timer(delay);
        if slot.is_some_and(|next| next <= due) {
            return None;
        }
        *slot = Some(due);
        Some(due)
    }

    pub fn begin(&mut self) {
        self.reading = true;
        self.dirty = false;
        self.burst = None;
    }

    pub fn finish(&mut self) {
        self.reading = false;
    }

    pub fn invalidate(&mut self) {
        self.dirty = true;
    }

    /// The last answer could not be used, or a hint arrived while reading it.
    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn delay(&self, online: bool, waiting_for_agent: bool) -> i64 {
        if self.dirty {
            BURST_MS
        } else if online && waiting_for_agent {
            AGENT_MS
        } else if online && self.connected {
            RECONCILE_MS
        } else {
            FALLBACK_MS
        }
    }

    /// Consume exactly the wake that was scheduled. Superseded wakes are harmless.
    pub fn take_wake(&mut self, delay: i64, due: i64) -> bool {
        let slot = self.timer(delay);
        if *slot != Some(due) {
            return false;
        }
        *slot = None;
        if delay == BURST_MS && !self.reading {
            self.last_burst = Some(due);
        }
        !self.reading
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bursts_share_a_refresh_and_keep_the_idle_check() {
        let mut updates = Updates::default();
        assert_eq!(updates.schedule(0, RECONCILE_MS), Some(RECONCILE_MS));
        assert_eq!(updates.schedule(10, BURST_MS), Some(10));
        assert_eq!(updates.schedule(20, BURST_MS), None);
        assert_eq!(updates.next, Some(RECONCILE_MS));
        assert!(updates.take_wake(BURST_MS, 10));
        updates.begin();
        for now in 21..31 {
            assert_eq!(updates.schedule(now, BURST_MS), None);
        }
        updates.finish();
        assert_eq!(updates.delay(true, false), BURST_MS);
        assert_eq!(updates.schedule(31, BURST_MS), Some(10 + BURST_MS));
        assert_eq!(updates.schedule(35, BURST_MS), None);
        assert!(updates.take_wake(BURST_MS, 10 + BURST_MS));
        updates.begin();
        assert_eq!(updates.schedule(200, BURST_MS), None);
        updates.finish();
        assert_eq!(updates.schedule(300, BURST_MS), Some(300));
        assert_eq!(updates.schedule(310, AGENT_MS), Some(310 + AGENT_MS));
    }
}
