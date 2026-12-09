//! Cross-platform download of original image and video attachments from the Zo workspace.
//!
//! - **Web (`wasm32`)**: triggers a browser download via an off-DOM `<a download>` pointing at
//!   `/artifacts/<id>?download=1` (same-origin cookie, `Content-Disposition: attachment`).
//! - **macOS (and other desktop targets)**: fetches the authenticated original bytes with
//!   `feed_client::fetch_bytes_with_server` and saves them to `~/Downloads` without overwriting.
//! - **iOS**: fetches the authenticated original bytes into a temporary directory and opens the
//!   native system share sheet (`UIActivityViewController`) for Save Image / Save Video / Save to Files.

use rune::Tx;

use crate::State;

/// One original image or video attachment queued for download.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DownloadItem {
    pub url: String,
    pub name: String,
    pub is_video: bool,
}

/// Resolves an attachment URL into the download URL for the original file in the Zo workspace.
///
/// Relative `/artifacts/...` and `/knowledge/...` paths strip any `v=preview` query parameter
/// and add `download=1` so the web host returns the full-resolution original with
/// `Content-Disposition: attachment`. External `http(s)://` URLs are returned unchanged.
pub fn original_download_url(s: &State, raw_url: &str) -> Option<String> {
    let origin = s
        .net
        .as_ref()
        .map(|n| n.server.origin.as_str())
        .unwrap_or("");
    original_download_url_for_origin(origin, raw_url)
}

pub(crate) fn original_download_url_for_origin(origin: &str, raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(trimmed.to_owned());
    }
    if !trimmed.starts_with('/') {
        return None;
    }
    let (without_hash, fragment) = match trimmed.split_once('#') {
        Some((before, frag)) => (before, Some(frag)),
        None => (trimmed, None),
    };
    let (path, query) = match without_hash.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (without_hash, None),
    };
    let mut params: Vec<&str> = query
        .map(|q| {
            q.split('&')
                .filter(|pair| !pair.is_empty() && *pair != "v=preview")
                .collect()
        })
        .unwrap_or_default();
    if !params.iter().any(|p| *p == "download=1" || p.starts_with("download=")) {
        params.push("download=1");
    }
    let mut full = String::with_capacity(origin.len() + path.len() + 32);
    full.push_str(origin);
    full.push_str(path);
    if !params.is_empty() {
        full.push('?');
        full.push_str(&params.join("&"));
    }
    if let Some(frag) = fragment {
        full.push('#');
        full.push_str(frag);
    }
    Some(full)
}

/// Resolves an attachment URL into its `?open=1` URL (which redirects to the file's Zo workspace
/// `appUrl` when available, or renders inline with playback-friendly CSP headers).
pub fn open_original_url(s: &State, raw_url: &str) -> Option<String> {
    let origin = s
        .net
        .as_ref()
        .map(|n| n.server.origin.as_str())
        .unwrap_or("");
    open_original_url_for_origin(origin, raw_url)
}

pub(crate) fn open_original_url_for_origin(origin: &str, raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(trimmed.to_owned());
    }
    if !trimmed.starts_with('/') {
        return None;
    }
    let (without_hash, fragment) = match trimmed.split_once('#') {
        Some((before, frag)) => (before, Some(frag)),
        None => (trimmed, None),
    };
    let (path, query) = match without_hash.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (without_hash, None),
    };
    let mut params: Vec<&str> = query
        .map(|q| {
            q.split('&')
                .filter(|pair| !pair.is_empty() && *pair != "v=preview")
                .collect()
        })
        .unwrap_or_default();
    if path.starts_with("/artifacts/") && !params.iter().any(|p| *p == "open=1" || p.starts_with("open=")) {
        params.push("open=1");
    }
    let mut full = String::with_capacity(origin.len() + path.len() + 24);
    full.push_str(origin);
    full.push_str(path);
    if !params.is_empty() {
        full.push('?');
        full.push_str(&params.join("&"));
    }
    if let Some(frag) = fragment {
        full.push('#');
        full.push_str(frag);
    }
    Some(full)
}

/// Opens an attachment where it is stored in the Zo workspace (`appUrl`), falling back to the
/// direct playable `/artifacts/:id?open=1` link when no Zo workspace URL is available.
pub fn open_original(s: &mut State, raw_url: &str, tx: &mut Tx) {
    let Some(fallback_url) = open_original_url(s, raw_url) else {
        return;
    };

    #[cfg(not(target_arch = "wasm32"))]
    if let Some(artifact_id) = raw_url
        .trim()
        .strip_prefix("/artifacts/")
        .and_then(|rest| rest.split(['?', '#']).next())
        .filter(|id| !id.is_empty())
        && let Some(net) = &s.net
    {
        let server = net.server.clone();
        let handle = net.handle.clone();
        let req = feed_client::Request {
            method: "GET",
            path: format!("/api/studio/artifacts/{artifact_id}"),
            body: None,
        };
        feed_client::send(&server, req, move |reply| {
            let zo_url = reply
                .ok()
                .filter(|r| r.status == 200)
                .and_then(|r| serde_json::from_str::<serde_json::Value>(&r.body).ok())
                .and_then(|v| v.get("appUrl").and_then(|u| u.as_str()).map(str::to_owned))
                .filter(|u| u.starts_with("https://"));
            let target = zo_url.unwrap_or(fallback_url);
            handle.update(move |_, tx| {
                tx.open_url(&target).ok();
            });
        });
        return;
    }

    tx.open_url(&fallback_url).ok();
}

/// Sanitizes an attachment filename so it is safe to save locally on any OS.
pub fn sanitize_filename(name: &str, is_video: bool) -> String {
    let base = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '\0'))
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        if is_video {
            "video.mp4".into()
        } else {
            "image.jpg".into()
        }
    } else {
        trimmed.to_owned()
    }
}

/// Starts downloading one or more original media attachments on the current platform.
pub fn start(s: &mut State, items: Vec<DownloadItem>, anchor_key: String, tx: &mut Tx) {
    let resolved: Vec<(String, String)> = items
        .into_iter()
        .filter_map(|item| {
            let url = original_download_url(s, &item.url)?;
            let name = sanitize_filename(&item.name, item.is_video);
            Some((url, name))
        })
        .collect();

    if resolved.is_empty() {
        s.show_notice("Original file isn't available to download.");
        return;
    }

    #[cfg(target_arch = "wasm32")]
    {
        let _ = anchor_key;
        start_web(s, resolved, tx);
    }

    #[cfg(not(target_arch = "wasm32"))]
    {
        start_native(s, resolved, anchor_key, tx);
    }
}

#[cfg(target_arch = "wasm32")]
fn start_web(s: &mut State, resolved: Vec<(String, String)>, tx: &mut Tx) {
    let count = resolved.len();
    let notice = if count == 1 {
        format!("Downloading {}…", resolved[0].1)
    } else {
        format!("Downloading {count} originals…")
    };
    for (idx, (url, name)) in resolved.into_iter().enumerate() {
        if idx == 0 {
            if !trigger_browser_download(&url, &name) {
                tx.open_url(&url).ok();
            }
        } else {
            let delay_ms = (idx as i32) * 180;
            let url_later = url.clone();
            let name_later = name.clone();
            wasm_bindgen_futures::spawn_local(async move {
                sleep_ms(delay_ms).await;
                let _ = trigger_browser_download(&url_later, &name_later);
            });
        }
    }
    s.show_notice(notice);
}

#[cfg(target_arch = "wasm32")]
fn trigger_browser_download(url: &str, filename: &str) -> bool {
    use js_sys::wasm_bindgen::JsValue;
    use js_sys::{Array, Function, Reflect};

    let global = js_sys::global();
    let Ok(doc) = Reflect::get(&global, &JsValue::from_str("document")) else {
        return false;
    };
    let Ok(create_el) = Reflect::get(&doc, &JsValue::from_str("createElement")) else {
        return false;
    };
    let create_fn = Function::from(create_el);
    let Ok(anchor) = create_fn.call1(&doc, &JsValue::from_str("a")) else {
        return false;
    };
    let _ = Reflect::set(&anchor, &JsValue::from_str("href"), &JsValue::from_str(url));
    let _ = Reflect::set(
        &anchor,
        &JsValue::from_str("download"),
        &JsValue::from_str(filename),
    );
    let _ = Reflect::set(
        &anchor,
        &JsValue::from_str("rel"),
        &JsValue::from_str("noopener"),
    );
    if let Ok(style) = Reflect::get(&anchor, &JsValue::from_str("style")) {
        let _ = Reflect::set(&style, &JsValue::from_str("display"), &JsValue::from_str("none"));
    }
    let body = Reflect::get(&doc, &JsValue::from_str("body")).ok();
    if let Some(body) = &body
        && !body.is_null()
        && !body.is_undefined()
        && let Ok(append) = Reflect::get(body, &JsValue::from_str("appendChild"))
    {
        let _ = Function::from(append).call1(body, &anchor);
    }
    let clicked = Reflect::get(&anchor, &JsValue::from_str("click"))
        .ok()
        .and_then(|f| Function::from(f).apply(&anchor, &Array::new()).ok())
        .is_some();
    if let Ok(remove) = Reflect::get(&anchor, &JsValue::from_str("remove")) {
        let _ = Function::from(remove).call0(&anchor);
    }
    clicked
}

#[cfg(target_arch = "wasm32")]
async fn sleep_ms(ms: i32) {
    use js_sys::wasm_bindgen::JsValue;

    let promise = js_sys::Promise::new(&mut |resolve, _| {
        let global = js_sys::global();
        if let Ok(set_timeout) = js_sys::Reflect::get(&global, &JsValue::from_str("setTimeout")) {
            let func = js_sys::Function::from(set_timeout);
            let _ = func.call2(&global, &resolve, &JsValue::from_f64(f64::from(ms)));
        } else {
            let _ = resolve.call0(&JsValue::UNDEFINED);
        }
    });
    let _ = wasm_bindgen_futures::JsFuture::from(promise).await;
}

#[cfg(not(target_arch = "wasm32"))]
fn start_native(s: &mut State, resolved: Vec<(String, String)>, anchor_key: String, tx: &mut Tx) {
    let (server, handle) = match &s.net {
        Some(net) => (net.server.clone(), net.handle.clone()),
        None => {
            if let Some((url, _)) = resolved.first()
                && (url.starts_with("https://") || url.starts_with("http://"))
            {
                tx.open_url(url).ok();
                s.show_notice("Opening original…");
            } else {
                s.show_notice("Sample media has no workspace original to download.");
            }
            return;
        }
    };

    let count = resolved.len();
    let notice = if count == 1 {
        format!("Downloading {}…", resolved[0].1)
    } else {
        format!("Downloading {count} originals…")
    };
    s.show_notice(notice);

    #[cfg(target_os = "ios")]
    {
        use std::sync::{Arc, Mutex};

        let pending = Arc::new(Mutex::new((count, Vec::<std::path::PathBuf>::new(), 0usize)));
        for (url, name) in resolved {
            let server = server.clone();
            let handle = handle.clone();
            let pending = Arc::clone(&pending);
            let anchor_key = anchor_key.clone();
            feed_client::fetch_bytes_with_server(Some(&server), &url, move |res| {
                let written = res.and_then(|bytes| write_temp_file(&name, &bytes));
                let finished = {
                    let mut guard = pending.lock().unwrap_or_else(|e| e.into_inner());
                    match written {
                        Ok(path) => guard.1.push(path),
                        Err(_) => guard.2 += 1,
                    }
                    guard.0 = guard.0.saturating_sub(1);
                    if guard.0 == 0 {
                        Some((std::mem::take(&mut guard.1), guard.2))
                    } else {
                        None
                    }
                };
                if let Some((paths, failed)) = finished {
                    handle.update(move |s, tx| {
                        if paths.is_empty() {
                            s.show_notice("Couldn't download original.");
                            return;
                        }
                        let mut share = rune::Share::new();
                        for path in &paths {
                            share = share.file(path);
                        }
                        tx.share(share, anchor_key, move |s: &mut State, result, _| {
                            match result {
                                Ok(Some(_)) => {
                                    if failed > 0 {
                                        s.show_notice(format!(
                                            "Saved {} ({} failed).",
                                            paths.len(),
                                            failed
                                        ));
                                    }
                                }
                                Ok(None) => {}
                                Err(e) => s.show_notice(format!("Couldn't save: {e}")),
                            }
                        });
                    });
                }
            });
        }
    }

    #[cfg(not(target_os = "ios"))]
    {
        use std::sync::{Arc, Mutex};

        let _ = anchor_key;
        let pending = Arc::new(Mutex::new((count, Vec::<String>::new(), 0usize)));
        for (url, name) in resolved {
            let server = server.clone();
            let handle = handle.clone();
            let pending = Arc::clone(&pending);
            feed_client::fetch_bytes_with_server(Some(&server), &url, move |res| {
                let saved = res.and_then(|bytes| write_downloads_file(&name, &bytes));
                let finished = {
                    let mut guard = pending.lock().unwrap_or_else(|e| e.into_inner());
                    match saved {
                        Ok(saved_name) => guard.1.push(saved_name),
                        Err(_) => guard.2 += 1,
                    }
                    guard.0 = guard.0.saturating_sub(1);
                    if guard.0 == 0 {
                        Some((std::mem::take(&mut guard.1), guard.2))
                    } else {
                        None
                    }
                };
                if let Some((saved_names, failed)) = finished {
                    handle.update(move |s, _| {
                        let msg = if saved_names.is_empty() {
                            "Couldn't download original.".to_owned()
                        } else if saved_names.len() == 1 && failed == 0 {
                            format!("Saved {} to Downloads", saved_names[0])
                        } else if failed == 0 {
                            format!("Saved {} originals to Downloads", saved_names.len())
                        } else {
                            format!(
                                "Saved {} to Downloads ({} failed)",
                                saved_names.len(),
                                failed
                            )
                        };
                        s.show_notice(msg);
                    });
                }
            });
        }
    }
}

#[cfg(all(not(target_arch = "wasm32"), not(target_os = "ios")))]
fn downloads_dir() -> std::path::PathBuf {
    if let Some(home) = std::env::var_os("HOME") {
        let dir = std::path::PathBuf::from(home).join("Downloads");
        if std::fs::create_dir_all(&dir).is_ok() {
            return dir;
        }
    }
    std::env::temp_dir()
}

#[cfg(all(not(target_arch = "wasm32"), not(target_os = "ios")))]
fn write_downloads_file(filename: &str, bytes: &[u8]) -> Result<String, String> {
    let dir = downloads_dir();
    let path = unique_path(&dir, filename);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(filename)
        .to_owned())
}

#[cfg(target_os = "ios")]
fn write_temp_file(filename: &str, bytes: &[u8]) -> Result<std::path::PathBuf, String> {
    let dir = std::env::temp_dir().join("pronto-downloads");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unique_path(&dir, filename);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(not(target_arch = "wasm32"))]
fn unique_path(dir: &std::path::Path, filename: &str) -> std::path::PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match filename.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() => (s, Some(e)),
        _ => (filename, None),
    };
    for n in 2..=999 {
        let next = match ext {
            Some(e) => format!("{stem} ({n}).{e}"),
            None => format!("{stem} ({n})"),
        };
        let path = dir.join(next);
        if !path.exists() {
            return path;
        }
    }
    dir.join(filename)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn original_download_url_strips_preview_and_appends_download() {
        assert_eq!(
            original_download_url_for_origin("", "/artifacts/abc-123"),
            Some("/artifacts/abc-123?download=1".into())
        );
        assert_eq!(
            original_download_url_for_origin("", "/artifacts/abc-123?v=preview"),
            Some("/artifacts/abc-123?download=1".into())
        );
        assert_eq!(
            original_download_url_for_origin("https://pronto.ooo", "/artifacts/abc-123?v=preview"),
            Some("https://pronto.ooo/artifacts/abc-123?download=1".into())
        );
        assert_eq!(
            original_download_url_for_origin("https://pronto.ooo", "/knowledge/k1?workspace=ws1"),
            Some("https://pronto.ooo/knowledge/k1?workspace=ws1&download=1".into())
        );
        assert_eq!(
            original_download_url_for_origin("", "/artifacts/abc-123?download=1"),
            Some("/artifacts/abc-123?download=1".into())
        );
        assert_eq!(
            original_download_url_for_origin("https://pronto.ooo", "https://cdn.example.test/video.mp4?sig=xyz"),
            Some("https://cdn.example.test/video.mp4?sig=xyz".into())
        );
        assert_eq!(original_download_url_for_origin("", ""), None);
    }

    #[test]
    fn open_original_url_adds_open_param_and_strips_preview() {
        assert_eq!(
            open_original_url_for_origin("", "/artifacts/abc-123"),
            Some("/artifacts/abc-123?open=1".into())
        );
        assert_eq!(
            open_original_url_for_origin("https://pronto.ooo", "/artifacts/abc-123?v=preview"),
            Some("https://pronto.ooo/artifacts/abc-123?open=1".into())
        );
        assert_eq!(
            open_original_url_for_origin("https://pronto.ooo", "https://cdn.example.test/v.mp4"),
            Some("https://cdn.example.test/v.mp4".into())
        );
    }

    #[test]
    fn sanitize_filename_strips_paths_and_falls_back() {
        assert_eq!(sanitize_filename("clip.mp4", true), "clip.mp4");
        assert_eq!(sanitize_filename("../../etc/passwd", false), "passwd");
        assert_eq!(sanitize_filename("   ", false), "image.jpg");
        assert_eq!(sanitize_filename("", true), "video.mp4");
    }
}
