use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

pub fn normalized(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

pub fn absolute(path: &str, cwd: &Path, home: Option<&Path>) -> PathBuf {
    let named = match (path.strip_prefix('~'), home) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => cwd.join(path),
    };
    normalized(&named)
}

fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path,
    }
}

pub fn real(path: &Path) -> std::io::Result<PathBuf> {
    fs::canonicalize(path).map(plain)
}

pub fn through_real_folder(path: PathBuf) -> PathBuf {
    match (path.parent().map(real), path.file_name()) {
        (Some(Ok(folder)), Some(name)) => folder.join(name),
        _ => path,
    }
}

pub struct Scope {
    folders: Vec<PathBuf>,
}

impl Scope {
    pub fn around(files: &[PathBuf]) -> Result<Self, String> {
        let mut folders = Vec::new();
        for file in files {
            let folder = file
                .parent()
                .ok_or_else(|| format!("'{}' is not a file in a folder.", file.display()))?;
            let found = real(folder).map_err(|e| match e.kind() {
                ErrorKind::NotFound => format!(
                    "The folder of '{}' does not exist: make it first.",
                    file.display()
                ),
                _ => format!("The folder of '{}' cannot be used: {e}", file.display()),
            })?;
            if !found.is_dir() {
                return Err(format!("'{}' is not a folder.", found.display()));
            }
            if !folders.contains(&found) {
                folders.push(found);
            }
        }
        Ok(Self { folders })
    }

    pub fn folders(&self) -> Vec<String> {
        self.folders
            .iter()
            .map(|folder| folder.display().to_string())
            .collect()
    }

    fn outside(&self, path: &str) -> String {
        let named = if self.folders.is_empty() {
            "no files were named".to_string()
        } else {
            self.folders()
                .iter()
                .map(|f| format!("'{f}'"))
                .collect::<Vec<_>>()
                .join(", ")
        };
        format!("Path '{path}' leads outside the folders of the files named on the command line ({named}), perhaps through a link. planner-cli reads and writes only there: name a file in that folder with --in, --out or a file path in a step.")
    }

    pub fn file(&self, path: &str) -> Result<PathBuf, String> {
        self.place(path, &self.folders())
    }

    pub fn place(&self, path: &str, within: &[String]) -> Result<PathBuf, String> {
        let asked = normalized(Path::new(path));
        if !asked.is_absolute() {
            return Err(format!("Path '{path}' is not absolute."));
        }
        let mut existing = asked.as_path();
        let mut missing = Vec::new();
        let found = loop {
            match real(existing) {
                Ok(found) => break found,
                Err(e) if e.kind() == ErrorKind::NotFound => {
                    if fs::symlink_metadata(existing).is_ok() {
                        return Err(format!("Path '{path}' contains a link that points to nothing. planner-cli refuses it, because writing there would create a file wherever the link points."));
                    }
                    let (Some(name), Some(parent)) = (existing.file_name(), existing.parent())
                    else {
                        return Err(self.outside(path));
                    };
                    missing.push(name);
                    existing = parent;
                }
                Err(e) => return Err(format!("{path}: {e}")),
            }
        };
        let found = missing
            .iter()
            .rev()
            .fold(found, |found, name| found.join(name));
        let holds = |folder: &Path| found.starts_with(folder) && found != folder;
        if self.folders.contains(&found) {
            return Err(format!("Path '{path}' is a folder, not a file in it."));
        }
        if self.folders.iter().any(|folder| holds(folder))
            && within.iter().any(|folder| holds(Path::new(folder)))
        {
            Ok(found)
        } else {
            Err(self.outside(path))
        }
    }
}

pub fn folder(path: &str) -> Value {
    let Ok(found) = real(Path::new(path)) else {
        return json!("missing");
    };
    match fs::metadata(&found) {
        Ok(info) if info.is_dir() => {
            json!({ "real": found.display().to_string(), "key": key(&found, &info) })
        }
        Ok(_) => json!("not-a-folder"),
        Err(_) => json!("missing"),
    }
}

#[cfg(unix)]
fn key(path: &Path, info: &fs::Metadata) -> String {
    use std::os::unix::fs::MetadataExt;
    format!("{}|{}|{}", path.display(), info.dev(), info.ino())
}

#[cfg(not(unix))]
fn key(path: &Path, _info: &fs::Metadata) -> String {
    path.display().to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stat {
    is_file: bool,
    size: f64,
    mtime_ms: f64,
    dev: Option<f64>,
    ino: Option<f64>,
}

const SAFE: u64 = (1 << 53) - 1;

fn safe(n: u64) -> Option<f64> {
    (n <= SAFE).then_some(n as f64)
}

#[cfg(unix)]
fn identity(info: &fs::Metadata) -> (Option<f64>, Option<f64>) {
    use std::os::unix::fs::MetadataExt;
    (safe(info.dev()), safe(info.ino()))
}

#[cfg(not(unix))]
fn identity(_info: &fs::Metadata) -> (Option<f64>, Option<f64>) {
    (None, None)
}

pub fn stat(found: &Path) -> Result<Option<Stat>, String> {
    let info = match fs::metadata(found) {
        Ok(info) => info,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{}: {e}", found.display())),
    };
    let mtime_ms = info
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0);
    let (dev, ino) = identity(&info);
    Ok(Some(Stat {
        is_file: info.is_file(),
        size: info.len() as f64,
        mtime_ms,
        dev,
        ino,
    }))
}

#[derive(Default)]
pub struct Staged(HashSet<PathBuf>);

fn random_hex() -> Result<String, String> {
    let mut bytes = [0u8; 6];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

impl Staged {
    pub fn stage(&mut self, found: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
        let folder = found
            .parent()
            .ok_or_else(|| format!("'{}' is not in a folder.", found.display()))?;
        fs::create_dir_all(folder).map_err(|e| format!("{}: {e}", folder.display()))?;
        let staged = folder.join(format!(".{}.planner-save.tmp", random_hex()?));
        let failed = |e: std::io::Error| format!("{}: {e}", staged.display());
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staged)
            .map_err(failed)?;
        self.0.insert(staged.clone());
        let written = file
            .write_all(bytes)
            .and_then(|()| match fs::metadata(found) {
                Ok(before) => file.set_permissions(before.permissions()),
                Err(_) => Ok(()),
            });
        if let Err(e) = written.and_then(|()| file.sync_all()) {
            self.discard(&staged);
            return Err(failed(e));
        }
        Ok(staged)
    }

    pub fn discard(&mut self, staged: &Path) {
        if self.0.remove(staged) {
            _ = fs::remove_file(staged);
        }
    }

    pub fn place(&mut self, staged: &Path, found: &Path, exclusive: bool) -> Result<bool, String> {
        if !self.0.contains(staged) || staged.parent() != found.parent() {
            return Err(format!(
                "'{}' was not staged for '{}'.",
                staged.display(),
                found.display()
            ));
        }
        let failed = |e: std::io::Error| format!("{}: {e}", found.display());
        let placed = if exclusive {
            match fs::hard_link(staged, found) {
                Ok(()) => Ok(true),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(false),
                Err(_) if !found.exists() => {
                    fs::rename(staged, found).map(|()| true).map_err(failed)
                }
                Err(e) => Err(failed(e)),
            }
        } else {
            fs::rename(staged, found).map(|()| true).map_err(failed)
        };
        self.discard(staged);
        let placed = placed?;
        if placed {
            sync_folder(found)?;
        }
        Ok(placed)
    }
}

#[cfg(unix)]
fn sync_folder(found: &Path) -> Result<(), String> {
    let folder = found.parent().unwrap_or(found);
    fs::File::open(folder).and_then(|dir| dir.sync_all()).map_err(|e| format!("'{}' was saved, but synchronizing its folder failed, so it may not survive a crash: {e}", found.display()))
}

#[cfg(not(unix))]
fn sync_folder(_found: &Path) -> Result<(), String> {
    Ok(())
}
