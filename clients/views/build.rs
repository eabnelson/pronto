use std::{env, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-env-changed=ZO_FEED_STANDALONE");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rustc-check-cfg=cfg(personal_client)");
    let Ok(name) = env::var("ZO_FEED_STANDALONE") else {
        return;
    };
    let name = name.to_ascii_lowercase();
    if matches!(name.as_str(), "feed" | "chat" | "board") {
        return;
    }
    // Compile only the selected directory. A work-in-progress view cannot break Pronto.
    assert!(
        name.starts_with(|c: char| c.is_ascii_lowercase())
            && name.len() <= 32
            && name
                .split('-')
                .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric())),
        "Invalid client directory name"
    );
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(&name)
        .join("view.rs");
    assert!(
        path.is_file(),
        "Missing clients/{name}/view.rs. Run bun run remix {name} first."
    );
    println!("cargo:rerun-if-changed={}", path.display());
    println!("cargo:rustc-env=PERSONAL_CLIENT_VIEW={}", path.display());
    println!("cargo:rustc-cfg=personal_client");
}
