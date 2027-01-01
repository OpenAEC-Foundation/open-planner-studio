use crate::embedded;
use crate::engine::{Engine, Setup, SharedScope, STOPPED};
use crate::files::{self, Backups, Scope};
use openaec_command::link::CONTINUE;
use openaec_command::{Folders, Front, Host, Undone};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const FILE_PATH_DESCRIPTION: &str = "Absolute, or starting with ~";

pub struct Session {
    engine: Engine,
    scope: SharedScope,
    person: bool,
    named: Vec<PathBuf>,
    schemas: HashMap<String, Value>,
    cwd: PathBuf,
    home: Option<PathBuf>,
    caller: Option<String>,
}

fn params_schemas() -> HashMap<String, Value> {
    let all: Value = serde_json::from_str(embedded::COMMANDS).unwrap_or_default();
    all["commands"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|command| {
            Some((
                command["id"].as_str()?.to_string(),
                command["params"].clone(),
            ))
        })
        .collect()
}

fn place_paths(schema: &Value, value: &mut Value, place: &dyn Fn(&str) -> PathBuf) {
    let is_path = schema["description"]
        .as_str()
        .is_some_and(|text| text.starts_with(FILE_PATH_DESCRIPTION));
    match value {
        Value::String(text) if is_path => *text = place(text).display().to_string(),
        Value::Object(fields) => {
            for (key, field) in fields.iter_mut() {
                place_paths(&schema["properties"][key], field, place);
            }
        }
        Value::Array(items) => {
            for item in items {
                place_paths(&schema["items"], item, place);
            }
        }
        _ => {}
    }
}

fn data_dir(home: &Path) -> PathBuf {
    let var = |name: &str| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|dir| dir.is_absolute())
    };
    let base = if cfg!(windows) {
        var("LOCALAPPDATA")
            .or_else(|| var("APPDATA"))
            .unwrap_or_else(|| home.join("AppData").join("Local"))
    } else if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else {
        var("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local").join("share"))
    };
    base.join("open-planner-studio-mcp")
}

fn allowed(folders: &Folders, scope: &Scope) -> Value {
    if !scope.assistant() {
        return json!({ "read": scope.read(), "write": scope.write() });
    }
    let there = |list: &[PathBuf]| {
        list.iter()
            .filter(|folder| folder.is_dir())
            .map(|folder| folder.display().to_string())
            .collect::<Vec<_>>()
    };
    json!({ "read": there(&folders.read), "write": there(&folders.write) })
}

fn scope_of(folders: &Folders, person: bool) -> Scope {
    if person {
        Scope::everywhere()
    } else {
        Scope::chosen(&folders.read, &folders.write)
    }
}

pub fn start(folders: Folders, file: Option<&str>) -> Result<Box<dyn Host>, String> {
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let home = std::env::home_dir();
    let person = folders == Folders::everywhere();
    let named =
        file.map(|file| files::through_real_folder(files::absolute(file, &cwd, home.as_deref())));
    let mut scope = scope_of(&folders, person);
    let chosen = allowed(&folders, &scope);
    let opening = match &named {
        None => String::new(),
        Some(file) => {
            let mut read: Vec<String> =
                serde_json::from_value(chosen["read"].clone()).unwrap_or_default();
            read.extend(
                file.parent()
                    .filter(|_| !person)
                    .map(|folder| folder.display().to_string()),
            );
            let reading = json!({ "read": read, "write": chosen["write"] });
            scope = scope.naming(file);
            let path = json!(file.display().to_string());
            format!(
                "await ops.allow({reading});
                 const opened = await ops.execute('file.open', {{ path: {path} }});
                 if (!opened.ok) throw new Error(`Could not open ${{{path}}}: ${{opened.error}}`);
                 console.error(JSON.stringify(opened));"
            )
        }
    };
    let chosen_files = json!(named
        .iter()
        .map(|file| file.display().to_string())
        .collect::<Vec<_>>());
    let first = format!(
        "(async () => {{
            await ops.init(opsPlatform({{ appLock: {assistant} }}), {{ backup: {assistant}, chosenFiles: {chosen_files} }});
            {opening}
            await ops.allow({chosen});
            return '';
        }})()",
        assistant = !person,
    );
    let scope = Arc::new(Mutex::new(scope));
    let setup = Setup {
        scope: Arc::clone(&scope),
        backups: Backups::new(data_dir(home.as_deref().unwrap_or(&cwd))),
        home: home.clone().unwrap_or_else(|| cwd.clone()),
        cwd: cwd.clone(),
    };
    let engine = Engine::start(setup, first)?;
    Ok(Box::new(Session {
        engine,
        scope,
        person,
        named: named.into_iter().collect(),
        schemas: params_schemas(),
        cwd,
        home,
        caller: None,
    }))
}

impl Session {
    fn ask(&self, code: &str) -> Result<Value, String> {
        let answer = self
            .engine
            .eval(format!("Promise.resolve({code}).then(JSON.stringify)"))?;
        serde_json::from_str(&answer)
            .map_err(|e| format!("planner-cli answered something else than JSON: {e}"))
    }

    fn placed(&self, id: &str, params: &Value) -> Value {
        let mut params = params.clone();
        if !self.person {
            return params;
        }
        let place = |path: &str| {
            files::through_real_folder(files::absolute(path, &self.cwd, self.home.as_deref()))
        };
        place_paths(
            self.schemas.get(id).unwrap_or(&Value::Null),
            &mut params,
            &place,
        );
        params
    }

    fn chosen(&self, path: Option<&Path>) -> bool {
        let Some(Ok(real)) = path.map(files::real) else {
            return false;
        };
        self.named
            .iter()
            .any(|file| files::real(file).is_ok_and(|named| named == real))
    }

    fn choose(&mut self, document: &Value) {
        let Some(path) = document["path"]
            .as_str()
            .filter(|_| document["chosen"] == true)
        else {
            return;
        };
        let file =
            files::through_real_folder(files::absolute(path, &self.cwd, self.home.as_deref()));
        if self.named.contains(&file) {
            return;
        }
        self.scope
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .name(&file);
        self.named.push(file);
    }

    fn resume(&self, document: &Value) -> Result<Value, String> {
        let answer = self.ask(&format!("ops.continue({document}, {})", json!(self.caller)))?;
        if answer["ok"] == true {
            return Ok(answer);
        }
        Err(answer["error"]
            .as_str()
            .map_or_else(|| answer.to_string(), String::from))
    }
}

impl Host for Session {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        if id == CONTINUE {
            self.choose(params);
            return self.resume(params);
        }
        let params = if params.is_null() {
            json!({})
        } else {
            self.placed(id, params)
        };
        let ran = self.ask(&format!(
            "ops.execute({}, {params}, {})",
            json!(id),
            json!(self.caller)
        ))?;
        if ran["ok"] == true {
            return Ok(ran);
        }
        let error = ran["error"]
            .as_str()
            .map_or_else(|| ran.to_string(), String::from);
        Err(match ran.get("data") {
            Some(data) => format!("{error}\n{data}"),
            None => error,
        })
    }

    fn run_all(&mut self, calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
        let calls: Vec<Value> = calls
            .iter()
            .map(|(id, params)| json!({ "command": id, "params": if params.is_null() { json!({}) } else { self.placed(id, params) } }))
            .collect();
        match self.ask(&format!(
            "ops.runAll({}, {})",
            Value::Array(calls),
            json!(self.caller)
        )) {
            Ok(ran) if ran["ok"] == true => {
                Some(Ok(ran["results"].as_array().cloned().unwrap_or_default()))
            }
            Ok(ran) => Some(Err(Undone {
                at: ran["at"].as_u64().map(|at| at as usize),
                error: ran["error"]
                    .as_str()
                    .map_or_else(|| ran.to_string(), String::from),
            })),
            Err(error) => Some(Err(Undone { at: None, error })),
        }
    }

    fn caller(&mut self, caller: Option<&str>) {
        self.caller = caller.map(String::from);
    }

    fn front(&self) -> Front {
        let Ok(front) = self.ask("ops.front()") else {
            return Front::default();
        };
        let path = front["path"].as_str().map(PathBuf::from);
        let chosen = self.chosen(path.as_deref());
        Front {
            path,
            chosen,
            unsaved: front["isDirty"] == true,
            part: front["part"].as_str().map(String::from),
            callers: serde_json::from_value(front["callers"].clone()).ok(),
            ..Front::default()
        }
    }

    fn kept(&self) -> Vec<Value> {
        let documents = match self.ask("ops.kept()") {
            Ok(Value::Array(documents)) => documents,
            Err(why) if why == STOPPED => {
                eprintln!("planner-cli: {why} The next one goes on with the kept work.");
                std::process::exit(1);
            }
            other => {
                eprintln!("planner-cli: the open documents could not be kept: {other:?}");
                return vec![Value::Null];
            }
        };
        documents
            .into_iter()
            .map(|mut document| {
                if document.is_object() {
                    let path = document["path"].as_str().map(PathBuf::from);
                    document["chosen"] = json!(self.chosen(path.as_deref()));
                }
                document
            })
            .collect()
    }

    fn gave(&mut self, taken: &[bool]) {
        match self.ask(&format!("ops.gave({})", json!(taken))) {
            Ok(gave) if gave["ok"] == true => {}
            other => {
                eprintln!("planner-cli: the documents the app took are still open here: {other:?}")
            }
        }
    }

    fn save_all(&mut self) {
        match self.ask("ops.saveAll()") {
            Ok(saved) => {
                for failed in saved
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|document| document["ok"] != true)
                {
                    eprintln!(
                        "planner-cli: {} was not saved: {}",
                        failed["title"], failed["error"]
                    );
                }
            }
            Err(why) => eprintln!("planner-cli: the documents were not saved: {why}"),
        }
    }

    fn allow(&mut self, folders: Folders) {
        let mut scope = scope_of(&folders, self.person);
        let chosen = allowed(&folders, &scope);
        for file in &self.named {
            scope = scope.naming(file);
        }
        *self
            .scope
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = scope;
        if let Err(why) = self.ask(&format!("ops.allow({chosen})")) {
            eprintln!("planner-cli: the chosen folders do not count: {why}");
        }
    }
}
