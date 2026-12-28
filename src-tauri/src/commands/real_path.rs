use std::io::ErrorKind;
use std::path::Path;

#[tauri::command]
pub fn real_path(path: String) -> Result<String, String> {
    let given = Path::new(&path);
    if !given.is_absolute() {
        return Err(format!("{path}: give the whole path."));
    }
    let failed = |e: std::io::Error| format!("{path}: {e}");
    let mut existing = given;
    let mut missing = Vec::new();
    let found = loop {
        match existing.canonicalize() {
            Ok(found) => break found,
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(failed(e)),
        }
        match existing.symlink_metadata() {
            Ok(_) => {
                return Err(format!(
                    "{path}: it leads through a link that points to nothing."
                ))
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(failed(e)),
        }
        match (existing.file_name(), existing.parent()) {
            (Some(name), Some(parent)) => {
                missing.push(name.to_os_string());
                existing = parent;
            }
            _ => return Err(format!("{path}: no folder of it exists.")),
        }
    };
    let whole = missing
        .into_iter()
        .rev()
        .fold(found, |path, name| path.join(name));
    let text = whole
        .to_str()
        .ok_or_else(|| format!("{path}: its real place has a name that is not valid text."))?;
    Ok(match text.strip_prefix(r"\\?\") {
        Some(short) if short.as_bytes().get(1) == Some(&b':') => short.to_string(),
        _ => text.to_string(),
    })
}
