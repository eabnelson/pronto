//! One request, off the UI thread, with its reply handed to `done`.

use crate::{Reply, Request, Server};

/// Sends `request` to `server` and calls `done` with the reply (any status) or why there was
/// none. Natively `done` runs on a pooled worker thread; in the browser, on the main thread
/// once `fetch` settles. Either way it should only hand the reply to the app (`AppHandle::update`).
#[cfg(not(target_arch = "wasm32"))]
pub fn send(
    server: &Server,
    request: Request,
    done: impl FnOnce(Result<Reply, String>) + Send + 'static,
) {
    let url = format!("{}{}", server.origin, request.path);
    let token = server.token.clone();
    let work = move || done(blocking(&url, &request, token.as_deref()));
    // A short-lived thread per request: the feed sends a few a minute at most.
    if let Err(e) = std::thread::Builder::new()
        .name("zo-feed-request".into())
        .spawn(work)
    {
        eprintln!("zo-feed: couldn't start a request: {e}");
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn blocking(url: &str, request: &Request, token: Option<&str>) -> Result<Reply, String> {
    use std::time::Duration;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        // A refusal is an answer too: its body says why.
        .http_status_as_error(false)
        .user_agent(concat!("zo-feed/", env!("CARGO_PKG_VERSION")))
        .build()
        .into();
    let auth = token.map(|t| format!("Bearer {t}"));
    let response = match (request.method, &request.body) {
        ("POST", body) => {
            let mut call = agent
                .post(url)
                .header("content-type", "application/json")
                .header("x-studio-four-content", "1");
            if let Some(auth) = &auth {
                call = call.header("authorization", auth);
            }
            call.send(body.as_deref().unwrap_or("{}"))
        }
        _ => {
            let mut call = agent.get(url);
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
    let body = JsFuture::from(response.text().map_err(show)?)
        .await
        .map_err(show)?
        .as_string()
        .unwrap_or_default();
    Ok(Reply {
        status,
        body,
        token: None,
    })
}

/// A picture's bytes (an avatar), fetched with no sign-in: at most 4 MB, https only.
#[cfg(not(target_arch = "wasm32"))]
pub fn fetch_bytes(url: &str, done: impl FnOnce(Result<Vec<u8>, String>) + Send + 'static) {
    let url = url.to_owned();
    let work = move || {
        let result = (|| {
            if !url.starts_with("https://") {
                return Err("not https".to_string());
            }
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .timeout_global(Some(std::time::Duration::from_secs(20)))
                .max_redirects(3)
                .build()
                .into();
            let mut response = agent.get(&url).call().map_err(|e| e.to_string())?;
            response
                .body_mut()
                .with_config()
                .limit(4 * 1024 * 1024)
                .read_to_vec()
                .map_err(|e| e.to_string())
        })();
        done(result);
    };
    if let Err(e) = std::thread::Builder::new()
        .name("zo-feed-picture".into())
        .spawn(work)
    {
        eprintln!("zo-feed: couldn't fetch a picture: {e}");
    }
}
