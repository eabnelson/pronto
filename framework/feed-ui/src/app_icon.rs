//! Desktop app icon preference (`Light` black-on-white, `Dark` white-on-black, and `Next`
//! white-on-blue for the Pronto Next pre-release bundle).
//!
//! On macOS, switching the icon immediately updates the Dock and App Switcher via
//! `rune::set_app_icon_choice` and persists the choice under
//! `~/Library/Application Support/Pronto/app-icon` (or `app-icon-next` for Pronto Next).

/// User-selectable desktop Dock / App Switcher icon theme.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum AppIconStyle {
    /// Black Pronto mark on a white squircle tile.
    #[default]
    Light,
    /// White Pronto mark on a dark obsidian squircle tile.
    Dark,
    /// White Pronto mark on a blue squircle tile (default for Pronto Next).
    Next,
}

impl AppIconStyle {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Next => "next",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "light" | "white" => Some(Self::Light),
            "dark" | "black" => Some(Self::Dark),
            "next" | "blue" => Some(Self::Next),
            _ => None,
        }
    }
}

#[cfg(target_os = "macos")]
const ICON_LIGHT_PNG: &[u8] = include_bytes!("../assets/app-icon-light.png");

#[cfg(target_os = "macos")]
const ICON_DARK_PNG: &[u8] = include_bytes!("../assets/app-icon-dark.png");

#[cfg(target_os = "macos")]
const ICON_NEXT_PNG: &[u8] = include_bytes!("../assets/app-icon-next.png");

#[cfg(target_os = "macos")]
fn plist_string(plist: &str, key: &str) -> Option<String> {
    let needle = format!("<key>{key}</key>");
    let start = plist.find(&needle)? + needle.len();
    let rest = &plist[start..];
    let s_open = rest.find("<string>")? + "<string>".len();
    let s_end = rest[s_open..].find("</string>")?;
    Some(rest[s_open..s_open + s_end].trim().to_owned())
}

/// Returns `true` when running inside the `Pronto Next.app` bundle (`dev.zofeed.mac.next`)
/// or when `ZO_FEED_CHANNEL=next` is set.
pub fn is_next_channel() -> bool {
    #[cfg(target_os = "macos")]
    {
        if std::env::var("ZO_FEED_CHANNEL")
            .ok()
            .is_some_and(|v| v.eq_ignore_ascii_case("next"))
        {
            return true;
        }
        if let Ok(exe) = std::env::current_exe()
            && let Some(plist_path) = exe
                .parent()
                .and_then(|p| p.parent())
                .map(|p| p.join("Info.plist"))
            && let Ok(xml) = std::fs::read_to_string(plist_path)
            && let Some(id) = plist_string(&xml, "CFBundleIdentifier")
        {
            return id.ends_with(".next");
        }
    }
    false
}

#[cfg(target_os = "macos")]
fn in_app_bundle() -> bool {
    std::env::current_exe().ok().is_some_and(|p| {
        p.components()
            .any(|c| c.as_os_str().to_string_lossy().ends_with(".app"))
    })
}

#[cfg(target_os = "macos")]
fn pref_path() -> Option<std::path::PathBuf> {
    let home = std::env::var_os("HOME")?;
    let file = if is_next_channel() {
        "app-icon-next"
    } else {
        "app-icon"
    };
    Some(
        std::path::PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("Pronto")
            .join(file),
    )
}

/// Loads the saved icon style on macOS (defaults to `Next` on Pronto Next, `Light` otherwise).
pub fn load_saved() -> AppIconStyle {
    #[cfg(target_os = "macos")]
    {
        if let Some(path) = pref_path()
            && let Ok(text) = std::fs::read_to_string(path)
            && let Some(style) = AppIconStyle::parse(&text)
        {
            return style;
        }
        if is_next_channel() {
            return AppIconStyle::Next;
        }
    }
    AppIconStyle::Light
}

/// Persists `style` to disk on macOS.
pub fn save(style: AppIconStyle) {
    #[cfg(target_os = "macos")]
    {
        if let Some(path) = pref_path() {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(path, style.as_str());
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = style;
}

/// Applies `style` to the running macOS Dock & App Switcher icon immediately.
pub fn apply(style: AppIconStyle) {
    #[cfg(target_os = "macos")]
    {
        let choice = match style {
            AppIconStyle::Next if is_next_channel() && in_app_bundle() => rune::AppIcon::Bundle,
            AppIconStyle::Next => rune::AppIcon::Image(ICON_NEXT_PNG.to_vec()),
            AppIconStyle::Light => rune::AppIcon::Image(ICON_LIGHT_PNG.to_vec()),
            AppIconStyle::Dark => rune::AppIcon::Image(ICON_DARK_PNG.to_vec()),
        };
        let _ = rune::set_app_icon_choice(choice);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = style;
}

/// Loads the saved preference and applies it at app startup on macOS.
pub fn apply_saved() -> AppIconStyle {
    let style = load_saved();
    apply(style);
    style
}
