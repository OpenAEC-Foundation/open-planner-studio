//! The link to the open app. While an app is open, it listens on this computer only and says where in
//! `agent-connection-<port>.json` in its settings folder: the port, the process and the file with the token. A client
//! looks for that before every call, so its own settings hold no port and no token, and the app may start and stop in
//! between. An app that is open twice has two of them; the one that started last is asked first. The server without a window
//! ([`crate::headless`]) listens in the same way, and says that it is that one.
//!
//! Both ends prove that they know the token without sending it, so a program that took over the port learns nothing. The
//! token is new at every start and its file can only be read by the user. After that every line is one request or one
//! answer in JSON: `{"command": "report.addSection", "params": {}}` and `{"ok": …}` or `{"error": "…"}`. A request also
//! says who asks, in `caller` ([`Request::caller`]).
//!
//! The documents move along when the app opens or closes ([`crate::route`]). Whoever listens says in `agent-document-<port>.json`
//! which one is in front ([`Front`]); that stays when it closes. [`CONTINUE`] gives it one to go on with.
pub use crate::Front;
use crate::{checked, folders::SETTINGS as SETTINGS_FILE, headless, Command, Folders, Host};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

const CONNECTION: &str = "agent-connection-";
const FRONT: &str = "agent-document-";
/// How long it is of use to know what was in front in an app that closed.
const FRONT_KEPT: Duration = Duration::from_secs(7 * 24 * 3600);
/// The request to go on with a document. It is in no list of commands: [`crate::route::Live`] gives it and no assistant can.
/// Either a file, with `path`, `chosen` and the [`Front::part`] when there is one, or one of [`Host::kept`]. The app refuses
/// when it would lose something.
pub const CONTINUE: &str = "document.continue";
/// The request to carry out a list of commands as one ([`Host::run_all`]): `{"commands": [{command, params}]}`. Like
/// [`CONTINUE`] it is in no list of commands. Only the server without a window gets it, and an app that says that it takes
/// it ([`Server::start_with_lists`]); [`run_list`] answers it.
pub const RUN: &str = "document.run";
/// The settings folder of the launcher, next to those of the apps.
const LAUNCHER: &str = "launcher";
/// An update takes the program of the launcher away for a moment, or gives it another name. The launcher writes its file
/// right before an update and at every start, so it is only gone when that was longer ago.
const UPDATE: Duration = Duration::from_secs(600);
/// How long the other end may take before it has shown the token.
const HANDSHAKE: Duration = Duration::from_secs(5);
/// How long a program gets to accept a connection on this computer.
const CONNECT: Duration = Duration::from_millis(500);
/// The longest line before the token was shown, and after.
const HELLO_BYTES: u64 = 1024;
const LINE_BYTES: u64 = 256 << 20;
/// How long the server without a window gives its last answers.
const LAST_ANSWERS: Duration = Duration::from_secs(2);
/// More connections at once than any assistant needs.
const CONNECTIONS: usize = 32;

/// What the person chose about assistants in this app; kept as `agents.json` in its settings folder. An assistant
/// cannot change it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Assistants may use the open app.
    pub allow: bool,
    pub when_app_closed: WhenClosed,
    /// The folder an assistant may open from and the one it may save to; empty is the folder Documents.
    pub read_folder: String,
    pub write_folder: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self { allow: true, when_app_closed: WhenClosed::Launch, read_folder: String::new(), write_folder: String::new() }
    }
}

/// What happens to a call while the app is closed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WhenClosed {
    /// Start the app and wait for it.
    #[default]
    Launch,
    /// Work without a window.
    Headless,
    /// Answer that the app has to be opened.
    Error,
}

impl WhenClosed {
    pub fn parse(name: &str) -> Option<Self> {
        serde_json::from_value(name.into()).ok()
    }
}

impl Settings {
    /// The saved choice. A file that cannot be read lets nobody in: it may have said so.
    pub fn load(dir: &Path) -> Self {
        match std::fs::read(dir.join(SETTINGS_FILE)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Self::default(),
            read => read.ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or(Self { allow: false, ..Self::default() }),
        }
    }

    pub fn save(&self, dir: &Path) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(dir).and_then(|_| replace(&dir.join(SETTINGS_FILE), &text)).map_err(|e| e.to_string())
    }

    pub fn folders(&self) -> Folders {
        let folder = |chosen: &str| if chosen.trim().is_empty() { dirs::document_dir() } else { Some(chosen.trim().into()) };
        Folders::new(folder(&self.read_folder).into_iter().collect(), folder(&self.write_folder).into_iter().collect())
    }
}

/// The choice that counts now. An app has its own switch ([`Settings`]). Is the OpenAEC launcher there, then the launcher
/// decides, in one file for all apps that only the launcher writes: `agents.json` in its settings folder, next to the
/// one of the app. It is read again for every command, so a change counts at once.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Choice {
    pub settings: Settings,
    /// The launcher decided this; the app shows it and does not change it.
    pub launcher: bool,
}

/// Whether a file was written less than [`UPDATE`] ago; also when the clock was put back since.
fn written_lately(path: &Path) -> bool {
    let written = std::fs::metadata(path).and_then(|m| m.modified());
    written.is_ok_and(|at| at.elapsed().map_or(true, |since| since < UPDATE))
}

#[derive(Deserialize)]
struct Launcher {
    version: u32,
    /// The program itself. Once it is gone, so is its say ([`UPDATE`]).
    launcher: PathBuf,
    apps: HashMap<String, Settings>,
}

impl Choice {
    /// For the app with its settings in `dir`. An app the launcher does not name has its own switch. A file of the
    /// launcher that cannot be read lets nobody in.
    pub fn now(dir: &Path) -> Self {
        let own = || Self { settings: Settings::load(dir), launcher: false };
        let path = dir.with_file_name(LAUNCHER).join(SETTINGS_FILE);
        let file = match std::fs::read(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return own(),
            read => read.ok().and_then(|bytes| serde_json::from_slice::<Launcher>(&bytes).ok()).filter(|file| file.version == 1),
        };
        let Some(mut file) = file else { return Self { settings: Settings { allow: false, ..Settings::default() }, launcher: true } };
        if !file.launcher.exists() && !written_lately(&path) {
            return own();
        }
        let app = dir.file_name().and_then(|name| name.to_str()).unwrap_or("");
        file.apps.remove(app).map_or_else(own, |settings| Self { settings, launcher: true })
    }

    /// The program of the launcher, when it is there and decides for the app with its settings in `dir`.
    pub fn launcher(dir: &Path) -> Option<PathBuf> {
        let file = std::fs::read(dir.with_file_name(LAUNCHER).join(SETTINGS_FILE)).ok()?;
        let file = serde_json::from_slice::<Launcher>(&file).ok().filter(|file| file.version == 1)?;
        Some(file.launcher).filter(|program| Self::now(dir).launcher && program.is_file())
    }

    /// An error when assistants may not use the app.
    pub fn check(&self) -> Result<(), String> {
        let place = if self.launcher { "the OpenAEC launcher" } else { "the app, under Verbinden met AI" };
        if self.settings.allow { Ok(()) } else { Err(format!("The person does not let assistants use this app. Only the person can change that, in {place}.")) }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Connection {
    version: u32,
    pid: u32,
    port: u16,
    token_file: PathBuf,
    /// The version of the app.
    app: String,
    /// It is the server without a window.
    #[serde(default)]
    headless: bool,
    /// It takes [`RUN`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    lists: bool,
}

impl Front {
    /// What is in front, or was when it closed, in whatever listens or listened there.
    pub(crate) fn of(dir: &Path, port: u16) -> Option<Self> {
        serde_json::from_slice(&std::fs::read(front_file(dir, port)).ok()?).ok()
    }

    /// Where the documents went that were on this port: from the server without a window to the app, maybe more than once.
    pub(crate) fn now_at(dir: &Path, port: u16) -> u16 {
        std::iter::successors(Some(port), |port| Self::of(dir, *port)?.moved).take(20).last().unwrap_or(port)
    }

    /// The documents that were on the port `from` are on `port` now; `lost` says that the last changes are not.
    pub(crate) fn move_to(dir: &Path, from: u16, port: u16, lost: bool) {
        // None of them by name: the documents themselves say who worked in them.
        let callers = Self::of(dir, from).and_then(|front| front.callers).map(|_| Vec::new());
        let _ = serde_json::to_vec(&Self { moved: Some(port), unsaved: lost, callers, ..Self::default() }).map(|text| replace(&front_file(dir, from), &text));
    }
}

/// The answer to [`RUN`]: the list is checked, and `host` carries it out as one. It is the results, or why none of them was
/// carried out ([`crate::Undone`]), or null when the host does not do that: then the commands come one by one.
pub fn run_list(commands: &[Command], host: &mut dyn Host, params: &Value) -> Result<Value, String> {
    let calls = checked(commands, &params["commands"])?;
    Ok(match host.run_all(&calls) {
        Some(Ok(results)) => json!(results),
        Some(Err(undone)) => json!(undone),
        None => Value::Null,
    })
}

/// What [`CONTINUE`] takes to go on with a file.
pub(crate) fn in_file(path: &Value, chosen: &Value, part: &Value, callers: &Value) -> Value {
    let mut file = json!({ "path": path, "chosen": chosen });
    for (name, value) in [("part", part), ("callers", callers)] {
        if !value.is_null() {
            file[name] = value.clone();
        }
    }
    file
}

/// A command from outside the app. The app carries it out like a click on the button, and answers.
pub struct Request {
    pub command: String,
    pub params: Value,
    /// Who asks: the same text for as long as one assistant is connected, for one API, or for the scripts of this user
    /// (`send`). Another one is somebody else, who may think that another document is in front. `None` is the link itself, or a
    /// command line from before this. [`CONTINUE`] has one when it comes from somebody who goes on after the app closed: the
    /// document is the one that was in front, which is not always the one that this caller worked in.
    pub caller: Option<String>,
    reply: mpsc::Sender<Result<Value, String>>,
}

impl Request {
    pub(crate) fn new(command: &str, params: Value) -> (Self, mpsc::Receiver<Result<Value, String>>) {
        let (reply, answer) = mpsc::channel();
        (Self { command: command.into(), params, caller: None, reply }, answer)
    }

    pub fn answer(self, result: Result<Value, String>) {
        // The assistant may have left in the meantime.
        let _ = self.reply.send(result);
    }
}

/// The end of the link in the open app, or in the server without a window. It stops when it is dropped.
pub struct Server {
    dir: PathBuf,
    pub(crate) port: u16,
    stop: Arc<AtomicBool>,
    open: Arc<AtomicUsize>,
}

impl Server {
    /// Open the link. Whether assistants are let in is looked up for every command ([`Choice::now`]), so an app keeps the
    /// link open for as long as it runs. `carry_out` hands a request to the app; it is called on a thread of the link, and the answer
    /// may come later, from any thread. What the server without a window could not save comes as the first requests.
    pub fn start(dir: &Path, version: &str, carry_out: impl Fn(Request) + Send + Sync + 'static) -> std::io::Result<Self> {
        Self::open(dir, version, false, carry_out)
    }

    /// The same, for an app that carries out a list of commands as one: `carry_out` also gets [`RUN`], and answers it as
    /// [`run_list`] does. Every other app gets the commands of a list one by one.
    pub fn start_with_lists(dir: &Path, version: &str, carry_out: impl Fn(Request) + Send + Sync + 'static) -> std::io::Result<Self> {
        Self::open(dir, version, true, carry_out)
    }

    fn open(dir: &Path, version: &str, lists: bool, carry_out: impl Fn(Request) + Send + Sync + 'static) -> std::io::Result<Self> {
        let carry_out = Arc::new(carry_out);
        let server = Self::listen(dir, version, false, lists, carry_out.clone())?;
        let (dir, port) = (dir.to_path_buf(), server.port);
        std::thread::spawn(move || headless::recover(&dir, port, &*carry_out));
        Ok(server)
    }

    pub(crate) fn listen(dir: &Path, version: &str, headless: bool, lists: bool, carry_out: Arc<impl Fn(Request) + Send + Sync + 'static>) -> std::io::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let token = secret();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let port = listener.local_addr()?.port();
        let token_file = token_file(dir, port);
        replace(&token_file, token.as_bytes())?;
        // Nothing of an app that was here before.
        let _ = std::fs::remove_file(front_file(dir, port));
        for old in std::fs::read_dir(dir)?.flatten().filter(|f| f.file_name().to_string_lossy().starts_with(FRONT)) {
            if old.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > FRONT_KEPT)) {
                let _ = std::fs::remove_file(old.path());
            }
        }
        let stop = Arc::new(AtomicBool::new(false));
        let open = Arc::new(AtomicUsize::new(0));
        let (settings, stopped, count) = (dir.to_path_buf(), stop.clone(), open.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                if stopped.load(Ordering::Acquire) {
                    return;
                }
                let Ok(stream) = stream else { continue };
                if count.fetch_add(1, Ordering::AcqRel) >= CONNECTIONS {
                    count.fetch_sub(1, Ordering::AcqRel);
                    continue;
                }
                let (dir, token, carry_out, count, stopped) = (settings.clone(), token.clone(), carry_out.clone(), count.clone(), stopped.clone());
                std::thread::spawn(move || {
                    let _ = serve(stream, &dir, &token, headless, &stopped, &*carry_out);
                    count.fetch_sub(1, Ordering::AcqRel);
                });
            }
        });
        let connection = Connection { version: 1, pid: std::process::id(), port, token_file, app: version.into(), headless, lists };
        replace(&connection_file(dir, port), serde_json::to_string_pretty(&connection)?.as_bytes())?;
        Ok(Self { dir: dir.into(), port, stop, open })
    }

    /// Say which document is in front: whenever it is another one, or it is saved or not any more.
    pub fn front(&self, front: &Front) -> std::io::Result<()> {
        replace(&front_file(&self.dir, self.port), serde_json::to_string(front)?.as_bytes())
    }

    /// Stop, and give whoever just asked something the time to hear that it was not done here ([`Answer::Moved`]).
    pub(crate) fn close(self) {
        let open = self.open.clone();
        drop(self);
        let since = Instant::now();
        while open.load(Ordering::Acquire) > 0 && since.elapsed() < LAST_ANSWERS {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        forget(&self.dir, self.port);
        // Wake the thread that waits for a connection.
        let _ = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)), CONNECT);
    }
}

fn serve(stream: TcpStream, dir: &Path, token: &str, headless: bool, stopped: &AtomicBool, carry_out: &dyn Fn(Request)) -> std::io::Result<()> {
    stream.set_read_timeout(Some(HANDSHAKE))?;
    stream.set_nodelay(true)?;
    let mut input = BufReader::new(stream.try_clone()?);
    let mut output = stream;
    let hello = line(&mut input, HELLO_BYTES)?;
    let Some(theirs) = hello["hello"].as_str().filter(|n| n.len() == 64) else { return Ok(()) };
    let ours = secret();
    say(&mut output, &json!({ "nonce": ours, "proof": proof(token, "app", theirs, &ours) }))?;
    let shown = line(&mut input, HELLO_BYTES)?;
    if !proves(token, "client", theirs, &ours, shown["proof"].as_str().unwrap_or("")) {
        return Ok(());
    }
    // An assistant may think for as long as it likes between two calls.
    input.get_ref().set_read_timeout(None)?;
    loop {
        let request = line(&mut input, LINE_BYTES)?;
        let moved = || json!({ "moved": true });
        if stopped.load(Ordering::Acquire) {
            return if headless { say(&mut output, &moved()) } else { Ok(()) };
        }
        // The person's own work moves along, also when assistants may not come in.
        let moves = [CONTINUE, headless::HAND_OVER, headless::STOP].contains(&request["command"].as_str().unwrap_or(""));
        if let Err(error) = if moves { Ok(()) } else { Choice::now(dir).check() } {
            say(&mut output, &json!({ "error": error }))?;
            continue;
        }
        let caller = request["caller"].as_str().map(String::from);
        let (request, answer) = Request::new(request["command"].as_str().unwrap_or(""), request["params"].clone());
        let request = Request { caller, ..request };
        carry_out(request);
        let answer = match answer.recv() {
            Ok(answer) => answer,
            // It answers everything it began with.
            Err(_) if headless => return say(&mut output, &moved()),
            Err(_) => Err("The app gave no answer; it may have closed.".into()),
        };
        say(&mut output, &answer.map_or_else(|error| json!({ "error": error }), |ok| json!({ "ok": ok })))?;
    }
}

/// What came of a request.
pub(crate) enum Answer {
    Done(Result<Value, String>),
    /// The server without a window stopped before it began with this: look again who has the document.
    Moved,
}

/// The open app, or the server without a window, as a client sees it.
pub struct Window {
    /// Another one after every start.
    pub(crate) port: u16,
    pub(crate) headless: bool,
    /// It takes [`RUN`].
    pub(crate) lists: bool,
    /// Who asks ([`Request::caller`]).
    pub caller: Option<String>,
    input: BufReader<TcpStream>,
    output: TcpStream,
}

impl Window {
    /// Connect to the open app with its settings in `dir`, otherwise to its server without a window; `None` when neither
    /// is there.
    pub fn open(dir: &Path) -> Option<Self> {
        Self::all(dir).next()
    }

    /// Every open window of the app, the one that started last first, and then its server without a window.
    pub fn all(dir: &Path) -> impl Iterator<Item = Self> {
        Self::those(dir, |_| true)
    }

    /// Only the open windows. The server without a window asks this every second, so it does not connect to itself.
    pub(crate) fn apps(dir: &Path) -> impl Iterator<Item = Self> {
        Self::those(dir, |c| !c.headless)
    }

    fn those(dir: &Path, which: impl Fn(&Connection) -> bool) -> impl Iterator<Item = Self> {
        let files = std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|f| f.file_name().to_str().is_some_and(|n| n.starts_with(CONNECTION) && n.ends_with(".json")));
        let mut found: Vec<_> = files.filter_map(|f| Some((f.metadata().and_then(|m| m.modified()).ok()?, serde_json::from_slice::<Connection>(&std::fs::read(f.path()).ok()?).ok()?))).collect();
        found.sort_by_key(|(started, c)| (c.headless, std::cmp::Reverse(*started)));
        let dir = dir.to_path_buf();
        found.retain(|(_, c)| c.version == 1 && which(c));
        found.into_iter().filter_map(move |(_, connection)| Self::connect(&dir, &connection))
    }

    fn connect(dir: &Path, connection: &Connection) -> Option<Self> {
        let token = std::fs::read_to_string(&connection.token_file).ok()?;
        let stream = match TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, connection.port)), CONNECT) {
            Ok(stream) => stream,
            Err(e) => {
                // That app crashed: nobody listens there any more. Windows takes longer than we wait to say so; an app that
                // does listen is connected at once, however busy it is.
                if matches!(e.kind(), std::io::ErrorKind::ConnectionRefused | std::io::ErrorKind::TimedOut) {
                    forget(dir, connection.port);
                }
                return None;
            }
        };
        stream.set_nodelay(true).ok()?;
        stream.set_read_timeout(Some(HANDSHAKE)).ok()?;
        let mut window = Self { port: connection.port, headless: connection.headless, lists: connection.lists, caller: None, input: BufReader::new(stream.try_clone().ok()?), output: stream };
        let ours = secret();
        say(&mut window.output, &json!({ "hello": ours })).ok()?;
        let answer = line(&mut window.input, HELLO_BYTES).ok()?;
        let theirs = answer["nonce"].as_str()?;
        // Another program may listen here after the app crashed: it does not know the token.
        if !proves(&token, "app", &ours, theirs, answer["proof"].as_str()?) {
            return None;
        }
        say(&mut window.output, &json!({ "proof": proof(&token, "client", &ours, theirs) })).ok()?;
        // Making a report of a large model takes as long as it takes.
        window.output.set_read_timeout(None).ok()?;
        Some(window)
    }
}

impl Window {
    pub(crate) fn ask(&mut self, id: &str, params: &Value) -> Answer {
        let gone = |e: std::io::Error| format!("The app closed before it answered ({e}). Look at the document before you try again: the command may have been carried out.");
        let mut request = json!({ "command": id, "params": params });
        if let Some(caller) = &self.caller {
            request["caller"] = json!(caller);
        }
        let answer = say(&mut self.output, &request).and_then(|()| line(&mut self.input, LINE_BYTES));
        match answer {
            Err(e) => Answer::Done(Err(gone(e))),
            Ok(answer) if answer["moved"] == true => Answer::Moved,
            Ok(mut answer) => Answer::Done(match answer["error"].as_str() {
                Some(error) => Err(error.into()),
                None => Ok(answer["ok"].take()),
            }),
        }
    }
}

impl Host for Window {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        match self.ask(id, params) {
            Answer::Done(answer) => answer,
            Answer::Moved => Err("The document just moved to the open app. Try again.".into()),
        }
    }
}

/// An error when this file is open in the app of the tool `app`, or in its server without a window: whoever works there
/// would lose it, or write over what another process saves now.
pub fn free(app: &str, path: &Path) -> Result<(), String> {
    let same = |other: &Path| path.canonicalize().is_ok_and(|path| other.canonicalize().is_ok_and(|other| other == path));
    // The server without a window saves its own documents.
    let Some(dir) = crate::settings_dir(app) else { return Ok(()) };
    let open = Window::those(&dir, |c| c.pid != std::process::id()).any(|mut w| match w.execute("document.inspect", &json!({})) {
        Ok(seen) => seen["files"].as_array().into_iter().flatten().filter_map(Value::as_str).any(|file| same(Path::new(file))),
        // Assistants may not come in; which document is in front is known all the same.
        Err(_) => Front::of(&dir, w.port).and_then(|front| front.path).is_some_and(|file| same(&file)),
    });
    if open { Err(format!("{} is open in the app, or an assistant has it open while the app is closed. Change it there (send, or mcp without --headless), or close it there first.", path.display())) } else { Ok(()) }
}

fn connection_file(dir: &Path, port: u16) -> PathBuf {
    dir.join(format!("{CONNECTION}{port}.json"))
}

fn front_file(dir: &Path, port: u16) -> PathBuf {
    dir.join(format!("{FRONT}{port}.json"))
}

fn token_file(dir: &Path, port: u16) -> PathBuf {
    dir.join(format!("agent-control-{port}.token"))
}

fn forget(dir: &Path, port: u16) {
    let _ = std::fs::remove_file(connection_file(dir, port));
    let _ = std::fs::remove_file(token_file(dir, port));
}

fn line(input: &mut impl BufRead, most: u64) -> std::io::Result<Value> {
    let mut text = Vec::new();
    input.take(most).read_until(b'\n', &mut text)?;
    if text.last() != Some(&b'\n') {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(serde_json::from_slice(&text)?)
}

fn say(output: &mut TcpStream, message: &Value) -> std::io::Result<()> {
    output.write_all(format!("{message}\n").as_bytes())
}

/// 32 random bytes as hexadecimal text.
pub(crate) fn secret() -> String {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).expect("the system gives random numbers");
    hex(&bytes)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn mac(token: &str, who: &str, client: &str, app: &str) -> Hmac<sha2::Sha256> {
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(token.trim().as_bytes()).expect("any length will do");
    mac.update(format!("openaec-command 1 {who} {client} {app}").as_bytes());
    mac
}

fn proof(token: &str, who: &str, client: &str, app: &str) -> String {
    hex(&mac(token, who, client, app).finalize().into_bytes())
}

fn proves(token: &str, who: &str, client: &str, app: &str, shown: &str) -> bool {
    let bytes: Option<Vec<u8>> = shown.is_ascii().then(|| (0..shown.len() / 2).map(|i| u8::from_str_radix(&shown[2 * i..2 * i + 2], 16)).collect::<Result<_, _>>().ok()).flatten();
    bytes.is_some_and(|bytes| mac(token, who, client, app).verify_slice(&bytes).is_ok())
}

/// Write a file in one go, readable by its user only. On Windows the settings folder itself is the user's own.
pub(crate) fn replace(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let new = path.with_extension(format!("new-{}", std::process::id()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&new)?.write_all(bytes)?;
    std::fs::rename(&new, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("openaec-link-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn echo(request: Request) {
        // The app answers from another thread, as a window does.
        std::thread::spawn(move || {
            let result = if request.command == "no" { Err("not now".to_string()) } else { Ok(json!({ "did": request.command, "with": request.params })) };
            request.answer(result);
        });
    }

    #[test]
    fn a_client_finds_the_open_app_and_its_commands_run_there() {
        let dir = dir("open");
        assert!(Window::open(&dir).is_none(), "no app yet");
        let server = Server::start(&dir, "1", echo).unwrap();
        let mut window = Window::open(&dir).unwrap();
        for i in 0..3 {
            assert_eq!(window.execute("a.b", &json!({ "i": i })), Ok(json!({ "did": "a.b", "with": { "i": i } })));
        }
        assert_eq!(window.execute("no", &Value::Null), Err("not now".into()));
        // The token is not in the connection file, and only its user can read it.
        let (connection, token_file) = (connection_file(&dir, server.port), token_file(&dir, server.port));
        let token = std::fs::read_to_string(&token_file).unwrap();
        assert!(!std::fs::read_to_string(connection).unwrap().contains(&token));
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&token_file).unwrap().permissions()) & 0o777, 0o600);
        drop(server);
        assert!(Window::open(&dir).is_none(), "the app closed");
        assert!(window.execute("a.b", &Value::Null).is_err(), "a stopped link carries out nothing");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_app_that_is_open_twice_stays_reachable_when_one_closes() {
        let dir = dir("twice");
        let app = |name: &'static str| Server::start(&dir, "1", move |r| r.answer(Ok(name.into()))).unwrap();
        let who = || Window::open(&dir).map(|mut w| w.execute("a", &Value::Null).unwrap());
        let first = app("first");
        std::thread::sleep(Duration::from_millis(20));
        let second = app("second");
        assert_eq!((who(), Window::all(&dir).count()), (Some("second".into()), 2));
        drop(second);
        assert_eq!(who(), Some("first".into()));
        // One that crashed left its files behind: they go, and the other one answers.
        let gone = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port();
        std::thread::sleep(Duration::from_millis(20));
        let left = Connection { version: 1, pid: 1, port: gone, token_file: token_file(&dir, gone), app: "1".into(), headless: false, lists: false };
        std::fs::write(&left.token_file, "x").unwrap();
        std::fs::write(connection_file(&dir, gone), serde_json::to_string(&left).unwrap()).unwrap();
        assert_eq!(who(), Some("first".into()));
        assert!(!connection_file(&dir, gone).exists() && !left.token_file.exists());
        drop(first);
        assert_eq!((who(), std::fs::read_dir(&dir).unwrap().count()), (None, 0));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_the_token_nothing_runs() {
        let dir = dir("token");
        let ran = Arc::new(AtomicBool::new(false));
        let seen = ran.clone();
        let server = Server::start(&dir, "1", move |request| {
            seen.store(true, Ordering::Release);
            request.answer(Ok(Value::Null));
        })
        .unwrap();
        // The file with the token changed: the app does not prove itself, and neither would the client.
        let token = std::fs::read_to_string(token_file(&dir, server.port)).unwrap();
        std::fs::write(token_file(&dir, server.port), "0".repeat(64)).unwrap();
        assert!(Window::open(&dir).is_none());
        // A client that skips the check, or a page in a browser.
        for lines in ["{\"hello\":\"x\"}\n", "GET / HTTP/1.1\r\n\r\n", "{\"command\":\"a.b\"}\n", &format!("{{\"hello\":\"{}\"}}\n{{\"proof\":\"00\"}}\n{{\"command\":\"a.b\"}}\n", "a".repeat(64))] {
            let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, server.port)).unwrap();
            let _ = stream.write_all(lines.as_bytes());
            let mut answer = String::new();
            let _ = stream.read_to_string(&mut answer);
            assert!(!answer.contains("ok") && !answer.contains(&token), "{answer}");
        }
        assert!(!ran.load(Ordering::Acquire));
        drop(server);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_broken_choice_lets_nobody_in() {
        let dir = dir("settings");
        assert!(Settings::load(&dir).allow);
        let chosen = Settings { when_app_closed: WhenClosed::Headless, read_folder: " /work ".into(), ..Settings::default() };
        chosen.save(&dir).unwrap();
        assert_eq!(Settings::load(&dir), chosen);
        assert_eq!(Settings::load(&dir).folders().read, [PathBuf::from("/work")]);
        std::fs::write(dir.join(SETTINGS_FILE), "{").unwrap();
        assert!(!Settings::load(&dir).allow);
        assert_eq!((WhenClosed::parse("error"), WhenClosed::parse("Launch")), (Some(WhenClosed::Error), None));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_launcher_decides_when_it_is_there() {
        let root = dir("launcher");
        let (app, file) = (root.join("planner"), root.join("launcher").join(SETTINGS_FILE));
        std::fs::create_dir_all(root.join("launcher")).unwrap();
        let program = std::env::current_exe().unwrap();
        let write = |version: u32, program: &Path, apps: Value| std::fs::write(&file, json!({ "version": version, "launcher": program, "apps": apps }).to_string()).unwrap();
        let now = || { let choice = Choice::now(&app); (choice.settings.allow, choice.launcher) };
        let server = Server::start(&app, "1", echo).unwrap();
        let mut window = Window::open(&app).unwrap();
        let mut ask = || window.execute("a.b", &Value::Null);

        // Its own switch, also with the link open: it counts from the next command on.
        assert!(now() == (true, false) && ask().is_ok());
        Settings { allow: false, ..Settings::default() }.save(&app).unwrap();
        assert!(now() == (false, false) && ask().unwrap_err().contains("in the app"));
        // The launcher goes before it, both ways.
        write(1, &program, json!({ "planner": { "allow": true, "whenAppClosed": "error", "readFolder": "/work" } }));
        assert!(now() == (true, true) && ask().is_ok());
        assert_eq!((Choice::now(&app).settings.when_app_closed, Choice::now(&app).settings.folders().read), (WhenClosed::Error, vec!["/work".into()]));
        Settings::default().save(&app).unwrap();
        write(1, &program, json!({ "planner": { "allow": false } }));
        assert!(now() == (false, true) && ask().unwrap_err().contains("launcher"));
        // An app it does not name, and a launcher that is no longer there.
        write(1, &program, json!({ "calc": { "allow": false } }));
        assert_eq!(now(), (true, false));
        write(1, &root.join("gone"), json!({ "planner": { "allow": false } }));
        assert_eq!(now(), (false, true), "it may be updating");
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(std::time::SystemTime::now() - UPDATE).unwrap();
        assert_eq!(now(), (true, false));
        // What cannot be read lets nobody in.
        write(2, &program, json!({ "planner": { "allow": true } }));
        assert_eq!(now(), (false, true));
        std::fs::write(&file, "{").unwrap();
        assert!(now() == (false, true) && ask().is_err());
        drop(server);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
