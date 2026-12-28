//! The command line of a tool: `<tool>-cli commands`, `run`, `send`, `mcp` and `serve`. The same commands as on the screen.
use crate::api::{digest, Api};
use crate::link::{secret, Choice, WhenClosed};
use crate::{check, connect, find, headless, list, mcp, route::Live, Folders, Host, Stopped};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};

/// What a tool gives to get a command line, an MCP server and an API.
pub struct Tool {
    /// `blueprint`: the prefix of the MCP tools and the name of the settings folder.
    pub app: &'static str,
    /// `OpenAEC Blueprint`.
    pub name: &'static str,
    pub version: &'static str,
    pub commands: Vec<crate::Command>,
    /// A session without a window, with the folders it may use and the file it starts with. The person named that file
    /// on the command line, so it may be anywhere.
    pub headless: fn(Folders, Option<&str>) -> Result<Box<dyn Host>, String>,
    /// The program of the app, next to this one: its possible names without `.exe`.
    pub program: &'static [&'static str],
}

const HELP: &str = "\
Usage: {cli} <what> [options]

  commands [--search TEXT] [--json]     the name of every command; with --search the ones that match, best first, with
                                        their parameters; --json is for programs and has everything
  send ID [JSON]                        run one command in the document that is open: in the app, or without a window
                                        while the app is closed
  run [--in FILE] [--cmd 'ID={JSON}']... [--script FILE] [--out FILE] [--overwrite]
                                        run commands on a file of its own, apart from what is open; each result is one
                                        line of JSON
  connect [claude|codex|gemini|cursor|claude-desktop]
                                        for an AI assistant: connect yourself to this tool. Without a name it is the
                                        assistant that runs this
  mcp                                   the MCP server for an AI assistant
  serve [--port N]                      the API for other programs: HTTP on this computer. The first line it prints has
                                        the url and a new key; with the SHA-256 of a key of your own in {key},
                                        that key counts
  headless --stop                       before an update: stop the server without a window. It saves the open documents
                                        first; it is no error when there is none

send, mcp and serve work in the same open document, with the folders the person chose. Who has it changes by itself: the
app when it is open, and otherwise one server without a window. What starts when neither is there, is what the person
chose, or --when-closed launch|headless|error.

mcp and serve can also work apart from all that, in a document of their own without a window:
  --headless [--in FILE] [--read-root DIR]... [--write-root DIR]...     with only these folders and FILE

A script has one command per line, as ID or ID={JSON}; empty lines and lines with # do not count.
Exit status: 0 done, 1 a command failed, 2 a wrong call.";

/// The environment variable with the SHA-256 of the key of the API, in hexadecimal. Whoever runs it as a service does not
/// have to give it the key itself.
const KEY: &str = "API_KEY_SHA256";

/// Something is wrong with how it was called (2), or a command failed (1).
enum Stop {
    Usage(String),
    Failed(String),
}

impl From<String> for Stop {
    fn from(error: String) -> Self {
        Stop::Failed(error)
    }
}

/// Run the command line; the number is the exit status.
pub fn main(tool: &Tool, args: impl IntoIterator<Item = String>) -> i32 {
    let args = args.into_iter().enumerate().filter(|(i, arg)| *i > 0 || arg != "--cli").map(|(_, arg)| arg);
    match run(tool, args.collect(), &mut std::io::stdout()) {
        Ok(()) => 0,
        Err(Stop::Failed(error)) => {
            eprintln!("error: {error}");
            1
        }
        Err(Stop::Usage(error)) => {
            eprintln!("error: {error}\nSee {}-cli --help.", tool.app);
            2
        }
    }
}

/// The options of a call: those with a value, those without, and the rest.
struct Options {
    values: Vec<(String, String)>,
    flags: Vec<String>,
    rest: Vec<String>,
}

impl Options {
    fn read(args: &[String], values: &[&str], flags: &[&str]) -> Result<Self, Stop> {
        let mut out = Self { values: Vec::new(), flags: Vec::new(), rest: Vec::new() };
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            if values.contains(&arg.as_str()) {
                out.values.push((arg.clone(), args.next().ok_or_else(|| Stop::Usage(format!("{arg} needs a value")))?.clone()));
            } else if flags.contains(&arg.as_str()) {
                out.flags.push(arg.clone());
            } else if arg.starts_with("--") {
                return Err(Stop::Usage(format!("unknown option {arg}")));
            } else {
                out.rest.push(arg.clone());
            }
        }
        Ok(out)
    }

    fn all<'a>(&'a self, name: &'static str) -> impl Iterator<Item = &'a str> {
        self.values.iter().filter(move |(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    fn one(&self, name: &'static str) -> Result<Option<&str>, Stop> {
        let mut all = self.all(name);
        let first = all.next();
        if all.next().is_some() { Err(Stop::Usage(format!("{name} is there twice"))) } else { Ok(first) }
    }

    fn has(&self, name: &str) -> bool {
        self.flags.iter().any(|f| f == name)
    }

    /// Only what was given: whoever starts a server says what it may touch.
    fn folders(&self) -> Folders {
        let roots = |name: &'static str| self.all(name).map(PathBuf::from).collect();
        Folders::new(roots("--read-root"), roots("--write-root"))
    }

    /// Whoever gives a file or folders of its own works apart from the app: those are not what the person chose there.
    fn apart(&self) -> Result<bool, Stop> {
        let apart = self.has("--headless") || self.values.iter().any(|(name, _)| matches!(name.as_str(), "--in" | "--read-root" | "--write-root"));
        if apart && self.one("--when-closed")?.is_some() { Err(Stop::Usage("--when-closed is about the app; --headless, --in and the folders are for a document of its own".into())) } else { Ok(apart) }
    }

    fn nothing_else(&self) -> Result<(), Stop> {
        self.rest.first().map_or(Ok(()), |arg| Err(Stop::Usage(format!("what is {arg}?"))))
    }
}

/// `ID` or `ID={JSON}`, checked against the list.
fn step(commands: &[crate::Command], text: &str) -> Result<(String, Value), Stop> {
    let (id, params) = match text.split_once('=') {
        Some((id, params)) => (id.trim(), serde_json::from_str(params).map_err(|e| Stop::Usage(format!("{text}: {e}")))?),
        None => (text.trim(), json!({})),
    };
    find(commands, id).and_then(|c| check(c, &params)).map_err(Stop::Usage)?;
    Ok((id.into(), params))
}

fn run(tool: &Tool, args: Vec<String>, out: &mut dyn std::io::Write) -> Result<(), Stop> {
    // Whoever reads may have enough, as in `commands | head`; the work goes on.
    let mut say = |text: String| writeln!(out, "{text}").or_else(|e| if e.kind() == std::io::ErrorKind::BrokenPipe { Ok(()) } else { Err(Stop::Failed(e.to_string())) });
    let rest = args.get(1..).unwrap_or_default();
    match args.first().map_or("--help", String::as_str) {
        "--help" | "-h" | "help" => say(HELP.replace("{cli}", &format!("{}-cli", tool.app)).replace("{key}", KEY)),
        "--version" | "-V" => say(format!("{} {}", tool.name, tool.version)),
        "commands" => {
            let options = Options::read(rest, &["--search"], &["--json"])?;
            options.nothing_else()?;
            let found = list(&tool.commands, options.one("--search")?.unwrap_or(""));
            if options.has("--json") {
                let all = json!({ "app": tool.app, "name": tool.name, "version": tool.version, "commands": found });
                return say(serde_json::to_string_pretty(&all).unwrap_or_default());
            }
            if options.one("--search")?.is_none() {
                return found.iter().try_for_each(|command| say(command.id.clone()));
            }
            for command in found {
                say(format!("{}{}\n    {}", command.id, if command.needs_app { "  (needs the open app)" } else { "" }, command.description))?;
                for (name, schema) in command.params["properties"].as_object().into_iter().flatten() {
                    let required = command.params["required"].as_array().is_some_and(|r| r.contains(&json!(name)));
                    let kind = schema["type"].as_str().unwrap_or("value");
                    say(format!("    {name}: {kind}{}  {}", if required { ", required" } else { "" }, schema["description"].as_str().unwrap_or("")).trim_end().to_string())?;
                }
            }
            Ok(())
        }
        "run" => {
            let options = Options::read(rest, &["--in", "--cmd", "--script", "--out"], &["--overwrite"])?;
            options.nothing_else()?;
            // In the order they were given; every mistake is found before anything runs.
            let mut steps = Vec::new();
            for (name, value) in &options.values {
                match name.as_str() {
                    "--cmd" => steps.push(step(&tool.commands, value)?),
                    "--script" => {
                        let text = std::fs::read_to_string(value).map_err(|e| Stop::Usage(format!("{value}: {e}")))?;
                        // Windows PowerShell puts a byte order mark in front of UTF-8.
                        for line in text.trim_start_matches('\u{feff}').lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
                            steps.push(step(&tool.commands, line)?);
                        }
                    }
                    _ => {}
                }
            }
            if let Some(file) = options.one("--out")? {
                steps.push(("file.save".into(), json!({ "path": file, "overwrite": options.has("--overwrite") })));
            }
            if steps.is_empty() {
                return Err(Stop::Usage("nothing to run".into()));
            }
            let calls: Vec<Value> = steps.into_iter().map(|(id, params)| json!({ "command": id, "params": params })).collect();
            let mut session = (tool.headless)(Folders::everywhere(), options.one("--in")?)?;
            let (results, error) = match crate::run(&tool.commands, session.as_mut(), &calls.into()) {
                Ok(results) => (results, None),
                Err(Stopped { error, done }) => (done.unwrap_or_default(), Some(error)),
            };
            results.into_iter().try_for_each(|result| say(result.to_string()))?;
            error.map_or(Ok(()), |error| Err(Stop::Failed(error)))
        }
        "send" => {
            let options = Options::read(rest, &["--when-closed"], &[])?;
            let (id, params) = match options.rest.as_slice() {
                [id] => step(&tool.commands, id)?,
                [id, params] => step(&tool.commands, &format!("{id}={params}"))?,
                _ => return Err(Stop::Usage("send takes a command and its parameters".into())),
            };
            say(live(tool, &options)?.script().execute(&id, &params)?.to_string())
        }
        "connect" => {
            let options = Options::read(rest, &[], &[])?;
            let named = match options.rest.as_slice() {
                [] => None,
                [one] => Some(one.as_str()),
                _ => return Err(Stop::Usage("connect takes one assistant".into())),
            };
            let (program, args) = registration(tool);
            let server = format!("openaec-{}", tool.app);
            let other = || format!("For another assistant, put this in its settings:\n{}", registration_texts(&server, &program, &args).1);
            let found = connect::client(named, |mark| std::env::var_os(mark).is_some());
            let launcher = crate::settings_dir(tool.app).and_then(|dir| Choice::launcher(&dir));
            match launcher.and_then(|launcher| connect::through_launcher(&launcher, named.or(found.as_ref().ok().map(|c| c.id)))) {
                Some(0) => return Ok(()),
                Some(_) => return Err(Stop::Failed("the OpenAEC launcher did not connect this assistant".into())),
                None => {}
            }
            let client = found.map_err(|why| Stop::Usage(format!("{why}\n{}", other())))?;
            connect::connect(client, &server, &program, &args).map_err(|why| Stop::Failed(format!("{why}\n{}", other())))?;
            say(connected(tool, client.name, &server, &call_line(&program, &args)))?;
            if crate::settings_dir(tool.app).is_some_and(|dir| !Choice::now(&dir).settings.allow) {
                say(format!("One thing is up to the person: {} does not let assistants in yet. They turn it on in the app under Verbinden met AI, or in the OpenAEC launcher.", tool.name))?;
            }
            Ok(())
        }
        // `--mcp` is how an app was registered before it had a command line of its own.
        "mcp" | "--mcp" => {
            let options = Options::read(rest, &["--when-closed", "--read-root", "--write-root", "--in"], &["--headless"])?;
            options.nothing_else()?;
            let mut host = host(tool, &options)?;
            mcp::Server { app: tool.app, name: tool.name, version: tool.version, commands: &tool.commands, host: host.as_mut() }.serve(std::io::BufReader::new(std::io::stdin()), std::io::stdout());
            Ok(())
        }
        // Only `Live` starts this. The launcher stops it.
        "headless" => {
            let options = Options::read(rest, &[], &["--stop"])?;
            options.nothing_else()?;
            let dir = dir(tool)?;
            Ok(if options.has("--stop") { headless::stop(&dir)? } else { headless::serve(tool, &dir)? })
        }
        "serve" => {
            let options = Options::read(rest, &["--port", "--when-closed", "--in", "--read-root", "--write-root"], &["--headless"])?;
            options.nothing_else()?;
            let port = options.one("--port")?.map_or(Ok(0), str::parse).map_err(|_| Stop::Usage("--port is a number up to 65535".into()))?;
            let mut host = host(tool, &options)?;
            let given = std::env::var(KEY).ok().filter(|hash| !hash.trim().is_empty()).map(|hash| unhex(hash.trim()).ok_or_else(|| Stop::Usage(format!("{KEY} is the SHA-256 of a key: 64 hexadecimal digits")))).transpose()?;
            let new = given.is_none().then(secret);
            let api = Api::listen(port, given.unwrap_or_else(|| digest(new.as_deref().unwrap_or_default())))?;
            // Whoever started this reads where it is.
            say(match new {
                Some(key) => json!({ "url": api.url(), "key": key }),
                None => json!({ "url": api.url() }),
            }
            .to_string())?;
            Ok(api.serve(mcp::Server { app: tool.app, name: tool.name, version: tool.version, commands: &tool.commands, host: host.as_mut() })?)
        }
        other => Err(Stop::Usage(format!("what is {other}?"))),
    }
}

fn unhex(text: &str) -> Option<[u8; 32]> {
    let mut out = [0; 32];
    if text.len() != 64 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(out)
}

fn dir(tool: &Tool) -> Result<PathBuf, Stop> {
    crate::settings_dir(tool.app).ok_or_else(|| Stop::Failed("there is no settings folder".into()))
}

/// The document that is open, wherever it is.
fn live(tool: &Tool, options: &Options) -> Result<Live, Stop> {
    let when_closed = options.one("--when-closed")?.map(|w| WhenClosed::parse(w).ok_or_else(|| Stop::Usage("--when-closed is launch, headless or error".into()))).transpose()?;
    let program = tool.program;
    let (dir, folder) = (dir(tool)?, dir(tool)?);
    let mut live = Live::new(tool.name, dir, Box::new(move || launch(program).map(Some)), Box::new(move || start_headless(&folder).map(Some)));
    live.when_closed = when_closed;
    Ok(live)
}

/// What carries out the commands of an assistant or another program.
fn host(tool: &Tool, options: &Options) -> Result<Box<dyn Host>, Stop> {
    Ok(if options.apart()? { (tool.headless)(options.folders(), options.one("--in")?)? } else { Box::new(live(tool, options)?) })
}

/// Whether an app is started as its command line, with this first argument: `--cli serve`. An AppImage is one file, so
/// there is no other program next to it. `--mcp` is how it was registered before.
pub fn asked(first: Option<&str>) -> bool {
    matches!(first, Some("--cli" | "--mcp"))
}

/// For an app of which the command line is another program next to it: when it is started as its command line ([`asked`]),
/// that program does it, and this is its exit status. An AppImage and an app that was registered with `--mcp` need it. Call
/// it first of all in the app, before there is a window.
pub fn hand_over(app: &str) -> Option<i32> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if !asked(args.first().and_then(|a| a.to_str())) {
        return None;
    }
    let program = std::env::current_exe().ok()?.with_file_name(format!("{app}-cli{}", std::env::consts::EXE_SUFFIX));
    let mut call = Command::new(&program);
    call.args(args);
    // It takes the place of the app, so whoever stops that one stops this.
    #[cfg(unix)]
    let done: std::io::Result<std::process::ExitStatus> = Err(std::os::unix::process::CommandExt::exec(&mut call));
    #[cfg(not(unix))]
    let done = call.status();
    Some(match done {
        Ok(status) => status.code().unwrap_or(1),
        Err(error) => {
            eprintln!("error: {}: {error}", program.display());
            1
        }
    })
}

/// The command of a snap for a program in it. The path of the program has the number of this version in it, and started by
/// that path it is outside the snap, with another settings folder than the app. A snap hands its variables on too.
fn snap_command(program: &std::path::Path, folder: Option<PathBuf>, snap: Option<String>) -> Option<String> {
    let name = program.file_name()?.to_str()?;
    snap.filter(|_| folder.is_some_and(|f| program.starts_with(f))).map(|snap| format!("/snap/bin/{snap}.{name}"))
}

/// The AppImage this program runs from. An AppImage hands its variables on to whatever it starts, so they only count for
/// a program that is in it.
fn app_image() -> Option<PathBuf> {
    let image = |name| std::env::var_os(name).map(PathBuf::from);
    in_image(&std::env::current_exe().ok()?, image("APPDIR"), image("APPIMAGE"))
}

fn in_image(program: &std::path::Path, folder: Option<PathBuf>, image: Option<PathBuf>) -> Option<PathBuf> {
    let folder = folder?.canonicalize().ok()?;
    image.filter(|_| program.canonicalize().is_ok_and(|p| p.starts_with(folder)))
}

/// How an MCP client starts the server of this tool: the command line program next to the app.
pub fn registration(tool: &Tool) -> (String, Vec<String>) {
    // An AppImage is one file; the programs in it are only there while it runs.
    if let Some(image) = app_image() {
        return (image.display().to_string(), vec!["--mcp".into()]);
    }
    let name = format!("{}-cli{}", tool.app, std::env::consts::EXE_SUFFIX);
    let program = std::env::current_exe().ok().and_then(|here| here.parent().map(|folder| folder.join(&name)));
    let snap = program.as_deref().and_then(|p| snap_command(p, std::env::var_os("SNAP").map(PathBuf::from), std::env::var("SNAP_INSTANCE_NAME").ok()));
    (snap.unwrap_or_else(|| program.map_or(name, |p| p.display().to_string())), vec!["mcp".into()])
}

/// The command line itself, as in a terminal: `"C:\Program Files\Open Pile\pile-cli.exe"`.
fn call_line(program: &str, args: &[String]) -> String {
    let quoted = if program.contains(' ') { format!("\"{program}\"") } else { program.to_string() };
    // An AppImage is one file: its command line is behind a word of its own.
    if args.first().is_some_and(|a| a == "--mcp") { format!("{quoted} --cli") } else { quoted }
}

fn connected(tool: &Tool, client: &str, server: &str, cli: &str) -> String {
    format!(
        "{name} is connected to {client} as {server}. A new session has the tools {app}_command_search and {app}_command_run.\n\
         You do not have to wait for that. The same commands work now:\n  \
         {cli} commands --search WORDS     find a command and its parameters\n  \
         {cli} send ID '{{JSON}}'            run it in the document that is open\n  \
         {cli} run --in FILE --cmd 'ID={{JSON}}' --out FILE     run it on another file",
        name = tool.name,
        app = tool.app
    )
}

/// The line a person gives to an assistant, which connects itself with it ([`connect`]), and the block for the settings of
/// a client that has no command line.
pub fn registration_texts(server: &str, program: &str, args: &[String]) -> (String, String) {
    let json = json!({ "mcpServers": { server: { "command": program, "args": args } } });
    (format!("{} connect", call_line(program, args)), serde_json::to_string_pretty(&json).unwrap_or_default())
}

/// Start the app.
fn launch(names: &[&str]) -> Result<Child, String> {
    let here = std::env::current_exe().map_err(|e| e.to_string())?;
    let folder = here.parent().unwrap_or(&here);
    let program = app_image().filter(|p| p.is_file()).or_else(|| names.iter().map(|name| folder.join(format!("{name}{}", std::env::consts::EXE_SUFFIX))).find(|p| p.is_file()));
    let program = program.ok_or_else(|| format!("it is not in {}. Open it yourself and try again.", folder.display()))?;
    let Some(first) = snap_desktop(&program, std::env::var_os("SNAP").map(PathBuf::from)) else { return detached(Command::new(program)) };
    let mut command = Command::new(first);
    command.arg(program);
    detached(command)
}

/// What starts an app with a window in a snap: the script that finds GTK and WebKit in the GNOME or KDE snap. For the command of
/// the app snapd puts it in front, but the command line starts the app itself, because a snap may not run `/snap/bin/…`. From
/// `core24` on there is a `gpu-…-wrapper` before it, which this does not start.
fn snap_desktop(program: &std::path::Path, folder: Option<PathBuf>) -> Option<PathBuf> {
    let folder = folder.filter(|folder| program.starts_with(folder))?;
    Some(folder.join("snap/command-chain/desktop-launch")).filter(|script| script.is_file())
}

/// Start the server without a window: this program, in the settings folder. It would keep the folder of whoever starts it in use.
fn start_headless(folder: &std::path::Path) -> Result<Child, String> {
    // What an AppImage has in it is gone when the program that opened it stops, so it has to open the file again.
    let program = app_image().filter(|p| p.is_file()).map_or_else(std::env::current_exe, Ok).map_err(|e| e.to_string())?;
    let mut command = Command::new(program);
    command.args(["--cli", "headless"]);
    if folder.is_absolute() && std::fs::create_dir_all(folder).is_ok() {
        command.current_dir(folder);
    }
    detached(command)
}

/// Start a program on its own: it stays when the assistant leaves.
fn detached(mut command: Command) -> Result<Child, String> {
    // The output of this process belongs to the assistant.
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    {
        keep_output();
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0000_0208);
    }
    command.spawn().map_err(|e| format!("{}: {e}", command.get_program().display()))
}

/// A new process on Windows gets every handle that may be inherited, also one it is not told about. The app would
/// hold the output of this process open, and an assistant that reads it to the end would wait until the app closes.
#[cfg(windows)]
fn keep_output() {
    use std::os::windows::io::{AsRawHandle, RawHandle};
    #[link(name = "kernel32")]
    extern "system" {
        fn SetHandleInformation(handle: RawHandle, mask: u32, flags: u32) -> i32;
    }
    const HANDLE_FLAG_INHERIT: u32 = 1;
    for handle in [std::io::stdin().as_raw_handle(), std::io::stdout().as_raw_handle(), std::io::stderr().as_raw_handle()] {
        // SAFETY: only a flag of a handle of this process changes; one that is not there gives an error, no more.
        unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Session(Option<String>);
    impl Host for Session {
        fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
            if id == "file.fail" { Err("no".into()) } else { Ok(json!([self.0, id, params])) }
        }
    }

    fn tool() -> Tool {
        let path = json!({ "type": "string", "description": "Where." });
        Tool {
            app: "openaec-cli-test",
            name: "The Tool",
            version: "1",
            commands: vec![crate::Command::new("file.save", "Save it.").required("path", path).param("overwrite", json!({ "type": "boolean" })), crate::Command::new("file.fail", "Fails."), crate::Command::new("view.fit", "All in view.").needs_app().keywords(&["zoom"])],
            headless: |_, file| Ok(Box::new(Session(file.map(String::from)))),
            program: &["not-there"],
        }
    }

    fn call(args: &[&str]) -> (i32, String) {
        let mut out = Vec::new();
        let (code, error) = match run(&tool(), args.iter().map(|a| a.to_string()).collect(), &mut out) {
            Ok(()) => (0, String::new()),
            Err(Stop::Failed(e)) => (1, e),
            Err(Stop::Usage(e)) => (2, e),
        };
        (code, String::from_utf8(out).unwrap() + &error)
    }

    #[test]
    fn a_script_runs_the_same_commands_on_a_file() {
        let script = std::env::temp_dir().join(format!("openaec-script-{}", std::process::id()));
        std::fs::write(&script, "\u{feff}# first\n\nfile.save={\"path\":\"a=b\"}\n").unwrap();
        let (code, text) = call(&["run", "--in", "x.ifcx", "--script", script.to_str().unwrap(), "--cmd", "view.fit", "--out", "y.ifcx"]);
        assert_eq!((code, text.lines().count()), (0, 3), "{text}");
        assert_eq!(text.lines().next().unwrap(), r#"["x.ifcx","file.save",{"path":"a=b"}]"#);
        assert_eq!(text.lines().last().unwrap(), r#"["x.ifcx","file.save",{"overwrite":false,"path":"y.ifcx"}]"#);
        std::fs::remove_file(&script).unwrap();
        assert_eq!(call(&["run", "--cmd", "view.fit", "--cmd", "file.fail"]), (1, "[null,\"view.fit\",{}]\nCommand 2 of 2 failed: no".into()));
        // A mistake anywhere: nothing runs.
        for (args, error) in [
            (vec!["run", "--cmd", "view.fit", "--cmd", "view.fot"], "Unknown command view.fot"),
            (vec!["run", "--cmd", "file.save"], "path is required"),
            (vec!["run", "--cmd", "file.save={"], "EOF"),
            (vec!["run"], "nothing to run"),
            (vec!["run", "--cmd"], "needs a value"),
            (vec!["run", "--out", "a", "--out", "b"], "there twice"),
            (vec!["run", "--nope"], "unknown option"),
            (vec!["nope"], "what is nope?"),
            (vec!["mcp", "--when-closed", "later"], "launch, headless or error"),
            (vec!["serve", "--port", "70000"], "up to 65535"),
            (vec!["serve", "--when-closed", "error", "--in", "x.ifcx"], "a document of its own"),
        ] {
            let (code, text) = call(&args);
            assert!(code == 2 && text.contains(error), "{args:?}: {text}");
        }
    }

    #[test]
    fn the_app_image_of_another_program_does_not_count() {
        let program = std::env::current_exe().unwrap();
        let (own, image) = (program.parent().map(PathBuf::from), Some(PathBuf::from("/x.AppImage")));
        let other = own.as_ref().and_then(|d| d.parent()).map(|d| d.join("examples"));
        assert_eq!(in_image(&program, own, image.clone()), image);
        assert_eq!(in_image(&program, other, image.clone()), None);
        assert_eq!(in_image(&program, None, image), None);
    }

    #[test]
    fn a_snap_is_registered_by_its_command() {
        let program = std::path::Path::new("/snap/open-x-studio/12/usr/bin/x-cli");
        let snap = |folder: &str| snap_command(program, Some(folder.into()), Some("open-x-studio".into()));
        assert_eq!(snap("/snap/open-x-studio/12").as_deref(), Some("/snap/bin/open-x-studio.x-cli"));
        assert_eq!(snap("/snap/code/3"), None, "started from another snap");
        assert_eq!(snap_command(program, None, None), None);
    }

    #[test]
    fn a_snap_starts_the_app_with_what_its_window_needs() {
        let snap = std::env::temp_dir().join(format!("openaec-snap-{}", std::process::id()));
        let (program, script) = (snap.join("usr/bin/open-x-studio"), snap.join("snap/command-chain/desktop-launch"));
        assert_eq!(snap_desktop(&program, Some(snap.clone())), None, "a snap without the extension");
        std::fs::create_dir_all(script.parent().unwrap()).unwrap();
        std::fs::write(&script, "").unwrap();
        assert_eq!(snap_desktop(&program, Some(snap.clone())), Some(script));
        assert_eq!(snap_desktop(std::path::Path::new("/usr/bin/open-x-studio"), Some(snap.clone())), None, "started from another snap");
        assert_eq!(snap_desktop(&program, None), None);
        std::fs::remove_dir_all(&snap).unwrap();
    }

    #[test]
    fn the_hash_of_a_key_is_read() {
        assert_eq!(unhex("0E8D4C0B9F35F5AB6A5BC6D2BA9C5D9B8F9C0A3EAF0C2D8D2C4F3C0D4C8B1A00").map(|h| h[0]), Some(0x0e));
        assert!(unhex("mine").is_none() && unhex(&"é".repeat(32)).is_none() && unhex(&"+1".repeat(32)).is_none());
    }

    #[test]
    fn it_lists_the_commands() {
        assert!(call(&["commands"]).1.lines().eq(tool().commands.iter().map(|c| c.id.as_str())));
        let text = call(&["commands", "--search", "file.save"]).1 + &call(&["commands", "--search", "view"]).1;
        assert!(text.contains("file.save\n    Save it.\n") && text.contains("path: string, required  Where.") && text.contains("view.fit  (needs the open app)"), "{text}");
        let found: Value = serde_json::from_str(&call(&["commands", "--search", "view", "--json"]).1).unwrap();
        assert_eq!(found, json!({ "app": "openaec-cli-test", "name": "The Tool", "version": "1", "commands": [tool().commands.pop().unwrap()] }));
        assert_eq!(found["commands"][0]["keywords"], json!(["zoom"]));
        assert!(call(&["--help"]).1.contains("openaec-cli-test-cli <what>") && call(&["-V"]).1.starts_with("The Tool 1"));
        assert_eq!(call(&["send", "--when-closed", "error", "view.fit"]), (1, "The Tool is closed. Open it and try again.".into()));
        assert!(launch(tool().program).unwrap_err().contains("Open it yourself"));
    }
}
