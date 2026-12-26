//! The API of a tool: other programs see its commands and run them over HTTP (docs/opdrachten.md). The addresses are the
//! ones every calculation service in the SuperCloud has, so a program that knows one tool knows them all. It holds no
//! logic: every command is a tool at `/v1/tools/<id>`, and `/mcp` is the MCP server of [`mcp`]. It listens on this
//! computer only, and every request shows the key.
use crate::{check, find, mcp, Command};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Body, Bytes, Incoming};
use hyper::header::{HeaderValue, ALLOW, AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, ORIGIN, WWW_AUTHENTICATE};
use hyper::{server::conn::http1, service::service_fn, Method, Request, Response};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::convert::Infallible;
use std::net::{Ipv4Addr, TcpListener};
use std::sync::{mpsc, Arc};
use std::time::Duration;
use tokio::sync::{oneshot, Semaphore};
use tokio::time::{sleep, timeout};

/// The most bytes in one request; a chapter may hold pictures.
const BODY: usize = 64 << 20;
/// How many programs may be connected at a time. The next one waits.
const CONNECTIONS: usize = 128;
/// How long a program may take to send its headers, and then its body. Everything is on this computer.
const HEADERS: Duration = Duration::from_secs(5);
const SENDING: Duration = Duration::from_secs(60);

/// The status and the body; `Null` is no body.
type Answer = (u16, Value);

/// An error, in the form every service of the SuperCloud gives: a code for the program, what is wrong and what helps.
fn error(status: u16, code: &str, why: impl Into<String>, help: impl Into<Option<&'static str>>) -> Answer {
    (status, json!({ "error_code": code, "melding": why.into(), "remedie": help.into() }))
}

/// Work for the thread that has the document, and where the answer goes.
struct Job {
    ask: Ask,
    answer: oneshot::Sender<Answer>,
}

enum Ask {
    Tool(String, Value),
    Mcp(Value),
}

struct Shared {
    /// The SHA-256 of the key; the key itself is not kept.
    key: [u8; 32],
    commands: Vec<Command>,
    health: Value,
    openapi: Value,
    jobs: mpsc::Sender<Job>,
}

pub struct Api {
    listener: TcpListener,
    key: [u8; 32],
}

/// The SHA-256 of a key.
pub fn digest(key: &str) -> [u8; 32] {
    Sha256::digest(key).into()
}

impl Api {
    /// Listen on this port of this computer; 0 is a free one. `key` is the [`digest`] of the key.
    pub fn listen(port: u16, key: [u8; 32]) -> Result<Self, String> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).map_err(|e| format!("port {port}: {e}"))?;
        Ok(Self { listener, key })
    }

    pub fn url(&self) -> String {
        self.listener.local_addr().map_or_else(|_| String::new(), |at| format!("http://{at}"))
    }

    /// Answer requests until the program is stopped. The commands run here, one call after the other, so those of two
    /// programs are never mixed. The connections are on another thread: a program that is slow or gone holds up nobody.
    pub fn serve(self, mut server: mcp::Server) -> Result<(), String> {
        let (jobs, work) = mpsc::channel::<Job>();
        let health = json!({ "status": "ok", "name": server.name, "version": server.version });
        let shared = Arc::new(Shared { key: self.key, commands: server.commands.to_vec(), health, openapi: openapi(&server), jobs });
        self.listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
        std::thread::spawn(move || runtime.block_on(connections(self.listener, shared)));
        for Job { ask, answer } in work {
            // Whoever asked has left before it was their turn.
            if answer.is_closed() {
                continue;
            }
            let _ = answer.send(match ask {
                Ask::Tool(id, params) => server.host.execute(&id, &params).map_or_else(|why| error(422, "TOOL_MISLUKT", why, None), |result| (200, result)),
                // A notification has no answer.
                Ask::Mcp(message) => server.handle(&message).map_or((202, Value::Null), |answer| (200, answer)),
            });
        }
        Err("The API stopped listening.".into())
    }
}

/// A command as a tool.
fn tool(command: &Command) -> Value {
    json!({ "name": command.id, "description": command.description, "inputSchema": command.params, "annotations": { "readOnlyHint": !command.changes }, "needsApp": command.needs_app })
}

/// The description of the API, made from the commands.
fn openapi(server: &mcp::Server) -> Value {
    let json = |schema: Value| json!({ "application/json": { "schema": schema } });
    let answer = |what: &str, schema: Value| json!({ "description": what, "content": json(schema) });
    let failed = answer("It did not work.", json!({ "$ref": "#/components/schemas/Error" }));
    let get = |what: &str, public: bool| {
        let mut call = json!({ "summary": what, "responses": { "200": answer(what, json!({ "type": "object" })) } });
        if public {
            call["security"] = json!([]);
        } else {
            call["responses"]["default"] = failed.clone();
        }
        json!({ "get": call })
    };
    let post = |id: &str, what: &str, body: &Value, required: bool, result: Value| {
        json!({ "post": { "operationId": id, "description": what, "requestBody": { "required": required, "content": json(body.clone()) }, "responses": { "200": answer("The result.", result), "default": failed } } })
    };
    let mut paths = Map::new();
    paths.insert("/v1/health".into(), get("Whether it works, and the version.", true));
    paths.insert("/v1/openapi.json".into(), get("This description.", true));
    paths.insert("/v1/tools".into(), get("Every tool with its input.", false));
    for command in server.commands {
        let what = if command.needs_app { format!("{} Needs the open app.", command.description) } else { command.description.clone() };
        paths.insert(format!("/v1/tools/{}", command.id), post(&command.id, &what, &command.params, command.params["required"].is_array(), json!({})));
    }
    let mut mcp = post("mcp", "The same as an MCP server (Streamable HTTP): one JSON-RPC message, answered as JSON.", &json!({ "type": "object" }), true, json!({ "type": "object" }));
    mcp["post"]["responses"]["202"] = json!({ "description": "A notification: there is no answer." });
    paths.insert("/mcp".into(), mcp);
    json!({
        "openapi": "3.1.0",
        "info": { "title": server.name, "version": server.version },
        "security": [{ "key": [] }],
        "paths": paths,
        "components": {
            "securitySchemes": { "key": { "type": "http", "scheme": "bearer" } },
            "schemas": { "Error": {
                "type": "object",
                "properties": { "error_code": { "type": "string" }, "melding": { "type": "string" }, "remedie": { "type": ["string", "null"] } },
                "required": ["error_code", "melding", "remedie"],
            } },
        },
    })
}

async fn connections(listener: TcpListener, shared: Arc<Shared>) {
    let Ok(listener) = tokio::net::TcpListener::from_std(listener) else { return };
    let free = Arc::new(Semaphore::new(CONNECTIONS));
    loop {
        let Ok(place) = free.clone().acquire_owned().await else { return };
        let Ok((stream, _)) = listener.accept().await else {
            // Such as too many open files: that passes.
            sleep(Duration::from_millis(100)).await;
            continue;
        };
        let shared = shared.clone();
        tokio::spawn(async move {
            let _place = place;
            let service = service_fn(|request| async {
                let (status, answer) = shared.answer(request).await;
                let text = if answer.is_null() && status == 202 { String::new() } else { answer.to_string() };
                let mut response = Response::new(Full::new(Bytes::from(text)));
                *response.status_mut() = status.try_into().expect("a right status");
                let mut head = |name, value| response.headers_mut().insert(name, HeaderValue::from_static(value));
                head(CONTENT_TYPE, "application/json; charset=utf-8");
                head(CACHE_CONTROL, "no-store");
                match (status, answer["remedie"].as_str()) {
                    (401, _) => _ = head(WWW_AUTHENTICATE, "Bearer"),
                    (405, Some(USE_GET)) => _ = head(ALLOW, "GET"),
                    (405, _) => _ = head(ALLOW, "POST"),
                    _ => {}
                }
                Ok::<_, Infallible>(response)
            });
            // Whoever asked may have left in the meantime.
            let _ = http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(HEADERS).keep_alive(false).serve_connection(TokioIo::new(stream), service).await;
        });
    }
}

const USE_GET: &str = "Use GET.";
const USE_POST: &str = "Use POST.";

impl Shared {
    async fn answer(&self, request: Request<Incoming>) -> Answer {
        let (method, path) = (request.method().clone(), request.uri().path().to_string());
        let get = |answer: Value| if method == Method::GET { (200, answer) } else { error(405, "METHODE_NIET_TOEGESTAAN", format!("{method} is not possible here."), USE_GET) };
        match path.as_str() {
            "/v1/health" => return get(self.health.clone()),
            "/v1/openapi.json" => return get(self.openapi.clone()),
            _ => {}
        }
        // It is for programs, not for web pages.
        if request.headers().contains_key(ORIGIN) {
            return error(403, "HERKOMST_GEWEIGERD", "A web page may not use this.", None);
        }
        let given = request.headers().get(AUTHORIZATION).and_then(|value| value.to_str().ok()).and_then(|value| value.strip_prefix("Bearer "));
        // Of the digests, so the time it takes says nothing about the key.
        if given.is_none_or(|key| digest(key.trim()) != self.key) {
            return error(401, "TOEGANG_GEWEIGERD", "There is no key, or it is wrong.", "Send the header Authorization: Bearer <key>.");
        }
        if path == "/v1/tools" {
            return get(json!({ "tools": self.commands.iter().map(tool).collect::<Vec<_>>() }));
        }
        let name = path.strip_prefix("/v1/tools/");
        if name.is_none() && path != "/mcp" {
            return error(404, "ROUTE_ONBEKEND", format!("There is no {path}."), "GET /v1/openapi.json has every address.");
        }
        let command = match name.map(|name| find(&self.commands, name)).transpose() {
            Ok(command) => command,
            Err(why) => return error(404, "TOOL_ONBEKEND", why, "GET /v1/tools has them all."),
        };
        if method != Method::POST {
            return error(405, "METHODE_NIET_TOEGESTAAN", format!("{method} is not possible here."), USE_POST);
        }
        if !request.headers().get("mcp-protocol-version").is_none_or(|v| mcp::PROTOCOLS.iter().any(|known| v == known)) {
            return error(400, "ARGUMENT_ONGELDIG", "This version of MCP is not known here.", "Send one of the versions that initialize gives.");
        }
        let body = match read(request).await {
            Ok(body) => body,
            Err(answer) => return answer,
        };
        let ask = match (command, serde_json::from_slice::<Value>(if body.is_empty() && command.is_some() { b"{}" } else { &body })) {
            (Some(command), Ok(params)) => match check(command, &params) {
                Ok(()) => Ask::Tool(command.id.clone(), params),
                Err(why) => return error(422, "ARGUMENT_ONGELDIG", why, "GET /v1/tools has the input of every tool."),
            },
            (Some(_), Err(why)) => return error(400, "ARGUMENT_ONGELDIG", format!("The body is not JSON: {why}"), None),
            (None, Ok(message)) if message.is_object() => Ask::Mcp(message),
            (None, Ok(_)) => return (400, mcp::wrong(-32600, "Send one message at a time, as a JSON object.")),
            (None, Err(why)) => return (400, mcp::wrong(-32700, &why.to_string())),
        };
        let (answer, done) = oneshot::channel();
        let _ = self.jobs.send(Job { ask, answer });
        done.await.unwrap_or_else(|_| error(500, "INTERNE_FOUT", "The program is stopping.", None))
    }
}

async fn read(request: Request<Incoming>) -> Result<Bytes, Answer> {
    let large = || error(413, "LICHAAM_TE_GROOT", format!("At most {} MB in one request.", BODY >> 20), None);
    if request.body().size_hint().lower() > BODY as u64 {
        return Err(large());
    }
    match timeout(SENDING, Limited::new(request.into_body(), BODY).collect()).await {
        Err(_) => Err(error(408, "LICHAAM_ONLEESBAAR", "The body did not arrive.", None)),
        Ok(Err(why)) if why.is::<http_body_util::LengthLimitError>() => Err(large()),
        Ok(Err(why)) => Err(error(400, "LICHAAM_ONLEESBAAR", why.to_string(), None)),
        Ok(Ok(body)) => Ok(body.to_bytes()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Host;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    struct App(i64);
    impl Host for App {
        fn execute(&mut self, id: &str, _: &Value) -> Result<Value, String> {
            self.0 += 1;
            if id == "a.fail" { Err("no".into()) } else { Ok(json!(self.0)) }
        }
    }

    #[test]
    fn another_program_sees_and_runs_the_commands_with_the_key() {
        let api = Api::listen(0, digest("secret")).unwrap();
        let url = api.url();
        let at = url.strip_prefix("http://").unwrap().to_string();
        assert!(at.starts_with("127.0.0.1:"));
        std::thread::spawn(move || {
            let commands = [Command::new("a.add", "Add één.").param("by", json!({ "type": "integer" })), Command::new("a.fail", "Fails.").required("why", json!({ "type": "string" })).changes().needs_app()];
            api.serve(mcp::Server { app: "tool", name: "The Tool", version: "1.2", commands: &commands, host: &mut App(0) })
        });
        let send = |line: &str, head: &str, body: &str| -> (u16, String, String) {
            let mut stream = TcpStream::connect(&at).unwrap();
            write!(stream, "{line} HTTP/1.1\r\nHost: {at}\r\nConnection: close\r\n{head}Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).unwrap();
            let (head, body) = answer.split_once("\r\n\r\n").unwrap();
            (head[9..12].parse().unwrap(), head.to_lowercase(), body.into())
        };
        let ask = |line: &str, head: &str, body: &str| -> (u16, Value) {
            let (status, head, body) = send(line, head, body);
            assert!(!head.contains("access-control"), "no web page gets in: {head}");
            (status, serde_json::from_str(&body).unwrap())
        };
        let key = "Authorization: Bearer secret\r\n";

        // What anyone may see.
        assert_eq!(ask("GET /v1/health", "", ""), (200, json!({ "status": "ok", "name": "The Tool", "version": "1.2" })));
        let (status, described) = ask("GET /v1/openapi.json", "", "");
        assert_eq!((status, &described["openapi"], &described["paths"]["/v1/health"]["get"]["security"]), (200, &json!("3.1.0"), &json!([])));
        let call = &described["paths"]["/v1/tools/a.fail"]["post"];
        assert_eq!((&call["requestBody"]["required"], &call["requestBody"]["content"]["application/json"]["schema"]["required"]), (&json!(true), &json!(["why"])));

        // Without the right key, or from a web page, nothing runs: the counter below still starts at 1.
        for head in ["", "Authorization: Bearer secre\r\n", "Authorization: secret\r\n"] {
            let (status, answer) = ask("POST /v1/tools/a.add", head, "{}");
            assert_eq!((status, &answer["error_code"]), (401, &json!("TOEGANG_GEWEIGERD")));
        }
        assert_eq!(ask("POST /mcp", &format!("{key}Origin: http://x.nl\r\n"), "{}").0, 403);

        let (status, found) = ask("GET /v1/tools", key, "");
        assert_eq!((status, found["tools"].as_array().unwrap().len(), &found["tools"][0]["name"]), (200, 2, &json!("a.add")));
        assert_eq!((&found["tools"][1]["annotations"]["readOnlyHint"], &found["tools"][1]["needsApp"]), (&json!(false), &json!(true)));
        assert_eq!(ask("POST /v1/tools/a.add", key, r#"{"by":1}"#), (200, json!(1)));
        assert_eq!(ask("POST /v1/tools/a.add", key, ""), (200, json!(2)));
        assert_eq!(ask("POST /v1/tools/a.fail", key, r#"{"why":"x"}"#), (422, json!({ "error_code": "TOOL_MISLUKT", "melding": "no", "remedie": null })));
        for (line, body, wrong, code, why) in [
            ("POST /v1/tools/a.fail", "{}", 422, "ARGUMENT_ONGELDIG", "why is required"),
            ("POST /v1/tools/a.add", r#"{"bye":1}"#, 422, "ARGUMENT_ONGELDIG", "bye is not a parameter"),
            ("POST /v1/tools/a.add", "[]", 422, "ARGUMENT_ONGELDIG", "JSON object"),
            ("POST /v1/tools/a.add", "{", 400, "ARGUMENT_ONGELDIG", "not JSON"),
            ("POST /v1/tools/a.nope", "{}", 404, "TOOL_ONBEKEND", "a.add, a.fail"),
            ("GET /v1/nope", "", 404, "ROUTE_ONBEKEND", "/v1/nope"),
        ] {
            let (status, answer) = ask(line, key, body);
            assert!(status == wrong && answer["error_code"] == code && answer["melding"].as_str().unwrap().contains(why), "{line} {body}: {answer}");
        }
        for (line, allowed) in [("POST /v1/health", "get"), ("POST /v1/tools", "get"), ("GET /v1/tools/a.add", "post"), ("GET /mcp", "post")] {
            let (status, head, _) = send(line, key, "");
            assert!(status == 405 && head.contains(&format!("allow: {allowed}")), "{line}: {head}");
        }

        // The MCP server, with the same two tools as over stdin and stdout.
        let (status, answer) = ask("POST /mcp", key, r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"tool_command_run","arguments":{"commands":[{"command":"a.add"},{"command":"a.add"}]}}}"#);
        assert!(status == 200 && answer["id"] == 1 && answer["result"]["content"][0]["text"].as_str().unwrap().contains('5'), "{answer}");
        let (status, _, body) = send("POST /mcp", key, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
        assert_eq!((status, body.as_str()), (202, ""));
        for (body, code) in [("{", -32700), ("[]", -32600)] {
            let (status, answer) = ask("POST /mcp", key, body);
            assert_eq!((status, &answer["error"]["code"]), (400, &json!(code)));
        }
        assert_eq!(ask("POST /mcp", &format!("{key}MCP-Protocol-Version: 1999-01-01\r\n"), "{}").0, 400);

        // Programs that say they send a lot and do not, with and without the key, or say nothing at all: nobody waits.
        let mut stuck: Vec<TcpStream> = Vec::new();
        for head in ["", key] {
            for length in ["5000", "1000000000000", "17000000000000000000"] {
                let mut stream = TcpStream::connect(&at).unwrap();
                write!(stream, "POST /v1/tools/a.add HTTP/1.1\r\nHost: {at}\r\n{head}Content-Length: {length}\r\n\r\n").unwrap();
                stuck.push(stream);
            }
        }
        stuck.extend((0..20).map(|_| TcpStream::connect(&at).unwrap()));
        let start = std::time::Instant::now();
        assert_eq!(ask("POST /v1/tools/a.add", key, "{}"), (200, json!(6)));
        assert!(start.elapsed() < HEADERS);
    }
}
