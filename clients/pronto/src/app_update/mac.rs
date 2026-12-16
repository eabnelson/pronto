//! No network activity on the launch path. Only a complete, verified bundle
//! becomes visible to a later process, and the final exchange is atomic.
use super::{AvailableUpdate, is_newer, plist_string};
use rustix::fs::{CWD, RenameFlags, renameat_with};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    os::unix::{
        fs::{DirBuilderExt, MetadataExt},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const BUNDLE: &str = "dev.zofeed.mac";
const EXE: &str = "Contents/MacOS/Pronto";
type Result<T> = std::result::Result<T, &'static str>;

fn target() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let app = exe.ancestors().nth(3)?;
    (app.extension()? == "app" && app.join(EXE) == exe).then(|| app.to_owned())
}

fn version(app: &Path) -> Option<(String, u64)> {
    let plist = fs::read_to_string(app.join("Contents/Info.plist")).ok()?;
    if plist_string(&plist, "CFBundleIdentifier")? != BUNDLE {
        return None;
    }
    Some((
        plist_string(&plist, "CFBundleShortVersionString")?,
        plist_string(&plist, "CFBundleVersion")?.parse().ok()?,
    ))
}

pub(super) fn installed_version() -> Option<(String, u64)> {
    version(&target()?)
}

fn cache(app: &Path) -> Option<PathBuf> {
    let key = Sha256::digest(app.as_os_str().as_encoded_bytes());
    Some(
        std::env::home_dir()?
            .join("Library/Caches")
            .join(BUNDLE)
            .join("updates")
            .join(format!("{key:x}")),
    )
}

fn lock(dir: &Path) -> Result<File> {
    let file = File::options()
        .create(true)
        .append(true)
        .open(dir.join("lock"))
        .map_err(|_| "Cannot write to the update cache.")?;
    file.try_lock()
        .map_err(|_| "An update is already in progress.")?;
    Ok(file)
}

fn run(cmd: &mut Command, error: &'static str) -> Result<()> {
    if cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
    {
        Ok(())
    } else {
        Err(error)
    }
}

// The Apple Developer ID belongs to the installed app, never to feed metadata.
fn signer(app: &Path) -> Result<String> {
    let output = Command::new("/usr/bin/codesign")
        .arg("-dv")
        .arg(app)
        .output()
        .map_err(|_| "Cannot check app identity.")?;
    let team = std::str::from_utf8(&output.stderr)
        .ok()
        .and_then(|s| s.lines().find_map(|l| l.strip_prefix("TeamIdentifier=")))
        .filter(|s| {
            s.len() == 10
                && s.bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        })
        .ok_or("Install the signed Mac release to enable updates.")?;
    Ok(format!(
        r#"anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "{team}" and notarized"#
    ))
}

fn verify(path: &Path, signer: &str, bundle: bool) -> Result<()> {
    let mut cmd = Command::new("/usr/bin/codesign");
    cmd.args(["--verify", "--strict"]);
    let mut requirement = signer.to_owned();
    if bundle {
        if path.is_symlink()
            || !path.join(EXE).is_file()
            || !path.join("Contents/Helpers/pronto-channel").is_file()
        {
            return Err("Incomplete Mac update.");
        }
        cmd.arg("--deep");
        requirement.push_str(&format!(r#" and identifier "{BUNDLE}""#));
    }
    run(
        cmd.arg(format!("-R={requirement}")).arg(path),
        "The update failed signature or notarization checks.",
    )
}

fn download(url: &str, dest: &Path, limit: &str) -> Result<()> {
    run(
        Command::new("/usr/bin/curl")
            .args([
                "-q",
                "-fsSL",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--retry",
                "2",
                "--connect-timeout",
                "15",
                "--max-time",
                "600",
                "--max-filesize",
                limit,
                "-o",
            ])
            .arg(dest)
            .arg(url),
        "Could not download the update.",
    )
}

fn verify_checksum(dmg: &Path, checksum: &Path) -> Result<()> {
    let error = "The update checksum did not match.";
    let mut input = File::open(dmg).map_err(|_| error)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut input, &mut hash).map_err(|_| error)?;
    let expected = format!("{:x}  Pronto.dmg\n", hash.finalize());
    if fs::read_to_string(checksum).map_err(|_| error)? != expected {
        return Err(error);
    }
    Ok(())
}

pub(super) fn prepare(update: &AvailableUpdate) -> Result<()> {
    let app = target().ok_or("Launch the installed Mac app to update.")?;
    let dir = cache(&app).ok_or("Cannot locate the update cache.")?;
    prepare_in(&app, &dir, update)
}

fn prepare_in(app: &Path, dir: &Path, update: &AvailableUpdate) -> Result<()> {
    if !update.stable() {
        return Err("Invalid Mac release.");
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
        .map_err(|_| "Cannot create the update cache.")?;
    let _guard = lock(dir)?;
    let signer = signer(app)?;
    verify(app, &signer, true)?;
    let parent = app.parent().ok_or("Cannot locate the install folder.")?;
    let install = "Move Pronto to a writable Applications folder on your startup disk.";
    if app.metadata().map_err(|_| install)?.dev() != dir.metadata().map_err(|_| install)?.dev()
        || tempfile::tempfile_in(parent).is_err()
    {
        return Err(install);
    }
    // A quit during curl or extraction can leave a private scratch directory.
    // Ignore fresh ones while any detached copying process finishes.
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with("partial-")
                && entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|m| m.elapsed().ok())
                    .is_some_and(|age| age.as_secs() > 3600)
            {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    let work = scratch(dir)?;
    let dmg = work.path().join("Pronto.dmg");
    let checksum = work.path().join("Pronto.dmg.sha256");
    download(
        &format!("{}.sha256", update.download_url),
        &checksum,
        "1024",
    )?;
    download(&update.download_url, &dmg, "536870912")?;
    verify_checksum(&dmg, &checksum)?;
    stage(app, dir, &dmg, update, &signer)
}

fn scratch(dir: &Path) -> Result<tempfile::TempDir> {
    tempfile::Builder::new()
        .prefix("partial-")
        .tempdir_in(dir)
        .map_err(|_| "Cannot stage the update.")
}

fn stage(app: &Path, dir: &Path, dmg: &Path, update: &AvailableUpdate, signer: &str) -> Result<()> {
    verify(dmg, signer, false)?;
    let work = scratch(dir)?;
    let staged = work.path().join("Pronto.app");
    // The shell owns the mount so it also detaches if Pronto quits during the copy.
    run(Command::new("/bin/sh").args(["-ec", r#"
        /usr/bin/hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$2" "$1"
        trap '/usr/bin/hdiutil detach -quiet "$2" || /usr/bin/hdiutil detach -force -quiet "$2"' EXIT
        /usr/bin/ditto "$2/Pronto.app" "$3"
    "#, "stage"]).arg(dmg).arg(work.path().join("mnt")).arg(&staged), "Could not unpack the Mac update.")?;
    verify(&staged, signer, true)?;
    let (v, b) = version(app).ok_or("Cannot read the installed version.")?;
    if version(&staged) != Some((update.version.clone(), update.build))
        || !is_newer(&update.version, update.build, &v, b)
    {
        return Err("Unexpected Mac update version.");
    }
    let pending = dir.join("ready.app");
    if pending.exists() {
        exchange(&staged, &pending)
    } else {
        fs::rename(staged, pending).map_err(|_| "Cannot save the prepared update.")
    }
}

fn exchange(a: &Path, b: &Path) -> Result<()> {
    renameat_with(CWD, a, CWD, b, RenameFlags::EXCHANGE)
        .map_err(|_| "Cannot replace Pronto. Check Applications permissions.")
}

fn activate(app: &Path, pending: &Path, launch: impl FnOnce() -> std::io::Error) -> Result<()> {
    let (v, b) = version(app).ok_or("Cannot read the installed version.")?;
    let (next, build) = version(pending).ok_or("Cannot read the prepared update.")?;
    if !is_newer(&next, build, &v, b) || build <= b {
        return Err("The update is no longer needed.");
    }
    let requirement = signer(app)?;
    verify(app, &requirement, true)?;
    verify(pending, &requirement, true)?;
    exchange(app, pending)?;
    // A successful exec never returns. Preserve the original if exec fails.
    let _ = launch();
    exchange(app, pending)?;
    Err("Could not start the new version.")
}

pub fn apply_on_launch() {
    let Some(app) = target() else { return };
    let Some(dir) = cache(&app) else { return };
    let pending = dir.join("ready.app");
    if !pending.exists() {
        return;
    }
    let Ok(_guard) = lock(&dir) else { return };
    // Keep the launch PID and arguments, including pending macOS open events.
    // The new process sees the previous version in ready.app and discards it.
    let original = version(&app);
    let _ = activate(&app, &pending, || {
        Command::new(app.join(EXE))
            .args(std::env::args_os().skip(1))
            .exec()
    });
    if original.is_some() && version(&app) == original {
        let _ = fs::remove_dir_all(pending);
    }
}

pub(super) fn restart() -> std::result::Result<(), String> {
    let app = target().ok_or("Could not locate the running app.")?;
    Command::new("/bin/sh")
        .args([
            "-c",
            r#"
        while kill -0 "$1" 2>/dev/null; do /bin/sleep 0.1; done
        /usr/bin/open "$2"
    "#,
            "restart",
        ])
        .arg(std::process::id().to_string())
        .arg(app)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Quit and reopen Pronto to install the update.")?;
    feed_ui::stop_all_relays();
    std::process::exit(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_or_changed_downloads_are_rejected() {
        let work = tempfile::tempdir().unwrap();
        let file = work.path().join("Pronto.dmg");
        let checksum = file.with_extension("dmg.sha256");
        fs::write(&file, b"sample").unwrap();
        fs::write(
            &checksum,
            format!("{:x}  Pronto.dmg\n", Sha256::digest(b"sample")),
        )
        .unwrap();
        verify_checksum(&file, &checksum).unwrap();
        fs::write(&file, b"changed").unwrap();
        assert!(verify_checksum(&file, &checksum).is_err());
        let _guard = lock(work.path()).unwrap();
        assert!(lock(work.path()).is_err());
    }

    #[test]
    fn invalid_bundles_cannot_replace_the_installed_app() {
        let work = tempfile::tempdir().unwrap();
        let app = work.path().join("Pronto.app");
        let pending = work.path().join("ready.app");
        for (path, build) in [(&app, 234501), (&pending, 234601)] {
            fs::create_dir_all(path.join("Contents")).unwrap();
            fs::write(path.join("Contents/Info.plist"), format!(
                "<key>CFBundleIdentifier</key><string>{BUNDLE}</string><key>CFBundleShortVersionString</key><string>0.1.{}</string><key>CFBundleVersion</key><string>{build}</string>", build/100
            )).unwrap();
        }
        assert!(activate(&app, &pending, || panic!("unverified launch")).is_err());
        assert_eq!(version(&app).unwrap().1, 234501);
        assert_eq!(
            activate(&pending, &app, || panic!("downgrade")),
            Err("The update is no longer needed.")
        );
    }

    // Use two published, signed releases. Operate only on disposable copies.
    #[test]
    #[ignore = "requires MAC_PREVIOUS_APP and MAC_UPDATE_VERSION, optionally MAC_UPDATE_DMG"]
    fn signed_restart() {
        if let Some(child) = std::env::var_os("MAC_UPDATE_TEST_CHILD") {
            let app = PathBuf::from(child).join("Pronto.app");
            let pending = app.with_file_name("ready.app");
            activate(&app, &pending, || {
                Command::new(app.join(EXE))
                    .env("ZO_FEED_SAMPLE", "1")
                    .arg("--snap")
                    .arg(app.with_file_name("sample.png"))
                    .args(["--scene", "dark", "--settle"])
                    .exec()
            })
            .unwrap();
            panic!("exec did not launch");
        }
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("Pronto.app");
        let pending = dir.path().join("ready.app");
        run(
            Command::new("/usr/bin/ditto")
                .arg(std::env::var_os("MAC_PREVIOUS_APP").unwrap())
                .arg(&app),
            "copy",
        )
        .unwrap();
        let previous = version(&app).unwrap();
        let next = std::env::var("MAC_UPDATE_VERSION").unwrap();
        let build = next.strip_prefix("0.1.").unwrap().parse::<u64>().unwrap() * 100 + 1;
        let update = AvailableUpdate {
            version: next.clone(),
            build,
            download_url: format!(
                "https://github.com/eabnelson/pronto/releases/download/v{next}/Pronto.dmg"
            ),
        };
        if let Some(path) = std::env::var_os("MAC_UPDATE_DMG") {
            let dmg = PathBuf::from(path);
            verify_checksum(&dmg, &dmg.with_extension("dmg.sha256")).unwrap();
            stage(&app, dir.path(), &dmg, &update, &signer(&app).unwrap()).unwrap();
        } else {
            prepare_in(&app, dir.path(), &update).unwrap();
        }
        assert_eq!(version(&app).unwrap(), previous);
        assert_eq!(
            activate(&app, &pending, || {
                assert_eq!(version(&app).unwrap().1, build);
                std::io::ErrorKind::PermissionDenied.into()
            }),
            Err("Could not start the new version.")
        );
        assert_eq!(version(&app).unwrap(), previous);
        run(
            Command::new(std::env::current_exe().unwrap())
                .env("MAC_UPDATE_TEST_CHILD", dir.path())
                .args([
                    "--ignored",
                    "--exact",
                    "app_update::mac::tests::signed_restart",
                ]),
            "launch",
        )
        .unwrap();
        assert!(dir.path().join("sample.png").metadata().unwrap().len() > 0);
        assert_eq!(version(&app), Some((next, build)));
        assert_eq!(version(&pending).unwrap(), previous);
    }
}
