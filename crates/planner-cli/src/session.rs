use crate::engine::{Engine, Setup, SharedScope};
use crate::files::{self, Backups, Scope};
use openaec_command::{Folders, Front, Host};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub struct Session {
    engine: Engine,
    scope: SharedScope,
    person: bool,
    named: Option<PathBuf>,
    cwd: PathBuf,
    home: Option<PathBuf>,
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

fn allowed(scope: &Scope) -> Value {
    json!({ "read": scope.read(), "write": scope.write() })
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
    let named = file.map(|file| files::absolute(file, &cwd, home.as_deref()));
    let mut scope = scope_of(&folders, person);
    let chosen = allowed(&scope);
    let opening = match &named {
        None => String::new(),
        Some(file) => {
            let mut read = scope.read();
            read.extend(
                file.parent()
                    .filter(|_| !person)
                    .map(|folder| folder.display().to_string()),
            );
            let reading = json!({ "read": read, "write": scope.write() });
            scope = scope.naming(file);
            let path = json!(file.display().to_string());
            format!(
                "await ops.allow({reading});
                 const opened = await ops.execute('file.open', {{ path: {path} }});
                 if (!opened.ok) throw new Error(`Could not open ${{{path}}}: ${{opened.error}}`);"
            )
        }
    };
    let first = format!(
        "(async () => {{
            await ops.init(opsPlatform({{ appLock: {assistant} }}), {{ backup: {assistant} }});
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
        named,
        cwd,
        home,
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

    fn placed(&self, params: &Value) -> Value {
        let mut params = params.clone();
        if self.person {
            if let Some(path) = params["path"].as_str() {
                params["path"] = json!(files::absolute(path, &self.cwd, self.home.as_deref())
                    .display()
                    .to_string());
            }
        }
        params
    }
}

impl Host for Session {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        let params = if params.is_null() {
            json!({})
        } else {
            self.placed(params)
        };
        let ran = self.ask(&format!("ops.execute({}, {params})", json!(id)))?;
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

    fn front(&self) -> Front {
        let Ok(front) = self.ask("ops.front()") else {
            return Front::default();
        };
        let path = front["path"].as_str().map(PathBuf::from);
        let chosen = path.is_some()
            && path.as_deref().map(files::real).and_then(Result::ok)
                == self.named.as_deref().map(files::real).and_then(Result::ok);
        Front {
            path,
            chosen,
            unsaved: front["isDirty"] == true,
            ..Front::default()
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
        let chosen = allowed(&scope);
        if let Some(file) = &self.named {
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
