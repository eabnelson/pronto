//! One request, off the UI thread, with its reply handed to `done`.

use crate::{Reply, Request, Server};

#[cfg(not(target_arch = "wasm32"))]
use std::{sync::LazyLock, time::Duration};

// Reuse connections across worker threads. Authentication belongs to each
// request, never to the shared agent.
#[cfg(not(target_arch = "wasm32"))]
static API: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .http_status_as_error(false)
        .user_agent(concat!("zo-feed/", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
});

#[cfg(not(target_arch = "wasm32"))]
static PICTURES: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .max_redirects(3)
        .build()
        .into()
});

#[cfg(not(target_arch = "wasm32"))]
static MEDIA_DOWNLOAD: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(120)))
        .max_redirects(3)
        .build()
        .into()
});

// Keep short requests independent of long-lived streams, media and uploads.
// A stalled network must not create an unbounded number of sleeping threads.
#[cfg(not(target_arch = "wasm32"))]
struct Job {
    url: String,
    token: Option<String>,
    request: Request,
    done: Box<dyn FnOnce(Result<Reply, String>) + Send>,
}

#[cfg(not(target_arch = "wasm32"))]
static REQUESTS: LazyLock<async_channel::Sender<Job>> = LazyLock::new(|| {
    let (tx, rx) = async_channel::bounded::<Job>(64);
    for _ in 0..6 {
        let jobs = rx.clone();
        if let Err(e) = std::thread::Builder::new()
            .name("zo-feed-request".into())
            .spawn(move || {
                while let Ok(job) = jobs.recv_blocking() {
                    (job.done)(blocking(&job.url, &job.request, job.token.as_deref()));
                }
            })
        {
            eprintln!("zo-feed: couldn't start a request worker: {e}");
        }
    }
    tx
});

/// Sends `request` to `server` and calls `done` with the reply (any status) or why there was
/// none. Natively `done` runs on a worker (immediately on overload); in the browser, on the main thread
/// once `fetch` settles. Either way it should only hand the reply to the app (`AppHandle::update`).
#[cfg(not(target_arch = "wasm32"))]
pub fn send(
    server: &Server,
    request: Request,
    done: impl FnOnce(Result<Reply, String>) + Send + 'static,
) {
    let job = Job {
        url: format!("{}{}", server.origin, request.path),
        token: server.token.clone(),
        request,
        done: Box::new(done),
    };
    if let Err(error) = REQUESTS.try_send(job) {
        (error.into_inner().done)(Err("Request queue unavailable. Try again.".into()));
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn blocking(url: &str, request: &Request, token: Option<&str>) -> Result<Reply, String> {
    let auth = token.map(|t| format!("Bearer {t}"));
    let response = match (request.method, &request.body) {
        ("POST", body) => {
            let mut call = API
                .post(url)
                .header("content-type", "application/json")
                .header("x-studio-four-content", "1");
            if let Some(auth) = &auth {
                call = call.header("authorization", auth);
            }
            call.send(body.as_deref().unwrap_or("{}"))
        }
        _ => {
            let mut call = API.get(url);
            if let Some(auth) = &auth {
                call = call.header("authorization", auth);
            }
            call.call()
        }
    };
    let mut response = response.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let token = response
        .headers()
        .get(crate::TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let server_timing = response
        .headers()
        .get("server-timing")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let body = response
        .body_mut()
        .with_config()
        .limit(32 * 1024 * 1024)
        .read_to_string()
        .map_err(|e| e.to_string())?;
    Ok(Reply {
        status,
        body,
        token,
        server_timing,
    })
}

#[cfg(target_arch = "wasm32")]
pub fn send(server: &Server, request: Request, done: impl FnOnce(Result<Reply, String>) + 'static) {
    let url = format!("{}{}", server.origin, request.path);
    wasm_bindgen_futures::spawn_local(async move { done(fetch(&url, &request).await) });
}

#[cfg(target_arch = "wasm32")]
async fn fetch(url: &str, request: &Request) -> Result<Reply, String> {
    use wasm_bindgen::JsCast;
    use wasm_bindgen_futures::JsFuture;
    let show = |e: wasm_bindgen::JsValue| format!("{e:?}");
    let window = web_sys::window().ok_or("no window")?;
    let headers = web_sys::Headers::new().map_err(show)?;
    let init = web_sys::RequestInit::new();
    init.set_method(request.method);
    init.set_signal(Some(&web_sys::AbortSignal::timeout_with_u32(30_000)));
    // The page's own origin: its sign-in cookie goes along.
    init.set_credentials(web_sys::RequestCredentials::SameOrigin);
    if let Some(body) = &request.body {
        headers
            .set("content-type", "application/json")
            .map_err(show)?;
        headers.set("x-studio-four-content", "1").map_err(show)?;
        init.set_body(&wasm_bindgen::JsValue::from_str(body));
    }
    init.set_headers(&headers);
    let response: web_sys::Response = JsFuture::from(window.fetch_with_str_and_init(url, &init))
        .await
        .map_err(show)?
        .dyn_into()
        .map_err(|_| "not a response".to_string())?;
    let status = response.status();
    let server_timing = response
        .headers()
        .get("server-timing")
        .ok()
        .flatten()
        .filter(|s| !s.is_empty());
    let body = JsFuture::from(response.text().map_err(show)?)
        .await
        .map_err(show)?
        .as_string()
        .unwrap_or_default();
    Ok(Reply {
        status,
        body,
        token: None,
        server_timing,
    })
}

const PIECE: usize = 3 * 1024 * 1024;

/// Uploads a file's raw bytes to a reserved `/api/studio/uploads/…` path.
/// Larger files go in 3 MB pieces (`x-upload-range`): multiples of the store's 256 KB, and below
/// the web host's 4.5 MB request limit. Pieces go in order, so each one costs a round trip.
#[cfg(not(target_arch = "wasm32"))]
pub fn put_bytes(
    server: &Server,
    path: &str,
    bytes: impl AsRef<[u8]> + Send + 'static,
    done: impl FnOnce(Result<Option<String>, String>) + Send + 'static,
) {
    let url = if path.starts_with("http://") || path.starts_with("https://") {
        path.to_owned()
    } else {
        format!("{}{}", server.origin, path)
    };
    let token = server.token.clone();
    let work = move || done(blocking_put(&url, bytes.as_ref(), token.as_deref()));
    if let Err(e) = std::thread::Builder::new()
        .name("zo-feed-upload".into())
        .spawn(work)
    {
        eprintln!("zo-feed: couldn't start an upload: {e}");
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn blocking_put(url: &str, bytes: &[u8], token: Option<&str>) -> Result<Option<String>, String> {
    let auth = token.map(|t| format!("Bearer {t}"));
    let mut renewed = None;
    let send_one = |slice: &[u8], range: Option<String>| -> Result<Option<String>, String> {
        let mut req = API
            .put(url)
            .config()
            .timeout_global(Some(Duration::from_secs(120)))
            .build()
            .header("content-type", "application/octet-stream");
        if let Some(a) = &auth {
            req = req.header("authorization", a);
        }
        if let Some(r) = &range {
            req = req.header("x-upload-range", r);
        }
        let mut resp = req.send(slice).map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let tok = resp
            .headers()
            .get(crate::TOKEN_HEADER)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        if !(200..300).contains(&status) {
            let body = resp.body_mut().read_to_string().unwrap_or_default();
            return Err(if body.is_empty() {
                format!("Upload failed (HTTP {status}).")
            } else {
                format!("Upload failed (HTTP {status}): {body}")
            });
        }
        Ok(tok)
    };
    if bytes.len() <= PIECE {
        renewed = send_one(bytes, None)?;
    } else {
        let total = bytes.len();
        let mut offset = 0;
        while offset < total {
            let end = (offset + PIECE).min(total);
            let range = format!("{offset}-{}/{total}", end - 1);
            if let Some(tok) = send_one(&bytes[offset..end], Some(range))? {
                renewed = Some(tok);
            }
            offset = end;
        }
    }
    Ok(renewed)
}

#[cfg(target_arch = "wasm32")]
pub fn put_bytes(
    server: &Server,
    path: &str,
    bytes: impl AsRef<[u8]> + Send + 'static,
    done: impl FnOnce(Result<Option<String>, String>) + 'static,
) {
    let url = if path.starts_with("http://") || path.starts_with("https://") {
        path.to_owned()
    } else {
        format!("{}{}", server.origin, path)
    };
    wasm_bindgen_futures::spawn_local(async move { done(fetch_put(&url, bytes.as_ref()).await) });
}

#[cfg(target_arch = "wasm32")]
async fn fetch_put(url: &str, bytes: &[u8]) -> Result<Option<String>, String> {
    use wasm_bindgen::JsCast;
    use wasm_bindgen_futures::JsFuture;
    let show = |e: wasm_bindgen::JsValue| format!("{e:?}");
    let window = web_sys::window().ok_or("no window")?;
    let send_one = |slice: &[u8], range: Option<String>| {
        let window = window.clone();
        let url = url.to_owned();
        let arr = js_sys::Uint8Array::from(slice);
        async move {
            let headers = web_sys::Headers::new().map_err(show)?;
            headers
                .set("content-type", "application/octet-stream")
                .map_err(show)?;
            if let Some(r) = &range {
                headers.set("x-upload-range", r).map_err(show)?;
            }
            let init = web_sys::RequestInit::new();
            init.set_method("PUT");
            init.set_credentials(web_sys::RequestCredentials::SameOrigin);
            init.set_headers(&headers);
            init.set_body(&arr.into());
            let response: web_sys::Response =
                JsFuture::from(window.fetch_with_str_and_init(&url, &init))
                    .await
                    .map_err(show)?
                    .dyn_into()
                    .map_err(|_| "not a response".to_string())?;
            let status = response.status();
            if !(200..300).contains(&status) {
                return Err(format!("Upload failed (HTTP {status})."));
            }
            Ok(())
        }
    };
    if bytes.len() <= PIECE {
        send_one(bytes, None).await?;
    } else {
        let total = bytes.len();
        let mut offset = 0;
        while offset < total {
            let end = (offset + PIECE).min(total);
            let range = format!("{offset}-{}/{total}", end - 1);
            send_one(&bytes[offset..end], Some(range)).await?;
            offset = end;
        }
    }
    Ok(None)
}

#[cfg(not(target_arch = "wasm32"))]
type PictureDone = Box<dyn FnOnce(Result<Vec<u8>, String>) + Send>;

#[cfg(not(target_arch = "wasm32"))]
type PictureKey = (String, Option<String>);

#[cfg(not(target_arch = "wasm32"))]
struct PictureJob {
    key: PictureKey,
    url: String,
    auth: Option<String>,
}

#[cfg(not(target_arch = "wasm32"))]
static PICTURES_IN_FLIGHT: LazyLock<
    std::sync::Mutex<std::collections::HashMap<PictureKey, Vec<PictureDone>>>,
> = LazyLock::new(Default::default);

// Bounded worker pool for image downloads (matching `REQUESTS`), preventing unbounded OS thread
// creation and TLS handshakes when scrolling quickly through media-heavy feeds.
#[cfg(not(target_arch = "wasm32"))]
static PICTURES_POOL: LazyLock<async_channel::Sender<PictureJob>> = LazyLock::new(|| {
    let (tx, rx) = async_channel::bounded::<PictureJob>(128);
    for _ in 0..6 {
        let jobs = rx.clone();
        if let Err(e) = std::thread::Builder::new()
            .name("zo-feed-picture".into())
            .spawn(move || {
                while let Ok(job) = jobs.recv_blocking() {
                    let result = (|| {
                        let mut req = PICTURES.get(&job.url);
                        if let Some(auth) = &job.auth {
                            req = req.header("authorization", auth);
                        }
                        let mut response = req.call().map_err(|e| e.to_string())?;
                        let status = response.status().as_u16();
                        if !(200..300).contains(&status) {
                            return Err(format!("HTTP {status}"));
                        }
                        response
                            .body_mut()
                            .with_config()
                            .limit(12 * 1024 * 1024)
                            .read_to_vec()
                            .map_err(|e| e.to_string())
                    })();
                    let waiters = PICTURES_IN_FLIGHT
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&job.key)
                        .unwrap_or_default();
                    let count = waiters.len();
                    for (idx, cb) in waiters.into_iter().enumerate() {
                        if idx + 1 == count {
                            cb(result);
                            break;
                        }
                        cb(result.clone());
                    }
                }
            })
        {
            eprintln!("zo-feed: couldn't start a picture worker: {e}");
        }
    }
    tx
});

/// A picture's bytes (an avatar or attachment): at most 12 MB.
/// Relative `/…` paths resolve against `server.origin` with the app's Bearer token;
/// external `https://…` URLs never receive the app's token. Concurrent requests for the same URL
/// coalesce onto a single network fetch across a bounded worker pool.
#[cfg(not(target_arch = "wasm32"))]
pub fn fetch_bytes(url: &str, done: impl FnOnce(Result<Vec<u8>, String>) + Send + 'static) {
    fetch_bytes_with_server(None, url, done);
}

#[cfg(not(target_arch = "wasm32"))]
pub fn fetch_bytes_with_server(
    server: Option<&Server>,
    url: &str,
    done: impl FnOnce(Result<Vec<u8>, String>) + Send + 'static,
) {
    let (resolved, auth) = if url.starts_with('/') {
        let Some(server) = server else {
            done(Err("no server for relative picture".to_string()));
            return;
        };
        if server.origin.is_empty() {
            done(Err("no server origin".to_string()));
            return;
        }
        (
            format!("{}{}", server.origin, url),
            server.token.as_ref().map(|t| format!("Bearer {t}")),
        )
    } else if url.starts_with("https://") {
        (url.to_owned(), None)
    } else {
        done(Err("not https".to_string()));
        return;
    };
    let key: PictureKey = (resolved.clone(), auth.clone());
    let enqueue = {
        let mut inflight = PICTURES_IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(waiters) = inflight.get_mut(&key) {
            waiters.push(Box::new(done));
            false
        } else {
            inflight.insert(key.clone(), vec![Box::new(done)]);
            true
        }
    };
    if !enqueue {
        return;
    }
    let job = PictureJob {
        key: key.clone(),
        url: resolved,
        auth,
    };
    if PICTURES_POOL.try_send(job).is_err() {
        let waiters = PICTURES_IN_FLIGHT
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key)
            .unwrap_or_default();
        for cb in waiters {
            cb(Err("Picture queue unavailable.".into()));
        }
    }
}

/// Downloads a larger media file (e.g. animated GIF or video for clipboard copy) with a caller-
/// supplied byte ceiling and longer timeout, running off the picture worker pool so big videos
/// never stall feed image loads. Relative `/…` paths resolve against `server.origin` with Bearer auth.
#[cfg(not(target_arch = "wasm32"))]
pub fn fetch_media_with_server(
    server: Option<&Server>,
    url: &str,
    max_bytes: u64,
    done: impl FnOnce(Result<Vec<u8>, String>) + Send + 'static,
) {
    let (resolved, auth) = if url.starts_with('/') {
        let Some(server) = server else {
            done(Err("no server for relative media".to_string()));
            return;
        };
        if server.origin.is_empty() {
            done(Err("no server origin".to_string()));
            return;
        }
        (
            format!("{}{}", server.origin, url),
            server.token.as_ref().map(|t| format!("Bearer {t}")),
        )
    } else if url.starts_with("https://") {
        (url.to_owned(), None)
    } else {
        done(Err("not https".to_string()));
        return;
    };
    if std::thread::Builder::new()
        .name("zo-feed-media".into())
        .spawn(move || {
            let result = (|| {
                let mut req = MEDIA_DOWNLOAD.get(&resolved);
                if let Some(auth) = &auth {
                    req = req.header("authorization", auth);
                }
                let mut response = req.call().map_err(|e| e.to_string())?;
                let status = response.status().as_u16();
                if !(200..300).contains(&status) {
                    return Err(format!("HTTP {status}"));
                }
                response
                    .body_mut()
                    .with_config()
                    .limit(max_bytes)
                    .read_to_vec()
                    .map_err(|e| e.to_string())
            })();
            done(result);
        })
        .is_err()
    {
        // Only runs if the OS refuses to spawn a thread; safe to drop.
    }
}
