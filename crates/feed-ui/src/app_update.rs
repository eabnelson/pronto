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
}
