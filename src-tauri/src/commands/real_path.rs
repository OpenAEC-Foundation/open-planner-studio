use std::path::Path;

#[tauri::command]
pub fn real_path(path: String) -> Result<String, String> {
    let given = Path::new(&path);
    if !given.is_absolute() {
        return Err(format!("{path}: give the whole path."));
    }
    let mut existing = given;
    let mut missing = Vec::new();
    let found = loop {
        if let Ok(found) = existing.canonicalize() {
            break found;
        }
        if existing.symlink_metadata().is_ok() {
            return Err(format!(
                "{path}: it leads through a link that points to nothing."
            ));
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
    let text = whole.display().to_string();
    Ok(match text.strip_prefix(r"\\?\") {
        Some(short) if short.as_bytes().get(1) == Some(&b':') => short.to_string(),
        _ => text,
    })
}
