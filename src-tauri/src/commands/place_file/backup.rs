use super::{
    checked_placement, io_error, is_helper_id, place_open, plain_path, sys, FsRenameScope, OpenDir,
    PlaceError, PlaceOutcome, RefusalReason, SystemOps, SAVE_TMP_PREFIX, SAVE_TMP_SUFFIX,
};
use crate::commands::open_backup_folder::backup_dir;
use serde::Deserialize;
use std::fs::File;
use std::io::{self, Write};
use std::path::Path;
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;

const BAD_PATH: PlaceError = PlaceError::Refused {
    reason: RefusalReason::PathShape,
};
const NO_ACCESS: PlaceError = PlaceError::Refused {
    reason: RefusalReason::Scope,
};

fn backup_name(name: &str) -> bool {
    use time::{macros::format_description, PrimitiveDateTime};
    let Some((stem, tail)) = name.rsplit_once(".ops-") else {
        return false;
    };
    let Some((tag, extension)) = tail.split_once('.') else {
        return false;
    };
    let Some(stamp) = stem.get(stem.len().saturating_sub(25)..) else {
        return false;
    };
    let format =
        format_description!("-[year]-[month]-[day]T[hour]-[minute]-[second]-[subsecond digits:3]Z");
    tag.len() == 32
        && tag.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        && matches!(extension, "ifc" | "ifcx" | "json")
        && PrimitiveDateTime::parse(stamp, format).is_ok()
}

#[cfg(unix)]
fn verify_named(source: &File, bytes: &[u8]) -> Result<(), PlaceError> {
    use std::os::unix::fs::FileExt;
    let mut buffer = [0; 64 * 1024];
    let mut offset = 0;
    for chunk in bytes.chunks(buffer.len()) {
        let read = &mut buffer[..chunk.len()];
        source.read_exact_at(read, offset).map_err(io_error)?;
        if read != chunk {
            return Err(PlaceError::SourceChanged);
        }
        offset += chunk.len() as u64;
    }
    if source.metadata().map_err(io_error)?.len() != offset {
        return Err(PlaceError::SourceChanged);
    }
    Ok(())
}

#[cfg(unix)]
fn create_named(dir: &OpenDir, name: &str) -> io::Result<File> {
    use rustix::fs::{openat, Mode, OFlags};
    Ok(openat(
        &dir.file,
        name,
        OFlags::CREATE | OFlags::EXCL | OFlags::RDWR | OFlags::CLOEXEC,
        Mode::RUSR | Mode::WUSR,
    )?
    .into())
}

#[cfg(windows)]
fn create_named(dir: &OpenDir, name: &str) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE};
    use windows_sys::Win32::Storage::FileSystem::{DELETE, FILE_SHARE_READ};
    File::options()
        .access_mode(GENERIC_READ | GENERIC_WRITE | DELETE)
        .share_mode(FILE_SHARE_READ)
        .create_new(true)
        .write(true)
        .open(dir.real.join(name))
}

#[cfg(not(any(unix, windows)))]
fn create_named(_: &OpenDir, _: &str) -> io::Result<File> {
    Err(io::ErrorKind::Unsupported.into())
}

#[cfg(windows)]
fn discard_on_close(source: &File) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfo, SetFileInformationByHandle, FILE_DISPOSITION_INFO,
    };
    let info = FILE_DISPOSITION_INFO { DeleteFile: true };
    unsafe {
        SetFileInformationByHandle(
            source.as_raw_handle(),
            FileDispositionInfo,
            std::ptr::from_ref(&info).cast(),
            std::mem::size_of_val(&info) as u32,
        );
    }
}

#[cfg(target_os = "linux")]
fn unnamed_file(dir: &OpenDir) -> io::Result<Option<File>> {
    use rustix::fs::{openat, Mode, OFlags};
    use rustix::io::Errno;
    match openat(
        &dir.file,
        ".",
        OFlags::TMPFILE | OFlags::WRONLY | OFlags::CLOEXEC,
        Mode::RUSR | Mode::WUSR,
    ) {
        Ok(fd) => Ok(Some(fd.into())),
        Err(Errno::OPNOTSUPP | Errno::INVAL | Errno::ISDIR | Errno::NOENT) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[cfg(target_os = "linux")]
fn publish_unnamed(
    dir: &OpenDir,
    mut source: File,
    name: &str,
    path: &str,
    bytes: &[u8],
) -> Result<PlaceOutcome, PlaceError> {
    use super::{confirm_placement, step_error};
    use rustix::fs::{linkat, AtFlags, CWD};
    use std::os::fd::AsRawFd;
    source.write_all(bytes).map_err(io_error)?;
    source.sync_all().map_err(io_error)?;
    let id = sys::file_id(&source).map_err(io_error)?;
    let held = format!("/proc/self/fd/{}", source.as_raw_fd());
    linkat(CWD, held, &dir.file, name, AtFlags::SYMLINK_FOLLOW)
        .map_err(|error| step_error(error.into()))?;
    confirm_placement(dir, &source, id, name, path, &SystemOps)
}

pub(super) fn write_backup(
    root: &Path,
    path: &str,
    id: &str,
    bytes: &[u8],
    allowed: &dyn Fn(&Path) -> bool,
) -> Result<PlaceOutcome, PlaceError> {
    let (parent, name) = plain_path(path).ok_or(BAD_PATH)?;
    let bucket = Path::new(path).parent().ok_or(BAD_PATH)?;
    if bucket.parent() != Some(root) || !backup_name(name) || !is_helper_id(id) || bytes.is_empty()
    {
        return Err(BAD_PATH);
    }
    let from = format!("{parent}{SAVE_TMP_PREFIX}{id}{SAVE_TMP_SUFFIX}");
    let (dir, helper, target) = checked_placement(&from, path, allowed)?;
    let real_root = dir.real.parent().ok_or(NO_ACCESS)?;
    if sys::id_of_path(real_root).map_err(io_error)? != sys::id_of_path(root).map_err(io_error)?
        || sys::file_id(&dir.file).map_err(io_error)?
            != sys::id_of_path(bucket).map_err(io_error)?
    {
        return Err(NO_ACCESS);
    }

    #[cfg(target_os = "linux")]
    if let Some(source) = unnamed_file(&dir).map_err(io_error)? {
        return publish_unnamed(&dir, source, target, path, bytes);
    }

    let mut source = create_named(&dir, helper).map_err(io_error)?;
    #[cfg(unix)]
    let published_mode = {
        use rustix::fs::{fchmod, fstat, Mode};
        let stat = fstat(&source).map_err(|error| io_error(error.into()))?;
        let mode = Mode::from_raw_mode(stat.st_mode) & (Mode::RUSR | Mode::WUSR);
        fchmod(&source, mode & Mode::RUSR).map_err(|error| io_error(error.into()))?;
        mode
    };
    let result = source.write_all(bytes).map_err(io_error).and_then(|()| {
        place_open(&dir, &source, helper, target, path, &SystemOps, || {
            #[cfg(unix)]
            verify_named(&source, bytes)?;
            Ok(())
        })
    });
    #[cfg(unix)]
    if result.is_ok() {
        let _ = rustix::fs::fchmod(&source, published_mode);
    }
    if result.is_err()
        && sys::source_info(&source)
            .is_ok_and(|info| info.links == 1 && sys::id_in_dir(&dir, helper).ok() == Some(info.id))
    {
        #[cfg(windows)]
        discard_on_close(&source);
        #[cfg(unix)]
        let _ = source.set_len(0);
    }
    result
}

#[tauri::command]
pub async fn write_backup_exclusive<R: tauri::Runtime>(
    webview: tauri::Webview<R>,
    request: Request<'_>,
) -> Result<PlaceOutcome, PlaceError> {
    let root = backup_dir(&webview.path().app_data_dir().map_err(|_| NO_ACCESS)?);
    let path =
        percent_encoding::percent_decode(request.headers().get("path").ok_or(BAD_PATH)?.as_bytes())
            .decode_utf8()
            .map_err(|_| BAD_PATH)?
            .into_owned();
    let id = request
        .headers()
        .get("id")
        .and_then(|v| v.to_str().ok())
        .ok_or(BAD_PATH)?
        .to_owned();
    let bytes = match request.body() {
        InvokeBody::Raw(data) => data.clone(),
        InvokeBody::Json(data) => Vec::<u8>::deserialize(data).map_err(|_| BAD_PATH)?,
    };
    let rename = FsRenameScope::new(&webview).ok_or(NO_ACCESS)?;
    let write = FsRenameScope::for_command(&webview, "write_text_file").ok_or(NO_ACCESS)?;
    let remove = FsRenameScope::for_command(&webview, "remove").ok_or(NO_ACCESS)?;
    tauri::async_runtime::spawn_blocking(move || {
        write_backup(&root, &path, &id, &bytes, &|p| {
            rename.allows(p) && write.allows(p) && remove.allows(p)
        })
    })
    .await
    .unwrap_or_else(|e| Err(io_error(io::Error::other(e.to_string()))))
}
