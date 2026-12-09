//! Desktop app icon preference (`Light` black-on-white vs `Dark` white-on-black).
//!
//! On macOS, switching the icon immediately updates the Dock and App Switcher via
//! `rune::set_app_icon_choice` and persists the choice under
//! `~/Library/Application Support/Pronto/app-icon`.

/// User-selectable desktop Dock / App Switcher icon theme.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum AppIconStyle {
    /// Black Pronto mark on a white squircle tile.
    #[default]
    Light,
    /// White Pronto mark on a dark obsidian squircle tile.
    Dark,
}

impl AppIconStyle {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "light" | "white" => Some(Self::Light),
            "dark" | "black" => Some(Self::Dark),
            _ => None,
        }
    }
}

#[cfg(target_os = "macos")]
const ICON_LIGHT_PNG: &[u8] = include_bytes!("../assets/app-icon-light.png");

#[cfg(target_os = "macos")]
const ICON_DARK_PNG: &[u8] = include_bytes!("../assets/app-icon-dark.png");

#[cfg(target_os = "macos")]
fn pref_path() -> Option<std::path::PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(
        std::path::PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("Pronto")
            .join("app-icon"),
    )
}

/// Loads the saved icon style on macOS (defaults to `Light` when unset).
pub fn load_saved() -> AppIconStyle {
    #[cfg(target_os = "macos")]
    {
        if let Some(path) = pref_path()
            && let Ok(text) = std::fs::read_to_string(path)
            && let Some(style) = AppIconStyle::parse(&text)
        {
            return style;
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
        let bytes = match style {
            AppIconStyle::Light => ICON_LIGHT_PNG.to_vec(),
            AppIconStyle::Dark => ICON_DARK_PNG.to_vec(),
        };
        let _ = rune::set_app_icon_choice(rune::AppIcon::Image(bytes));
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
