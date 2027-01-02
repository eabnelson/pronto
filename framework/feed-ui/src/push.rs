//! Zero-knowledge sealed push registration & cross-device read-state sync.
//!
//! Only activates when a platform push backend is registered (iOS) and the active Cloud advertises
//! `Feature::SealedPush`. Each `(origin, workspaceId)` pair receives a 32-byte random AES-256-GCM
//! key stored in the app + `NotificationServiceExtension` shared Keychain; the APNs device token is
//! exchanged with the stateless relay (`POST /api/push/handles`) for an opaque handle so the Zo
//! Cloud never sees the APNs token and the relay never sees notification content.

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use feed_model::protocol::Feature;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::State;

/// Keychain locator shared with `NotifyExtension/NotificationService.swift`.
pub const PUSH_TARGETS_SERVICE: &str = "Zo Feed (push targets)";
pub const PUSH_TARGETS_ACCOUNT: &str = "targets";
/// Lock-screen-readable bearer token mirror (`AfterFirstUnlockThisDeviceOnly`) so
/// `NotifyExtension` can fetch relative avatar/media attachments while the phone is locked.
pub const PUSH_TOKEN_SERVICE: &str = "Zo Feed (push token)";

static APP_BUILD_NUMBER: AtomicU64 = AtomicU64::new(0);

/// Records the installed native app build number (`CFBundleVersion`) from the platform shell.
pub fn register_app_build_number(build: u64) {
    APP_BUILD_NUMBER.store(build, Ordering::Relaxed);
}

/// Returns the installed native app build number if registered by the platform shell.
pub fn app_build_number() -> Option<u64> {
    let n = APP_BUILD_NUMBER.load(Ordering::Relaxed);
    (n > 0).then_some(n)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApnsDeviceToken {
    pub token_hex: String,
    pub env: String,
    pub app: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredPushTarget {
    pub workspace_id: String,
    pub workspace_name: String,
    pub origin: String,
    pub device_id: String,
    pub seal_key: String,
}

/// Platform push driver implemented by `zo-feed-ios`.
pub trait NativePush: Send + Sync {
    fn request_token(&self, on_token: Arc<dyn Fn(ApnsDeviceToken) + Send + Sync>);
    fn random_hex(&self, num_bytes: usize) -> Option<String>;
    fn keychain_read(&self, service: &str, account: &str) -> Option<Vec<u8>>;
    fn keychain_write(&self, service: &str, account: &str, bytes: &[u8]) -> bool;
    fn keychain_delete(&self, service: &str, account: &str);
    fn clear_delivered(&self);
}

#[derive(Default)]
struct PushSlot {
    driver: Option<Arc<dyn NativePush>>,
    token: Option<ApnsDeviceToken>,
    last_token_request_ms: i64,
    epoch: u64,
    /// `(origin, workspace_id, token_hex)` tuples already registered this session.
    registered: BTreeSet<(String, String, String)>,
}

static PUSH: OnceLock<Mutex<PushSlot>> = OnceLock::new();

fn slot() -> &'static Mutex<PushSlot> {
    PUSH.get_or_init(Default::default)
}

pub fn register_native_push(driver: Arc<dyn NativePush>) {
    if let Ok(mut guard) = slot().lock() {
        guard.driver = Some(driver);
    }
}

/// Ensures the active `(origin, workspace_id)` has a persisted `(device_id, seal_key)` in the
/// shared Keychain list, reusing any existing entry for the same Cloud.
pub(crate) fn upsert_target_entry(
    entries: &mut Vec<StoredPushTarget>,
    origin: &str,
    workspace_id: &str,
    workspace_name: &str,
    make_device_id: impl FnOnce() -> Option<String>,
    make_seal_key: impl FnOnce() -> Option<String>,
) -> Option<StoredPushTarget> {
    if let Some(existing) = entries
        .iter_mut()
        .find(|e| e.origin == origin && e.workspace_id == workspace_id)
    {
        if existing.workspace_name != workspace_name && !workspace_name.is_empty() {
            existing.workspace_name = workspace_name.to_owned();
        }
        return Some(existing.clone());
    }
    let device_id = entries
        .first()
        .map(|e| e.device_id.clone())
        .or_else(make_device_id)?;
    let seal_key = make_seal_key()?;
    let created = StoredPushTarget {
        workspace_id: workspace_id.to_owned(),
        workspace_name: workspace_name.to_owned(),
        origin: origin.to_owned(),
        device_id,
        seal_key,
    };
    entries.push(created.clone());
    Some(created)
}

/// Registers this iOS device for sealed push notifications on the active Cloud when supported.
pub(crate) fn sync(s: &mut State) {
    let Some(feed) = &s.feed else { return };
    if !feed.protocol.supports(Feature::SealedPush) {
        return;
    }
    let Some(net) = &s.net else { return };
    let Some(workspace_id) = net.client.id().map(str::to_owned) else {
        return;
    };
    let origin = net.server.origin.clone();
    if origin.is_empty() {
        return;
    }
    let workspace_name = feed.studio_name.clone();

    let now_ms = crate::link::now_ms();
    let (driver, token, need_request, epoch) = {
        let Ok(mut guard) = slot().lock() else {
            return;
        };
        let Some(driver) = guard.driver.clone() else {
            return;
        };
        if let Some(tok) = guard.token.clone() {
            let key = (origin.clone(), workspace_id.clone(), tok.token_hex.clone());
            if guard.registered.contains(&key) {
                return;
            }
            (driver, Some(tok), false, guard.epoch)
        } else {
            // Allow retrying token request if permission was previously deferred and later granted
            // in iOS Settings (throttled to once per 30s).
            let need = guard.last_token_request_ms == 0
                || now_ms.saturating_sub(guard.last_token_request_ms) >= 30_000;
            if need {
                guard.last_token_request_ms = now_ms;
            }
            (driver, None, need, guard.epoch)
        }
    };

    if need_request {
        let handle = net.handle.clone();
        driver.request_token(Arc::new(move |tok| {
            if let Ok(mut guard) = slot().lock() {
                guard.token = Some(tok);
            }
            handle.update(|s, _| {
                sync(s);
            });
        }));
        return;
    }

    let Some(tok) = token else { return };

    // Read/upsert the per-Cloud seal key in the shared Keychain BEFORE marking registered or
    // sending the key to the Cloud — never register a key that the Notification Service Extension
    // cannot read back from Keychain.
    let mut entries: Vec<StoredPushTarget> = driver
        .keychain_read(PUSH_TARGETS_SERVICE, PUSH_TARGETS_ACCOUNT)
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let Some(target) = upsert_target_entry(
        &mut entries,
        &origin,
        &workspace_id,
        &workspace_name,
        || driver.random_hex(16).map(|h| format!("ios_{h}")),
        || driver.random_hex(32),
    ) else {
        return;
    };
    let Ok(encoded) = serde_json::to_vec(&entries) else {
        return;
    };
    if !driver.keychain_write(PUSH_TARGETS_SERVICE, PUSH_TARGETS_ACCOUNT, &encoded) {
        return;
    }
    if let Some(bearer) = net.server.token.as_deref().filter(|t| !t.is_empty()) {
        let _ = driver.keychain_write(PUSH_TOKEN_SERVICE, &origin, bearer.as_bytes());
    }

    let reg_key = (origin.clone(), workspace_id.clone(), tok.token_hex.clone());
    {
        let Ok(mut guard) = slot().lock() else {
            return;
        };
        if guard.epoch != epoch || !guard.registered.insert(reg_key.clone()) {
            return;
        }
    }

    let server = net.server.clone();
    let handle_req = feed_client::Request {
        method: "POST",
        path: "/api/push/handles".into(),
        body: Some(
            json!({
                "token": tok.token_hex,
                "env": tok.env,
                "app": tok.app,
            })
            .to_string(),
        ),
    };
    let server_for_reg = server.clone();
    let relay_url = origin;

    feed_client::send(&server, handle_req, move |reply| {
        if slot().lock().is_ok_and(|g| g.epoch != epoch) {
            return;
        }
        let push_handle = reply
            .ok()
            .filter(|r| (200..300).contains(&r.status))
            .and_then(|r| serde_json::from_str::<serde_json::Value>(&r.body).ok())
            .and_then(|v| v.get("handle")?.as_str().map(str::to_owned));
        let Some(push_handle) = push_handle else {
            if let Ok(mut guard) = slot().lock()
                && guard.epoch == epoch
            {
                guard.registered.remove(&reg_key);
            }
            return;
        };
        let req = feed_client::push_register_request(
            &workspace_id,
            &target.device_id,
            &relay_url,
            &push_handle,
            &target.seal_key,
            "UTC",
            "all",
        );
        feed_client::send(&server_for_reg, req, move |res| {
            let ok = res.is_ok_and(|r| (200..300).contains(&r.status));
            if !ok
                && let Ok(mut guard) = slot().lock()
                && guard.epoch == epoch
            {
                guard.registered.remove(&reg_key);
            }
        });
    });
}

/// Mirrors the active bearer token into the `AfterFirstUnlockThisDeviceOnly` Keychain slot so
/// `NotifyExtension` can fetch authenticated avatar/image previews while the device is locked.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn sync_bearer_token(origin: &str, token: Option<&str>) {
    if origin.is_empty() {
        return;
    }
    let driver = slot().lock().ok().and_then(|g| g.driver.clone());
    let Some(driver) = driver else { return };
    match token.filter(|t| !t.is_empty()) {
        Some(t) => {
            let _ = driver.keychain_write(PUSH_TOKEN_SERVICE, origin, t.as_bytes());
        }
        None => driver.keychain_delete(PUSH_TOKEN_SERVICE, origin),
    }
}

/// Unregisters saved push devices on the Cloud, cancels in-flight registrations, and clears
/// locally saved seal keys, mirrored bearer tokens, and delivered notifications on sign-out.
pub(crate) fn clear_on_sign_out(s: &State) {
    let server = s.net.as_ref().map(|n| n.server.clone());
    let active_origin = server.as_ref().map(|srv| srv.origin.clone());
    if let Ok(mut guard) = slot().lock() {
        guard.epoch = guard.epoch.wrapping_add(1);
        guard.registered.clear();
        if let Some(driver) = guard.driver.clone() {
            let stored: Vec<StoredPushTarget> = driver
                .keychain_read(PUSH_TARGETS_SERVICE, PUSH_TARGETS_ACCOUNT)
                .and_then(|bytes| serde_json::from_slice::<Vec<StoredPushTarget>>(&bytes).ok())
                .unwrap_or_default();
            if let Some(srv) = &server
                && !srv.origin.is_empty()
                && srv.token.is_some()
            {
                for target in &stored {
                    if target.origin == srv.origin {
                        let req = feed_client::push_unregister_request(
                            &target.workspace_id,
                            &target.device_id,
                        );
                        feed_client::send(srv, req, |_| {});
                    }
                }
            }
            for target in &stored {
                driver.keychain_delete(PUSH_TOKEN_SERVICE, &target.origin);
            }
            if let Some(origin) = active_origin.filter(|o| !o.is_empty()) {
                driver.keychain_delete(PUSH_TOKEN_SERVICE, &origin);
            }
            driver.keychain_delete(PUSH_TARGETS_SERVICE, PUSH_TARGETS_ACCOUNT);
            driver.clear_delivered();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upsert_target_reuses_device_id_across_clouds_with_distinct_seal_keys() {
        let mut entries = Vec::new();
        let first = upsert_target_entry(
            &mut entries,
            "https://pronto.ooo",
            "wsp_a",
            "Alpha",
            || Some("ios_dev1".into()),
            || Some("a".repeat(64)),
        )
        .expect("first target");
        let second = upsert_target_entry(
            &mut entries,
            "https://pronto.ooo",
            "wsp_b",
            "Beta",
            || Some("ios_dev2".into()),
            || Some("b".repeat(64)),
        )
        .expect("second target");
        assert_eq!(first.device_id, "ios_dev1");
        assert_eq!(second.device_id, "ios_dev1");
        assert_ne!(first.seal_key, second.seal_key);

        let updated = upsert_target_entry(
            &mut entries,
            "https://pronto.ooo",
            "wsp_a",
            "Alpha Renamed",
            || unreachable!(),
            || unreachable!(),
        )
        .expect("updated target");
        assert_eq!(updated.workspace_name, "Alpha Renamed");
        assert_eq!(updated.seal_key, first.seal_key);
        assert_eq!(entries.len(), 2);
    }
}
