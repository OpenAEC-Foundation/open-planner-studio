use openaec_command::link::{Front, Request, Server};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, State};

const APP: &str = "planner";
pub const COMMAND_EVENT: &str = "ops://agent-command";

type Waiting = Arc<Mutex<HashMap<u64, Request>>>;

#[derive(Default)]
pub struct AgentLink {
    server: Mutex<Option<Server>>,
    waiting: Waiting,
}

impl AgentLink {
    pub fn stop(&self) {
        lock(&self.server).take();
        lock(&self.waiting).clear();
    }
}

fn lock<T>(of: &Mutex<T>) -> MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn settings_dir() -> Result<PathBuf, String> {
    openaec_command::settings_dir(APP).ok_or_else(|| "There is no settings folder for OpenAEC on this computer.".into())
}

#[tauri::command]
pub fn agent_link_start(app: AppHandle, link: State<'_, AgentLink>) -> Result<(), String> {
    static TICKET: AtomicU64 = AtomicU64::new(0);
    let mut server = lock(&link.server);
    server.take();
    lock(&link.waiting).clear();
    let waiting = link.waiting.clone();
    let version = app.package_info().version.to_string();
    let started = Server::start_with_lists(&settings_dir()?, &version, move |request| {
        let ticket = TICKET.fetch_add(1, Ordering::Relaxed);
        let event = json!({ "ticket": ticket, "command": request.command, "params": request.params, "caller": request.caller });
        lock(&waiting).insert(ticket, request);
        if let Err(error) = app.emit(COMMAND_EVENT, event) {
            if let Some(request) = lock(&waiting).remove(&ticket) {
                request.answer(Err(error.to_string()));
            }
        }
    });
    *server = Some(started.map_err(|e| e.to_string())?);
    Ok(())
}

#[tauri::command]
pub fn agent_link_reply(ticket: u64, ok: Option<Value>, error: Option<String>, link: State<'_, AgentLink>) {
    if let Some(request) = lock(&link.waiting).remove(&ticket) {
        request.answer(error.map_or_else(|| Ok(ok.unwrap_or_default()), Err));
    }
}

#[tauri::command(async)]
pub fn agent_link_attachment(name: String) -> Result<tauri::ipc::Response, String> {
    let path = openaec_command::headless::attachment(&settings_dir()?, &name)?;
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
pub fn agent_link_front(front: Front, link: State<'_, AgentLink>) -> Result<(), String> {
    lock(&link.server).as_ref().map_or(Ok(()), |server| server.front(&front)).map_err(|e| e.to_string())
}
