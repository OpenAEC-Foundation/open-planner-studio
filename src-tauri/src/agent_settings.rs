use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

const APP: &str = "planner";
const SETTINGS: &str = "agents.json";
const PROGRAM: &str = "program.json";
const LAUNCHER: &str = "launcher";
const LAUNCHER_GONE_AFTER: Duration = Duration::from_secs(600);
pub const AI_LAUNCH_FLAG: &str = "--ai";
pub const AI_LAUNCH_EVENT: &str = "ops://ai-launch";

fn openaec_base() -> Option<PathBuf> {
    let var = |name: &str| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    if cfg!(windows) {
        var("APPDATA")
            .or_else(|| var("USERPROFILE").map(|h| h.join("AppData").join("Roaming")))
            .map(|d| d.join("OpenAEC"))
    } else if cfg!(target_os = "macos") {
        var("HOME").map(|h| h.join("Library/Application Support/OpenAEC"))
    } else {
        var("XDG_CONFIG_HOME")
            .filter(|d| d.is_absolute())
            .or_else(|| var("HOME").map(|h| h.join(".config")))
            .map(|d| d.join("openaec"))
    }
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum ReadText {
    Text { text: String },
    Missing,
    Unreadable,
}

fn read_text(path: &Path) -> ReadText {
    match std::fs::read_to_string(path) {
        Ok(text) => ReadText::Text { text },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => ReadText::Missing,
        Err(_) => ReadText::Unreadable,
    }
}

fn written_lately(path: &Path) -> bool {
    let written = std::fs::metadata(path).and_then(|m| m.modified());
    written.is_ok_and(|at| {
        at.elapsed()
            .map_or(true, |since| since < LAUNCHER_GONE_AFTER)
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentFiles {
    own: ReadText,
    launcher: ReadText,
    launcher_program_exists: bool,
    launcher_written_lately: bool,
}

fn chosen_folders(own: &ReadText, launcher: &ReadText) -> Vec<String> {
    let parse = |file: &ReadText| match file {
        ReadText::Text { text } => serde_json::from_str::<serde_json::Value>(text).ok(),
        _ => None,
    };
    let mut entries = Vec::new();
    entries.extend(parse(own));
    entries.extend(
        parse(launcher).and_then(|file| file.get("apps").and_then(|apps| apps.get(APP)).cloned()),
    );
    let mut folders = Vec::new();
    for entry in &entries {
        for key in ["readFolder", "writeFolder"] {
            if let Some(folder) = entry
                .get(key)
                .and_then(|value| value.as_str())
                .map(str::trim)
                .filter(|f| !f.is_empty())
            {
                folders.push(folder.to_owned());
            }
        }
    }
    folders
}

fn expand_home(folder: &str, home: Option<&Path>) -> PathBuf {
    match (folder.strip_prefix('~'), home) {
        (Some(rest), Some(home))
            if rest.is_empty() || rest.starts_with('/') || rest.starts_with('\\') =>
        {
            home.join(rest.trim_start_matches(|c: char| c == '/' || c == '\\'))
        }
        _ => PathBuf::from(folder),
    }
}

static ALLOWED_FOLDERS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

fn allow_chosen_folders(app: &tauri::AppHandle, own: &ReadText, launcher: &ReadText) {
    use tauri_plugin_fs::FsExt;
    let Some(scope) = app.try_fs_scope() else {
        return;
    };
    let home = app.path().home_dir().ok();
    let documents = app
        .path()
        .document_dir()
        .ok()
        .or_else(|| home.as_ref().map(|h| h.join("Documents")));
    let chosen = chosen_folders(own, launcher)
        .into_iter()
        .map(|folder| expand_home(&folder, home.as_deref()));
    let Ok(mut allowed) = ALLOWED_FOLDERS.lock() else {
        return;
    };
    for folder in chosen
        .chain(documents)
        .filter(|folder| folder.is_absolute())
    {
        if allowed.contains(&folder) {
            continue;
        }
        if scope.allow_directory(&folder, true).is_ok() {
            allowed.push(folder);
        }
    }
}

#[tauri::command]
pub fn agent_settings_files(app: tauri::AppHandle) -> AgentFiles {
    let Some(base) = openaec_base() else {
        return AgentFiles {
            own: ReadText::Missing,
            launcher: ReadText::Missing,
            launcher_program_exists: false,
            launcher_written_lately: false,
        };
    };
    let launcher_path = base.join(LAUNCHER).join(SETTINGS);
    let launcher = read_text(&launcher_path);
    let launcher_program_exists = match &launcher {
        ReadText::Text { text } => serde_json::from_str::<serde_json::Value>(text)
            .ok()
            .and_then(|file| {
                file.get("launcher")
                    .and_then(|p| p.as_str())
                    .map(|p| Path::new(p).exists())
            })
            .unwrap_or(false),
        _ => false,
    };
    let own = read_text(&base.join(APP).join(SETTINGS));
    allow_chosen_folders(&app, &own, &launcher);
    AgentFiles {
        own,
        launcher,
        launcher_program_exists,
        launcher_written_lately: written_lately(&launcher_path),
    }
}

fn replace(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| std::io::Error::other("no folder"))?;
    std::fs::create_dir_all(dir)?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, bytes)?;
    std::fs::rename(&temporary, path)
}

#[tauri::command]
pub fn agent_settings_save(text: String) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if !value.is_object() {
        return Err("The settings are a JSON object.".into());
    }
    let base = openaec_base().ok_or("There is no settings folder for OpenAEC on this computer.")?;
    replace(&base.join(APP).join(SETTINGS), text.as_bytes()).map_err(|e| e.to_string())
}

fn this_program() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::current_exe().ok())
}

pub fn remember_program() {
    if std::env::var_os("OPS_DEV_INSTANCE").is_some() {
        return;
    }
    let (Some(base), Some(program)) = (openaec_base(), this_program()) else {
        return;
    };
    let file =
        serde_json::json!({ "version": 1, "program": program, "launchFlag": AI_LAUNCH_FLAG });
    let _ = replace(&base.join(APP).join(PROGRAM), file.to_string().as_bytes());
}

#[derive(Default)]
pub struct AiLaunch(AtomicBool);

impl AiLaunch {
    pub fn from_args<I: IntoIterator<Item = S>, S: AsRef<std::ffi::OsStr>>(args: I) -> Self {
        Self(AtomicBool::new(
            args.into_iter().any(|arg| arg.as_ref() == AI_LAUNCH_FLAG),
        ))
    }
}

pub fn offer_ai_launch<S: AsRef<str>>(app: &tauri::AppHandle, argv: &[S]) {
    if argv.iter().any(|arg| arg.as_ref() == AI_LAUNCH_FLAG) {
        app.state::<AiLaunch>().0.store(true, Ordering::SeqCst);
        let _ = app.emit(AI_LAUNCH_EVENT, ());
    }
}

#[tauri::command]
pub fn take_ai_launch(state: tauri::State<'_, AiLaunch>) -> bool {
    state.0.swap(false, Ordering::SeqCst)
}
