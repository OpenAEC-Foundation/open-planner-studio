//! The MCP server of a tool: an assistant (Claude, Codex or another MCP client) searches its commands and runs them, over
//! stdin and stdout, or through the [API](crate::api). It holds no logic: every tool is a call of a command.
use crate::{run, search, Command, Host, Stopped, BATCH, FOUND};
use serde_json::{json, Value};
use std::io::{BufRead, Write};

/// The versions of the protocol this server speaks, the newest first.
pub(crate) const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

pub struct Server<'a> {
    /// `blueprint`: the prefix of the tools, so tools of two apps never have the same name.
    pub app: &'a str,
    /// `OpenAEC Blueprint`.
    pub name: &'a str,
    pub version: &'a str,
    pub commands: &'a [Command],
    pub host: &'a mut dyn Host,
}

impl Server<'_> {
    /// The tools, as `tools/list` returns them: the same two in every app, for all it can do.
    pub fn tools(&self) -> Vec<Value> {
        let tool = |name: &str, description: String, schema: Value, changes: bool| json!({ "name": name, "description": description, "inputSchema": schema, "annotations": { "readOnlyHint": !changes } });
        let call = json!({
            "type": "object",
            "properties": {
                "command": { "type": "string", "description": "The id of the command, such as file.save." },
                "params": { "type": "object", "description": "The parameters of the command, as the search gives them." }
            },
            "required": ["command"],
            "additionalProperties": false
        });
        vec![
            tool(
                &format!("{}_command_search", self.app),
                format!("Find commands of {}: all that a person can do in it, an assistant can do too. With words you get the commands that match, best first, with their parameters; without words only the name of every command. Then run them with {}_command_run.", self.name, self.app),
                json!({
                    "type": "object",
                    "properties": {
                        "search": { "type": "string", "description": "What it should do in a few English words, such as add chapter, or a whole name. Not every word has to match. Leave out for all names." },
                        "max": { "type": "integer", "minimum": 1, "default": FOUND, "description": "The most commands to get back for a search. When there are more, total says how many." }
                    },
                    "additionalProperties": false
                }),
                false,
            ),
            tool(
                &format!("{}_command_run", self.app),
                format!("Run one or more commands of {}, one after the other. It stops at the first one that fails, and says whether what was done before that stays done. It works in the open app, where the person sees it happen; when that is closed, in what the person chose for that. A command that needs the app says so when there is none.", self.name),
                json!({ "type": "object", "properties": { "commands": { "type": "array", "minItems": 1, "maxItems": BATCH, "items": call } }, "required": ["commands"], "additionalProperties": false }),
                true,
            ),
        ]
    }

    /// Carry out one tool.
    pub fn call(&mut self, tool: &str, args: &Value) -> Result<Value, String> {
        let name = tool.strip_prefix(self.app).and_then(|t| t.strip_prefix('_')).unwrap_or("");
        match name {
            "command_search" => {
                let words = args.get("search").filter(|v| !v.is_null()).map(|v| v.as_str().ok_or("search is a text.")).transpose()?;
                let max = args.get("max").filter(|v| !v.is_null()).map(|v| v.as_u64().filter(|n| *n > 0).ok_or("max is a whole number from 1.")).transpose()?;
                Ok(search(self.commands, words, max.map(|n| n as usize)))
            }
            "command_run" if args["commands"].as_array().is_some_and(|calls| calls.len() > BATCH) => Err(format!("At most {BATCH} commands in one call.")),
            "command_run" => match run(self.commands, self.host, &args["commands"]) {
                Ok(results) => Ok(json!({ "results": results })),
                Err(Stopped { error, done: None }) => Err(error),
                Err(Stopped { error, done: Some(done) }) => Err(format!("{error}\nThe ones before it were carried out: {}", Value::from(done))),
            },
            _ => Err(format!("Unknown tool {tool}.")),
        }
    }

    /// How to begin. Not every app has documents or files, so this names only commands that are there.
    fn instructions(&self) -> String {
        let begin = [("document.inspect", "reads the open document"), ("app.folders", "says where you may open and save files")];
        let begin: Vec<String> = begin.iter().filter(|(id, _)| self.commands.iter().any(|c| c.id == *id)).map(|(id, what)| format!("{id} {what}")).collect();
        let begin = if begin.is_empty() { String::new() } else { format!(": {}", begin.join(", ")) };
        format!("{} does everything through commands. Find them with {app}_command_search and run them with {app}_command_run{begin}.", self.name, app = self.app)
    }

    /// Answer one JSON-RPC message; `None` for a notification.
    pub fn handle(&mut self, message: &Value) -> Option<Value> {
        let id = message.get("id")?.clone();
        let params = &message["params"];
        let result = match message["method"].as_str().unwrap_or("") {
            "initialize" => {
                let asked = params["protocolVersion"].as_str().unwrap_or("");
                Ok(json!({
                    "protocolVersion": if PROTOCOLS.contains(&asked) { asked } else { PROTOCOLS[0] },
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": format!("openaec-{}", self.app), "title": self.name, "version": self.version },
                    "instructions": self.instructions(),
                }))
            }
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": self.tools() })),
            // A tool that fails answers with isError, so the assistant can read why and try again.
            "tools/call" => Ok(match self.call(params["name"].as_str().unwrap_or(""), params.get("arguments").unwrap_or(&json!({}))) {
                Ok(value) => json!({ "content": content(value) }),
                Err(error) => json!({ "content": [{ "type": "text", "text": error }], "isError": true }),
            }),
            other => Err(json!({ "code": -32601, "message": format!("Method not found: {other}") })),
        };
        Some(match result {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err(error) => json!({ "jsonrpc": "2.0", "id": id, "error": error }),
        })
    }

    /// Serve until the assistant closes the connection.
    pub fn serve(&mut self, input: impl BufRead, mut output: impl Write) {
        for line in input.lines().map_while(Result::ok) {
            if line.trim().is_empty() {
                continue;
            }
            let answer = match serde_json::from_str::<Value>(&line) {
                Ok(message) => self.handle(&message),
                Err(error) => Some(wrong(-32700, &error.to_string())),
            };
            if let Some(answer) = answer {
                if writeln!(output, "{answer}").and_then(|_| output.flush()).is_err() {
                    break;
                }
            }
        }
    }
}

/// The answer to something that is not a message.
pub(crate) fn wrong(code: i32, why: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": null, "error": { "code": code, "message": why } })
}

/// The answer of a tool. A picture (`"image": {"data": "<base64>", "mediaType": "image/png"}`) goes to the assistant as
/// a picture, the rest as text; so does the picture of every command in `results`.
fn content(mut value: Value) -> Value {
    let mut images = Vec::new();
    let mut take = |answer: &mut Value| images.extend(answer.as_object_mut().and_then(|a| a.remove("image")));
    take(&mut value);
    value.get_mut("results").and_then(Value::as_array_mut).into_iter().flatten().for_each(take);
    let text = json!({ "type": "text", "text": serde_json::to_string_pretty(&value).unwrap_or_default() });
    std::iter::once(text).chain(images.into_iter().map(|image| json!({ "type": "image", "data": image["data"], "mimeType": image["mediaType"] }))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct App(Vec<String>);
    impl Host for App {
        fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
            self.0.push(id.into());
            match id {
                "report.fail" => Err("it is full".into()),
                "document.preview" => Ok(json!({ "page": 1, "image": { "data": "iVBO", "mediaType": "image/png" } })),
                _ => Ok(params.clone()),
            }
        }
    }

    #[test]
    fn an_assistant_finds_the_commands_and_runs_them() {
        let commands = [
            Command::new("document.preview", "A page of the document as a picture."),
            Command::new("report.addSection", "Add a chapter to the report.").param("title", json!({ "type": "string" })).changes(),
            Command::new("report.fail", "Always fails.").keywords(&["broken"]),
        ];
        let mut app = App(Vec::new());
        let mut server = Server { app: "tool", name: "The Tool", version: "1", commands: &commands, host: &mut app };
        let mut ask = |method: &str, params: Value| server.handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })).unwrap();

        assert_eq!(ask("initialize", json!({ "protocolVersion": "2025-03-26" }))["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(ask("initialize", json!({ "protocolVersion": "1999-01-01" }))["result"]["protocolVersion"], PROTOCOLS[0]);
        let list = ask("tools/list", Value::Null);
        let names: Vec<&str> = list["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["tool_command_search", "tool_command_run"]);
        assert_eq!(ask("nope", Value::Null)["error"]["code"], -32601);

        let mut call = |tool: &str, args: Value| {
            let answer = ask("tools/call", json!({ "name": tool, "arguments": args }))["result"].clone();
            (answer["isError"] == true, answer["content"].clone())
        };
        let text = |content: &Value| content[0]["text"].as_str().unwrap().to_string();
        let mut look = |args: Value| serde_json::from_str::<Value>(&text(&call("tool_command_search", args).1)).unwrap();
        // Without words only the names: the whole list would fill the context of the assistant.
        assert_eq!(look(json!({})), json!({ "names": ["document.preview", "report.addSection", "report.fail"] }));
        assert_eq!(look(json!({ "search": " ", "max": 1 })), look(json!({})));
        let found = look(json!({ "search": "insert chapters please" }));
        assert_eq!(found, json!({ "commands": [commands[1]] }));
        assert_eq!(found["commands"][0]["params"]["properties"]["title"]["type"], "string");
        // At most what was asked for, the best first, and how many there are.
        let found = look(json!({ "search": "add a chapter to the report of the document", "max": 1 }));
        assert_eq!((found["commands"][0]["id"].as_str(), found["total"].as_u64()), (Some("report.addSection"), Some(3)));
        // Its own keywords find a command; they are not in the answer.
        assert_eq!(look(json!({ "search": "broken" })), json!({ "commands": [{ "id": "report.fail", "description": "Always fails.", "params": commands[2].params, "needsApp": false, "changes": false }] }));
        assert_eq!(look(json!({ "search": "zebra" })), json!({ "commands": [], "groups": ["document", "report"] }));
        assert!(call("tool_command_search", json!({ "search": "a", "max": 0 })).0 && call("tool_command_search", json!({ "search": 5 })).0);
        assert!(!call("tool_command_run", json!({ "commands": [{ "command": "report.addSection", "params": { "title": "Een" } }] })).0);
        let (failed, content) = call("tool_command_run", json!({ "commands": [{ "command": "report.addSection", "params": { "titel": "Een" } }] }));
        assert!(failed && text(&content).contains("titel is not a parameter"));
        assert!(call("other_command_run", json!({})).0 && call("tool_command_run", json!({ "commands": [] })).0 && call("tool_nope", json!({})).0);
        let (_, content) = call("tool_command_run", json!({ "commands": [{ "command": "document.preview" }] }));
        assert_eq!(content[1], json!({ "type": "image", "data": "iVBO", "mimeType": "image/png" }));
        assert!(!text(&content).contains("iVBO"));

        // A list with a mistake runs nothing; one that fails halfway says what was done.
        let add = json!({ "command": "report.addSection", "params": { "title": "x" } });
        let (failed, content) = call("tool_command_run", json!({ "commands": [add, { "command": "report.nope" }] }));
        assert!(failed && text(&content).starts_with("Nothing was run. Command 2"));
        let (failed, content) = call("tool_command_run", json!({ "commands": [add, { "command": "report.fail" }, add] }));
        assert!(failed && text(&content).contains("Command 2 of 3 failed: it is full") && text(&content).contains("[{\"title\":\"x\"}]"));
        assert_eq!(app.0, ["report.addSection", "document.preview", "report.addSection", "report.fail"]);
    }

    #[test]
    fn it_talks_over_lines() {
        let mut app = App(Vec::new());
        let mut out = Vec::new();
        let input = "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n\nnot json\n{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"ping\"}\n";
        Server { app: "tool", name: "The Tool", version: "1", commands: &[], host: &mut app }.serve(input.as_bytes(), &mut out);
        let lines: Vec<Value> = String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!((lines.len(), &lines[0]["error"]["code"], &lines[1]["id"]), (2, &json!(-32700), &json!(7)));
    }
}
