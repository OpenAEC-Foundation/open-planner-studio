#![cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::Manager;

const PROGRAM: &str = "planner-cli";
const ASKED_MARKER: &str = "command-line-offered";
const WRAPPER_START: &str = "#!/bin/sh\n# Written by Open Planner Studio, which keeps it pointing at the app.\nexec ";
const WRAPPER_END: &str = "\"$@\"\n";

struct Place {
    target: PathBuf,
    script: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    folder: String,
    on_path: bool,
}

fn shell_quoted(path: &Path) -> String {
    format!("'{}'", path.display().to_string().replace('\'', r"'\''"))
}

fn wrapper(program: &Path, first_args: &str) -> String {
    format!("{WRAPPER_START}{} {first_args}{WRAPPER_END}", shell_quoted(program))
}

#[cfg(target_os = "linux")]
fn quoted_program(call: &str) -> Option<String> {
    let mut rest = call.strip_prefix('\'')?;
    let mut program = String::new();
    loop {
        let end = rest.find('\'')?;
        program.push_str(&rest[..end]);
        rest = &rest[end + 1..];
        match rest.strip_prefix("\\''") {
            Some(more) => {
                program.push('\'');
                rest = more;
            }
            None => return Some(program),
        }
    }
}

#[cfg(target_os = "linux")]
fn written_by_app(script: &str) -> bool {
    script
        .strip_prefix(WRAPPER_START)
        .and_then(quoted_program)
        .is_some_and(|program| script == wrapper(Path::new(&program), "--cli "))
}

#[cfg(target_os = "linux")]
pub fn refresh_wrapper() {
    let Some(place) = place() else { return };
    let Ok(current) = std::fs::read_to_string(&place.target) else { return };
    if current != place.script && written_by_app(&current) {
        let _ = replace_wrapper(&place);
    }
}

#[cfg(target_os = "linux")]
fn replace_wrapper(place: &Place) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut staged = place.target.clone().into_os_string();
    staged.push(format!(".{}.tmp", std::process::id()));
    let staged = PathBuf::from(staged);
    let written = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o755)
        .open(&staged)
        .and_then(|mut file| file.write_all(place.script.as_bytes()))
        .and_then(|()| std::fs::rename(&staged, &place.target));
    if written.is_err() {
        let _ = std::fs::remove_file(&staged);
    }
    written
}

#[cfg(target_os = "macos")]
fn place() -> Option<Place> {
    let app = std::env::current_exe().ok()?.canonicalize().ok()?;
    let cli = app.with_file_name(PROGRAM);
    let shown = app.to_str()?;
    let installed = shown.contains(".app/Contents/MacOS/") && !shown.contains("/AppTranslocation/") && !shown.starts_with("/Volumes/");
    (installed && cli.is_file()).then(|| Place { target: PathBuf::from("/usr/local/bin").join(PROGRAM), script: wrapper(&cli, "") })
}

#[cfg(target_os = "linux")]
fn place() -> Option<Place> {
    if std::env::var_os("OPS_DEV_INSTANCE").is_some() {
        return None;
    }
    let image = PathBuf::from(std::env::var_os("APPIMAGE")?);
    let home = PathBuf::from(std::env::var_os("HOME")?);
    let bundled = std::env::current_exe().ok()?.with_file_name(PROGRAM).is_file();
    (bundled && image.is_absolute() && image.is_file() && home.is_absolute())
        .then(|| Place { target: home.join(".local/bin").join(PROGRAM), script: wrapper(&image, "--cli ") })
}

fn path_folders() -> Vec<PathBuf> {
    std::env::var_os("PATH").map(|path| std::env::split_paths(&path).collect()).unwrap_or_default()
}

fn already_reachable(place: &Place) -> bool {
    let image_folder = std::env::var_os("APPDIR").map(PathBuf::from);
    let outside_image = |folder: &&PathBuf| image_folder.as_ref().is_none_or(|image| !folder.starts_with(image));
    place.target.symlink_metadata().is_ok()
        || (cfg!(target_os = "linux") && path_folders().iter().filter(outside_image).any(|folder| folder.join(PROGRAM).is_file()))
}

fn on_path(folder: &Path) -> bool {
    cfg!(target_os = "macos") || path_folders().iter().any(|f| f == folder)
}

#[tauri::command]
pub fn command_line_offer(app: tauri::AppHandle) -> Option<String> {
    let place = place().filter(|place| !already_reachable(place))?;
    let marker = app.path().app_config_dir().ok()?.join(ASKED_MARKER);
    if marker.exists() {
        return None;
    }
    std::fs::create_dir_all(marker.parent()?).ok()?;
    std::fs::write(&marker, b"").ok()?;
    Some(place.target.display().to_string())
}

#[tauri::command(async)]
pub fn command_line_install() -> Result<Option<Installed>, String> {
    let place = place().ok_or_else(|| "this copy of the app has no command line to install".to_string())?;
    let folder = place.target.parent().map(Path::to_path_buf).unwrap_or_default();
    if !install(&place)? {
        return Ok(None);
    }
    Ok(Some(Installed { on_path: on_path(&folder), folder: folder.display().to_string() }))
}

#[cfg(target_os = "linux")]
fn install(place: &Place) -> Result<bool, String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let folder = place.target.parent().ok_or("no folder")?;
    std::fs::create_dir_all(folder).map_err(|e| format!("{}: {e}", folder.display()))?;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o755)
        .open(&place.target)
        .map_err(|e| format!("{}: {e}", place.target.display()))?;
    file.write_all(place.script.as_bytes()).map_err(|e| format!("{}: {e}", place.target.display()))?;
    Ok(true)
}

#[cfg(target_os = "macos")]
fn install(place: &Place) -> Result<bool, String> {
    let staged = std::env::temp_dir().join(format!("{PROGRAM}-{}", std::process::id()));
    std::fs::write(&staged, &place.script).map_err(|e| format!("{}: {e}", staged.display()))?;
    let target = shell_quoted(&place.target);
    let folder = shell_quoted(place.target.parent().ok_or("no folder")?);
    let shell = format!("mkdir -p {folder} && test ! -e {target} && install -m 0755 \" & quoted form of (item 1 of argv) & \" {target}");
    let done = std::process::Command::new("osascript")
        .args(["-e", "on run argv", "-e", &format!("do shell script \"{shell}\" with administrator privileges"), "-e", "end run"])
        .arg(&staged)
        .output();
    let _ = std::fs::remove_file(&staged);
    let done = done.map_err(|e| format!("osascript: {e}"))?;
    if done.status.success() {
        return Ok(true);
    }
    let error = String::from_utf8_lossy(&done.stderr).trim().to_string();
    if error.contains("(-128)") { Ok(false) } else { Err(error) }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn place() -> Option<Place> {
    None
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn install(_place: &Place) -> Result<bool, String> {
    Err("this copy of the app has no command line to install".to_string())
}
