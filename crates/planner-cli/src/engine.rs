use crate::embedded;
use crate::files::{self, Scope, Staged, Stat};
use deno_core::{
    op2, v8, JsRuntime, ModuleSpecifier, OpState, PollEventLoopOptions, RuntimeOptions,
};
use deno_error::JsErrorBox;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Once};

const STACK: usize = 256 << 20;

const STOPPED: &str = "The engine of planner-cli stopped.";

type Answer = Result<String, String>;

struct Setup {
    scope: Scope,
    home: PathBuf,
    cwd: PathBuf,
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
#[string]
fn op_file_refusal(
    state: &mut OpState,
    #[string] path: &str,
    #[serde] within: Vec<String>,
) -> Option<String> {
    state.borrow::<Setup>().scope.place(path, &within).err()
}

#[op2]
#[serde]
fn op_file_stat(state: &mut OpState, #[string] path: &str) -> Result<Option<Stat>, JsErrorBox> {
    let found = state.borrow::<Setup>().scope.file(path).map_err(refused)?;
    files::stat(&found).map_err(refused)
}

#[op2]
#[buffer]
fn op_file_read(state: &mut OpState, #[string] path: &str) -> Result<Vec<u8>, JsErrorBox> {
    let found = state.borrow::<Setup>().scope.file(path).map_err(refused)?;
    std::fs::read(&found).map_err(|e| refused(format!("{path}: {e}")))
}

#[op2]
#[string]
fn op_file_stage(
    state: &mut OpState,
    #[string] path: &str,
    #[buffer] bytes: &[u8],
) -> Result<String, JsErrorBox> {
    let found = state.borrow::<Setup>().scope.file(path).map_err(refused)?;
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
    let found = state.borrow::<Setup>().scope.file(path).map_err(refused)?;
    state
        .borrow_mut::<Staged>()
        .place(Path::new(staged), &found, exclusive)
        .map_err(refused)
}

#[op2(fast)]
fn op_file_discard(state: &mut OpState, #[string] staged: &str) {
    state.borrow_mut::<Staged>().discard(Path::new(staged));
}

deno_core::extension!(
    planner,
    deps = [deno_web],
    ops = [op_asset, op_random, op_home, op_path_resolve, op_folder, op_file_refusal, op_file_stat, op_file_read, op_file_stage, op_file_place, op_file_discard],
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
    pub fn start(scope: Scope, home: PathBuf, cwd: PathBuf) -> Result<Self, String> {
        let (asks, asked) = channel();
        let (ready, started) = channel();
        let setup = Setup { scope, home, cwd };
        std::thread::Builder::new()
            .name("engine".into())
            .stack_size(STACK)
            .spawn(move || serve(setup, &ready, asked))
            .map_err(|e| e.to_string())?;
        started.recv().map_err(|_| STOPPED.to_string())??;
        Ok(Self { asks })
    }

    pub fn eval(&self, code: String) -> Answer {
        let (answer, answered) = channel();
        self.asks.send((code, answer)).map_err(|_| STOPPED)?;
        answered.recv().map_err(|_| STOPPED)?
    }
}

fn serve(
    setup: Setup,
    ready: &Sender<Result<(), String>>,
    asked: Receiver<(String, Sender<Answer>)>,
) {
    let tokio = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(tokio) => tokio,
        Err(e) => {
            _ = ready.send(Err(e.to_string()));
            return;
        }
    };
    tokio.block_on(async {
        let mut runtime = match boot(setup).await {
            Ok(runtime) => runtime,
            Err(e) => {
                _ = ready.send(Err(format!(
                    "The engine of planner-cli does not start: {e}"
                )));
                return;
            }
        };
        if ready.send(Ok(())).is_err() {
            return;
        }
        for (code, answer) in asked {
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
