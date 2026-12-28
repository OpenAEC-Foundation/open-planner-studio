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
//! file to be saved in. Whoever comes next goes on with it: this server ([`serve`]) or the app ([`recover`]).
use crate::link::{in_file, replace, run_list, Answer, Choice, Request, Server, Window, CONTINUE, RUN};
use crate::{check, cli::Tool, find, Command, Folders, Front, Host};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{File, TryLockError};
use std::io::ErrorKind;
use std::path::Path;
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
    let kept = Kept::read(dir);
    let mut session = Session { dir, port: 0, host: start(folders.clone())?, stuck: Vec::new(), written: kept.text(), refused: None, changed: true };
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
    session.keep();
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
                let unsaved = session.host.front().unsaved;
                let answer = match request.command.as_str() {
                    CONTINUE => session.host.execute(CONTINUE, &request.params),
                    RUN => run_list(commands, session.host.as_mut(), &request.params),
                    id => find(commands, id).and_then(|command| check(command, &request.params)).and_then(|()| session.host.execute(id, &request.params)),
                };
                tell(session.host.front());
                // Saved: what was kept is older than the file now, and must not come back after a crash.
                if unsaved && !session.host.front().unsaved {
                    session.keep();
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
            let done = session.keep();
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
    written: String,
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
        let mut documents = self.host.kept();
        // Whoever works in the one in front stays with it, so that one only goes when all of them do.
        let front = documents.pop();
        let mut taken: Vec<bool> = documents.into_iter().map(|document| give(&mut app, document)).collect();
        if let Some(front) = front {
            taken.push(!taken.contains(&false) && give(&mut app, front));
        }
        self.host.gave(&taken);
        self.keep();
        self.refused = taken.contains(&false).then(Instant::now);
        self.refused.is_none().then_some(app.port)
    }

    /// Write down the work that is in no file; whether that is done.
    fn keep(&mut self) -> bool {
        self.changed = false;
        let mut documents = self.stuck.clone();
        let mut whole = true;
        for mut document in self.host.kept().into_iter().filter(|document| document.is_null() || document["unsaved"] == true) {
            whole &= !document.is_null() && document["behind"] != true;
            if !document.is_null() {
                without_steps(&mut document);
                documents.push(document);
            }
        }
        let text = Kept { front: self.host.front().unsaved.then_some(self.port), documents }.text();
        if text != self.written {
            if write_kept(self.dir, &text).is_err() {
                self.changed = true;
                return false;
            }
            self.written = text;
        }
        self.changed = !whole;
        whole
    }
}

/// Without what can be taken back: that is not worth the room.
fn without_steps(document: &mut Value) {
    for steps in ["undo", "redo"] {
        document.as_object_mut().map(|document| document.remove(steps));
    }
}

/// Whether the app goes on with this document. An older version of it stays here, with the newer work.
fn give(app: &mut Window, mut document: Value) -> bool {
    if document["behind"] == true {
        return false;
    }
    let large = |document: &Value| document.to_string().len() > MOST;
    if large(&document) {
        without_steps(&mut document);
        if large(&document) {
            if document["unsaved"] == true {
                return false;
            }
            document = in_file(&document["path"], &document["chosen"], &document["part"]);
        }
    }
    app.execute(CONTINUE, &document).is_ok()
}

/// The work that is in no file.
#[derive(Default, Serialize, Deserialize)]
struct Kept {
    /// The port of the server that kept it, when what was in front there is the last of these.
    front: Option<u16>,
    documents: Vec<Value>,
}

impl Kept {
    fn read(dir: &Path) -> Self {
        std::fs::read(dir.join(KEPT)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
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

/// Whether the document that is in front on this port is written down.
pub(crate) fn waits(dir: &Path, port: u16) -> bool {
    Kept::read(dir).front == Some(port)
}

/// The app opened, on this port: it gets the work that the server without a window kept. While that server still runs it
/// hands its documents over itself, so this waits for that.
pub(crate) fn recover(dir: &Path, port: u16, carry_out: &dyn Fn(Request)) {
    if !dir.join(KEPT).exists() {
        return;
    }
    let Ok(only) = lock(dir) else { return };
    let _ = only.lock();
    let Kept { front, documents } = Kept::read(dir);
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
    // Whoever still waits for one that did not go hears that now.
    let _ = write_kept(dir, &Kept { front: None, documents: left }.text());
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
        assert_eq!(Kept::read(&dir).documents.len(), 2);
        drop(app);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
