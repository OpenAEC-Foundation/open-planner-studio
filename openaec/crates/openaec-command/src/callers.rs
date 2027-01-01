//! Which document everyone who asks works in ([`crate::link::Request::caller`]). Somebody else can bring another one to
//! the front: the person with a click, or another assistant. What was meant for the first one must not land in that one,
//! so it is refused until the caller chose. The screen does the same (`openaec-kit/session.ts`).
use crate::Command;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;

/// The document that was not in front, and did not come along when the app closed.
const GONE: u64 = u64::MAX;

#[derive(Debug, Default)]
pub struct Callers {
    /// The tool has tabs, and `document.select` brings one to the front. Without it, seeing the document is choosing it.
    select: bool,
    /// Who asks now. Nobody is stopped who does not say who it is.
    now: Option<String>,
    at: HashMap<String, u64>,
}

impl Callers {
    pub fn new(commands: &[Command]) -> Self {
        Self { select: commands.iter().any(|c| c.id == "document.select"), ..Self::default() }
    }

    /// What comes next is from this one.
    pub fn asks(&mut self, caller: Option<&str>) {
        self.now = caller.map(String::from);
    }

    /// Before a command: an error when it would go to another document than the caller worked in. `open` has the number
    /// and the file of every open document, in the order of the tabs; `front` is the place of the one in front.
    pub fn check(&mut self, command: &Command, params: &Value, open: &[(u64, Option<&Path>)], front: usize) -> Result<(), String> {
        let (Some(now), Some((number, path))) = (&self.now, open.get(front)) else { return Ok(()) };
        let Some(own) = self.at.get(now).copied() else {
            // New here: it starts in the one in front.
            if command.id != "app.folders" {
                self.at.insert(now.clone(), *number);
            }
            return Ok(());
        };
        // Dropping the work of somebody else is no way to choose: look at it first.
        let drops = !self.select && params["discard"] == true;
        if own == *number || (chooses(command) && !drops) || matches!(command.id.as_str(), "document.inspect" | "app.folders" | "app.screenshot") {
            return Ok(());
        }
        let name = path.map_or_else(|| "a document without a file".into(), |path| path.display().to_string());
        let place = open.iter().position(|(number, _)| *number == own);
        let back = match place.map(|place| (place, open[place].1)) {
            Some((place, _)) if self.select => format!("document.select with index {place} goes back to yours"),
            Some((_, None)) => "Only the person can bring yours to the front".into(),
            Some(_) => "file.open goes back to yours".into(),
            None => "Yours is not open any more; file.open opens it again when it has a file".into(),
        };
        let on = if self.select { format!("document.select with index {front} goes on in this one") } else { "after document.inspect you go on in this one".into() };
        Err(format!("Another document is in front than the one you worked in: {name}. It may hold unsaved work of somebody else. Nothing was done. {back}; {on}."))
    }

    /// After a command that succeeded, with the number of the document that is in front now. `empty` says that it is a new
    /// one that nobody touched.
    pub fn done(&mut self, command: &Command, front: u64, empty: bool) {
        let Some(now) = &self.now else { return };
        // What comes up behind a document that closes can be anybody's.
        if chooses(command) || (command.id == "file.close" && empty) || (command.id == "document.inspect" && !self.select) {
            self.at.insert(now.clone(), front);
        }
    }

    /// Who works in this document, for whoever goes on with it.
    pub fn working_in(&self, number: u64) -> Vec<String> {
        let mut all: Vec<String> = self.at.iter().filter(|(_, at)| **at == number).map(|(caller, _)| caller.clone()).collect();
        all.sort();
        all
    }

    /// A document came from another session, where `callers` worked in it; null when that is not known. It is the one in
    /// front now, `front`, unless it did not come along: `came`. `empty` says that the one in front is a new one that
    /// nobody touched, so anyone can start in it.
    pub fn go_on(&mut self, callers: &Value, front: u64, came: bool, empty: bool) {
        let Some(callers) = callers.as_array() else { return };
        for caller in callers.iter().filter_map(Value::as_str) {
            self.at.insert(caller.into(), if came || empty { front } else { GONE });
        }
        // Whoever asks for it worked in another one there.
        if let Some(now) = self.now.clone() {
            self.at.entry(now).or_insert(if empty { front } else { GONE });
        }
    }
}

/// It brings the document to the front that the caller means.
fn chooses(command: &Command) -> bool {
    command.new_document || matches!(command.id.as_str(), "file.new" | "file.open" | "document.select")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_command_does_not_go_to_a_document_that_the_caller_did_not_choose() {
        let command = |id: &str| Command::new(id, "");
        let (add, inspect) = (command("add"), command("document.inspect"));
        let none = Value::Null;
        let (a, b) = ((1, Some(Path::new("/a.ifcx"))), (2, None));
        let mut callers = Callers::new(&[command("document.select")]);
        callers.asks(Some("x"));
        assert_eq!(callers.check(&add, &none, &[a, b], 0), Ok(()));
        // The other one came to the front. Looking is fine, and is no choice: a tool with tabs has a command for that.
        let why = callers.check(&add, &none, &[a, b], 1).unwrap_err();
        assert!(why.contains("a document without a file") && why.contains("index 0 goes back"), "{why}");
        callers.check(&inspect, &none, &[a, b], 1).unwrap();
        callers.done(&inspect, 2, false);
        assert!(callers.check(&add, &none, &[a, b], 1).is_err());
        // Somebody else is not stopped, nor whoever does not say who it is.
        for other in [Some("y"), None] {
            callers.asks(other);
            callers.check(&add, &none, &[a, b], 1).unwrap();
        }
        assert_eq!((callers.working_in(1), callers.working_in(2)), (vec!["x".to_string()], vec!["y".to_string()]));
        // Its own closes: what comes up behind it is not chosen, unless that is empty.
        callers.asks(Some("x"));
        callers.done(&command("file.close"), 2, false);
        assert!(callers.check(&add, &none, &[b], 0).unwrap_err().contains("not open any more"));
        callers.done(&command("file.close"), 2, true);
        callers.check(&add, &none, &[a, b], 1).unwrap();
        callers.done(&command("document.select"), 1, false);
        callers.check(&add, &none, &[a, b], 0).unwrap();

        // Without tabs, seeing it is enough, and dropping it unseen is not allowed.
        let mut single = Callers::default();
        single.asks(Some("x"));
        single.check(&add, &none, &[a], 0).unwrap();
        for id in ["add", "file.open", "file.new"] {
            assert!(single.check(&command(id), &json!({ "discard": true }), &[b], 0).unwrap_err().contains("document.inspect"), "{id}");
        }
        single.check(&command("file.open"), &none, &[b], 0).unwrap();
        single.done(&inspect, 2, false);
        single.check(&command("file.open"), &json!({ "discard": true }), &[b], 0).unwrap();

        // Another session goes on with it: `y` worked there, and `x` in one that did not come along.
        let mut next = Callers::default();
        next.asks(Some("x"));
        next.go_on(&Value::Null, 1, true, false);
        assert!(next.at.is_empty());
        next.go_on(&json!(["y"]), 1, true, false);
        next.go_on(&json!(["z"]), 1, false, false);
        next.asks(Some("w"));
        next.go_on(&json!([]), 1, false, true);
        for (who, fine) in [("x", false), ("y", true), ("z", false), ("w", true)] {
            next.asks(Some(who));
            assert_eq!(next.check(&add, &none, &[a], 0).is_ok(), fine, "{who}");
        }
    }
}
