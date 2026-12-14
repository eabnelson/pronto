//! Lightweight background check for newer Pronto for Mac releases via Sparkle's
//! `/download/appcast.xml` feed. Compares the published `<sparkle:shortVersionString>` and
//! `<sparkle:version>` against the running app's `Info.plist` (`CFBundleShortVersionString` /
//! `CFBundleVersion`) and surfaces an update download indicator when a newer release exists.

use crate::State;

/// Metadata for a newer Pronto release available to download.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AvailableUpdate {
    pub version: String,
    pub build: u64,
    pub download_url: String,
}

/// Progress state for an in-place desktop app update.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum UpdateInstallState {
    #[default]
    Idle,
    Downloading,
    Installing,
    Failed(String),
}

impl UpdateInstallState {
    pub fn is_busy(&self) -> bool {
        matches!(self, Self::Downloading | Self::Installing)
    }
}

/// Parses the newest `<item>` from a Sparkle `appcast.xml` document.
pub fn parse_appcast(xml: &str) -> Option<AvailableUpdate> {
    let mut best: Option<AvailableUpdate> = None;
    for chunk in xml.split("<item>").skip(1) {
        let item = chunk.split("</item>").next().unwrap_or(chunk);
        let build = extract_tag(item, "sparkle:version")
            .and_then(|raw| raw.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let version = extract_tag(item, "sparkle:shortVersionString")
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if build > 0 {
                    build.to_string()
                } else {
                    String::new()
                }
            });
        if version.is_empty() && build == 0 {
            continue;
        }
        let download_url = extract_enclosure_url(item)
            .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
            .unwrap_or_else(|| crate::modals::MAC_DOWNLOAD_URL.to_owned());
        let candidate = AvailableUpdate {
            version,
            build,
            download_url,
        };
        let replace = match &best {
            None => true,
            Some(prev) => is_newer(&candidate.version, candidate.build, &prev.version, prev.build),
        };
        if replace {
            best = Some(candidate);
        }
    }
    best
}

fn extract_tag<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)?;
    Some(&xml[start..start + end])
}

fn extract_enclosure_url(item: &str) -> Option<String> {
    let idx = item.find("<enclosure")?;
    let rest = &item[idx..];
    let end = rest.find('>')?;
    let tag = &rest[..end];
    let url_attr = tag.find("url=\"")? + "url=\"".len();
    let after = &tag[url_attr..];
    let quote_end = after.find('"')?;
    Some(after[..quote_end].replace("&amp;", "&"))
}

fn parse_version_tuple(raw: &str) -> Vec<u64> {
    raw.trim()
        .trim_start_matches(['v', 'V'])
        .split('.')
        .filter_map(|part| {
            let digits: String = part.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                None
            } else {
                digits.parse::<u64>().ok()
            }
        })
        .collect()
}

/// Returns `true` when `(remote_version, remote_build)` is strictly newer than
/// `(local_version, local_build)`.
pub fn is_newer(remote_version: &str, remote_build: u64, local_version: &str, local_build: u64) -> bool {
    let rv = parse_version_tuple(remote_version);
    let lv = parse_version_tuple(local_version);
    if !rv.is_empty() && !lv.is_empty() {
        let len = rv.len().max(lv.len());
        for i in 0..len {
            let r = *rv.get(i).unwrap_or(&0);
            let l = *lv.get(i).unwrap_or(&0);
            if r != l {
                return r > l;
            }
        }
    }
    local_build > 0 && remote_build > local_build
}

#[cfg(target_os = "macos")]
fn plist_string(plist: &str, key: &str) -> Option<String> {
    let needle = format!("<key>{key}</key>");
    let start = plist.find(&needle)? + needle.len();
    let rest = &plist[start..];
    let s_open = rest.find("<string>")? + "<string>".len();
    let s_end = rest[s_open..].find("</string>")?;
    Some(rest[s_open..s_open + s_end].trim().to_owned())
}

/// Returns `(short_version, build_number)` for the running app bundle (or crate fallback).
pub fn current_app_version() -> (String, u64) {
    #[cfg(target_os = "macos")]
    if let Ok(exe) = std::env::current_exe()
        && let Some(plist_path) = exe
            .parent()
            .and_then(|p| p.parent())
            .map(|p| p.join("Info.plist"))
        && let Ok(xml) = std::fs::read_to_string(plist_path)
    {
        let version = plist_string(&xml, "CFBundleShortVersionString")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_owned());
        let build = plist_string(&xml, "CFBundleVersion")
            .and_then(|b| b.parse::<u64>().ok())
            .unwrap_or(0);
        return (version, build);
    }
    (env!("CARGO_PKG_VERSION").to_owned(), 0)
}

/// Checks `/download/appcast.xml` once on macOS and populates `s.available_update` if a newer
/// release is published.
pub fn check_for_updates(s: &mut State) {
    #[cfg(target_os = "macos")]
    {
        if s.update_checked || rune::is_headless() {
            return;
        }
        if crate::app_icon::is_next_channel() && std::env::var_os("ZO_FEED_CHECK_UPDATES").is_none()
        {
            s.update_checked = true;
            return;
        }
        let Some(net) = &s.net else {
            return;
        };
        s.update_checked = true;
        let handle = net.handle.clone();
        let origin = net.server.origin.trim_end_matches('/');
        let appcast_url = if origin.is_empty() {
            "https://pronto.ooo/download/appcast.xml".to_owned()
        } else {
            format!("{origin}/download/appcast.xml")
        };
        let (local_version, local_build) = current_app_version();
        feed_client::fetch_bytes(&appcast_url, move |res| {
            let Ok(bytes) = res else { return };
            let Ok(xml) = std::str::from_utf8(&bytes) else {
                return;
            };
            let Some(latest) = parse_appcast(xml) else {
                return;
            };
            if !is_newer(&latest.version, latest.build, &local_version, local_build) {
                return;
            }
            handle.update(move |s, _| {
                s.available_update = Some(latest);
            });
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = s;
    }
}

/// Resolves the enclosing `.app` bundle directory from an executable path.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn app_bundle_from_exe(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    exe.ancestors()
        .find(|p| {
            p.extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        })
        .map(std::path::Path::to_path_buf)
}

/// Finds the `.app` bundle inside an extracted/mounted update directory, preferring `preferred_name`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn find_app_in_dir(
    dir: &std::path::Path,
    preferred_name: Option<&str>,
) -> Option<std::path::PathBuf> {
    if let Some(name) = preferred_name {
        let direct = dir.join(name);
        if direct.is_dir() {
            return Some(direct);
        }
    }
    let entries = std::fs::read_dir(dir).ok()?;
    let mut apps: Vec<std::path::PathBuf> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.is_dir()
                && p.extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        })
        .collect();
    apps.sort();
    apps.into_iter().next()
}

/// Downloads the latest Pronto update into a private temporary directory, replaces the running
/// `.app` bundle in place, and restarts Pronto to apply it (never saving into `~/Downloads`).
pub fn install_update(s: &mut State) {
    let Some(update) = s.available_update.clone() else {
        return;
    };
    if s.update_install.is_busy() {
        return;
    }
    let ver = update.version.clone();
    s.update_install = UpdateInstallState::Downloading;
    if ver.is_empty() {
        s.show_notice("Downloading Pronto update…");
    } else {
        s.show_notice(format!("Downloading Pronto {ver}…"));
    }

    #[cfg(target_os = "macos")]
    {
        if rune::is_headless() {
            return;
        }
        let target_app = std::env::current_exe()
            .ok()
            .and_then(|exe| app_bundle_from_exe(&exe));
        let Some(target_app) = target_app else {
            let msg = "Updates install automatically when running from Pronto.app.".to_owned();
            s.update_install = UpdateInstallState::Failed(msg.clone());
            s.show_notice(msg);
            return;
        };
        let Some(target_parent) = target_app.parent().map(std::path::Path::to_path_buf) else {
            let msg = "Could not locate Pronto.app's folder.".to_owned();
            s.update_install = UpdateInstallState::Failed(msg.clone());
            s.show_notice(msg);
            return;
        };
        if !dir_is_writable(&target_parent) {
            let msg = format!(
                "Cannot write to {} to update Pronto automatically.",
                target_parent.display()
            );
            s.update_install = UpdateInstallState::Failed(msg.clone());
            s.show_notice(msg);
            return;
        }
        let handle = s
            .handle
            .clone()
            .or_else(|| s.net.as_ref().map(|n| n.handle.clone()));
        std::thread::spawn(move || {
            if let Err(err) = mac_install_and_restart(&update, &target_app, handle.as_ref())
                && let Some(h) = handle
            {
                h.update(move |s, _| {
                    s.update_install = UpdateInstallState::Failed(err.clone());
                    s.show_notice(format!("Update failed: {err}"));
                });
            }
        });
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = update;
    }
}

#[cfg(target_os = "macos")]
fn dir_is_writable(dir: &std::path::Path) -> bool {
    let probe = dir.join(format!(".pronto-update-probe-{}", std::process::id()));
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

#[cfg(target_os = "macos")]
fn is_zip_file(path: &std::path::Path, url: &str) -> bool {
    if url
        .split(['?', '#'])
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase()
        .ends_with(".zip")
    {
        return true;
    }
    use std::io::Read;
    let Ok(mut f) = std::fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    f.read_exact(&mut magic).is_ok() && &magic == b"PK\x03\x04"
}

#[cfg(target_os = "macos")]
fn mac_install_and_restart(
    update: &AvailableUpdate,
    target_app: &std::path::Path,
    handle: Option<&rune::AppHandle<State>>,
) -> Result<(), String> {
    use std::process::{Command, Stdio};

    let pid = std::process::id();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let work_dir = std::env::temp_dir().join(format!("pronto-update-{pid}-{stamp}"));
    std::fs::create_dir_all(&work_dir)
        .map_err(|e| format!("could not create temporary folder: {e}"))?;

    let app_name = target_app
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Pronto.app");
    let target_parent = target_app
        .parent()
        .ok_or_else(|| "missing app parent directory".to_owned())?;
    let staged_app = target_parent.join(format!(".{app_name}.update-{pid}-{stamp}"));

    let cleanup_all = |work: &std::path::Path, staged: &std::path::Path| {
        let _ = std::fs::remove_dir_all(staged);
        let _ = std::fs::remove_dir_all(work);
    };

    let url_path = update
        .download_url
        .split(['?', '#'])
        .next()
        .unwrap_or(&update.download_url);
    let archive_name = if url_path.to_ascii_lowercase().ends_with(".zip") {
        "update.zip"
    } else {
        "update.dmg"
    };
    let archive_path = work_dir.join(archive_name);

    // 1. Download directly into the temporary folder (never ~/Downloads).
    let dl_out = Command::new("/usr/bin/curl")
        .args([
            "-fsSL",
            "--retry",
            "2",
            "--connect-timeout",
            "20",
            "--max-time",
            "600",
            "-o",
        ])
        .arg(&archive_path)
        .arg(&update.download_url)
        .output()
        .map_err(|e| {
            cleanup_all(&work_dir, &staged_app);
            format!("could not start download: {e}")
        })?;
    if !dl_out.status.success() {
        cleanup_all(&work_dir, &staged_app);
        let stderr = String::from_utf8_lossy(&dl_out.stderr).trim().to_owned();
        return Err(if stderr.is_empty() {
            "download failed".to_owned()
        } else {
            stderr
        });
    }
    let bytes = std::fs::metadata(&archive_path)
        .map(|m| m.len())
        .unwrap_or(0);
    if bytes < 1024 {
        cleanup_all(&work_dir, &staged_app);
        return Err("downloaded update archive was empty".to_owned());
    }

    // 2. Notify UI that we are extracting & restarting.
    if let Some(h) = handle {
        let ver = update.version.clone();
        h.update(move |s, _| {
            s.update_install = UpdateInstallState::Installing;
            if ver.is_empty() {
                s.show_notice("Installing Pronto update and restarting…");
            } else {
                s.show_notice(format!("Installing Pronto {ver} and restarting…"));
            }
        });
    }

    // 3. Extract the updated .app bundle into `staged_app` beside `target_app`.
    let _ = std::fs::remove_dir_all(&staged_app);
    if is_zip_file(&archive_path, &update.download_url) {
        let extract_dir = work_dir.join("extract");
        std::fs::create_dir_all(&extract_dir).map_err(|e| {
            cleanup_all(&work_dir, &staged_app);
            format!("could not prepare extract folder: {e}")
        })?;
        let unzip = Command::new("/usr/bin/ditto")
            .arg("-xk")
            .arg(&archive_path)
            .arg(&extract_dir)
            .output()
            .map_err(|e| {
                cleanup_all(&work_dir, &staged_app);
                format!("could not extract update archive: {e}")
            })?;
        if !unzip.status.success() {
            cleanup_all(&work_dir, &staged_app);
            return Err("could not unpack update zip".to_owned());
        }
        let Some(src_app) = find_app_in_dir(&extract_dir, Some(app_name)) else {
            cleanup_all(&work_dir, &staged_app);
            return Err("update archive did not contain Pronto.app".to_owned());
        };
        let copy = Command::new("/usr/bin/ditto")
            .arg(&src_app)
            .arg(&staged_app)
            .output()
            .map_err(|e| {
                cleanup_all(&work_dir, &staged_app);
                format!("could not stage updated app: {e}")
            })?;
        if !copy.status.success() {
            cleanup_all(&work_dir, &staged_app);
            return Err("could not copy updated app bundle".to_owned());
        }
    } else {
        let mount_dir = work_dir.join("mnt");
        std::fs::create_dir_all(&mount_dir).map_err(|e| {
            cleanup_all(&work_dir, &staged_app);
            format!("could not create mount point: {e}")
        })?;
        let attach = Command::new("/usr/bin/hdiutil")
            .args(["attach", "-nobrowse", "-noautoopen", "-readonly", "-mountpoint"])
            .arg(&mount_dir)
            .arg(&archive_path)
            .output()
            .map_err(|e| {
                cleanup_all(&work_dir, &staged_app);
                format!("could not mount update disk image: {e}")
            })?;
        if !attach.status.success() {
            cleanup_all(&work_dir, &staged_app);
            return Err("could not mount update disk image".to_owned());
        }
        let copy_res = (|| -> Result<(), String> {
            let src_app = find_app_in_dir(&mount_dir, Some(app_name))
                .ok_or_else(|| "update disk image did not contain Pronto.app".to_owned())?;
            let copy = Command::new("/usr/bin/ditto")
                .arg(&src_app)
                .arg(&staged_app)
                .output()
                .map_err(|e| format!("could not stage updated app: {e}"))?;
            if !copy.status.success() {
                return Err("could not copy updated app from disk image".to_owned());
            }
            Ok(())
        })();
        let detach_ok = Command::new("/usr/bin/hdiutil")
            .arg("detach")
            .arg(&mount_dir)
            .arg("-quiet")
            .status()
            .is_ok_and(|st| st.success());
        if !detach_ok {
            let _ = Command::new("/usr/bin/hdiutil")
                .arg("detach")
                .arg(&mount_dir)
                .arg("-force")
                .arg("-quiet")
                .status();
        }
        if let Err(err) = copy_res {
            cleanup_all(&work_dir, &staged_app);
            return Err(err);
        }
    }
    let _ = std::fs::remove_file(&archive_path);

    // Sanity-check the staged bundle and clear any quarantine bit.
    if !staged_app.join("Contents/Info.plist").is_file() || !staged_app.join("Contents/MacOS").is_dir()
    {
        cleanup_all(&work_dir, &staged_app);
        return Err("downloaded bundle is incomplete".to_owned());
    }
    let _ = Command::new("/usr/bin/xattr")
        .args(["-dr", "com.apple.quarantine"])
        .arg(&staged_app)
        .output();

    // 4. Write and spawn the detached swap-and-relaunch script, then exit cleanly.
    let script_path = work_dir.join("apply-update.sh");
    let script = r#"#!/bin/sh
set -eu
PID="$1"
STAGED="$2"
TARGET="$3"
WORK="$4"
BACKUP="${TARGET}.pronto-prev.$$"

i=0
while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 200 ]; do
  sleep 0.1
  i=$((i + 1))
done

if [ -e "$TARGET" ]; then
  mv "$TARGET" "$BACKUP"
fi
if ! mv "$STAGED" "$TARGET"; then
  if [ -e "$BACKUP" ] && [ ! -e "$TARGET" ]; then
    mv "$BACKUP" "$TARGET" || true
  fi
  rm -rf "$STAGED" "$WORK" || true
  exit 1
fi
rm -rf "$BACKUP" "$WORK" || true
/usr/bin/open -n "$TARGET"
"#;
    std::fs::write(&script_path, script).map_err(|e| {
        cleanup_all(&work_dir, &staged_app);
        format!("could not write updater script: {e}")
    })?;

    crate::mac_channels::stop_all_relays();
    Command::new("/bin/sh")
        .arg(&script_path)
        .arg(pid.to_string())
        .arg(&staged_app)
        .arg(target_app)
        .arg(&work_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| {
            cleanup_all(&work_dir, &staged_app);
            format!("could not launch updater: {e}")
        })?;

    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sparkle_appcast_and_compares_versions() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
  <channel>
    <item>
      <title>Pronto 0.1.2004</title>
      <sparkle:version>200401</sparkle:version>
      <sparkle:shortVersionString>0.1.2004</sparkle:shortVersionString>
      <enclosure url="https://downloads.pronto.ooo/mac/releases/200401/Pronto-0.1.2004.dmg" length="12345" type="application/octet-stream"/>
    </item>
  </channel>
</rss>"#;
        let parsed = parse_appcast(xml).expect("appcast item");
        assert_eq!(parsed.version, "0.1.2004");
        assert_eq!(parsed.build, 200401);
        assert_eq!(
            parsed.download_url,
            "https://downloads.pronto.ooo/mac/releases/200401/Pronto-0.1.2004.dmg"
        );

        assert!(is_newer("0.1.2004", 200401, "0.1.0", 1));
        assert!(is_newer("0.1.2004", 200401, "0.1.2003", 200301));
        assert!(is_newer("0.1.2004", 200402, "0.1.2004", 200401));
        assert!(!is_newer("0.1.2004", 200401, "0.1.2004", 200401));
        assert!(!is_newer("0.1.2004", 200401, "0.2.0", 1));
    }

    #[test]
    fn resolves_app_bundle_path_and_finds_preferred_app() {
        let exe = std::path::Path::new("/Applications/Pronto.app/Contents/MacOS/zo-feed");
        assert_eq!(
            app_bundle_from_exe(exe).as_deref(),
            Some(std::path::Path::new("/Applications/Pronto.app"))
        );
        assert_eq!(
            app_bundle_from_exe(std::path::Path::new("/usr/local/bin/zo-feed")),
            None
        );

        let dir = std::env::temp_dir().join(format!(
            "pronto-find-app-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Other.app")).unwrap();
        std::fs::create_dir_all(dir.join("Pronto.app")).unwrap();
        assert_eq!(
            find_app_in_dir(&dir, Some("Pronto.app")),
            Some(dir.join("Pronto.app"))
        );
        assert_eq!(
            find_app_in_dir(&dir, Some("Missing.app")),
            Some(dir.join("Other.app"))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
