mod engine;
mod files;

mod embedded {
    include!(concat!(env!("OUT_DIR"), "/embedded.rs"));
}

use engine::Engine;
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;

const HELP: &str = "Open Planner Studio on the command line, without the app.

Usage:
  planner-cli commands [--json]     the name of every command; --json is for programs and has everything
  planner-cli run [--in FILE] [--cmd STEP]... [--script FILE] [--out FILE]
                                    open FILE (or start empty), run the steps in order on that document and
                                    print the result of each step as one line of JSON. STEP is ID, ID={PARAMS}
                                    or {\"command\":ID,\"params\":{PARAMS}}; a script is a JSON list of
                                    {\"command\",\"params\"}. --out saves the document as a new FILE at the end.
  planner-cli --version

planner-cli reads and writes only in the folders of the files named: --in, --out and every file path in the steps.
It stops at the first step that is refused or fails, with exit code 1; a mistake in the call gives 2.
";

enum Stop {
    Usage(String),
    Failed(String),
    Refused,
}

impl From<String> for Stop {
    fn from(why: String) -> Self {
        Stop::Failed(why)
    }
}

fn main() {
    let code = match cli(std::env::args().skip(1).collect()) {
        Ok(()) => 0,
        Err(Stop::Refused) => 1,
        Err(Stop::Failed(why)) => {
            eprintln!("planner-cli: {why}");
            1
        }
        Err(Stop::Usage(why)) => {
            eprintln!("planner-cli: {why}\n\n{HELP}");
            2
        }
    };
    std::process::exit(code);
}

fn say(text: &str) -> Result<(), Stop> {
    let mut out = std::io::stdout().lock();
    match writeln!(out, "{text}").and_then(|()| out.flush()) {
        Err(e) if e.kind() != std::io::ErrorKind::BrokenPipe => Err(Stop::Failed(e.to_string())),
        _ => Ok(()),
    }
}

fn registry() -> Value {
    serde_json::from_str(embedded::COMMANDS).unwrap_or_default()
}

fn cli(args: Vec<String>) -> Result<(), Stop> {
    let rest = args.get(1..).unwrap_or_default();
    match args.first().map_or("--help", String::as_str) {
        "--help" | "-h" | "help" => say(HELP),
        "--version" | "-V" => {
            let all = registry();
            say(&format!(
                "{} {}",
                all["name"].as_str().unwrap_or("planner-cli"),
                all["version"].as_str().unwrap_or("")
            ))
        }
        "commands" => match rest {
            [] => registry()["commands"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|command| command["id"].as_str())
                .try_for_each(say),
            [json] if json == "--json" => say(embedded::COMMANDS.trim_end()),
            _ => Err(Stop::Usage(format!(
                "commands takes only --json, not '{}'",
                rest.join(" ")
            ))),
        },
        "run" => run(rest),
        other => Err(Stop::Usage(format!("unknown command '{other}'"))),
    }
}

fn step(value: Value, known: &[&str]) -> Result<(String, Value), Stop> {
    let id = value["command"]
        .as_str()
        .ok_or_else(|| Stop::Usage(format!("a step names its command: {value}")))?
        .to_string();
    let params = value.get("params").cloned().unwrap_or_else(|| json!({}));
    if !params.is_object() {
        return Err(Stop::Usage(format!(
            "the params of {id} are an object: {params}"
        )));
    }
    if !known.contains(&id.as_str()) {
        return Err(Stop::Usage(format!(
            "there is no command '{id}'; planner-cli commands lists them"
        )));
    }
    Ok((id, params))
}

fn parsed(text: &str, what: &str) -> Result<Value, Stop> {
    serde_json::from_str(text).map_err(|e| Stop::Usage(format!("{what}: {e}")))
}

fn cmd(text: &str, known: &[&str]) -> Result<(String, Value), Stop> {
    let text = text.trim();
    if text.starts_with('{') {
        return step(parsed(text, text)?, known);
    }
    let (id, params) = match text.split_once('=') {
        Some((id, params)) => (id.trim(), parsed(params, text)?),
        None => (text, json!({})),
    };
    step(json!({ "command": id, "params": params }), known)
}

fn script(file: &str, known: &[&str]) -> Result<Vec<(String, Value)>, Stop> {
    let text = std::fs::read_to_string(file).map_err(|e| Stop::Usage(format!("{file}: {e}")))?;
    let Value::Array(steps) = parsed(text.trim_start_matches('\u{feff}'), file)? else {
        return Err(Stop::Usage(format!(
            "{file} holds a JSON list of {{\"command\",\"params\"}}"
        )));
    };
    steps.into_iter().map(|value| step(value, known)).collect()
}

fn value_of(rest: &[String], at: usize) -> Result<&str, Stop> {
    rest.get(at + 1)
        .map(String::as_str)
        .ok_or_else(|| Stop::Usage(format!("{} takes a value", rest[at])))
}

const FILE_PATH_DESCRIPTION: &str = "Absolute, or starting with ~";

fn params_schema<'a>(all: &'a Value, id: &str) -> &'a Value {
    all["commands"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|command| command["id"] == id)
        .map_or(&Value::Null, |command| &command["params"])
}

fn place_paths(
    schema: &Value,
    value: &mut Value,
    place: &dyn Fn(&str) -> PathBuf,
    named: &mut Vec<PathBuf>,
) {
    let is_path = schema["description"]
        .as_str()
        .is_some_and(|text| text.starts_with(FILE_PATH_DESCRIPTION));
    match value {
        Value::String(text) if is_path => {
            let path = place(text);
            *text = path.display().to_string();
            named.push(path);
        }
        Value::Object(fields) => {
            for (key, field) in fields.iter_mut() {
                place_paths(&schema["properties"][key], field, place, named);
            }
        }
        Value::Array(items) => {
            for item in items {
                place_paths(&schema["items"], item, place, named);
            }
        }
        _ => {}
    }
}

fn run(rest: &[String]) -> Result<(), Stop> {
    let all = registry();
    let known: Vec<&str> = all["commands"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|command| command["id"].as_str())
        .collect();
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let home = std::env::home_dir();
    let place =
        |file: &str| files::through_real_folder(files::absolute(file, &cwd, home.as_deref()));
    let (mut input, mut output, mut steps) = (None, None, Vec::new());
    let mut at = 0;
    while at < rest.len() {
        let value = value_of(rest, at)?;
        match rest[at].as_str() {
            "--in" | "--out"
                if input.is_some() && rest[at] == "--in"
                    || output.is_some() && rest[at] == "--out" =>
            {
                return Err(Stop::Usage(format!("{} is given once", rest[at])));
            }
            "--in" => input = Some(place(value)),
            "--out" => output = Some(place(value)),
            "--cmd" => steps.push(cmd(value, &known)?),
            "--script" => steps.extend(script(value, &known)?),
            other => return Err(Stop::Usage(format!("run does not take '{other}'"))),
        }
        at += 2;
    }
    if let Some(output) = &output {
        steps.push((
            "file.saveAs".into(),
            json!({ "path": output.display().to_string() }),
        ));
    }
    if input.is_none() && steps.is_empty() {
        return Err(Stop::Usage("nothing to run".into()));
    }
    let mut named: Vec<PathBuf> = input.iter().cloned().collect();
    for (id, params) in &mut steps {
        place_paths(params_schema(&all, id), params, &place, &mut named);
    }
    let scope = files::Scope::around(&named)?;
    let folders = json!(scope.folders());
    let engine = Engine::start(scope, home.unwrap_or_else(|| cwd.clone()), cwd.clone())?;
    engine.eval(format!("ops.init(opsPlatform()).then(() => ops.allow({{ read: {folders}, write: {folders} }})).then(JSON.stringify)"))?;
    if let Some(input) = input {
        let opened = execute(
            &engine,
            "file.open",
            &json!({ "path": input.display().to_string() }),
        )?;
        say(&opened.to_string())?;
        if opened["ok"] != true {
            return Err(Stop::Refused);
        }
    }
    for (id, params) in &steps {
        let result = execute(&engine, id, params)?;
        say(&result.to_string())?;
        if result["ok"] != true {
            return Err(Stop::Refused);
        }
    }
    Ok(())
}

fn execute(engine: &Engine, id: &str, params: &Value) -> Result<Value, Stop> {
    let answer = engine.eval(format!(
        "ops.execute({}, {params}).then(JSON.stringify)",
        json!(id)
    ))?;
    Ok(serde_json::from_str(&answer)
        .map_err(|e| format!("{id} answered something else than JSON: {e}"))?)
}
