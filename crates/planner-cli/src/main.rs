mod engine;
mod files;
mod lock;
mod session;

mod embedded {
    include!(concat!(env!("OUT_DIR"), "/embedded.rs"));
}

use openaec_command::cli::{self, Tool};
use openaec_command::link::{Choice, WhenClosed};
use openaec_command::{settings_dir, Command};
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

fn headless_while_the_app_has_no_link(mut args: Vec<String>) -> Vec<String> {
    let what = args.iter().find(|arg| *arg != "--cli").map(String::as_str);
    let live = matches!(what, Some("send" | "mcp" | "--mcp" | "serve"));
    let decided = args.iter().any(|arg| {
        matches!(
            arg.as_str(),
            "--when-closed" | "--headless" | "--in" | "--read-root" | "--write-root"
        )
    });
    let launch = settings_dir(APP)
        .is_some_and(|dir| Choice::now(&dir).settings.when_app_closed == WhenClosed::Launch);
    if live && !decided && launch {
        args.extend(["--when-closed".into(), "headless".into()]);
    }
    args
}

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
    let args = headless_while_the_app_has_no_link(std::env::args().skip(1).collect());
    std::process::exit(cli::main(&tool, args));
}
