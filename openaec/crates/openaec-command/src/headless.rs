//! The server without a window. While the app is closed, one process has the open documents of a tool, and the command line,
//! an assistant and the API all talk to that one: what a script does, the assistant sees. [`crate::route::Live`] starts it
//! at the first call that needs it, and nobody has to stop it:
//!
//! - the app opens: it gets every document, with its unsaved work and what can be taken back, and the server is gone;
//! - nobody asks anything for ten minutes: every document is saved in its own file, and the server is gone. The next call
//!   starts it again and goes on in the same file;
//! - an update is about to replace the program ([`stop`]): the same, at once.
//!
//! Unsaved work is also in `agent-kept.json` in the settings folder, so it is still there after a crash, or when it has no
//! file to be saved in. Whoever comes next goes on with it: this server ([`serve`]) or the app ([`recover`]). A large part of
//! a document is in a file of its own ([`attach`]).
use crate::link::{in_file, replace, run_list, Answer, Choice, Request, Server, Window, CONTINUE, RUN};
use crate::{check, cli::Tool, find, Command, Folders, Front, Host};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{File, TryLockError};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

/// The request to give the documents to the app that is open now; the answer is whether all of them went. Like
/// [`CONTINUE`] it is in no list of commands.
pub(crate) const HAND_OVER: &str = "document.handOver";
/// The request to stop now, as when nobody uses it; the answer is whether all work is written down.
pub(crate) const STOP: &str = "document.stop";
/// One of these runs for a tool: it has this file locked, and the system lets go of that whatever happens.
const LOCK: &str = "agent-headless.lock";
const KEPT: &str = "agent-kept.json";
/// The folder with the attachments, in the settings folder.
const ATTACHED: &str = "agent-kept";
/// How long nobody has to ask anything before it stops.
const UNUSED: Duration = Duration::from_secs(600);
/// How soon the app has the documents, and unsaved work is kept.
const TICK: Duration = Duration::from_secs(1);
/// The same while one command follows the other.
const KEEP: Duration = Duration::from_secs(5);
/// The most text of one document that goes to the app. A line of the link takes 256 MB.
const MOST: usize = 128 << 20;
/// How long before the app is asked again to go on with a document that it did not take.
const AGAIN: Duration = Duration::from_secs(10);
/// How long another one gets to start or to stop.
const OTHER: Duration = Duration::from_secs(60);

/// Be the server, until it is not needed any more. It is done at once when there is one already.
pub fn serve(tool: &Tool, dir: &Path) -> Result<(), String> {
    run(dir, tool.version, &tool.commands, |folders| (tool.headless)(folders, None), UNUSED)
}

/// Stop the server, when there is one: every document is saved in its own file, and what cannot be is kept for whoever
/// comes next. It first finishes the command it is at.
pub(crate) fn stop(dir: &Path) -> Result<(), String> {
    let Some(mut server) = Window::all(dir).find(|w| w.headless) else { return Ok(()) };
    match server.ask(STOP, &Value::Null) {
        // It stopped already.
        Answer::Moved | Answer::Done(Ok(Value::Bool(true))) => {}
        Answer::Done(Ok(_)) => return Err("Unsaved work could not be written down, so the server without a window goes on.".into()),
        Answer::Done(Err(error)) => return Err(error),
    }
    drop(server);
    let since = Instant::now();
    while lock(dir).is_ok_and(|only| matches!(only.try_lock(), Err(TryLockError::WouldBlock))) {
        if since.elapsed() > OTHER {
            return Err("The server without a window does not stop.".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

fn lock(dir: &Path) -> std::io::Result<File> {
    std::fs::create_dir_all(dir)?;
    File::options().create(true).truncate(false).write(true).open(dir.join(LOCK))
}

pub(crate) fn run(dir: &Path, version: &str, commands: &[Command], start: impl Fn(Folders) -> Result<Box<dyn Host>, String>, unused: Duration) -> Result<(), String> {
    let only = lock(dir).map_err(|e| e.to_string())?;
    let since = Instant::now();
    // A folder on a network may have no locks: then two may start at the same moment, which is better than none.
    while matches!(only.try_lock(), Err(TryLockError::WouldBlock)) {
        if Window::all(dir).any(|w| w.headless) {
            return Ok(());
        }
        if since.elapsed() > OTHER {
            return Err("Another server without a window does not start or stop.".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let mut folders = Choice::now(dir).settings.folders();
    // Whoever starts without it writes over it.
    let kept = Kept::read(dir)?;
    let mut session = Session { dir, port: 0, host: start(folders.clone())?, stuck: Vec::new(), written: kept.clone(), refused: None, changed: true };
    let mut front = kept.front;
    for document in kept.documents {
        if session.host.execute(CONTINUE, &document).is_err() {
            session.stuck.push(document);
            front = None;
        }
    }
    let (ask, asked) = mpsc::channel::<Request>();
    // When nobody listens any more the request is dropped, and whoever asked looks again.
    let link = Server::listen(dir, version, true, true, Arc::new(move |request| _ = ask.send(request))).map_err(|e| e.to_string())?;
    session.port = link.port;
    if let Some(from) = front {
        Front::move_to(dir, from, link.port, lost(dir, from));
    }
    session.keep(None);
    let tell = |front: Front| _ = link.front(&front);
    tell(session.host.front());
    let (mut used, mut kept) = (Instant::now(), Instant::now());
    loop {
        let asked = asked.recv_timeout(TICK.min(unused)).ok();
        let quiet = asked.is_none();
        let mut leave = None;
        match asked {
            Some(request) if request.command == STOP => leave = Some(request),
            Some(request) if request.command == HAND_OVER => {
                let moved = session.hand_over();
                // Before the answer: whoever hears it looks there.
                if let Some(port) = moved {
                    Front::move_to(dir, link.port, port, false);
                }
                request.answer(Ok(json!(moved.is_some())));
                if moved.is_some() {
                    break;
                }
            }
            Some(request) => {
                (used, session.changed) = (Instant::now(), true);
                let chosen = Choice::now(dir).settings.folders();
                if chosen != folders {
                    folders = chosen;
                    session.host.allow(folders.clone());
                }
                session.host.caller(request.caller.as_deref());
                let unsaved = session.host.front().unsaved;
                let answer = match request.command.as_str() {
                    CONTINUE => session.host.execute(CONTINUE, &request.params),
                    RUN => run_list(commands, session.host.as_mut(), &request.params),
                    id => find(commands, id).and_then(|command| check(command, &request.params)).and_then(|()| session.host.execute(id, &request.params)),
                };
                tell(session.host.front());
                // Saved: what was kept is older than the file now, and must not come back after a crash.
                if unsaved && !session.host.front().unsaved {
                    session.keep(None);
                }
                request.answer(answer);
            }
            None => {
                if let Some(port) = session.hand_over() {
                    Front::move_to(dir, link.port, port, false);
                    break;
                }
            }
        }
        let stop = leave.is_some() || quiet && used.elapsed() >= unused;
        if stop {
            let chosen = Choice::now(dir).settings.folders();
            if chosen != folders {
                folders = chosen;
                session.host.allow(folders.clone());
            }
            session.host.save_all();
        }
        if stop || session.changed && (quiet || kept.elapsed() >= KEEP) {
            kept = Instant::now();
            let done = session.keep(None);
            tell(Front { kept: done, ..session.host.front() });
            if let Some(request) = leave {
                request.answer(Ok(json!(done)));
            }
            // Work that is nowhere else is a reason to go on.
            if stop && done {
                break;
            }
        }
    }
    drop(asked);
    link.close();
    Ok(())
}

struct Session<'a> {
    dir: &'a Path,
    port: u16,
    host: Box<dyn Host>,
    /// What was kept and does not open here. It stays in the file, for the app.
    stuck: Vec<Value>,
    /// What is in the file with unsaved work.
    written: Kept,
    /// When the app did not take everything.
    refused: Option<Instant>,
    /// There may be other work than what is in the file.
    changed: bool,
}

impl Session<'_> {
    /// Give the documents to the app, when it is open; its port when it has them all. What it does not take, because it
    /// would lose something of its own, stays here.
    fn hand_over(&mut self) -> Option<u16> {
        if self.refused.is_some_and(|at| at.elapsed() < AGAIN) {
            return None;
        }
        let mut app = Window::apps(self.dir).next()?;
        let documents = self.host.kept();
        // Whoever works in the one in front stays with it, so that one only goes when all of them do.
        let mut taken: Vec<bool> = Vec::new();
        for (i, document) in documents.iter().enumerate() {
            let waits = i + 1 == documents.len() && taken.contains(&false);
            taken.push(!waits && give(self.dir, &mut app, document));
        }
        self.host.gave(&taken);
        let left = (!unsure(&documents)).then(|| documents.into_iter().zip(&taken).filter(|(_, taken)| !**taken).map(|(document, _)| document).collect());
        self.keep(left);
        self.refused = taken.contains(&false).then(Instant::now);
        self.refused.is_none().then_some(app.port)
    }

    /// Write down the work that is in no file; whether that is done. When the host cannot say what is open, that is what
    /// was `left` of its documents a moment ago, otherwise what was written down before.
    fn keep(&mut self, left: Option<Vec<Value>>) -> bool {
        let front = self.host.front();
        let mut kept = self.host.kept();
        let lost = kept.contains(&Value::Null);
        let mut whole = !lost;
        let work = if unsure(&kept) && left.is_none() {
            // The one in front is saved: what was kept of it is older than its file.
            let saved = |document: &Value| !front.unsaved && front.path.is_some() && document["path"] == json!(front.path) && document["part"] == json!(front.part);
            let documents: Vec<Value> = self.written.documents.iter().filter(|document| !saved(document) || self.stuck.contains(document)).cloned().collect();
            Kept { front: self.written.front.filter(|_| documents.len() == self.written.documents.len()), documents }
        } else {
            if unsure(&kept) {
                kept = left.unwrap_or_default();
            }
            let mut documents = self.stuck.clone();
            for mut document in kept.iter().filter(|document| document["unsaved"] == true).cloned() {
                whole &= complete(self.dir, &document);
                without_steps(&mut document);
                documents.push(document);
            }
            Kept { front: front.unsaved.then_some(self.port), documents }
        };
        self.changed = !whole;
        if work != self.written {
            if write_kept(self.dir, &work.text()).is_err() {
                self.changed = true;
                return false;
            }
            self.written = work;
        }
        // A document that could not be written down may still need what is there.
        if !lost {
            let named: Vec<String> = self.stuck.iter().chain(&kept).flat_map(attachments).map(String::from).collect();
            clean(self.dir, &named);
        }
        whole
    }
}

/// Whether the host cannot say what is open, or can write down none of it.
fn unsure(kept: &[Value]) -> bool {
    !kept.is_empty() && kept.iter().all(Value::is_null)
}

/// Without what can be taken back: that is not worth the room.
fn without_steps(document: &mut Value) {
    for steps in ["undo", "redo"] {
        document.as_object_mut().map(|document| document.remove(steps));
    }
}

/// Where the attachment `name` of a document is, in the settings folder `dir`; it is there once it was [`attach`]ed. Whoever goes on
/// with the document reads it before it answers.
pub fn attachment(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let right = (1..=128).contains(&name.len()) && !name.starts_with('.') && !name.ends_with('.') && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_.".contains(&b));
    if right { Ok(dir.join(ATTACHED).join(name)) } else { Err(format!("{name:?} is no name for an attachment: use small letters, digits, -, _ and ., such as the SHA-256 of what is in it.")) }
}

/// Write an attachment, before a document names it in [`Host::kept`]. It stays for as long as one does; after that it is removed,
/// so a host looks whether it is still there before it names it again. The same name is always the same contents.
pub fn attach(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    let path = attachment(dir, name)?;
    std::fs::create_dir_all(dir.join(ATTACHED)).and_then(|()| replace(&path, bytes)).map_err(|e| format!("{}: {e}", path.display()))
}

fn attachments(document: &Value) -> impl Iterator<Item = &str> {
    document["attachments"].as_array().into_iter().flatten().filter_map(Value::as_str)
}

/// Whether this is all of the document as it is now: no older version, and nothing it names is missing.
fn complete(dir: &Path, document: &Value) -> bool {
    document["behind"] != true && attachments(document).all(|name| attachment(dir, name).is_ok_and(|path| path.is_file()))
}

/// Remove every attachment that no document names.
fn clean(dir: &Path, named: &[String]) {
    for file in std::fs::read_dir(dir.join(ATTACHED)).into_iter().flatten().flatten() {
        if !named.iter().any(|name| file.file_name() == name.as_str()) {
            let _ = std::fs::remove_file(file.path());
        }
    }
}

/// Whether the app goes on with this document. Unsaved work that is not [`complete`] stays here, with the rest of it.
fn give(dir: &Path, app: &mut Window, document: &Value) -> bool {
    if document.is_null() || document["behind"] == true {
        return false;
    }
    let large = |document: &Value| document.to_string().len() > MOST;
    let short = !complete(dir, document);
    if !short && !large(document) {
        return app.execute(CONTINUE, document).is_ok();
    }
    let mut less = document.clone();
    without_steps(&mut less);
    if short || large(&less) {
        if document["unsaved"] == true {
            return false;
        }
        less = in_file(&document["path"], &document["chosen"], &document["part"], &document["callers"]);
    }
    app.execute(CONTINUE, &less).is_ok()
}

/// The work that is in no file.
#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
struct Kept {
    /// The port of the server that kept it, when what was in front there is the last of these.
    front: Option<u16>,
    documents: Vec<Value>,
}

impl Kept {
    /// Nothing when there is no file. One that is there and cannot be read is an error: there is work in it.
    fn read(dir: &Path) -> Result<Self, String> {
        let path = dir.join(KEPT);
        let wrong = |why: String| format!("The unsaved work in {} cannot be read: {why}. To go on without it, move that file to another place, together with the folder {ATTACHED} next to it.", path.display());
        match std::fs::read(&path) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(wrong(e.to_string())),
            // What a power cut can leave: there is nothing in it.
            Ok(bytes) if bytes.iter().all(|b| *b == 0 || b.is_ascii_whitespace()) => Ok(Self::default()),
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| wrong(e.to_string())),
        }
    }

    /// Empty when there is nothing.
    fn text(&self) -> String {
        if self.documents.is_empty() { String::new() } else { serde_json::to_string(self).unwrap_or_default() }
    }
}

fn write_kept(dir: &Path, text: &str) -> std::io::Result<()> {
    match text {
        "" => std::fs::remove_file(dir.join(KEPT)).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) }),
        text => replace(&dir.join(KEPT), text.as_bytes()),
    }
}

/// Whether it stopped, as in a crash, before the last changes were written down.
fn lost(dir: &Path, port: u16) -> bool {
    Front::of(dir, port).is_some_and(|front| front.unsaved && !front.kept)
}

/// An error when there is kept work that cannot be read: then no server starts.
pub(crate) fn readable(dir: &Path) -> Result<(), String> {
    Kept::read(dir).map(|_| ())
}

/// Whether the document that is in front on this port is written down.
pub(crate) fn waits(dir: &Path, port: u16) -> bool {
    Kept::read(dir).is_ok_and(|kept| kept.front == Some(port))
}

/// The app opened, on this port: it gets the work that the server without a window kept. While that server still runs it
/// hands its documents over itself, so this waits for that.
pub(crate) fn recover(dir: &Path, port: u16, carry_out: &dyn Fn(Request)) {
    if !dir.join(KEPT).exists() {
        return;
    }
    let Ok(only) = lock(dir) else { return };
    let _ = only.lock();
    let Ok(Kept { front, documents }) = Kept::read(dir) else { return };
    if documents.is_empty() {
        return;
    }
    let taken = |document: &Value| {
        let (request, answer) = Request::new(CONTINUE, document.clone());
        carry_out(request);
        answer.recv().is_ok_and(|answer| answer.is_ok())
    };
    let mut last = false;
    let left: Vec<Value> = documents.into_iter().filter(|document| { last = taken(document); !last }).collect();
    if let Some(from) = front.filter(|_| last) {
        Front::move_to(dir, from, port, lost(dir, from));
    }
    let named: Vec<String> = left.iter().flat_map(attachments).map(String::from).collect();
    // Whoever still waits for one that did not go hears that now.
    if write_kept(dir, &Kept { front: None, documents: left }.text()).is_ok() {
        clean(dir, &named);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// Two documents, of which the app takes only the one in front.
    struct Two(Arc<Mutex<Vec<Vec<bool>>>>);
    impl Host for Two {
        fn execute(&mut self, _: &str, _: &Value) -> Result<Value, String> {
            Ok(Value::Null)
        }
        fn kept(&self) -> Vec<Value> {
            vec![json!({ "path": "a", "unsaved": true }), json!({ "path": "b", "unsaved": true })]
        }
        fn gave(&mut self, taken: &[bool]) {
            self.0.lock().unwrap().push(taken.into());
        }
    }

    /// A document that is written down and one of which only an older version is, until both are saved in their file.
    #[derive(Default)]
    struct Behind {
        saved: bool,
        gave: Vec<Vec<bool>>,
    }
    struct Shared(Arc<Mutex<Behind>>);
    impl Host for Shared {
        fn execute(&mut self, _: &str, _: &Value) -> Result<Value, String> {
            Ok(Value::Null)
        }
        fn kept(&self) -> Vec<Value> {
            let seen = self.0.lock().unwrap();
            let gone = seen.gave.last().cloned().unwrap_or_default();
            let all = [json!({ "path": "a", "unsaved": true }), json!({ "path": "b", "unsaved": true, "behind": true })];
            if seen.saved { Vec::new() } else { all.into_iter().enumerate().filter(|(i, _)| gone.get(*i) != Some(&true)).map(|(_, document)| document).collect() }
        }
        fn gave(&mut self, taken: &[bool]) {
            self.0.lock().unwrap().gave.push(taken.into());
        }
        fn save_all(&mut self) {
            self.0.lock().unwrap().saved = true;
        }
    }

    /// A document with a large part in a file of its own, which it writes when `writes`.
    struct Large {
        dir: PathBuf,
        writes: Arc<Mutex<bool>>,
        open: bool,
    }
    impl Host for Large {
        fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
            let model = std::fs::read(attachment(&self.dir, params["attachments"][0].as_str().unwrap_or(""))?).map_err(|e| e.to_string())?;
            assert_eq!((id, model.as_slice()), (CONTINUE, b"model".as_slice()));
            self.open = true;
            Ok(Value::Null)
        }
        fn kept(&self) -> Vec<Value> {
            if *self.writes.lock().unwrap() {
                attach(&self.dir, "model-1", b"model").unwrap();
            }
            if self.open { vec![json!({ "path": null, "unsaved": true, "attachments": ["model-1"] })] } else { Vec::new() }
        }
        fn gave(&mut self, taken: &[bool]) {
            self.open = taken != [true];
        }
    }

    #[test]
    fn a_large_part_is_kept_in_a_file_of_its_own() {
        let dir = std::env::temp_dir().join(format!("openaec-large-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let writes = Arc::new(Mutex::new(false));
        let start = |open: bool| {
            let (at, writes) = (dir.clone(), Arc::clone(&writes));
            let server = std::thread::spawn(move || run(&at, "1", &[], |_| Ok(Box::new(Large { dir: at.clone(), writes: Arc::clone(&writes), open })), UNUSED));
            while Window::open(&dir).is_none() {
                std::thread::sleep(Duration::from_millis(10));
            }
            server
        };
        let file = attachment(&dir, "model-1").unwrap();
        // Without the model it is not all written down, so it goes on.
        let first = start(true);
        assert!(stop(&dir).unwrap_err().contains("goes on"));
        *writes.lock().unwrap() = true;
        attach(&dir, "of-nobody", b"x").unwrap();
        stop(&dir).unwrap();
        first.join().unwrap().unwrap();
        assert!(file.is_file() && !attachment(&dir, "of-nobody").unwrap().exists());
        // The next one goes on with it, and still has it.
        let second = start(false);
        stop(&dir).unwrap();
        second.join().unwrap().unwrap();
        assert!(file.is_file() && Kept::read(&dir).unwrap().documents.len() == 1);
        // What was kept cannot be read for a moment: nothing starts, so nothing is lost.
        let text = std::fs::read(dir.join(KEPT)).unwrap();
        std::fs::write(dir.join(KEPT), "{").unwrap();
        assert!(run(&dir, "1", &[], |_| panic!("not started"), UNUSED).unwrap_err().contains("cannot be read"));
        assert!(file.is_file());
        for empty in ["", "\0\0"] {
            std::fs::write(dir.join(KEPT), empty).unwrap();
            assert!(Kept::read(&dir).unwrap().documents.is_empty());
        }
        std::fs::write(dir.join(KEPT), text).unwrap();
        // The app reads it too, and then nobody needs it any more.
        let (at, (heard, got)) = (dir.clone(), mpsc::channel());
        let app = Server::start(&dir, "1", move |r| {
            let read = std::fs::read(attachment(&at, r.params["attachments"][0].as_str().unwrap()).unwrap());
            heard.send(read.unwrap()).unwrap();
            r.answer(Ok(Value::Null));
        });
        assert_eq!(got.recv_timeout(OTHER).unwrap(), b"model");
        let since = Instant::now();
        while file.exists() {
            assert!(since.elapsed() < OTHER);
            std::thread::sleep(Duration::from_millis(10));
        }
        drop(app);
        for wrong in ["", "..", ".x", "x.", "X", "a/b", "a\\b", "c:x"] {
            assert!(attach(&dir, wrong, b"x").is_err(), "{wrong}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A document that is not in a file, as long as the host can say what is open.
    struct Unsure(Arc<Mutex<bool>>);
    impl Host for Unsure {
        fn execute(&mut self, _: &str, _: &Value) -> Result<Value, String> {
            Ok(Value::Null)
        }
        fn kept(&self) -> Vec<Value> {
            vec![if *self.0.lock().unwrap() { json!({ "path": null, "unsaved": true }) } else { Value::Null }]
        }
    }

    #[test]
    fn what_was_written_down_stays_when_the_host_cannot_say_what_is_open() {
        let dir = std::env::temp_dir().join(format!("openaec-unsure-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let sure = Arc::new(Mutex::new(true));
        let (at, says) = (dir.clone(), Arc::clone(&sure));
        let server = std::thread::spawn(move || run(&at, "1", &[], |_| Ok(Box::new(Unsure(Arc::clone(&says)))), UNUSED));
        while Kept::read(&dir).unwrap().documents.is_empty() {
            std::thread::sleep(Duration::from_millis(10));
        }
        *sure.lock().unwrap() = false;
        assert!(stop(&dir).unwrap_err().contains("goes on"));
        assert_eq!(Kept::read(&dir).unwrap().documents.len(), 1);
        *sure.lock().unwrap() = true;
        stop(&dir).unwrap();
        server.join().unwrap().unwrap();
        assert_eq!(Kept::read(&dir).unwrap().documents.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Documents by hand: what the host says is open, and what is in front.
    #[derive(Default)]
    struct Says {
        kept: Vec<Value>,
        /// After the app took some.
        then: Option<Vec<Value>>,
        front: Front,
    }
    struct Told(Arc<Mutex<Says>>);
    impl Host for Told {
        fn execute(&mut self, _: &str, _: &Value) -> Result<Value, String> {
            Ok(Value::Null)
        }
        fn front(&self) -> Front {
            self.0.lock().unwrap().front.clone()
        }
        fn kept(&self) -> Vec<Value> {
            self.0.lock().unwrap().kept.clone()
        }
        fn gave(&mut self, _: &[bool]) {
            let mut says = self.0.lock().unwrap();
            if let Some(then) = says.then.take() {
                says.kept = then;
            }
        }
    }

    #[test]
    fn work_that_is_saved_or_taken_does_not_come_back_when_the_host_cannot_say_what_is_open() {
        let dir = std::env::temp_dir().join(format!("openaec-told-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // As the server has it, so the app does not take the kept work itself.
        let only = lock(&dir).unwrap();
        only.lock().unwrap();
        let work = |path: &str| json!({ "path": path, "unsaved": true });
        let says = Arc::new(Mutex::new(Says { kept: vec![work("a"), work("b")], ..Says::default() }));
        let mut session = Session { dir: &dir, port: 1, host: Box::new(Told(Arc::clone(&says))), stuck: vec![json!({ "path": "b", "unsaved": true, "now": "stuck" })], written: Kept::default(), refused: None, changed: true };
        let paths = || Kept::read(&dir).unwrap().documents.iter().map(|d| d["path"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert!(session.keep(None) && paths() == ["b", "a", "b"]);
        // `b` is in front and saved, and then nothing can be said: only the older version of `b` goes, not what never opened here.
        *says.lock().unwrap() = Says { kept: vec![Value::Null], front: Front { path: Some("b".into()), ..Front::default() }, ..Says::default() };
        assert!(!session.keep(None) && session.changed && paths() == ["b", "a"]);
        // The app takes `a`, and what is left cannot be written down.
        *says.lock().unwrap() = Says { kept: vec![work("a"), Value::Null], then: Some(vec![Value::Null]), ..Says::default() };
        let got: Arc<Mutex<Vec<Value>>> = Arc::default();
        let heard = Arc::clone(&got);
        let app = Server::start(&dir, "1", move |r| { heard.lock().unwrap().push(r.params["path"].clone()); r.answer(Ok(Value::Null)) }).unwrap();
        assert_eq!(session.hand_over(), None);
        assert_eq!(*got.lock().unwrap(), ["a"]);
        assert_eq!(paths(), ["b"]);
        assert!(!session.keep(None) && paths() == ["b"]);
        drop(app);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_older_version_does_not_go_to_the_app() {
        let dir = std::env::temp_dir().join(format!("openaec-behind-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let got: Arc<Mutex<Vec<Value>>> = Arc::default();
        let heard = Arc::clone(&got);
        let app = Server::start(&dir, "1", move |r| { heard.lock().unwrap().push(r.params["path"].clone()); r.answer(Ok(Value::Null)) }).unwrap();
        let seen = Arc::default();
        run(&dir, "1", &[], |_| Ok(Box::new(Shared(Arc::clone(&seen)))), Duration::from_millis(50)).unwrap();
        assert_eq!(*got.lock().unwrap(), ["a"]);
        assert_eq!(seen.lock().unwrap().gave, [[true, false]]);
        drop(app);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_document_in_front_stays_with_whoever_works_in_it() {
        let dir = std::env::temp_dir().join(format!("openaec-two-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let app = Server::start(&dir, "1", |r| { let good = r.params["path"] == "b"; r.answer(if good { Ok(Value::Null) } else { Err("no".into()) }) }).unwrap();
        let seen = Arc::default();
        run(&dir, "1", &[], |_| Ok(Box::new(Two(Arc::clone(&seen)))), Duration::from_millis(50)).unwrap();
        assert_eq!(seen.lock().unwrap()[0], [false, false]);
        // It stopped, and both are kept.
        assert_eq!(Kept::read(&dir).unwrap().documents.len(), 2);
        drop(app);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
