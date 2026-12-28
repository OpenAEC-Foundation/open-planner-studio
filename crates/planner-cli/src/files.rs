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

const SETTINGS: &str = "agents.json";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    Read,
    Write,
}

pub struct Scope {
    read: Vec<PathBuf>,
    write: Vec<PathBuf>,
    named: Vec<PathBuf>,
    assistant: bool,
}

fn existing(chosen: &[PathBuf]) -> Vec<PathBuf> {
    let mut folders = Vec::new();
    for found in chosen.iter().filter_map(|folder| real(folder).ok()) {
        if found.is_dir() && !folders.contains(&found) {
            folders.push(found);
        }
    }
    folders
}

impl Scope {
    pub fn chosen(read: &[PathBuf], write: &[PathBuf]) -> Self {
        let write = existing(write);
        let mut read = existing(read);
        read.extend(
            write
                .iter()
                .filter(|folder| !read.contains(folder))
                .cloned()
                .collect::<Vec<_>>(),
        );
        Self {
            read,
            write,
            named: Vec::new(),
            assistant: true,
        }
    }

    pub fn everywhere() -> Self {
        Self {
            read: roots(),
            write: roots(),
            named: Vec::new(),
            assistant: false,
        }
    }

    pub fn naming(mut self, file: &Path) -> Self {
        self.name(file);
        self
    }

    pub fn name(&mut self, file: &Path) {
        self.named.extend(real(file));
    }

    pub fn assistant(&self) -> bool {
        self.assistant
    }

    pub fn read(&self) -> Vec<String> {
        shown(&self.read)
    }

    pub fn write(&self) -> Vec<String> {
        shown(&self.write)
    }

    fn outside(&self, path: &str, purpose: Purpose) -> String {
        let (folders, what) = match purpose {
            Purpose::Read => (&self.read, "use"),
            Purpose::Write => (&self.write, "save to"),
        };
        let named = if folders.is_empty() {
            "none of the chosen folders exists".to_string()
        } else {
            shown(folders)
                .iter()
                .map(|f| format!("'{f}'"))
                .collect::<Vec<_>>()
                .join(", ")
        };
        format!("Path '{path}' leads outside the folders planner-cli may {what} ({named}), perhaps through a link.")
    }

    pub fn place(&self, path: &str, purpose: Purpose) -> Result<PathBuf, String> {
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
                        return Err(self.outside(path, purpose));
                    };
                    missing.push(name);
                    existing = parent;
                }
                Err(e) => return Err(format!("{path}: {e}")),
            }
        };
        let there = missing.is_empty();
        let found = missing
            .iter()
            .rev()
            .fold(found, |found, name| found.join(name));
        let folders = if purpose == Purpose::Write {
            &self.write
        } else {
            &self.read
        };
        if folders.contains(&found) {
            return Err(format!("Path '{path}' is a folder, not a file in it."));
        }
        let named = self.named.contains(&found);
        if !named && !folders.iter().any(|folder| found.starts_with(folder)) {
            return Err(self.outside(path, purpose));
        }
        if self.assistant
            && (found.ends_with(SETTINGS)
                || found
                    .ancestors()
                    .skip(1)
                    .any(|folder| folder.join(SETTINGS).exists()))
        {
            return Err(format!("Path '{path}' is in the settings of an app, where an assistant may not read or write."));
        }
        if self.assistant && there && !named {
            let links = links(&found).map_err(|e| format!("{path}: {e}"))?;
            if links > 1 {
                return Err(format!("Path '{path}' is a file with {links} hard links. planner-cli cannot prove that every name of that file is inside the folders it may use, so it does not read or write it. Copy the file first."));
            }
        }
        Ok(found)
    }
}

fn shown(folders: &[PathBuf]) -> Vec<String> {
    folders
        .iter()
        .map(|folder| folder.display().to_string())
        .collect()
}

#[cfg(unix)]
fn roots() -> Vec<PathBuf> {
    vec![PathBuf::from("/")]
}

#[cfg(windows)]
fn roots() -> Vec<PathBuf> {
    (b'A'..=b'Z')
        .map(|drive| PathBuf::from(format!("{}:\\", drive as char)))
        .filter(|root| root.is_dir())
        .collect()
}

#[cfg(unix)]
fn links(found: &Path) -> std::io::Result<u64> {
    use std::os::unix::fs::MetadataExt;
    let info = fs::metadata(found)?;
    Ok(if info.is_file() { info.nlink() } else { 1 })
}

#[cfg(not(unix))]
fn links(_found: &Path) -> std::io::Result<u64> {
    Ok(1)
}

pub struct Backups {
    data: PathBuf,
    root: PathBuf,
}

impl Backups {
    pub fn new(data: PathBuf) -> Self {
        let root = data.join("ai-backups");
        Self { data, root }
    }

    pub fn data(&self) -> &Path {
        &self.data
    }

    pub fn inside(&self, path: &str) -> Result<PathBuf, String> {
        let asked = normalized(Path::new(path));
        if asked.starts_with(&self.root) {
            Ok(asked)
        } else {
            Err(format!(
                "'{path}' is not in the folder for AI backups '{}'.",
                self.root.display()
            ))
        }
    }
}

pub fn entries(folder: &Path) -> std::io::Result<Value> {
    let mut found = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        found.push(json!({
            "name": entry.file_name().to_string_lossy(),
            "isDirectory": entry.file_type()?.is_dir(),
        }));
    }
    Ok(Value::Array(found))
}

pub fn remove(target: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(target)?.is_dir() {
        fs::remove_dir(target)
    } else {
        fs::remove_file(target)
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
        if staged.parent() != found.parent() || !self.0.remove(staged) {
            return Err(format!(
                "'{}' was not staged for '{}'.",
                staged.display(),
                found.display()
            ));
        }
        let placed = if exclusive {
            place_new(staged, found)
        } else {
            fs::rename(staged, found)
        };
        if let Err(e) = placed {
            _ = fs::remove_file(staged);
            if exclusive && e.kind() == ErrorKind::AlreadyExists {
                return Ok(false);
            }
            return Err(format!("{}: {e}", found.display()));
        }
        sync_folder(found)?;
        Ok(true)
    }
}

fn place_new(staged: &Path, found: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    const ERROR_INVALID_FUNCTION: i32 = 1;
    #[cfg(windows)]
    const ERROR_NOT_SUPPORTED: i32 = 50;

    match fs::hard_link(staged, found) {
        Ok(()) => {
            _ = fs::remove_file(staged);
            Ok(())
        }
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        Err(e)
            if e.kind() == ErrorKind::Unsupported
                || matches!(e.raw_os_error(), Some(libc::EPERM | libc::ENOTSUP)) =>
        {
            rename_new(staged, found)
        }
        #[cfg(windows)]
        Err(e)
            if matches!(
                e.raw_os_error(),
                Some(ERROR_INVALID_FUNCTION | ERROR_NOT_SUPPORTED)
            ) =>
        {
            rename_new(staged, found)
        }
        Err(e) => Err(e),
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn rename_new(staged: &Path, found: &Path) -> std::io::Result<()> {
    use libc::AT_FDCWD;
    #[cfg(target_os = "linux")]
    use libc::{renameat2 as rename, RENAME_NOREPLACE as NO_REPLACE};
    #[cfg(target_os = "macos")]
    use libc::{renameatx_np as rename, RENAME_EXCL as NO_REPLACE};
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let from = CString::new(staged.as_os_str().as_bytes())?;
    let to = CString::new(found.as_os_str().as_bytes())?;
    if unsafe { rename(AT_FDCWD, from.as_ptr(), AT_FDCWD, to.as_ptr(), NO_REPLACE) } == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(windows)]
fn rename_new(staged: &Path, found: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }

    fn wide(path: &Path) -> std::io::Result<Vec<u16>> {
        use std::path::Prefix;

        let path = std::path::absolute(path)?;
        let mut name: Vec<_> = path.as_os_str().encode_wide().collect();
        if name.len() >= 260 {
            if let Some(Component::Prefix(prefix)) = path.components().next() {
                match prefix.kind() {
                    Prefix::Disk(_) => {
                        name.splice(..0, r"\\?\".encode_utf16());
                    }
                    Prefix::UNC(..) => {
                        name.splice(..2, r"\\?\UNC\".encode_utf16());
                    }
                    _ => {}
                }
            }
        }
        if name.contains(&0) {
            return Err(ErrorKind::InvalidInput.into());
        }
        name.push(0);
        Ok(name)
    }

    let from = wide(staged)?;
    let to = wide(found)?;
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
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
