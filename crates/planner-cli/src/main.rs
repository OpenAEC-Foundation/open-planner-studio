mod engine;
mod files;
mod lock;
mod session;

mod embedded {
    include!(concat!(env!("OUT_DIR"), "/embedded.rs"));
}

use openaec_command::cli::{self, Tool};
use openaec_command::Command;
use serde::Deserialize;

#[derive(Deserialize)]
struct Registry {
    name: String,
    version: String,
    commands: Vec<Command>,
}

fn lasting(text: String) -> &'static str {
    Box::leak(text.into_boxed_str())
}

const APP: &str = "planner";

fn main() {
    let registry: Registry =
        serde_json::from_str(embedded::COMMANDS).expect("the build embeds the list of commands");
    let tool = Tool {
        app: APP,
        name: lasting(registry.name),
        version: lasting(registry.version),
        commands: registry.commands,
        headless: session::start,
        program: &["open-planner-studio"],
    };
    std::process::exit(cli::main(&tool, std::env::args().skip(1)));
}
