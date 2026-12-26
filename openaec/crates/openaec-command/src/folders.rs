//! Which folders an assistant may open from and save to.
use std::path::{Component, Path, PathBuf};

/// The file that makes a folder the settings of a tool (`link::Settings`).
pub(crate) const SETTINGS: &str = "agents.json";

/// The folders commands may read and write in. The person who uses the screen or the command line has no limits
/// ([`Folders::everywhere`]); an assistant stays inside the folders the person chose, and out of the settings of any
/// OpenAEC tool: what it may do is in there.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Folders {
    everywhere: bool,
    pub read: Vec<PathBuf>,
    pub write: Vec<PathBuf>,
    /// Files the person named, which may be opened wherever they are.
    named: Vec<PathBuf>,
    /// Files of the open documents: only saving writes those, not an export.
    open: Vec<PathBuf>,
}

impl Folders {
    pub fn everywhere() -> Self {
        Self { everywhere: true, ..Self::default() }
    }

    pub fn new(read: Vec<PathBuf>, write: Vec<PathBuf>) -> Self {
        Self { read, write, ..Self::default() }
    }

    /// The same folders, and these files to open.
    pub fn naming(mut self, files: impl IntoIterator<Item = PathBuf>) -> Self {
        self.named.extend(files.into_iter().filter_map(|file| file.canonicalize().ok()));
        self
    }

    /// The same folders, for a command that may not write these files.
    pub fn except(&self, files: impl IntoIterator<Item = PathBuf>) -> Self {
        Self { open: files.into_iter().filter_map(|file| file.canonicalize().ok()).collect(), ..self.clone() }
    }

    /// The path of a file to open, when that is allowed. The write folder may also be read.
    pub fn reading(&self, path: &str) -> Result<PathBuf, String> {
        self.whole(path)?;
        let path = real(path)?;
        let allowed = if self.named.contains(&path) { plain(&path) } else { self.inside(&path, &[&self.read, &self.write], "open from")? };
        if path.is_file() { Ok(allowed) } else { Err(format!("{}: there is no such file.", path.display())) }
    }

    /// The path of a file to write, when that is allowed. `kind` is what the command writes, such as `pdf`: an assistant
    /// writes no other files with it. A file that is there is only replaced with `overwrite`.
    pub fn writing(&self, path: &str, kind: &str, overwrite: bool) -> Result<PathBuf, String> {
        self.whole(path)?;
        let path = self.inside(&real(path)?, &[&self.write], "save to")?;
        if !self.everywhere && !path.extension().is_some_and(|e| e.eq_ignore_ascii_case(kind)) {
            return Err(format!("{}: this command writes a .{kind} file.", path.display()));
        }
        if path.is_dir() {
            return Err(format!("{}: this is a folder.", path.display()));
        }
        if path.canonicalize().is_ok_and(|path| self.open.contains(&path)) {
            return Err(format!("{} is open here. Save it with file.save, or choose another name.", path.display()));
        }
        if path.exists() && !overwrite {
            return Err(format!("{} exists already. Pass overwrite: true to replace it.", path.display()));
        }
        Ok(path)
    }

    /// Whoever carries this out was started somewhere else than whoever asks.
    fn whole(&self, path: &str) -> Result<(), String> {
        if self.everywhere || path.trim().is_empty() || Path::new(path.trim()).is_absolute() { Ok(()) } else { Err(format!("{path}: give the whole path of the file.")) }
    }

    fn inside(&self, path: &Path, lists: &[&Vec<PathBuf>], what: &str) -> Result<PathBuf, String> {
        let mut folders = lists.iter().flat_map(|l| l.iter());
        if !self.everywhere && (path.ends_with(SETTINGS) || path.ancestors().skip(1).any(|folder| folder.join(SETTINGS).exists())) {
            return Err(format!("{}: this is in the settings of an app, where an assistant may not {what}.", path.display()));
        }
        if self.everywhere || folders.clone().any(|folder| folder.canonicalize().is_ok_and(|folder| path.starts_with(folder))) {
            return Ok(plain(path));
        }
        let names: Vec<String> = folders.by_ref().map(|f| f.display().to_string()).collect();
        let allowed = if names.is_empty() { "none".to_string() } else { names.join(", ") };
        Err(format!("{}: outside the folders an assistant may {what} ({allowed}). The person changes them in the app under Verbinden met AI, in the OpenAEC launcher when that is there, or with --read-root and --write-root on the command line.", path.display()))
    }
}

/// Windows writes a path without links as `\\?\C:\…`; people and other programs know it as `C:\…`.
fn plain(path: &Path) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")).filter(|p| p.as_bytes().get(1) == Some(&b':')) {
        Some(short) => short.into(),
        None => path.to_path_buf(),
    }
}

/// The absolute path without links, also of a file that is not there yet: then of its folder, which has to exist.
fn real(path: &str) -> Result<PathBuf, String> {
    let given = Path::new(path.trim());
    if given.as_os_str().is_empty() {
        return Err("The path is empty.".into());
    }
    if let Ok(path) = given.canonicalize() {
        return Ok(path);
    }
    let folder = given.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let folder = folder.canonicalize().map_err(|_| format!("{}: this folder does not exist.", folder.display()))?;
    match given.components().next_back() {
        // A link to nowhere would be written through, to wherever it points.
        Some(Component::Normal(name)) if folder.join(name).symlink_metadata().is_err() => Ok(folder.join(name)),
        _ => Err(format!("{path}: this is not the path of a file.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_assistant_stays_inside_its_folders() {
        let root = std::env::temp_dir().join(format!("openaec-folders-{}", std::process::id()));
        for folder in ["in", "out", "secret"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
            std::fs::write(root.join(folder).join("a.txt"), "a").unwrap();
        }
        let text = |path: &str| root.join(path).display().to_string();
        let folders = Folders::new(vec![root.join("in")], vec![root.join("out")]);
        assert!(folders.reading(&text("in/a.txt")).is_ok() && folders.reading(&text("out/a.txt")).is_ok());
        assert!(folders.reading(&text("secret/a.txt")).unwrap_err().contains("outside the folders"));
        assert!(folders.reading(&text("in/../secret/a.txt")).unwrap_err().contains("outside the folders"));
        assert!(folders.reading("in/a.txt").unwrap_err().contains("whole path") && folders.writing("new.txt", "txt", true).unwrap_err().contains("whole path"));
        assert!(folders.reading(&text("in/b.txt")).unwrap_err().contains("no such file"));
        let named = folders.clone().naming([root.join("secret/a.txt")]);
        assert!(named.reading(&text("secret/a.txt")).is_ok() && named.reading(&text("secret/b.txt")).is_err() && named.writing(&text("secret/a.txt"), "txt", true).is_err());
        assert!(folders.writing(&text("out/new.txt"), "txt", false).is_ok());
        assert!(folders.writing(&text("out/a.txt"), "txt", false).unwrap_err().contains("overwrite"));
        assert!(folders.writing(&text("out/a.txt"), "txt", true).is_ok());
        assert!(folders.writing(&text("in/new.txt"), "txt", true).unwrap_err().contains("outside the folders"));
        assert!(folders.writing(&text("out/none/new.txt"), "txt", true).unwrap_err().contains("does not exist"));
        assert!(folders.writing(&text("out/.."), "txt", true).is_err());
        // Only the kind of file of the command, and never the settings of a tool.
        assert!(folders.writing(&text("out/new.json"), "txt", false).unwrap_err().contains("writes a .txt file"));
        assert!(Folders::everywhere().writing(&text("out/new.json"), "txt", false).is_ok());
        std::fs::create_dir_all(root.join("out/tool/sub")).unwrap();
        std::fs::write(root.join("out/tool").join(SETTINGS), "{}").unwrap();
        for path in ["out/tool/agents.json", "out/tool/sub/new.json"] {
            assert!(folders.writing(&text(path), "json", true).unwrap_err().contains("settings of an app"));
        }
        assert!(folders.reading(&text("out/tool/agents.json")).unwrap_err().contains("settings of an app"));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("secret"), root.join("in/link")).unwrap();
            assert!(folders.reading(&text("in/link/a.txt")).is_err());
            std::os::unix::fs::symlink(root.join("secret/new.txt"), root.join("out/dangling")).unwrap();
            assert!(folders.writing(&text("out/dangling"), "txt", true).is_err());
        }
        assert!(Folders::everywhere().reading(&text("secret/a.txt")).is_ok());
        assert!(Folders::default().reading(&text("in/a.txt")).unwrap_err().contains("(none)"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
