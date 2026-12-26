use crate::files::real;
use serde_json::{json, Value};
use std::fs;
use std::io::{Error, ErrorKind};
use std::path::{Path, MAIN_SEPARATOR, MAIN_SEPARATOR_STR};

fn code(e: &Error) -> String {
    match e.kind() {
        ErrorKind::NotFound => "ENOENT".into(),
        ErrorKind::NotADirectory => "ENOTDIR".into(),
        ErrorKind::PermissionDenied => "EACCES".into(),
        other => other.to_string(),
    }
}

fn not_there(e: &Error) -> bool {
    matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory)
}

pub fn place() -> Value {
    let platform = if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    let home = std::env::home_dir()
        .map(|home| home.display().to_string())
        .unwrap_or_default();
    let env: serde_json::Map<String, Value> = ["APPDATA", "XDG_DATA_HOME", "OPS_MCP_DISCOVERY_DIR"]
        .into_iter()
        .filter_map(|name| {
            std::env::var(name)
                .ok()
                .map(|value| (name.to_string(), json!(value)))
        })
        .collect();
    json!({ "platform": platform, "home": home, "env": env })
}

pub fn names(dir: &Path) -> Value {
    match fs::read_dir(dir) {
        Ok(entries) => {
            json!({ "names": entries.filter_map(|entry| entry.ok()).map(|entry| entry.file_name().to_string_lossy().into_owned()).collect::<Vec<_>>() })
        }
        Err(e) => json!({ "code": code(&e) }),
    }
}

pub fn text(file: &Path) -> Value {
    match fs::read_to_string(file) {
        Ok(text) => json!({ "text": text }),
        Err(e) => json!({ "code": code(&e) }),
    }
}

fn uncertain(why: String) -> Value {
    json!({ "kind": "uncertain", "code": why })
}

pub fn identity(path: &Path) -> Value {
    if !path.is_absolute() {
        return uncertain("not an absolute path".into());
    }
    match fs::symlink_metadata(path) {
        Err(e) if not_there(&e) => missing(path),
        Err(e) => uncertain(code(&e)),
        Ok(_) => match real(path).and_then(fs::metadata) {
            Ok(_) => json!({ "kind": "file" }),
            Err(e) => uncertain(code(&e)),
        },
    }
}

fn missing(path: &Path) -> Value {
    let mut tail = Vec::new();
    let mut at = path;
    loop {
        let (Some(parent), Some(name)) = (at.parent(), at.file_name()) else {
            return uncertain("no existing parent folder".into());
        };
        tail.insert(0, name.to_string_lossy().into_owned());
        at = parent;
        match fs::symlink_metadata(at) {
            Ok(_) => break,
            Err(e) if not_there(&e) => {}
            Err(e) => return uncertain(code(&e)),
        }
    }
    let parent = match real(at) {
        Ok(parent) => parent.display().to_string(),
        Err(e) => return uncertain(code(&e)),
    };
    let base = if parent.ends_with(MAIN_SEPARATOR) {
        parent
    } else {
        format!("{parent}{MAIN_SEPARATOR}")
    };
    let key = format!("{base}{}", tail.join(MAIN_SEPARATOR_STR));
    let key = if cfg!(any(windows, target_os = "macos")) {
        key.to_lowercase()
    } else {
        key
    };
    json!({ "kind": "missing", "key": key })
}

#[cfg(unix)]
pub fn pid_state(pid: u32) -> &'static str {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return "unknown";
    };
    if unsafe { libc::kill(pid, 0) } == 0 {
        return "alive";
    }
    match Error::last_os_error().raw_os_error() {
        Some(libc::ESRCH) => "dead",
        Some(libc::EPERM) => "alive",
        _ => "unknown",
    }
}

#[cfg(windows)]
pub fn pid_state(pid: u32) -> &'static str {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn GetExitCodeProcess(process: *mut c_void, code: *mut u32) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    const QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;
    const ACCESS_DENIED: i32 = 5;
    const INVALID_PARAMETER: i32 = 87;
    unsafe {
        let process = OpenProcess(QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return match Error::last_os_error().raw_os_error() {
                Some(INVALID_PARAMETER) => "dead",
                Some(ACCESS_DENIED) => "alive",
                _ => "unknown",
            };
        }
        let mut code = 0;
        let read = GetExitCodeProcess(process, &mut code);
        CloseHandle(process);
        match (read, code) {
            (0, _) => "unknown",
            (_, STILL_ACTIVE) => "alive",
            _ => "dead",
        }
    }
}
