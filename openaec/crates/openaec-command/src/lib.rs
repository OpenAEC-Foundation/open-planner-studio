//! Everything an OpenAEC tool does is a command (docs/opdrachten.md): `file.save`, `report.addSection`, `viewer.fit`.
//! A tool has one module with all its commands. The screen, the command line, an AI assistant and the API are four ways
//! in; they all call the same `execute(id, params)` and hold no logic themselves.
//!
//! This crate is what every tool shares around its module:
//!
//! - [`Command`]: what a command is called, what it does and which parameters it takes, with [`check`] for a call;
//! - [`Host`]: whatever carries out commands: the open app, or a session without a window;
//! - [`link`]: the open app lets programs of the same user in, through a file in its settings folder;
//! - [`headless`]: one server without a window for each tool, with the open documents while the app is closed;
//! - [`route::Live`]: sends a call to the open app, or to that server, and decides what happens when neither is there;
//! - [`mcp`]: the server for an AI assistant; [`api`]: the one for other programs; [`cli`]: the command line.
//!
//! The way it works follows ArtCraft (github.com/storytold), so an assistant drives every tool the same way.
#[cfg(feature = "link")]
pub mod api;
#[cfg(feature = "link")]
pub mod cli;
#[cfg(feature = "link")]
pub mod connect;
pub mod callers;
pub mod folders;
#[cfg(feature = "link")]
pub mod headless;
#[cfg(feature = "link")]
pub mod link;
#[cfg(feature = "link")]
pub mod mcp;
pub mod rank;
#[cfg(feature = "link")]
pub mod route;

pub use callers::Callers;
pub use folders::Folders;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

/// One command of a tool.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    /// `group.name`, the same in every form of the tool and for good: scripts use it.
    pub id: String,
    /// What it does, in English, for the person or the assistant that picks it.
    pub description: String,
    /// The parameters as a JSON Schema object.
    pub params: Value,
    /// It works on the screen, so it needs the open app.
    pub needs_app: bool,
    /// It changes the document or writes a file.
    pub changes: bool,
    /// It makes another document, such as an import of a whole project, beside or in the place of the one in front: the
    /// session starts an empty document first, and the result is in no file. Without tabs it takes `discard`, as `file.new`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub new_document: bool,
    /// Other English words that people use for it, such as `holiday` for `calendar.update`. Only the search reads them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
}

impl Command {
    pub fn new(id: &str, description: &str) -> Self {
        Self { id: id.into(), description: description.into(), params: json!({ "type": "object", "properties": {}, "additionalProperties": false }), needs_app: false, changes: false, new_document: false, keywords: Vec::new() }
    }

    /// A parameter with its JSON Schema.
    pub fn param(mut self, name: &str, schema: Value) -> Self {
        self.params["properties"][name] = schema;
        self
    }

    /// A parameter that has to be there.
    pub fn required(mut self, name: &str, schema: Value) -> Self {
        self = self.param(name, schema);
        match self.params["required"].as_array_mut() {
            Some(names) => names.push(name.into()),
            None => self.params["required"] = json!([name]),
        }
        self
    }

    pub fn needs_app(mut self) -> Self {
        self.needs_app = true;
        self
    }

    pub fn changes(mut self) -> Self {
        self.changes = true;
        self
    }

    pub fn new_document(mut self) -> Self {
        (self.changes, self.new_document) = (true, true);
        self
    }

    pub fn keywords(mut self, words: &[&str]) -> Self {
        self.keywords = words.iter().map(|word| word.to_string()).collect();
        self
    }
}

/// The command `id` of a list, or an error that names the ones that look like it.
pub fn find<'a>(commands: &'a [Command], id: &str) -> Result<&'a Command, String> {
    commands.iter().find(|c| c.id == id).ok_or_else(|| {
        let group = id.split('.').next().unwrap_or("");
        let near: Vec<&str> = commands.iter().map(|c| c.id.as_str()).filter(|c| c.split('.').next() == Some(group)).collect();
        if near.is_empty() { format!("Unknown command {id}. Searching for commands without words gives all their names.") } else { format!("Unknown command {id}. There are: {}.", near.join(", ")) }
    })
}

/// Check a call before it runs: the parameters are the ones the command knows, and of the right kind. A name that is
/// not a parameter is an error, not something to skip: whoever calls believes it does something.
pub fn check(command: &Command, params: &Value) -> Result<(), String> {
    let empty = Map::new();
    let given = match params {
        Value::Null => &empty,
        Value::Object(given) => given,
        _ => return Err(format!("{}: the parameters are a JSON object.", command.id)),
    };
    members(&command.params, given, true).map_err(|why| format!("{}: {why}", command.id))
}

/// Whether an object has the parts it has to have, and no others. In a value a schema that names no parts, or leaves
/// `additionalProperties` open, lets anything through; the parameters themselves are always closed.
fn members(schema: &Value, given: &Map<String, Value>, closed: bool) -> Result<(), String> {
    let empty = Map::new();
    let known = schema["properties"].as_object().unwrap_or(&empty);
    for name in schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        // `null` is an answer only where the schema says so; anywhere else it is the same as not given.
        if given.get(name).is_none_or(|value| value.is_null() && fits(&known.get(name).cloned().unwrap_or_default(), value).is_err()) {
            return Err(format!("{name} is required."));
        }
    }
    for (name, value) in given {
        let Some(schema) = known.get(name) else {
            if !closed {
                continue;
            }
            let names: Vec<&str> = known.keys().map(String::as_str).collect();
            return Err(format!("{name} is not a parameter. {}", if names.is_empty() { "It takes none.".into() } else { format!("It takes: {}.", names.join(", ")) }));
        };
        if !value.is_null() {
            fits(schema, value).map_err(|why| if why.ends_with('.') { format!("{name}: {why}") } else { format!("{name} {why}.") })?;
        }
    }
    Ok(())
}

/// The commands that match these words, best first ([`rank`]); without words all of them.
pub fn list<'a>(commands: &'a [Command], search: &str) -> Vec<&'a Command> {
    if search.trim().is_empty() {
        return commands.iter().collect();
    }
    let entries: Vec<_> = commands.iter().map(|c| rank::Entry { id: &c.id, description: &c.description, keywords: &c.keywords }).collect();
    rank::rank(&entries, search).into_iter().map(|(i, _)| &commands[i]).collect()
}

/// How many commands a search gives when the caller does not say.
pub const FOUND: usize = 20;

/// The answer to an assistant that looks for a command. All it gets stays in its context, so without words it is only
/// the name of every command, and with words at most `max` commands with their parameters, best first; `total` says how
/// many there are when some were left out. When nothing matches it gets the groups, to look further.
pub fn search(commands: &[Command], words: Option<&str>, max: Option<usize>) -> Value {
    let words = words.unwrap_or("").trim();
    if words.is_empty() {
        return json!({ "names": commands.iter().map(|c| &c.id).collect::<Vec<_>>() });
    }
    let found = list(commands, words);
    if found.is_empty() {
        let groups: std::collections::BTreeSet<_> = commands.iter().filter_map(|c| c.id.split('.').next()).collect();
        return json!({ "commands": [], "groups": groups });
    }
    // The keywords did their work.
    let shown: Vec<Command> = found.iter().take(max.unwrap_or(FOUND)).map(|c| Command { keywords: Vec::new(), ..(*c).clone() }).collect();
    if shown.len() < found.len() { json!({ "commands": shown, "total": found.len() }) } else { json!({ "commands": shown }) }
}

/// The most commands in one call of an assistant.
pub const BATCH: usize = 500;

/// Why [`run`] stopped.
#[derive(Debug, PartialEq)]
pub struct Stopped {
    pub error: String,
    /// The results of the commands before the one that failed, which stay done; `None` when nothing stays done: the call
    /// was wrong and nothing ran, or the host took the whole list back ([`Host::run_all`]).
    pub done: Option<Vec<Value>>,
}

/// Why a host carried out none of a list ([`Host::run_all`]).
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Undone {
    /// The command that failed, counted from 0; `None` when it was not one of them, and the error says what it was.
    pub at: Option<usize>,
    pub error: String,
}

/// Run a list of `{command, params}`. It is checked as a whole before the first one runs. A host that carries out a list as
/// one gets all of it ([`Host::run_all`]); another one command after the other, until the first one that fails.
pub fn run(commands: &[Command], host: &mut dyn Host, calls: &Value) -> Result<Vec<Value>, Stopped> {
    let wrong = |error: String| Stopped { error, done: None };
    let calls = checked(commands, calls).map_err(wrong)?;
    match host.run_all(&calls) {
        Some(Ok(results)) => return Ok(results),
        Some(Err(Undone { at: Some(i), error })) => return Err(wrong(format!("Command {} of {} failed, so none of them was carried out: {error}", i + 1, calls.len()))),
        Some(Err(Undone { at: None, error })) => return Err(wrong(error)),
        None => {}
    }
    let mut done = Vec::new();
    for (i, (id, params)) in calls.iter().enumerate() {
        match host.execute(id, params) {
            Ok(result) => done.push(result),
            Err(e) => return Err(Stopped { error: format!("Command {} of {} failed: {e}", i + 1, calls.len()), done: Some(done) }),
        }
    }
    Ok(done)
}

/// A list of `{command, params}` as `(id, params)`, once every one of them is checked.
pub fn checked<'a>(commands: &[Command], calls: &'a Value) -> Result<Vec<(&'a str, &'a Value)>, String> {
    let calls = calls.as_array().filter(|c| !c.is_empty()).ok_or("commands is required: a list of {command, params}.")?;
    let known = |call: &Value| match call.as_object().and_then(|call| call.keys().find(|key| !matches!(key.as_str(), "command" | "params"))) {
        Some(key) => Err(format!("{key} is not known here; there are command and params.")),
        None => Ok(()),
    };
    let mut checked = Vec::new();
    for (i, call) in calls.iter().enumerate() {
        let id = call["command"].as_str().unwrap_or("");
        known(call).and_then(|()| find(commands, id)).and_then(|c| check(c, &call["params"])).map_err(|e| format!("Nothing was run. Command {}: {e}", i + 1))?;
        checked.push((id, &call["params"]));
    }
    Ok(checked)
}

/// Whether a value fits the part of JSON Schema that commands use.
fn fits(schema: &Value, value: &Value) -> Result<(), String> {
    if let Some(ways) = schema["anyOf"].as_array() {
        let why: Vec<_> = ways.iter().map(|way| fits(way, value)).collect();
        if !why.iter().any(Result::is_ok) {
            why.into_iter().next().unwrap_or(Ok(()))?;
        }
    }
    if let Some(choices) = schema["enum"].as_array() {
        if !choices.contains(value) {
            return Err(format!("is one of {}", Value::from(choices.clone())));
        }
    }
    let right = match schema["type"].as_str() {
        Some("string") => value.is_string(),
        Some("integer") => value.is_i64() || value.is_u64(),
        Some("number") => value.is_number(),
        Some("boolean") => value.is_boolean(),
        Some("array") => value.is_array(),
        Some("object") => value.is_object(),
        Some("null") => value.is_null(),
        _ => true,
    };
    if !right {
        return Err(format!("is a {}", schema["type"].as_str().unwrap_or("value")));
    }
    let under = |limit: &str| schema[limit].as_f64().zip(value.as_f64());
    if under("minimum").is_some_and(|(least, v)| v < least) {
        return Err(format!("is at least {}", schema["minimum"]));
    }
    if under("maximum").is_some_and(|(most, v)| v > most) {
        return Err(format!("is at most {}", schema["maximum"]));
    }
    if let (Some(items), Some(values)) = (schema.get("items"), value.as_array()) {
        values.iter().try_for_each(|v| fits(items, v))?;
    }
    match value.as_object() {
        Some(given) => members(schema, given, schema["additionalProperties"] == false),
        None => Ok(()),
    }
}

/// The document in front in an app or in a session without a window.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Front {
    pub path: Option<std::path::PathBuf>,
    /// A person opened or chose this file, so an assistant may save it wherever it is.
    pub chosen: bool,
    /// It is kept in another place than a file, such as on a server.
    pub elsewhere: bool,
    pub unsaved: bool,
    /// Unsaved, but written down: whoever comes next goes on with it (`headless`).
    pub kept: bool,
    /// Whoever listens on this port has it now. When it is `unsaved` too, the last changes did not come along.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moved: Option<u16>,
    /// Which document in the file, when one file holds more than one, such as one of the plannings in an `.ifcx`. Only the
    /// host reads it: one that gets a `part` goes on with exactly that document or refuses, never with another one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    /// Who works in it ([`Callers::working_in`]); none when the host does not know.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callers: Option<Vec<String>>,
}

/// Whatever carries out the commands of a tool: the open app ([`link::Window`]) or a session without a window. The rest is
/// for a session that others share and that hands its documents over ([`headless`]).
pub trait Host {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String>;
    /// Who asks what comes next ([`link::Request::caller`]), in a session that more than one uses. A host with more than
    /// one document can then see that another one is in front than this caller last worked in ([`Callers`]).
    fn caller(&mut self, _caller: Option<&str>) {}
    fn front(&self) -> Front {
        Front::default()
    }
    /// Every document with something in it, the one in front last: its unsaved work and what can be taken back, as
    /// [`link::CONTINUE`] takes it. Null for one that cannot be handed over. Null, or one with `"behind": true`, also
    /// says that its unsaved work could not be written down, or only an older version of it: the server without a window
    /// does not stop for that. One with `behind` stays here when the open app takes the others, because the newer work is
    /// still here; after a crash it is the best there is, and the app gets it. A host that cannot say what is open gives
    /// only null, never an empty list: what was written down before then stays.
    ///
    /// `"callers"` says who works in it, when the host knows ([`Callers::working_in`]).
    ///
    /// What is too large for the text of a document, such as the model it was read from, goes in a file of its own
    /// ([`headless::attach`]), and the document names it: `"attachments": ["<name>"]`.
    fn kept(&self) -> Vec<Value> {
        Vec::new()
    }
    /// The app has these documents now, in the order of [`Host::kept`].
    fn gave(&mut self, _taken: &[bool]) {}
    /// Save every document in its own file. One that has none, or that cannot be saved, stays as it is.
    fn save_all(&mut self) {}
    /// The person chose other folders.
    fn allow(&mut self, _folders: Folders) {}
    /// Carry out a list of commands, checked already, as one: a later one can use what an earlier one made, such as a new
    /// id; it is one step to take back; and when one fails, nothing of the list stays changed. `None` for a host that does
    /// not do that: [`run`] then gives it the commands one by one.
    fn run_all(&mut self, _calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
        None
    }
}

/// The settings folder of an app, the same one `openaec-ui` uses: `%APPDATA%\OpenAEC\<app>`,
/// `~/Library/Application Support/OpenAEC/<app>` or `~/.config/openaec/<app>`.
pub fn settings_dir(app: &str) -> Option<std::path::PathBuf> {
    let var = |name: &str| std::env::var_os(name).map(std::path::PathBuf::from);
    let base = if cfg!(windows) {
        var("APPDATA").map(|d| d.join("OpenAEC"))
    } else if cfg!(target_os = "macos") {
        var("HOME").map(|h| h.join("Library/Application Support/OpenAEC"))
    } else {
        var("XDG_CONFIG_HOME").or_else(|| var("HOME").map(|h| h.join(".config"))).map(|d| d.join("openaec"))
    };
    base.map(|d| d.join(app))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Adds up: `add` gives the sum so far. With `whole` it carries out a list as one.
    struct Sum {
        total: i64,
        whole: bool,
    }

    impl Host for Sum {
        fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
            if id == "fail" {
                return Err("no".into());
            }
            self.total += params["n"].as_i64().unwrap_or(1);
            Ok(json!(self.total))
        }
        fn run_all(&mut self, calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
            if !self.whole {
                return None;
            }
            let before = self.total;
            let results: Result<Vec<Value>, Undone> = calls.iter().enumerate().map(|(i, (id, params))| self.execute(id, params).map_err(|error| Undone { at: Some(i), error })).collect();
            if results.is_err() {
                self.total = before;
            }
            Some(results)
        }
    }

    #[test]
    fn a_host_may_carry_out_a_list_as_one() {
        let commands = [Command::new("add", "Add.").param("n", json!({ "type": "integer" })).changes(), Command::new("fail", "Fails.")];
        let good = json!([{ "command": "add", "params": { "n": 2 } }, { "command": "add" }]);
        let failing = json!([{ "command": "add", "params": { "n": 2 } }, { "command": "fail" }, { "command": "add" }]);
        for whole in [false, true] {
            let mut sum = Sum { total: 0, whole };
            assert_eq!(run(&commands, &mut sum, &good), Ok(vec![json!(2), json!(3)]));
            assert_eq!(run(&commands, &mut sum, &json!([{ "command": "add", "params": { "n": "x" } }])).unwrap_err().error, "Nothing was run. Command 1: add: n is a integer.");
            assert_eq!(sum.total, 3);
        }
        // One by one, what was done before the failure stays done; as one, nothing does.
        let mut sum = Sum { total: 0, whole: false };
        assert_eq!(run(&commands, &mut sum, &failing), Err(Stopped { error: "Command 2 of 3 failed: no".into(), done: Some(vec![json!(2)]) }));
        assert_eq!(sum.total, 2);
        let mut sum = Sum { total: 0, whole: true };
        assert_eq!(run(&commands, &mut sum, &failing), Err(Stopped { error: "Command 2 of 3 failed, so none of them was carried out: no".into(), done: None }));
        assert_eq!(sum.total, 0);
    }

    #[test]
    fn a_wrong_call_says_what_is_wrong() {
        let commands = [
            Command::new("report.moveSection", "Move a chapter.").required("index", json!({ "type": "integer", "minimum": 0 })).param("to", json!({ "type": "string", "enum": ["up", "down"] })).changes(),
            Command::new("report.generate", "Make the report.").needs_app(),
        ];
        assert_eq!(find(&commands, "report.move").unwrap_err(), "Unknown command report.move. There are: report.moveSection, report.generate.");
        assert!(find(&commands, "nope").unwrap_err().contains("gives all their names"));
        let command = find(&commands, "report.moveSection").unwrap();
        for (params, error) in [
            (json!({}), "index is required"),
            (json!({ "index": null }), "index is required"),
            (json!({ "index": "1" }), "index is a integer"),
            (json!({ "index": -1 }), "at least 0"),
            (json!({ "index": 1, "to": "left" }), "is one of [\"up\",\"down\"]"),
            (json!({ "index": 1, "too": "up" }), "too is not a parameter. It takes: "),
            (json!([1]), "JSON object"),
        ] {
            let wrong = check(command, &params).unwrap_err();
            assert!(wrong.starts_with("report.moveSection: ") && wrong.contains(error), "{wrong}");
        }
        assert_eq!(check(command, &json!({ "index": 1, "to": "up" })), Ok(()));
        // What is wrong deeper in a value is said just as well.
        let heating = json!({ "type": "object", "properties": { "generator": { "type": "string", "enum": ["pump", "boiler"] } }, "required": ["generator"], "additionalProperties": false });
        let command = Command::new("energy.update", "Change it.").param("heating", heating.clone()).param("rooms", json!({ "type": "array", "items": heating })).param("free", json!({ "type": "object" })).param("way", json!({ "anyOf": [{ "type": "number" }, { "enum": ["auto"] }] }));
        for (params, error) in [
            (json!({ "heating": { "generator": "steam" } }), "energy.update: heating: generator is one of [\"pump\",\"boiler\"]."),
            (json!({ "heating": { "generator": "pump", "x": 1 } }), "energy.update: heating: x is not a parameter. It takes: generator."),
            (json!({ "way": "x" }), "energy.update: way is a number."),
            (json!({ "rooms": [{ "generator": "pump" }, {}] }), "energy.update: rooms: generator is required."),
        ] {
            assert_eq!(check(&command, &params).unwrap_err(), error);
        }
        assert_eq!(check(&command, &json!({ "heating": { "generator": "pump" }, "free": { "a": 1 }, "way": "auto" })), Ok(()));
        // A choice that can be taken away: it has to be given, and may be nothing.
        let command = Command::new("pile.assign", "Give it a type.").required("type", json!({ "anyOf": [{ "type": "string" }, { "type": "null" }] }));
        assert_eq!(check(&command, &json!({ "type": null })), Ok(()));
        assert_eq!(check(&command, &json!({})).unwrap_err(), "pile.assign: type is required.");
        assert_eq!(check(&command, &json!({ "type": 1 })).unwrap_err(), "pile.assign: type is a string.");
        assert_eq!(check(&commands[1], &Value::Null), Ok(()));
        assert!(check(&commands[1], &json!({ "a": 1 })).unwrap_err().ends_with("It takes none."));
    }
}
