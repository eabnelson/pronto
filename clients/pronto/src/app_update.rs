//! Stable Mac updates download in the background. Only a launch or an explicit
//! restart may replace the installed application.

#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
pub use mac::apply_on_launch;

use crate::{State, product};

#[cfg(any(target_os = "macos", test))]
/// Metadata for a newer Pronto release available to download.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AvailableUpdate {
    pub version: String,
    pub build: u64,
    pub download_url: String,
}

#[cfg(any(target_os = "macos", test))]
/// Progress state for an in-place desktop app update.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum UpdateInstallState {
    #[default]
    Idle,
    Downloading,
    Ready,
    Installing,
    Failed(String),
}

#[cfg(any(target_os = "macos", test))]
impl UpdateInstallState {
    pub fn is_busy(&self) -> bool {
        matches!(self, Self::Downloading | Self::Installing)
    }
}

#[cfg(any(target_os = "macos", test))]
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
        let Some(download_url) = extract_enclosure_url(item) else {
            continue;
        };
        let candidate = AvailableUpdate {
            version,
            build,
            download_url,
        };
        let replace = match &best {
            None => true,
            Some(prev) => is_newer(
                &candidate.version,
                candidate.build,
                &prev.version,
                prev.build,
            ),
        };
        if replace {
            best = Some(candidate);
        }
    }
    best
}

#[cfg(any(target_os = "macos", test))]
fn extract_tag<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)?;
    Some(&xml[start..start + end])
}

#[cfg(any(target_os = "macos", test))]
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

#[cfg(any(target_os = "macos", test))]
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

#[cfg(any(target_os = "macos", test))]
/// Returns `true` when `(remote_version, remote_build)` is strictly newer than
/// `(local_version, local_build)`.
pub fn is_newer(
    remote_version: &str,
    remote_build: u64,
    local_version: &str,
    local_build: u64,
) -> bool {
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

#[cfg(any(target_os = "ios", test))]
/// Metadata for a newer TestFlight build available on iOS.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IosUpdate {
    pub version: String,
    pub build: u64,
    pub url: String,
}

#[cfg(any(target_os = "ios", test))]
/// Parses `https://pronto.ooo/download/ios.json` (`{"version":"0.1.2010","build":201001,"url":"https://testflight.apple.com/join/..."}`).
/// Strictly requires a `https://testflight.apple.com/` URL and `build > current_build`.
pub fn parse_ios_build_feed(json_str: &str, current_build: u64) -> Option<IosUpdate> {
    let value: serde_json::Value = serde_json::from_str(json_str).ok()?;
    let build = value.get("build")?.as_u64()?;
    if build <= current_build {
        return None;
    }
    let version = value
        .get("version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("build {build}"));
    let url = value
        .get("url")
        .or_else(|| value.get("link"))?
        .as_str()?
        .trim();
    if !url.starts_with("https://testflight.apple.com/") {
        return None;
    }
    Some(IosUpdate {
        version,
        build,
        url: url.to_owned(),
    })
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn plist_string(plist: &str, key: &str) -> Option<String> {
    let needle = format!("<key>{key}</key>");
    let start = plist.find(&needle)? + needle.len();
    let rest = &plist[start..];
    let s_open = rest.find("<string>")? + "<string>".len();
    let s_end = rest[s_open..].find("</string>")?;
    Some(rest[s_open..s_open + s_end].trim().to_owned())
}

#[cfg(target_os = "ios")]
fn installed_ios_build() -> Option<u64> {
    if let Some(build) = feed_ui::push::app_build_number() {
        return Some(build);
    }
    let exe = std::env::current_exe().ok()?;
    let plist_path = exe.parent()?.join("Info.plist");
    let plist = std::fs::read_to_string(plist_path).ok()?;
    plist_string(&plist, "CFBundleVersion")?.parse().ok()
}

#[cfg(target_os = "ios")]
pub fn check_for_ios_updates(s: &State) {
    use std::{sync::Once, time::Duration};
    static START: Once = Once::new();
    let (Some(handle), Some(current_build)) = (s.handle.clone(), installed_ios_build()) else {
        return;
    };
    START.call_once(|| {
        std::thread::spawn(move || {
            loop {
                let ui = handle.clone();
                // Never derive update links from a workspace or custom gateway.
                feed_client::fetch_bytes("https://pronto.ooo/download/ios.json", move |res| {
                    let Ok(bytes) = res else { return };
                    let Some(update) = std::str::from_utf8(&bytes)
                        .ok()
                        .and_then(|txt| parse_ios_build_feed(txt, current_build))
                    else {
                        return;
                    };
                    ui.update(move |s, _| {
                        product(s).ios_update = Some(update);
                    });
                });
                std::thread::sleep(Duration::from_secs(4 * 60 * 60));
            }
        });
    });
}

#[cfg(any(target_os = "macos", test))]
impl AvailableUpdate {
    fn stable(&self) -> bool {
        let Some(patch) = self
            .version
            .strip_prefix("0.1.")
            .and_then(|s| s.parse::<u32>().ok())
        else {
            return false;
        };
        patch >= 2006
            && self.version == format!("0.1.{patch}")
            && self.build == u64::from(patch) * 100 + 1
            && self.download_url
                == format!(
                    "https://github.com/eabnelson/pronto/releases/download/v{}/Pronto.dmg",
                    self.version
                )
    }
}

#[cfg(target_os = "macos")]
pub fn check_for_updates(s: &State) {
    use std::{sync::Once, time::Duration};
    static START: Once = Once::new();
    if rune::is_headless() || crate::app_icon::is_next_channel() {
        return;
    }
    let (Some(handle), Some(local)) = (s.handle.clone(), mac::installed_version()) else {
        return;
    };
    START.call_once(|| {
        std::thread::spawn(move || {
            loop {
                let ui = handle.clone();
                let current = local.clone();
                // Never derive executable updates from a workspace or custom gateway.
                feed_client::fetch_bytes("https://pronto.ooo/download/mac.xml", move |res| {
                    let Ok(bytes) = res else { return };
                    let Some(next) = std::str::from_utf8(&bytes).ok().and_then(parse_appcast)
                    else {
                        return;
                    };
                    if !next.stable() || !is_newer(&next.version, next.build, &current.0, current.1)
                    {
                        return;
                    }
                    ui.update(move |s, _| {
                        let app = product(s);
                        if app.update_install.is_busy()
                            || (app.update_install == UpdateInstallState::Ready
                                && app
                                    .available_update
                                    .as_ref()
                                    .is_some_and(|u| u.build >= next.build))
                        {
                            return;
                        }
                        app.available_update = Some(next);
                        app.update_install = UpdateInstallState::Idle;
                        install_update(s);
                    });
                });
                std::thread::sleep(Duration::from_secs(4 * 60 * 60));
            }
        });
    });
}

#[cfg(any(target_os = "macos", test))]
pub fn install_update(s: &mut State) {
    let app = product(s);
    let Some(update) = app.available_update.clone() else {
        return;
    };
    if app.update_install.is_busy() {
        return;
    }
    if !update.stable() {
        app.update_install = UpdateInstallState::Failed("Invalid Mac release.".into());
        return;
    }

    #[cfg(target_os = "macos")]
    {
        if app.update_install == UpdateInstallState::Ready {
            app.update_install = UpdateInstallState::Installing;
            if let Err(err) = mac::restart() {
                app.update_install = UpdateInstallState::Ready;
                s.show_notice(err);
            }
            return;
        }
        app.update_install = UpdateInstallState::Downloading;
        let Some(handle) = s.handle.clone() else {
            return;
        };
        std::thread::spawn(move || {
            let result = mac::prepare(&update);
            handle.update(move |s, _| {
                let app = product(s);
                app.update_install = match result {
                    Ok(()) => UpdateInstallState::Ready,
                    Err(message) => UpdateInstallState::Failed(message.into()),
                };
            });
        });
    }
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
    fn only_matching_stable_release_assets_can_be_staged() {
        let mut update = AvailableUpdate {
            version: "0.1.2345".into(),
            build: 234501,
            download_url:
                "https://github.com/eabnelson/pronto/releases/download/v0.1.2345/Pronto.dmg".into(),
        };
        assert!(update.stable());
        update.build += 1;
        assert!(!update.stable());
        update.build -= 1;
        for url in [
            "http://example.test/Pronto.dmg",
            "https://github.com/eabnelson/pronto/releases/download/v0.1.2344/Pronto.dmg",
            "https://example.test/Pronto.dmg",
        ] {
            update.download_url = url.into();
            assert!(!update.stable());
        }
    }

    #[test]
    fn parses_ios_build_feed_strictly() {
        let valid = r#"{"version":"0.1.2400","build":240001,"url":"https://testflight.apple.com/join/MqxUvxr3"}"#;
        let parsed = parse_ios_build_feed(valid, 239901).expect("newer TestFlight build");
        assert_eq!(parsed.version, "0.1.2400");
        assert_eq!(parsed.build, 240001);
        assert!(parse_ios_build_feed(valid, 240001).is_none());
        assert!(parse_ios_build_feed(valid, 250000).is_none());
        let bad_host = r#"{"version":"0.1.2400","build":240001,"url":"https://evil.example.test/install"}"#;
        assert!(parse_ios_build_feed(bad_host, 1).is_none());
    }
}
