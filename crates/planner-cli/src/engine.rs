use crate::embedded;
use crate::files::{self, Backups, Purpose, Scope, Staged, Stat};
use crate::lock;
use deno_core::{
    op2, v8, JsRuntime, ModuleSpecifier, OpState, PollEventLoopOptions, RuntimeOptions,
};
use deno_error::JsErrorBox;
use openaec_command::headless;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, Once};

const STACK: usize = 256 << 20;

pub const STOPPED: &str = "The engine of planner-cli stopped.";

type Answer = Result<String, String>;

pub type SharedScope = Arc<Mutex<Scope>>;

pub struct Setup {
    pub scope: SharedScope,
    pub backups: Backups,
    pub home: PathBuf,
    pub cwd: PathBuf,
}

impl Setup {
    fn scope(&self) -> std::sync::MutexGuard<'_, Scope> {
        self.scope
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn refused(why: String) -> JsErrorBox {
    JsErrorBox::generic(why)
}

#[op2]
#[buffer]
fn op_asset(#[string] name: &str) -> Option<Vec<u8>> {
    embedded::ASSETS
        .binary_search_by_key(&name, |(asset, _)| asset)
        .ok()
        .map(|at| embedded::ASSETS[at].1.to_vec())
}

#[op2(fast)]
fn op_random(#[buffer] bytes: &mut [u8]) -> Result<(), JsErrorBox> {
    getrandom::fill(bytes).map_err(|e| refused(e.to_string()))
}

#[op2]
#[string]
fn op_home(state: &mut OpState) -> String {
    state.borrow::<Setup>().home.display().to_string()
}

#[op2]
#[string]
fn op_path_resolve(state: &mut OpState, #[serde] parts: Vec<String>) -> String {
    let joined = parts
        .iter()
        .fold(state.borrow::<Setup>().cwd.clone(), |path, part| {
            path.join(part)
        });
    files::normalized(&joined).display().to_string()
}

#[op2]
#[serde]
fn op_folder(#[string] path: &str) -> serde_json::Value {
    files::folder(path)
}

#[op2]
#[serde]
fn op_file_scope(state: &mut OpState, #[string] path: &str, write: bool) -> serde_json::Value {
    let purpose = if write { Purpose::Write } else { Purpose::Read };
    match state.borrow::<Setup>().scope().place(path, purpose) {
        Ok(found) => serde_json::json!({ "real": found.display().to_string() }),
        Err(refusal) => serde_json::json!({ "refusal": refusal }),
    }
}

fn scoped(state: &OpState, path: &str, purpose: Purpose) -> Result<PathBuf, JsErrorBox> {
    state
        .borrow::<Setup>()
        .scope()
        .place(path, purpose)
        .map_err(refused)
}

#[op2]
#[serde]
fn op_file_stat(state: &mut OpState, #[string] path: &str) -> Result<Option<Stat>, JsErrorBox> {
    files::stat(&scoped(state, path, Purpose::Read)?).map_err(refused)
}

#[op2]
#[buffer]
fn op_file_read(state: &mut OpState, #[string] path: &str) -> Result<Vec<u8>, JsErrorBox> {
    std::fs::read(scoped(state, path, Purpose::Read)?).map_err(|e| refused(format!("{path}: {e}")))
}

#[op2]
#[string]
fn op_file_stage(
    state: &mut OpState,
    #[string] path: &str,
    #[buffer] bytes: &[u8],
) -> Result<String, JsErrorBox> {
    let found = scoped(state, path, Purpose::Write)?;
    let staged = state
        .borrow_mut::<Staged>()
        .stage(&found, bytes)
        .map_err(refused)?;
    Ok(staged.display().to_string())
}

#[op2(fast)]
fn op_file_place(
    state: &mut OpState,
    #[string] staged: &str,
    #[string] path: &str,
    exclusive: bool,
) -> Result<bool, JsErrorBox> {
    let found = scoped(state, path, Purpose::Write)?;
    state
        .borrow_mut::<Staged>()
        .place(Path::new(staged), &found, exclusive)
        .map_err(refused)
}

#[op2(fast)]
fn op_file_discard(state: &mut OpState, #[string] staged: &str) {
    state.borrow_mut::<Staged>().discard(Path::new(staged));
}

#[op2]
#[string]
fn op_backup_folder(state: &mut OpState) -> String {
    state.borrow::<Setup>().backups.data().display().to_string()
}

fn backup(state: &OpState, path: &str) -> Result<PathBuf, JsErrorBox> {
    state
        .borrow::<Setup>()
        .backups
        .inside(path)
        .map_err(refused)
}

#[op2(fast)]
fn op_backup_mkdir(state: &mut OpState, #[string] path: &str) -> Result<(), JsErrorBox> {
    let folder = backup(state, path)?;
    std::fs::create_dir_all(&folder).map_err(|e| refused(format!("{path}: {e}")))
}

#[op2(fast)]
fn op_backup_write(
    state: &mut OpState,
    #[string] path: &str,
    #[string] text: &str,
) -> Result<(), JsErrorBox> {
    let file = backup(state, path)?;
    let staged = state.borrow_mut::<Staged>();
    let at = staged.stage(&file, text.as_bytes()).map_err(refused)?;
    if staged.place(&at, &file, true).map_err(refused)? {
        Ok(())
    } else {
        Err(refused(format!("{path} exists already.")))
    }
}

#[op2]
#[buffer]
fn op_backup_read(state: &mut OpState, #[string] path: &str) -> Result<Vec<u8>, JsErrorBox> {
    std::fs::read(backup(state, path)?).map_err(|e| refused(format!("{path}: {e}")))
}

#[op2]
#[serde]
fn op_backup_list(
    state: &mut OpState,
    #[string] path: &str,
) -> Result<serde_json::Value, JsErrorBox> {
    files::entries(&backup(state, path)?).map_err(|e| refused(format!("{path}: {e}")))
}

#[op2(fast)]
fn op_backup_remove(state: &mut OpState, #[string] path: &str) -> Result<(), JsErrorBox> {
    let target = backup(state, path)?;
    files::remove(&target).map_err(|e| refused(format!("{path}: {e}")))
}

fn attached() -> Result<PathBuf, JsErrorBox> {
    openaec_command::settings_dir(crate::APP)
        .ok_or_else(|| refused("There is no settings folder for OpenAEC on this computer.".into()))
}

#[op2(fast)]
fn op_attachment_has(#[string] name: &str) -> Result<bool, JsErrorBox> {
    let path = headless::attachment(&attached()?, name).map_err(refused)?;
    Ok(path.is_file())
}

#[op2(fast)]
fn op_attachment_write(#[string] name: &str, #[buffer] bytes: &[u8]) -> Result<(), JsErrorBox> {
    headless::attach(&attached()?, name, bytes).map_err(refused)
}

#[op2]
#[buffer]
fn op_attachment_read(#[string] name: &str) -> Result<Vec<u8>, JsErrorBox> {
    let path = headless::attachment(&attached()?, name).map_err(refused)?;
    std::fs::read(&path).map_err(|e| refused(format!("{}: {e}", path.display())))
}

#[op2]
#[serde]
fn op_app_place() -> serde_json::Value {
    lock::place()
}

#[op2]
#[serde]
fn op_app_names(#[string] dir: &str) -> serde_json::Value {
    lock::names(Path::new(dir))
}

#[op2]
#[serde]
fn op_app_text(#[string] file: &str) -> serde_json::Value {
    lock::text(Path::new(file))
}

#[op2]
#[serde]
fn op_app_identity(#[string] path: &str) -> serde_json::Value {
    lock::identity(Path::new(path))
}

#[op2]
#[string]
fn op_app_pid(pid: u32) -> String {
    lock::pid_state(pid).to_string()
}

deno_core::extension!(
    planner,
    deps = [deno_web],
    ops = [
        op_asset, op_random, op_home, op_path_resolve, op_folder, op_file_scope, op_file_stat, op_file_read,
        op_file_stage, op_file_place, op_file_discard, op_backup_folder, op_backup_mkdir, op_backup_write,
        op_backup_read, op_backup_list, op_backup_remove, op_attachment_has, op_attachment_write,
        op_attachment_read, op_app_place, op_app_names, op_app_text,
        op_app_identity, op_app_pid,
    ],
    esm_entry_point = "ext:planner/bootstrap.js",
    esm = [dir "src", "bootstrap.js"],
    options = { setup: Setup },
    state = |state, options| {
        state.put(options.setup);
        state.put(Staged::default());
    },
);

pub struct Engine {
    asks: Sender<(String, Sender<Answer>)>,
}

impl Engine {
    pub fn start(setup: Setup, first: String) -> Result<Self, String> {
        let (asks, asked) = channel();
        std::thread::Builder::new()
            .name("engine".into())
            .stack_size(STACK)
            .spawn(move || serve(setup, first, asked))
            .map_err(|e| e.to_string())?;
        Ok(Self { asks })
    }

    pub fn eval(&self, code: String) -> Answer {
        let (answer, answered) = channel();
        self.asks.send((code, answer)).map_err(|_| STOPPED)?;
        answered.recv().map_err(|_| STOPPED)?
    }
}

fn serve(setup: Setup, first: String, asked: Receiver<(String, Sender<Answer>)>) {
    let refuse = |why: String| {
        for (_, answer) in &asked {
            _ = answer.send(Err(why.clone()));
        }
    };
    let tokio = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(tokio) => tokio,
        Err(e) => return refuse(format!("planner-cli does not start: {e}")),
    };
    tokio.block_on(async {
        let mut runtime = match boot(setup).await {
            Ok(runtime) => runtime,
            Err(e) => return refuse(format!("planner-cli does not start: {e}")),
        };
        if let Err(e) = evaluate(&mut runtime, first).await {
            return refuse(format!("planner-cli does not start: {e}"));
        }
        for (code, answer) in &asked {
            _ = answer.send(evaluate(&mut runtime, code).await);
        }
    });
}

async fn boot(setup: Setup) -> Result<JsRuntime, String> {
    static ENGINE: Once = Once::new();
    ENGINE.call_once(|| {
        _ = v8::icu::set_common_data_78(deno_core_icudata::ICU_DATA);
        v8::V8::set_flags_from_string(&format!("--stack-size={}", (STACK - (8 << 20)) >> 10));
        JsRuntime::init_platform(None);
    });
    let mut runtime = JsRuntime::try_new(RuntimeOptions {
        extensions: vec![
            deno_webidl::deno_webidl::init(),
            deno_web::deno_web::init(
                Arc::new(deno_web::BlobStore::default()),
                None,
                false,
                Default::default(),
            ),
            planner::init(setup),
        ],
        ..Default::default()
    })
    .map_err(|e| e.to_string())?;
    let specifier = ModuleSpecifier::parse("file:///planner/ops.mjs").map_err(|e| e.to_string())?;
    let id = runtime
        .load_main_es_module_from_code(&specifier, embedded::OPS)
        .await
        .map_err(|e| e.to_string())?;
    let evaluated = Box::pin(runtime.mod_evaluate(id));
    runtime
        .with_event_loop_future(evaluated, PollEventLoopOptions::default())
        .await
        .map_err(|e| e.to_string())?;
    Ok(runtime)
}

async fn evaluate(runtime: &mut JsRuntime, code: String) -> Answer {
    let value = runtime
        .execute_script("planner-cli", code)
        .map_err(|e| e.to_string())?;
    let resolved = runtime.resolve(value);
    let value = runtime
        .with_event_loop_promise(resolved, PollEventLoopOptions::default())
        .await
        .map_err(|e| e.to_string())?;
    deno_core::scope!(scope, runtime);
    let value = v8::Local::new(scope, value);
    Ok(value.to_rust_string_lossy(scope))
}
