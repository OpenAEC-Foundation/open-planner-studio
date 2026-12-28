//! `<tool>-cli connect`: an assistant connects itself to this tool. The person only gives it that one line, from the window
//! *Verbinden met AI*. It adds the MCP server to the settings of the assistant, for every folder, and says how to go on
//! at once: most assistants only see a new server in their next session, and the command line works right away.
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// An assistant that this knows.
#[derive(Debug, Clone, Copy)]
pub struct Client {
    /// What the call names it.
    pub id: &'static str,
    pub name: &'static str,
    /// Variables it gives to what it starts.
    marks: &'static [&'static str],
    how: How,
}

#[derive(Debug, Clone, Copy)]
enum How {
    /// Its own program does it: how to take an old one away, and what goes before the name of the server. The names and
    /// the program come after that.
    Program { program: &'static str, remove: &'static [&'static str], add: &'static [&'static str], dashes: bool },
    /// `mcpServers` in a file with its settings.
    File(fn() -> Option<PathBuf>),
}

const REMOVE: &[&str] = &["mcp", "remove"];

pub const CLIENTS: &[Client] = &[
    Client { id: "claude", name: "Claude Code", marks: &["CLAUDECODE"], how: How::Program { program: "claude", remove: &["mcp", "remove", "--scope", "user"], add: &["mcp", "add", "--scope", "user"], dashes: true } },
    Client { id: "codex", name: "Codex", marks: &["CODEX_THREAD_ID", "CODEX_SANDBOX", "CODEX_CI"], how: How::Program { program: "codex", remove: REMOVE, add: &["mcp", "add"], dashes: true } },
    Client { id: "gemini", name: "Gemini CLI", marks: &["GEMINI_CLI"], how: How::Program { program: "gemini", remove: &["mcp", "remove", "--scope", "user"], add: &["mcp", "add", "--scope", "user"], dashes: false } },
    Client { id: "cursor", name: "Cursor", marks: &["CURSOR_AGENT"], how: How::File(|| Some(dirs::home_dir()?.join(".cursor/mcp.json"))) },
    Client { id: "claude-desktop", name: "Claude Desktop", marks: &[], how: How::File(|| Some(dirs::config_dir()?.join("Claude/claude_desktop_config.json"))) },
];

/// The assistant that is named, or the one that started this.
pub fn client(named: Option<&str>, has: impl Fn(&str) -> bool) -> Result<Client, String> {
    let names = || CLIENTS.iter().map(|c| c.id).collect::<Vec<_>>().join(", ");
    match named {
        Some(named) => CLIENTS.iter().find(|c| c.id == named).copied().ok_or_else(|| format!("{named} is not one of: {}", names())),
        None => CLIENTS.iter().find(|c| c.marks.iter().any(|mark| has(mark))).copied().ok_or_else(|| format!("which assistant? Name it after connect: {}", names())),
    }
}

/// Is the OpenAEC launcher there, then one connection to it gives an assistant every app. It asks the person itself when
/// that is needed. The exit status of the launcher, or None when it cannot do this and the app connects itself.
pub fn through_launcher(launcher: &Path, client: Option<&str>) -> Option<i32> {
    let cli = launcher.with_file_name(format!("launcher-cli{}", std::env::consts::EXE_SUFFIX));
    // An AppImage is one file.
    let mut call = if cli.is_file() { Command::new(cli) } else { Command::new(launcher) };
    if call.get_program() == launcher.as_os_str() {
        call.arg("--cli");
    }
    let status = call.arg("connect").args(client).stdin(Stdio::null()).status().ok()?;
    // 0 is done and 1 is a no. An older launcher does not know this.
    status.code().filter(|code| matches!(code, 0 | 1))
}

/// Add `server` to an assistant, or refresh it.
pub fn connect(client: Client, server: &str, program: &str, args: &[String]) -> Result<(), String> {
    match client.how {
        How::File(file) => in_file(&file().ok_or("there is no home folder")?, server, program, args),
        How::Program { program: own, remove, add, dashes } => {
            let own = on_path(own).ok_or_else(|| format!("the program {own} is not there. Install it, or start this from {}", client.name))?;
            // When it is not there yet, there is nothing to take away.
            _ = Command::new(&own).args(remove).arg(server).stdin(Stdio::null()).output();
            let mut call = Command::new(&own);
            call.args(add).arg(server);
            if dashes {
                call.arg("--");
            }
            let done = call.arg(program).args(args).stdin(Stdio::null()).output().map_err(|e| format!("{}: {e}", own.display()))?;
            if done.status.success() { Ok(()) } else { Err(format!("{} says: {}", client.name, String::from_utf8_lossy(&[done.stderr, done.stdout].concat()).trim())) }
        }
    }
}

/// A program by its name. On Windows npm makes a `.cmd` of it, which only starts with its whole name.
fn on_path(name: &str) -> Option<PathBuf> {
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    let path = std::env::var_os("PATH")?;
    let found = std::env::split_paths(&path).flat_map(|folder| endings.iter().map(move |end| folder.join(format!("{name}{end}")))).find(|p| p.is_file());
    found
}

fn in_file(path: &Path, server: &str, program: &str, args: &[String]) -> Result<(), String> {
    let at = |e: std::io::Error| format!("{}: {e}", path.display());
    let strange = || format!("{} is not as expected, so nothing was changed in it", path.display());
    let mut file: Value = match std::fs::read_to_string(path) {
        Ok(text) if text.trim().is_empty() => Value::Object(Map::new()),
        Ok(text) => serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| strange())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Object(Map::new()),
        Err(e) => return Err(at(e)),
    };
    let servers = file.as_object_mut().ok_or_else(strange)?.entry("mcpServers").or_insert_with(|| json!({}));
    servers.as_object_mut().ok_or_else(strange)?.insert(server.into(), json!({ "command": program, "args": args }));
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder).map_err(at)?;
    }
    let new = path.with_extension(format!("{}.new", std::process::id()));
    std::fs::write(&new, serde_json::to_string_pretty(&file).unwrap_or_default() + "\n").and_then(|()| std::fs::rename(&new, path)).map_err(at)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_assistant_that_runs_it_is_known() {
        assert_eq!(client(None, |mark| mark == "CLAUDECODE").unwrap().id, "claude");
        assert_eq!(client(Some("cursor"), |mark| mark == "CLAUDECODE").unwrap().id, "cursor");
        assert!(client(None, |_| false).unwrap_err().contains("claude, codex, gemini, cursor, claude-desktop"));
        assert!(client(Some("x"), |_| true).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn the_launcher_does_it_when_it_is_there() {
        use std::os::unix::fs::PermissionsExt;
        let folder = std::env::temp_dir().join(format!("openaec-launcher-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let script = |name: &str, text: &str| {
            let path = folder.join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{text}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        let app = script("launcher", "[ \"$*\" = '--cli connect codex' ] || exit 2");
        assert_eq!((through_launcher(&app, Some("codex")), through_launcher(&app, None)), (Some(0), None));
        script("launcher-cli", "[ \"$*\" = 'connect codex' ] && exit 1; exit 2");
        assert_eq!((through_launcher(&app, Some("codex")), through_launcher(&app, None)), (Some(1), None));
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn what_was_in_the_settings_stays() {
        let path = std::env::temp_dir().join(format!("openaec-connect-{}/mcp.json", std::process::id()));
        let args = ["mcp".to_string()];
        in_file(&path, "openaec-a", "/x y/a-cli", &args).unwrap();
        let mut file: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        file["other"] = json!(1);
        std::fs::write(&path, file.to_string()).unwrap();
        in_file(&path, "openaec-b", "/b-cli", &args).unwrap();
        in_file(&path, "openaec-a", "/a-cli", &args).unwrap();
        let file: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(file, json!({ "other": 1, "mcpServers": { "openaec-a": { "command": "/a-cli", "args": ["mcp"] }, "openaec-b": { "command": "/b-cli", "args": ["mcp"] } } }));
        std::fs::write(&path, "{ // mine\n}").unwrap();
        assert!(in_file(&path, "openaec-a", "/a-cli", &args).unwrap_err().contains("nothing was changed"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ // mine\n}");
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
