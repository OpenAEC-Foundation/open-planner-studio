use std::path::{Path, PathBuf};

use tauri::Manager;
#[cfg(not(target_os = "linux"))]
use tauri_plugin_opener::OpenerExt;

const BACKUP_DIR: &str = "ai-backups";

pub(super) fn backup_dir(app_data: &Path) -> PathBuf {
    app_data.join(BACKUP_DIR)
}

fn ensure_existing_dir(dir: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(dir).map_err(|e| format!("backupmap niet leesbaar: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(format!("backupmap is een link: {}", dir.display()));
    }
    if !meta.is_dir() {
        return Err(format!("backupmap is geen map: {}", dir.display()));
    }
    Ok(())
}

#[tauri::command]
pub fn open_backup_folder(app: tauri::AppHandle) -> Result<(), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app-datamap onbekend: {e}"))?;
    let dir = backup_dir(&app_data);
    ensure_existing_dir(&dir)?;
    #[cfg(target_os = "linux")]
    return open_in_file_manager(&dir);

    #[cfg(not(target_os = "linux"))]
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("backupmap openen mislukt: {e}"))
}

#[cfg(target_os = "linux")]
fn open_in_file_manager(dir: &Path) -> Result<(), String> {
    use gtk::gio::{prelude::*, AppInfo, AppLaunchContext, File};

    let context = AppLaunchContext::new();
    if std::env::var_os("APPIMAGE").is_some() {
        for key in [
            "LD_LIBRARY_PATH",
            "PYTHONHOME",
            "PYTHONPATH",
            "GTK_THEME",
            "GTK_DATA_PREFIX",
            "GTK_EXE_PREFIX",
            "GTK_PATH",
            "GTK_IM_MODULE_FILE",
            "GDK_PIXBUF_MODULE_FILE",
            "GIO_MODULE_DIR",
            "GI_TYPELIB_PATH",
            "GSETTINGS_SCHEMA_DIR",
            "QT_PLUGIN_PATH",
            "GST_PLUGIN_SYSTEM_PATH",
        ] {
            context.unsetenv(key);
        }
    }
    AppInfo::launch_default_for_uri(&File::for_path(dir).uri(), Some(&context))
        .map_err(|e| format!("{} ({e})", dir.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_dir_is_app_data_plus_ai_backups() {
        let dir = backup_dir(Path::new("/appdata"));
        assert_eq!(dir, PathBuf::from("/appdata").join("ai-backups"));
        assert_eq!(dir.parent(), Some(Path::new("/appdata")));
        assert_eq!(dir.file_name().and_then(|n| n.to_str()), Some("ai-backups"));
    }

    #[test]
    fn bestaande_map_mag() {
        let dir = std::env::temp_dir().join("ops-open-backup-folder-proef");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(ensure_existing_dir(&dir).is_ok());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn bestand_of_ontbrekend_weigert() {
        let tmp = std::env::temp_dir().join("ops-open-backup-folder-proef-bestand");
        std::fs::write(&tmp, b"x").unwrap();
        assert!(ensure_existing_dir(&tmp).is_err());
        std::fs::remove_file(&tmp).unwrap();
        assert!(ensure_existing_dir(Path::new("/pad/bestaat-niet-12345")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlink_weigert() {
        use std::os::unix::fs::symlink;
        let base = std::env::temp_dir();
        let doel = base.join("ops-obf-doel");
        std::fs::create_dir_all(&doel).unwrap();
        let link = base.join("ops-obf-link");
        let _ = std::fs::remove_file(&link);
        symlink(&doel, &link).unwrap();
        assert!(ensure_existing_dir(&link).is_err());
        std::fs::remove_file(&link).unwrap();
        std::fs::remove_dir_all(&doel).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn junction_weigert() {
        let base = std::env::temp_dir();
        let doel = base.join("ops-obf-junction-doel");
        std::fs::create_dir_all(&doel).unwrap();
        let link = base.join("ops-obf-junction");
        let _ = std::fs::remove_dir_all(&link);
        let uit = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&doel)
            .output()
            .unwrap();
        assert!(uit.status.success(), "mklink /J: {}", String::from_utf8_lossy(&uit.stderr));
        assert!(ensure_existing_dir(&link).is_err());
        let _ = std::process::Command::new("cmd").args(["/C", "rmdir"]).arg(&link).output();
        std::fs::remove_dir_all(&doel).unwrap();
    }
}
