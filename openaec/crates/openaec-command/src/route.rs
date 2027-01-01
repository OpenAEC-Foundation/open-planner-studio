//! Where a call goes, of an assistant, a script or another program: to the open app, and when that is closed to whatever the
//! person chose.
use crate::link::{in_file, replace, secret, Answer, Choice, WhenClosed, Window, CONTINUE, RUN};
use crate::{headless::{self, HAND_OVER}, Front, Host, Undone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Child;
use std::time::{Duration, Instant};

/// How long a starting app gets. An MCP client gives a call about a minute.
const LAUNCH: Duration = Duration::from_secs(45);
const POLL: Duration = Duration::from_millis(100);
/// How long a script is still at work in the file that was open, from one call of the command line to the next.
const SCRIPT: Duration = Duration::from_secs(600);
/// Where a script was at work, for its next call.
const SCRIPT_AT: &str = "agent-script.json";
/// How long an opening app gets to take the work that was kept.
const TAKING: Duration = Duration::from_secs(10);
/// How often the document may go to another program during one call.
const MOVES: usize = 5;

/// What is in [`SCRIPT_AT`]: who had the document, and as whom the script asked.
#[derive(Serialize, Deserialize)]
struct Script {
    port: u16,
    caller: String,
}

/// Starts a program; it stays when this one stops.
pub type Start = Box<dyn Fn() -> Result<Option<Child>, String>>;

/// Looks before every call where it goes, so the app may start and stop while the assistant stays connected:
///
/// - the person does not let assistants use the app: an error;
/// - the app is open: the call goes there;
/// - it is closed, and its server without a window runs ([`crate::headless`]): the call goes there;
/// - neither: `when_closed`, otherwise the choice of the person, decides which of the two starts. By default it is the app.
///
/// The document moves along. When the app opens, it goes on with everything that was open without a window, unsaved work and
/// all; when it closes, the caller goes on in the file that was in front. What cannot move is said once, in an error,
/// before anything is done in another document.
pub struct Live {
    pub app: String,
    pub dir: PathBuf,
    pub when_closed: Option<WhenClosed>,
    pub launch: Start,
    pub headless: Start,
    pub launch_time: Duration,
    /// Who carried out the last command.
    last: Option<u16>,
    /// As whom it asks ([`crate::link::Request::caller`]).
    caller: String,
    /// Every command is a program of its own, as in a script.
    script: bool,
}

impl Live {
    pub fn new(app: &str, dir: PathBuf, launch: Start, headless: Start) -> Self {
        Self { app: app.into(), dir, when_closed: None, launch, headless, launch_time: LAUNCH, last: None, caller: secret()[..16].into(), script: false }
    }

    /// For one command of a script, which goes on where the one before it was.
    pub fn script(self) -> Self {
        Self { script: true, ..self }
    }

    /// Start the app, or the server without a window, and wait until it listens.
    fn start(&self, headless: bool) -> Result<Window, String> {
        let what = if headless { format!("{} without a window", self.app) } else { self.app.clone() };
        let start = if headless { &self.headless } else { &self.launch };
        let mut child = start().map_err(|e| format!("{} is closed and could not be started: {e}", self.app))?;
        let since = Instant::now();
        let found = loop {
            std::thread::sleep(POLL.min(self.launch_time));
            // Whichever is there first: the person may just have opened the app.
            if let Some(window) = Window::open(&self.dir).filter(|w| headless || !w.headless) {
                break Ok(window);
            }
            let stopped = child.as_mut().and_then(|child| child.try_wait().ok().flatten()).filter(|status| !status.success());
            if let Some(status) = stopped {
                let why = headless::readable(&self.dir).err().filter(|_| headless).unwrap_or_default();
                break Err(format!("{what} was started and stopped again ({status}). {why}").trim_end().into());
            }
            if since.elapsed() > self.launch_time {
                break Err(format!("{what} was started but does not answer yet. Try again in a moment{}", if headless { "." } else { "; if a question is open on the screen, the person has to answer it first." }));
            }
        };
        // Nothing is left behind when it stops before this program does.
        std::thread::spawn(move || child.map(|mut child| child.wait()));
        found
    }

    /// Who has the document: the one the caller is working in, otherwise the app that started last, otherwise the server
    /// without a window. When that server and the app are both there, the app gets its documents first.
    fn window(&mut self) -> Option<Window> {
        let mut all: Vec<Window> = Window::all(&self.dir).collect();
        if all.first().is_some_and(|w| !w.headless) && all.last().is_some_and(|w| w.headless) {
            let mut server = all.pop()?;
            if let Answer::Done(Ok(Value::Bool(false))) = server.ask(HAND_OVER, &Value::Null) {
                // The app would lose something else, so it stays where it is.
                all.push(server);
            }
        }
        if self.script && self.last.is_none() {
            let at = self.dir.join(SCRIPT_AT);
            let lately = std::fs::metadata(&at).and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().map_or(true, |since| since < SCRIPT));
            let before = std::fs::read(at).ok().filter(|_| lately).and_then(|text| serde_json::from_slice::<Script>(&text).ok());
            if let Some(Script { port, caller }) = before {
                (self.last, self.caller) = (Some(port), caller);
            }
        }
        let last = self.last.map(|port| Front::now_at(&self.dir, port));
        let place = all.iter().position(|w| Some(w.port) == last).unwrap_or(0);
        all.into_iter().nth(place)
    }

    /// The document that was in front goes on in this one, when it is another than the last time. `false` when this one just
    /// stopped too: look again.
    fn follow(&mut self, window: &mut Window) -> Result<bool, String> {
        let last = self.last.replace(window.port);
        if self.script {
            let _ = replace(&self.dir.join(SCRIPT_AT), json!(Script { port: window.port, caller: self.caller.clone() }).to_string().as_bytes());
        }
        let Some(last) = last.filter(|port| *port != window.port) else { return Ok(true) };
        let since = Instant::now();
        let mut before = Front::now_at(&self.dir, last);
        // A server that goes on with kept work still keeps it, so once it is there nobody waits.
        while before != window.port && headless::waits(&self.dir, before) && since.elapsed() < TAKING {
            std::thread::sleep(POLL);
            before = Front::now_at(&self.dir, last);
        }
        if before == window.port {
            let left = Front::of(&self.dir, last).unwrap_or_default();
            if left.callers.is_some() && !not_new(window) {
                self.last = Some(last);
                return Ok(false);
            }
            let short = left.moved.is_some() && left.unsaved;
            return if short { Err(self.moved("It stopped by itself, and the last changes may be missing.")) } else { Ok(true) };
        }
        let front = Front::of(&self.dir, before);
        let knows = front.as_ref().is_some_and(|front| front.callers.is_some());
        if let Some(Front { path: Some(path), chosen, part, callers, .. }) = &front {
            match window.ask(CONTINUE, &in_file(&json!(path), &json!(chosen), &json!(part), &json!(callers))) {
                Answer::Done(answer) => answer.map_err(|why| {
                    _ = knows && not_new(window);
                    self.moved(&format!("{} is not in front any more: {why}", path.display()))
                })?,
                Answer::Moved => {
                    self.last = Some(last);
                    return Ok(false);
                }
            };
        } else if knows && !not_new(window) {
            self.last = Some(last);
            return Ok(false);
        }
        self.nothing_lost(front).map(|()| true)
    }

    fn moved(&self, what: &str) -> String {
        format!("{} was closed since the last command. {what} Nothing was done now. Look at the document with document.inspect before you go on.", self.app)
    }

    fn nothing_lost(&self, front: Option<Front>) -> Result<(), String> {
        match front {
            Some(Front { path: None, elsewhere: true, .. }) => Err(self.moved("The document is not in a file on this computer, so it is not open here; a new one is.")),
            Some(Front { unsaved: false, .. }) => Ok(()),
            Some(Front { path: Some(path), .. }) => Err(self.moved(&format!("{} is open again; what was changed after it was saved last may be gone.", path.display()))),
            Some(_) => Err(self.moved("The document was never saved, so it is gone; a new one is open.")),
            None => Err(self.moved("Another document may be open.")),
        }
    }
}

/// The document of the caller may not have come along. Then the one that is in front is somebody else's, and the caller is
/// not new in it ([`crate::Callers::go_on`]). `false` when this window just stopped too.
fn not_new(window: &mut Window) -> bool {
    let nothing = in_file(&Value::Null, &json!(false), &Value::Null, &json!([]));
    !matches!(window.ask(CONTINUE, &nothing), Answer::Moved)
}

impl Live {
    /// Ask whoever has the document. With `lists` only one that takes [`RUN`]: `None` when another one has it.
    fn ask(&mut self, id: &str, params: &Value, lists: bool) -> Result<Option<Value>, String> {
        let choice = Choice::now(&self.dir);
        choice.check()?;
        for _ in 0..MOVES {
            let mut window = match self.window() {
                Some(window) => window,
                None => match self.when_closed.unwrap_or(choice.settings.when_app_closed) {
                    WhenClosed::Launch => self.start(false)?,
                    WhenClosed::Headless => self.start(true)?,
                    WhenClosed::Error => return Err(format!("{} is closed. Open it and try again.", self.app)),
                },
            };
            window.caller = Some(self.caller.clone());
            if !self.follow(&mut window)? {
                continue;
            }
            if lists && !window.lists {
                return Ok(None);
            }
            if let Answer::Done(answer) = window.ask(id, params) {
                return answer.map(Some);
            }
        }
        Err(format!("{} opens and closes all the time. Try again in a moment.", self.app))
    }
}

impl Host for Live {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        self.ask(id, params, false).map(Option::unwrap_or_default)
    }

    /// Whoever has the document and takes [`RUN`] carries out the list as its host does; another one gets the commands one by one.
    fn run_all(&mut self, calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
        let calls: Vec<Value> = calls.iter().map(|(id, params)| json!({ "command": id, "params": params })).collect();
        match self.ask(RUN, &json!({ "commands": calls }), true) {
            Ok(None | Some(Value::Null)) => None,
            Ok(Some(Value::Array(results))) => Some(Ok(results)),
            Ok(Some(undone)) => Some(Err(serde_json::from_value(undone).unwrap_or_else(|e| Undone { at: None, error: e.to_string() }))),
            Err(error) => Some(Err(Undone { at: None, error })),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::link::{self, Server, Settings};
    use crate::{headless, Command, Folders, Stopped};
    use std::path::Path;
    use std::sync::{Arc, Mutex, OnceLock};
    use std::thread::JoinHandle;

    /// A document that is one text, in an app or without one: `add` puts something behind it.
    #[derive(Clone, Default)]
    struct Doc {
        path: Option<String>,
        now: String,
        saved: String,
        part: Option<String>,
        /// Who worked in it where it came from.
        callers: Value,
        folders: Folders,
    }

    impl Host for Doc {
        fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
            match id {
                "callers" => return Ok(self.callers.clone()),
                CONTINUE if params["path"].is_null() && params["now"].is_null() => self.callers = params["callers"].clone(),
                "add" => self.now += params["text"].as_str().unwrap_or("+"),
                CONTINUE if params["now"].is_null() && self.path.as_deref() == params["path"].as_str() => {}
                CONTINUE if self.now != self.saved => return Err("Something else is open.".into()),
                "file.open" | CONTINUE if params["now"].is_null() => {
                    let path = params["path"].as_str().unwrap();
                    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
                    (self.path, self.now, self.saved, self.part) = (Some(path.into()), text.clone(), text, params["part"].as_str().map(String::from));
                    self.callers = params["callers"].clone();
                }
                CONTINUE => (self.path, self.now, self.saved) = (params["path"].as_str().map(String::from), params["now"].as_str().unwrap().into(), params["saved"].as_str().unwrap().into()),
                "save" => {
                    std::fs::write(self.path.as_ref().ok_or("no file")?, &self.now).unwrap();
                    self.saved = self.now.clone();
                }
                "folders" => return Ok(json!([self.folders.read, self.folders.write])),
                "part" => return Ok(json!(self.part)),
                "fail" => return Err("full".into()),
                "slow" => std::thread::sleep(Duration::from_millis(300)),
                _ => {}
            }
            Ok(json!(self.now))
        }
        fn front(&self) -> Front {
            Front { path: self.path.clone().map(Into::into), chosen: true, unsaved: self.now != self.saved, part: self.part.clone(), callers: Some(vec!["somebody".into()]), ..Front::default() }
        }
        fn kept(&self) -> Vec<Value> {
            let kept = json!({ "path": self.path, "now": self.now, "saved": self.saved, "unsaved": self.now != self.saved });
            if self.path.is_none() && self.now.is_empty() { Vec::new() } else { vec![kept] }
        }
        fn gave(&mut self, taken: &[bool]) {
            if taken == [true] {
                *self = Self::default();
            }
        }
        fn save_all(&mut self) {
            let _ = self.execute("save", &Value::Null);
        }
        fn allow(&mut self, folders: Folders) {
            self.folders = folders;
        }
        fn run_all(&mut self, calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
            let before = self.clone();
            let results: Result<Vec<Value>, Undone> = calls.iter().enumerate().map(|(i, (id, params))| self.execute(id, params).map_err(|error| Undone { at: Some(i), error })).collect();
            if results.is_err() {
                *self = before;
            }
            Some(results)
        }
    }

    type Opened = (Arc<Server>, Arc<Mutex<Doc>>);

    fn app(dir: &Path) -> Opened {
        opened(dir, false).0
    }

    /// An app, which carries out lists as one when it says so; with the requests it got.
    fn opened(dir: &Path, lists: bool) -> (Opened, Arc<Mutex<Vec<String>>>) {
        let (doc, asked) = (Arc::new(Mutex::new(Doc::default())), Arc::<Mutex<Vec<String>>>::default());
        let link: Arc<OnceLock<std::sync::Weak<Server>>> = Arc::default();
        let (inside, own, heard) = (doc.clone(), link.clone(), asked.clone());
        let carry_out = move |r: link::Request| {
            heard.lock().unwrap().push(r.command.clone());
            let mut doc = inside.lock().unwrap();
            let answer = if r.command == RUN { link::run_list(&commands(), &mut *doc, &r.params) } else { doc.execute(&r.command, &r.params) };
            if let Some(link) = own.wait().upgrade() {
                link.front(&doc.front()).unwrap();
            }
            r.answer(answer);
        };
        let server = Arc::new(if lists { Server::start_with_lists(dir, "1", carry_out) } else { Server::start(dir, "1", carry_out) }.unwrap());
        link.set(Arc::downgrade(&server)).unwrap();
        ((server, doc), asked)
    }

    /// The server without a window, as a thread of the test.
    fn server(dir: &Path, unused: Duration) -> JoinHandle<Result<(), String>> {
        let dir = dir.to_path_buf();
        std::thread::spawn(move || headless::run(&dir, "1", &commands(), |folders| Ok(Box::new(Doc { folders, ..Doc::default() })), unused))
    }

    fn commands() -> [Command; 8] {
        ["callers", "add", "file.open", "save", "folders", "slow", "part", "fail"].map(|id| Command { params: json!({ "type": "object", "properties": { "path": {}, "text": {} } }), ..Command::new(id, "") })
    }
    const LONG: Duration = Duration::from_secs(600);

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("openaec-route-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn set(dir: &Path, when_app_closed: WhenClosed) {
        Settings { when_app_closed, ..Settings::default() }.save(dir).unwrap();
    }

    fn never() -> Start {
        Box::new(|| panic!("not started"))
    }

    /// Someone who starts the server without a window when that is needed, and keeps count.
    fn caller(dir: &Path, unused: Duration) -> (Live, Arc<Mutex<Vec<JoinHandle<Result<(), String>>>>>) {
        let started: Arc<Mutex<Vec<_>>> = Arc::default();
        let (at, all) = (dir.to_path_buf(), started.clone());
        (Live::new("Tool", dir.into(), never(), Box::new(move || { all.lock().unwrap().push(server(&at, unused)); Ok(None) })), started)
    }

    fn add(live: &mut Live, text: &str) -> Result<Value, String> {
        live.execute("add", &json!({ "text": text }))
    }

    fn until(what: &str, done: impl Fn() -> bool) {
        let since = Instant::now();
        while !done() {
            assert!(since.elapsed() < Duration::from_secs(20), "{what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_call_goes_to_what_is_open_and_otherwise_to_what_the_person_chose() {
        let dir = folder("choice");
        let open: Arc<Mutex<Option<Opened>>> = Arc::default();
        let launch = |start: Start| Live { launch_time: Duration::from_millis(400), ..Live::new("Tool", dir.clone(), start, never()) };

        // Closed: the app starts and the call waits. Closed again: it starts again.
        let mut calls = launch({ let (open, dir) = (open.clone(), dir.clone()); Box::new(move || { *open.lock().unwrap() = Some(app(&dir)); Ok(None) }) });
        assert_eq!(add(&mut calls, "a"), Ok(json!("a")));
        open.lock().unwrap().take();
        assert!(add(&mut calls, "b").unwrap_err().contains("never saved, so it is gone"));
        assert_eq!(add(&mut calls, "b"), Ok(json!("b")));
        open.lock().unwrap().take();
        assert!(add(&mut launch(Box::new(|| Err("no such program".into()))), "a").unwrap_err().contains("no such program"));
        assert!(add(&mut launch(Box::new(|| Ok(None))), "a").unwrap_err().contains("does not answer yet"));
        #[cfg(unix)]
        assert!(add(&mut launch(Box::new(|| Ok(std::process::Command::new("false").spawn().ok()))), "a").unwrap_err().contains("stopped again"));
        // Whoever asks hears why, also when the reason is in the work that was kept.
        #[cfg(unix)]
        {
            std::fs::write(dir.join("agent-kept.json"), "{").unwrap();
            let mut closed = Live::new("Tool", dir.clone(), never(), Box::new(|| Ok(std::process::Command::new("false").spawn().ok())));
            closed.when_closed = Some(WhenClosed::Headless);
            assert!(add(&mut closed, "a").unwrap_err().contains("agent-kept.json cannot be read"));
            std::fs::remove_file(dir.join("agent-kept.json")).unwrap();
        }

        // The choice of the person, and the one on the command line that goes before it.
        set(&dir, WhenClosed::Error);
        assert_eq!(add(&mut launch(never()), "a"), Err("Tool is closed. Open it and try again.".into()));
        let (mut without, started) = caller(&dir, LONG);
        without.when_closed = Some(WhenClosed::Headless);
        assert_eq!(add(&mut without, "a"), Ok(json!("a")));
        // The folders that are chosen now count.
        Settings { read_folder: "/in".into(), write_folder: "/out".into(), ..Settings::default() }.save(&dir).unwrap();
        assert_eq!(without.execute("folders", &json!({})), Ok(json!([["/in"], ["/out"]])));
        assert!(without.execute("nope", &json!({})).unwrap_err().contains("Unknown command"));
        // Assistants are not let in: nothing starts, and what runs does nothing.
        Settings { allow: false, ..Settings::default() }.save(&dir).unwrap();
        assert!(add(&mut launch(never()), "a").unwrap_err().contains("does not let assistants") && add(&mut without, "a").is_err());
        assert_eq!(started.lock().unwrap().len(), 1);

        set(&dir, WhenClosed::Error);
        let seen = app(&dir);
        started.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        assert_eq!(seen.1.lock().unwrap().now, "a");
        drop(seen);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn everyone_works_in_one_document_and_it_moves_along() {
        let dir = folder("moves");
        let file = dir.join("a.txt");
        std::fs::write(&file, "a").unwrap();
        set(&dir, WhenClosed::Headless);
        let (mut live, started) = caller(&dir, LONG);

        // An assistant and a script, at the same moment, without a window: one server, one document.
        live.execute("file.open", &json!({ "path": file })).unwrap();
        let (mut script, second) = caller(&dir, LONG);
        script = script.script();
        assert_eq!((add(&mut live, "b"), add(&mut script, "c")), (Ok(json!("ab")), Ok(json!("abc"))));
        server(&dir, LONG).join().unwrap().unwrap();
        assert_eq!((started.lock().unwrap().len(), second.lock().unwrap().len()), (1, 0));

        // The person opens the app: the work is there before anyone asks anything, and the server is gone.
        let first = app(&dir);
        started.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        assert_eq!(first.1.lock().unwrap().now, "abc");
        assert_eq!((add(&mut live, "d"), add(&mut script, "e")), (Ok(json!("abcd")), Ok(json!("abcde"))));
        // The app hears that they come from there, so they are not new to it.
        assert_eq!(live.execute("callers", &Value::Null), Ok(json!([])));

        // It is saved and the app closes: on without a window, in the same file and the same part of it, also for a script
        // that knows of nothing.
        first.1.lock().unwrap().part = Some("planning 2".into());
        live.execute("save", &Value::Null).unwrap();
        drop(first);
        let (script, second) = caller(&dir, LONG);
        assert_eq!(add(&mut script.script(), "f"), Ok(json!("abcdef")));
        assert_eq!(live.execute("part", &Value::Null), Ok(json!("planning 2")));
        assert_eq!(live.execute("callers", &Value::Null), Ok(json!(["somebody"])));
        assert_eq!((add(&mut live, "g"), second.lock().unwrap().len()), (Ok(json!("abcdefg")), 1));

        // An app with other work in it keeps that, and so does the server; whoever is new works in the app.
        let busy = app(&dir);
        *busy.1.lock().unwrap() = Doc { now: "mine".into(), ..Doc::default() };
        assert_eq!(add(&mut live, "h"), Ok(json!("abcdefgh")));
        // The next call of the script is another program; it stays where it was.
        assert_eq!(caller(&dir, LONG).0.script().execute("nope", &json!({})), Err("Unknown command nope. Searching for commands without words gives all their names.".into()));
        assert_eq!(add(&mut caller(&dir, LONG).0, "!"), Ok(json!("mine!")));

        // What was not saved is gone when that app closes, and that is said once, before anything is done.
        let mut other = caller(&dir, LONG).0;
        add(&mut other, "!").unwrap();
        drop(busy);
        assert!(add(&mut other, "i").unwrap_err().contains("never saved, so it is gone"));
        assert_eq!(other.execute("callers", &Value::Null), Ok(json!([])), "the next one hears that it is not new");
        assert_eq!(add(&mut other, "i"), Ok(json!("abcdefghi")));

        // A second app that opens changes nothing for whoever works in the first.
        let again = app(&dir);
        second.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        let extra = app(&dir);
        assert_eq!((add(&mut live, "j"), extra.1.lock().unwrap().now.as_str()), (Ok(json!("abcdefghij")), ""));

        // The file is gone.
        live.execute("save", &Value::Null).unwrap();
        drop((again, extra));
        std::fs::remove_file(&file).unwrap();
        assert!(add(&mut live, "k").unwrap_err().contains("is not in front any more"));
        assert_eq!(add(&mut live, "k"), Ok(json!("k")));
        assert_eq!(started.lock().unwrap().len(), 1);
        drop(app(&dir));
    }

    #[test]
    fn whoever_has_the_document_hears_who_asks() {
        /// Answers `who` with the caller it heard.
        #[derive(Default)]
        struct Who(Option<String>);
        impl Host for Who {
            fn execute(&mut self, _: &str, _: &Value) -> Result<Value, String> {
                Ok(json!(self.0))
            }
            fn caller(&mut self, caller: Option<&str>) {
                self.0 = caller.map(String::from);
            }
        }
        let who = || [Command::new("who", "")];
        let ask = |live: &mut Live| live.execute("who", &Value::Null).unwrap().as_str().unwrap().to_string();
        let live = |dir: &Path| Live::new("Tool", dir.into(), never(), never());
        let check = |dir: &Path| {
            let (mut one, mut two) = (live(dir), live(dir));
            let (first, second) = (ask(&mut one), ask(&mut two));
            assert_ne!(first, second);
            assert_eq!((ask(&mut one), ask(&mut two)), (first.clone(), second), "the same for as long as it is connected");
            // Every command of a script is a program of its own, and still the same caller.
            let script = ask(&mut live(dir).script());
            assert_eq!(ask(&mut live(dir).script()), script);
            assert_ne!(script, first);
        };
        let dir = folder("who");
        let app = Server::start_with_lists(&dir, "1", |r| {
            let caller = json!(r.caller);
            r.answer(Ok(caller));
        });
        check(&dir);
        drop(app);
        let at = dir.clone();
        let server = std::thread::spawn(move || headless::run(&at, "1", &who(), |_| Ok(Box::new(Who::default())), LONG));
        until("the server is there", || Window::open(&dir).is_some());
        let _ = std::fs::remove_file(dir.join(SCRIPT_AT));
        check(&dir);
        headless::stop(&dir).unwrap();
        server.join().unwrap().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_list_is_one_change_without_a_window_and_goes_one_by_one_in_an_app_that_does_not_say_otherwise() {
        let dir = folder("list");
        set(&dir, WhenClosed::Headless);
        let (mut live, started) = caller(&dir, LONG);
        let commands = commands();
        let (a, b) = (json!({ "command": "add", "params": { "text": "a" } }), json!({ "command": "add", "params": { "text": "b" } }));
        assert_eq!(crate::run(&commands, &mut live, &json!([a, b])), Ok(vec![json!("a"), json!("ab")]));
        let failing = json!([a, { "command": "fail" }]);
        assert_eq!(crate::run(&commands, &mut live, &failing), Err(Stopped { error: "Command 2 of 2 failed, so none of them was carried out: full".into(), done: None }));
        assert_eq!(add(&mut live, "c"), Ok(json!("abc")));
        // The person opens an app that does not take lists: one command at a time, and what was done before the failure stays.
        let (open, asked) = opened(&dir, false);
        started.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        assert_eq!(crate::run(&commands, &mut live, &failing), Err(Stopped { error: "Command 2 of 2 failed: full".into(), done: Some(vec![json!("abca")]) }));
        assert!(asked.lock().unwrap().ends_with(&["add".into(), "fail".into()]));
        drop(open);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_app_that_takes_lists_gets_one_as_a_whole() {
        let dir = folder("lists");
        set(&dir, WhenClosed::Error);
        let ((server, doc), asked) = opened(&dir, true);
        let mut live = Live::new("Tool", dir.clone(), never(), never());
        let (a, b) = (json!({ "command": "add", "params": { "text": "a" } }), json!({ "command": "add", "params": { "text": "b" } }));
        assert_eq!(crate::run(&commands(), &mut live, &json!([a, b])), Ok(vec![json!("a"), json!("ab")]));
        assert_eq!(crate::run(&commands(), &mut live, &json!([a, { "command": "fail" }])), Err(Stopped { error: "Command 2 of 2 failed, so none of them was carried out: full".into(), done: None }));
        assert_eq!(doc.lock().unwrap().now, "ab");
        assert_eq!(*asked.lock().unwrap(), [RUN, RUN]);
        drop(server);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn it_saves_and_stops_when_an_update_asks() {
        let dir = folder("update");
        let file = dir.join("a.txt");
        std::fs::write(&file, "a").unwrap();
        set(&dir, WhenClosed::Headless);
        assert_eq!(headless::stop(&dir), Ok(()));
        let (mut live, started) = caller(&dir, LONG);
        let stop = || {
            assert_eq!(headless::stop(&dir), Ok(()));
            assert!(Window::open(&dir).is_none());
            started.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        };
        // One without a file is kept, one with a file is saved; the assistant notices nothing.
        add(&mut live, "x").unwrap();
        stop();
        assert_eq!(add(&mut live, "y"), Ok(json!("xy")));
        live.execute("folders", &Value::Null).unwrap();
        stop();
        std::fs::remove_file(dir.join("agent-kept.json")).unwrap();
        let mut live = caller(&dir, LONG);
        live.0.execute("file.open", &json!({ "path": file })).unwrap();
        add(&mut live.0, "b").unwrap();
        // Also while assistants may not come in.
        Settings { allow: false, ..Settings::default() }.save(&dir).unwrap();
        assert_eq!(headless::stop(&dir), Ok(()));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "ab");
        // The open app stays.
        let open = app(&dir);
        assert_eq!(headless::stop(&dir), Ok(()));
        assert!(Window::open(&dir).is_some());
        drop(open);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn it_saves_and_stops_when_nobody_uses_it() {
        let dir = folder("stops");
        let file = dir.join("a.txt");
        std::fs::write(&file, "a").unwrap();
        set(&dir, WhenClosed::Headless);
        let (mut live, started) = caller(&dir, Duration::from_millis(300));
        let stopped = || started.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        live.execute("file.open", &json!({ "path": file })).unwrap();
        // It does not stop during a command.
        live.execute("slow", &Value::Null).unwrap();
        add(&mut live, "b").unwrap();
        stopped();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "ab");
        assert!(Window::open(&dir).is_none() && !dir.join("agent-kept.json").exists());
        // The assistant notices nothing.
        assert_eq!(add(&mut live, "c"), Ok(json!("abc")));
        stopped();

        // A document that has no file is kept: for the next call, and for the app when the person opens that.
        let (mut other, long) = caller(&dir, LONG);
        other.execute("add", &json!({ "text": "x" })).unwrap();
        let first = app(&dir);
        long.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        assert_eq!(first.1.lock().unwrap().now, "x");
        drop(first);
        let (mut live, started) = caller(&dir, Duration::from_millis(300));
        add(&mut live, "y").unwrap();
        let join = || started.lock().unwrap().pop().unwrap().join().unwrap().unwrap();
        join();
        assert!(dir.join("agent-kept.json").exists());
        assert_eq!(add(&mut live, "z"), Ok(json!("yz")));
        join();
        // Also while assistants may not come in: it is the work of the person.
        Settings { allow: false, ..Settings::default() }.save(&dir).unwrap();
        let first = app(&dir);
        until("the app has what was kept", || first.1.lock().unwrap().now == "yz");
        until("and it is kept no longer", || !dir.join("agent-kept.json").exists());
        set(&dir, WhenClosed::Headless);
        // The person saves it and closes the app: the assistant goes on in that file.
        {
            let mut doc = first.1.lock().unwrap();
            doc.path = Some(file.display().to_string());
            doc.execute("save", &Value::Null).unwrap();
            first.0.front(&doc.front()).unwrap();
        }
        drop(first);
        assert_eq!(add(&mut live, "!"), Ok(json!("yz!")));
        join();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
