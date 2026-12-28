#!/usr/bin/env python3
"""Check a tool against what every OpenAEC tool promises (docs/opdrachten.md, docs/ifcx.md). When this is green, the
command line, the MCP server, the API and the .ifcx of the tool work as in every other tool.

    python check_tool.py path/to/<tool>-cli --file everything.ifcx --change 'wall.add={"length": 2}'

--file    a document of the tool with everything a person can make in it, as the tool saved it
--change  a command that changes that document; give it more than once to try more
--app     the app itself: opened and closed while an assistant works, and looking for a newer version
--commands-only, --ifcx-only   for a pull request about one of the two

It runs the real program on settings of its own, without a screen and without Node, and touches nothing of this computer.
Next to this file it needs check_ifcx_lossless.py and shared.ifcx. Standard library only. Exit status: 0 all fine, 1 not.
"""
import argparse
import contextlib
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import check_ifcx_lossless as lossless  # noqa: E402

SHARED = next((p for p in (HERE / "shared.ifcx", HERE.parent / "crates/openaec-ifcx/tests/shared.ifcx") if p.exists()), None)
TIMEOUT = 60
ALWAYS = ["app.folders", "app.screenshot", "document.inspect", "document.preview", "file.new", "file.open", "file.save"]
IDENTITY = re.compile(r"[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*")
problems = []


def check(good, what, detail=""):
    print(("ok    " if good else "WRONG ") + what + ("" if good or not detail else f"\n      {str(detail)[:600]}"), flush=True)
    if not good:
        problems.append(what)
    return bool(good)


class Tool:
    def __init__(self, program, home):
        self.program, self.home = str(program), Path(home)
        keep = ("SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "LD_LIBRARY_PATH")
        empty = self.home / "no-programs"
        empty.mkdir()
        # No screen, no Node, and no settings of the person at this computer.
        self.env = {k: v for k, v in os.environ.items() if k.upper() in keep}
        self.env |= {"PATH": str(empty), "HOME": str(home), "USERPROFILE": str(home), "XDG_CONFIG_HOME": str(home), "APPDATA": str(home), "LOCALAPPDATA": str(home)}

    def settings(self, app, content):
        base = {"darwin": "Library/Application Support/OpenAEC", "win32": "OpenAEC"}.get(sys.platform, "openaec")
        folder = self.home / base / app
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "agents.json").write_text(json.dumps(content), encoding="utf-8")
        return folder / "agents.json"

    def run(self, *args):
        try:
            done = subprocess.run([self.program, *map(str, args)], env=self.env, stdin=subprocess.DEVNULL, capture_output=True, timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            return None, "", f"no answer in {TIMEOUT} s"
        return done.returncode, done.stdout.decode("utf-8", "replace"), done.stderr.decode("utf-8", "replace")

    def start(self, *args):
        return subprocess.Popen([self.program, *map(str, args)], env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


    def listening(self, app):
        """What listens for commands: the open app, and the server without a window."""
        base = {"darwin": "Library/Application Support/OpenAEC", "win32": "OpenAEC"}.get(sys.platform, "openaec")
        found = []
        for file in (self.home / base / app).glob("agent-connection-*.json"):
            with contextlib.suppress(OSError, ValueError):
                found.append(json.loads(file.read_text(encoding="utf-8")))
        return found

    def crash(self, app):
        """The server without a window stops as in a crash."""
        for one in self.listening(app):
            if one.get("headless"):
                with contextlib.suppress(OSError):
                    os.kill(one["pid"], signal.SIGTERM if os.name == "nt" else signal.SIGKILL)


class Assistant:
    """An MCP client over stdio."""

    def __init__(self, tool, *args):
        self.process, self.count = tool.start("mcp", *args), 0
        self.timer = threading.Timer(TIMEOUT * 3, self.process.kill)
        self.timer.daemon = True
        self.timer.start()
        self.hello = self.ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "check_tool", "version": "1"}})
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def send(self, message):
        self.process.stdin.write(json.dumps(message, ensure_ascii=False).encode() + b"\n")
        self.process.stdin.flush()

    def ask(self, method, params):
        self.count += 1
        self.send({"jsonrpc": "2.0", "id": self.count, "method": method, "params": params})
        while line := self.process.stdout.readline():
            answer = json.loads(line)
            if answer.get("id") == self.count:
                return answer
        raise RuntimeError(f"the MCP server stopped at {method}")

    def tools(self):
        return [t["name"] for t in self.ask("tools/list", {})["result"]["tools"]]

    def call(self, name, **arguments):
        """(it worked, the answer as text)"""
        answer = self.ask("tools/call", {"name": name, "arguments": arguments})
        if "error" in answer:
            return False, answer["error"]["message"]
        result = answer["result"]
        return not result.get("isError"), "\n".join(c.get("text", "") for c in result["content"])

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.timer.cancel()
        self.process.stdin.close()
        try:
            self.process.wait(10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            check(False, "mcp stops when the client goes away")
        self.process.stdout.close()


def command(text):
    name, _, params = text.partition("=")
    return {"command": name, "params": json.loads(params or "{}")}


def what_it_gave(result):
    """A tool may wrap what a command gives in `data`, next to its own fields; docs/opdrachten.md fixes no envelope."""
    return result.get("data", result) if isinstance(result, dict) else result


def first_result(answer):
    return what_it_gave(json.loads(answer)["results"][0])


def the_list(tool):
    """The list of commands, and that it is one a person and a program can use."""
    code, out, err = tool.run("commands", "--json")
    try:
        found = json.loads(out)
        commands = found["commands"]
    except (ValueError, KeyError, TypeError):
        check(False, "commands --json gives {app, name, version, commands}", f"exit {code}: {out[:200]} {err[:300]}")
        return None
    check(all(isinstance(found.get(k), str) and found[k] for k in ("app", "name", "version")), "commands --json says app, name and version")
    ids = [c.get("id", "") for c in commands]
    check(all(map(IDENTITY.fullmatch, ids)), "every command is called group.name", [i for i in ids if not IDENTITY.fullmatch(i)])
    check(len(ids) == len(set(ids)), "no command is there twice", sorted({i for i in ids if ids.count(i) > 1}))
    check(all(c.get("description") for c in commands), "every command says what it does", [c["id"] for c in commands if not c.get("description")])
    loose = [c["id"] for c in commands if c.get("params", {}).get("type") != "object" or c["params"].get("additionalProperties") is not False]
    check(not loose, "every command knows its parameters and refuses others (additionalProperties: false)", loose)
    unsaid = [f"{c['id']}.{n}" for c in commands for n, s in c.get("params", {}).get("properties", {}).items() if not ({"type", "enum", "anyOf", "oneOf"} & set(s))]
    check(not unsaid, "every parameter has a kind", unsaid)
    closed = [at for c in commands for n, s in c.get("params", {}).get("properties", {}).items() for at in guesses(s, f"{c['id']}.{n}")]
    check(not closed, "every object and list says what goes in it, with its fields or with examples", closed)
    keeps = [c["id"] for c in commands if c.get("newDocument") and "document.select" not in ids and "discard" not in c.get("params", {}).get("properties", {})]
    check(not keeps, "a command that makes another document can drop unsaved changes (discard)", keeps)
    check(all(i in ids for i in ALWAYS), "the commands every tool has are there", [i for i in ALWAYS if i not in ids])
    words = sum(bool(c.get("keywords")) for c in commands)
    check(words * 2 >= len(commands), "at least half of the commands have keywords", f"{words} of {len(commands)}")
    screen = [c["id"] for c in commands if c.get("needsApp")]
    print(f"      {len(commands)} commands. These need the open app, so they may only be about the screen itself:\n      {', '.join(screen) or 'none'}")
    lines = tool.run("commands")[1].split()
    check(sorted(lines) == sorted(ids), "commands gives only the names, one on a line", lines[:10])
    return found


def guesses(schema, at):
    """Where an assistant has to guess: an object without fields or a list without items, and no example."""
    parts = [(part, at) for name in ("anyOf", "oneOf") for part in schema.get(name, [])]
    parts += [(field, f"{at}.{name}") for name, field in schema.get("properties", {}).items()]
    parts += [(schema[name], at + mark) for name, mark in (("items", "[]"), ("additionalProperties", ".*")) if isinstance(schema.get(name), dict)]
    kinds = schema.get("type") if isinstance(schema.get("type"), list) else [schema.get("type")]
    empty = ("object" in kinds and not schema.get("properties") and not isinstance(schema.get("additionalProperties"), dict)) or ("array" in kinds and not schema.get("items"))
    return ([at] if empty and not schema.get("examples") else []) + [found for part, place in parts for found in guesses(part, place)]


def the_line(tool, found, work):
    """`run`, as a script uses it."""
    first = work / "map é" / "een.ifcx"
    first.parent.mkdir()
    code, out, err = tool.run("run", "--cmd", "document.inspect", "--out", first)
    check(code == 0 and first.exists(), "run makes a new document and saves it, also in a folder with a space and an é", f"exit {code}: {err}")
    good = all(is_json(line) for line in out.splitlines())
    check(good and len(out.splitlines()) >= 1, "run gives one line of JSON for each command", out[:300])
    for args, exit_code, what in [
        (["run", "--cmd", "no.such"], 2, "a command that is not there"),
        (["run", "--cmd", 'document.inspect={"nonsense":1}'], 2, "a parameter that is not there"),
        (["run", "--cmd", f'file.open={json.dumps({"path": str(work / "nothing.ifcx")})}'], 1, "a file that is not there"),
        (["run", "--nonsense"], 2, "an option that is not there"),
    ]:
        code, _, err = tool.run(*args)
        check(code == exit_code and err.strip(), f"run stops with {exit_code} and says why, for {what}", f"exit {code}: {err}")
    screen = next((c["id"] for c in found["commands"] if c.get("needsApp") and not c["params"].get("required")), None)
    if screen:
        code, _, err = tool.run("run", "--cmd", screen)
        check(code == 1 and err.strip(), f"{screen} says that it needs the open app", f"exit {code}: {err}")


@contextlib.contextmanager
def a_screen():
    """The settings for a program with a window, on a screen nobody sees when that is possible; None when there is none."""
    if not sys.platform.startswith("linux"):
        yield {}
        return
    quiet = {"DBUS_SESSION_BUS_ADDRESS": "unix:path=/nonexistent", "GTK_USE_PORTAL": "0", "NO_AT_BRIDGE": "1", "WEBKIT_DISABLE_DMABUF_RENDERER": "1"}
    # In an empty home WebKit first looks through every media plugin, which takes minutes on a busy computer.
    for known in (Path.home() / ".cache/gstreamer-1.0").glob("registry.*.bin"):
        quiet |= {"GST_REGISTRY": str(known), "GST_REGISTRY_UPDATE": "no"}
    number = str(100 + os.getpid() % 500)
    for program, args, its in (("Xvfb", [f":{number}", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], {"DISPLAY": f":{number}", "GDK_BACKEND": "x11"}), ("broadwayd", ["--address", "127.0.0.1", "--port", str(9000 + int(number)), f":{number}"], {"GDK_BACKEND": "broadway", "BROADWAY_DISPLAY": f":{number}"})):
        if found := shutil.which(program):
            screen = subprocess.Popen([found, *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1)
            try:
                yield quiet | its | ({"XDG_RUNTIME_DIR": os.environ["XDG_RUNTIME_DIR"]} if "XDG_RUNTIME_DIR" in os.environ else {})
            finally:
                screen.kill()
                screen.wait()
            return
    yield quiet | {k: os.environ[k] for k in ("DISPLAY", "XAUTHORITY") if k in os.environ} if os.environ.get("DISPLAY") else None


def the_document(tool, found, work, given, changes):
    """While the app is closed the command line, an assistant and the API work in one document (openaec_command::headless)."""
    app = found["app"]
    file = work / "one.ifcx"
    shutil.copy(given, file)
    own = tool.settings(app, {"allow": True, "whenAppClosed": "headless", "readFolder": str(work), "writeFolder": str(work)})

    def send(text):
        name, _, params = text.partition("=")
        code, out, err = tool.run("send", name, *([params] if params else []))
        return json.loads(out) if code == 0 and is_json(out) else {"error": err}

    with Assistant(tool) as mcp:
        def do(text):
            good, answer = mcp.call(f"{app}_command_run", commands=[command(text)])
            return first_result(answer) if good else {"error": answer}

        do("file.open=" + json.dumps({"path": str(file)}))
        done = send(changes[0]) or {}
        state = do("document.inspect")
        if not check("error" not in done and state.get("path") == str(file) and state.get("unsaved") is True, "send works in the document that the assistant opened, and the assistant sees it", (done, state)):
            return
        servers = [one for one in tool.listening(app) if one.get("headless")]
        check(len(servers) == 1, "there is one server without a window", servers)
        api = tool.start("serve")
        timer = threading.Timer(TIMEOUT, api.kill)
        timer.start()
        try:
            at = json.loads(api.stdout.readline())
            request = urllib.request.Request(at["url"] + "/v1/tools/document.inspect", data=b"{}", headers={"Authorization": f"Bearer {at['key']}", "Content-Type": "application/json"})
            with urllib.request.urlopen(request, timeout=TIMEOUT) as answer:
                state = what_it_gave(json.loads(answer.read()))
            check(state.get("path") == str(file) and state.get("unsaved") is True, "the API works in the same document", state)
        finally:
            timer.cancel()
            api.kill()
            api.wait()
            api.stdin.close()
            api.stdout.close()
        code, _, err = tool.run("run", "--in", file, "--cmd", "file.save")
        check(code == 1 and "open" in err, "run does not write over a file that is open there", f"exit {code}: {err}")
        # Unsaved work is written down once nobody asks anything for a second.
        time.sleep(3)
        tool.crash(app)
        state = do("document.inspect")
        check(state.get("path") == str(file) and state.get("unsaved") is True, "after a crash the unsaved work is still there", state)
        check("error" not in (do("file.save") or {}), "and it can be saved")
        tool.crash(app)
        state = do("document.inspect")
        check(state.get("path") == str(file) and state.get("unsaved") is False, "after a crash right after saving, it is saved", state)
        # As it was at the start: the same change again may be none.
        shutil.copy(given, file)
        before = file.read_bytes()
        do("file.open=" + json.dumps({"path": str(file)}))
        done = do(changes[0]) or {}
        code, _, err = tool.run("headless", "--stop")
        check("error" not in done and code == 0 and not tool.listening(app) and file.read_bytes() != before, "headless --stop, for an update: it saves and stops", f"exit {code}: {err} {tool.listening(app)}")
        check(tool.run("headless", "--stop")[0] == 0, "and it is no error when it does not run")
    tool.crash(app)
    own.unlink()


def the_switch(tool, found, work, app, given, changes):
    """The app opens and closes while an assistant works: the document moves along (openaec_command::route)."""
    run = f"{found['app']}_command_run"
    file = work / "moves.ifcx"
    shutil.copy(given, file)
    tool.settings(found["app"], {"allow": True, "whenAppClosed": "headless", "readFolder": str(work), "writeFolder": str(work)})
    with a_screen() as screen:
        if screen is None:
            print("      not tried: there is no screen for the app here (install xvfb)")
            return
        with Assistant(tool) as mcp:
            def do(text):
                good, answer = mcp.call(run, commands=[command(text)])
                return first_result(answer) if good else {"error": answer}

            opened = do("file.open=" + json.dumps({"path": str(file)})) or {}
            done = opened if "error" in opened else do(changes[0]) or {}
            if not check("error" not in done, "an assistant changes a file without a window", done):
                return
            window = subprocess.Popen([app], env=tool.env | screen, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                state, since = {}, time.monotonic()
                while time.monotonic() - since < TIMEOUT:
                    # The server without a window is gone once the app has all its documents. That is asked first: the app
                    # gets them one by one, so an answer from before that can be about another one.
                    gone = not any(one.get("headless") for one in tool.listening(found["app"]))
                    # The assistant asks, not `send`: that goes on in the document it was in before, and an app with tabs opens it.
                    state = do("document.inspect")
                    if gone and state.get("path"):
                        break
                    time.sleep(0.5)
                moved = [one.get("headless") for one in tool.listening(found["app"])] == [False]
                if not check(moved and state.get("path") == str(file) and state.get("unsaved") is True, "the app opens: it goes on with that document, unsaved work too", f"after {time.monotonic() - since:.0f} s: path {state.get('path')}, unsaved {state.get('unsaved')}, without a window {[one.get('headless') for one in tool.listening(found['app'])]} {str(state.get('error', ''))[:200]} (is the app built with --features tauri/custom-protocol, does it start, and is agent_front in generate_handler?)"):
                    return
                check("error" not in (do("file.save") or {}), "the assistant goes on in the app")
                # As when the person closes it.
                time.sleep(1)
            finally:
                window.terminate()
                try:
                    window.wait(10)
                except subprocess.TimeoutExpired:
                    window.kill()
            state = do("document.inspect")
            check(state.get("path") == str(file) and state.get("unsaved") is False, "the app closes: the assistant goes on in the same file", state)
    tool.crash(found["app"])


def updater():
    """The id of the app in the launcher and the computer its updates come from, out of tauri.conf.json."""
    root = HERE.parents[1]
    for path in (p for deep in ("", "*/", "*/*/") for p in sorted(root.glob(f"{deep}src-tauri/tauri.conf.json")) if not any(part == "node_modules" or part.startswith(".") for part in p.relative_to(root).parts)):
        plugins = json.loads(path.read_text(encoding="utf-8")).get("plugins", {})
        ends = plugins.get("updater", {}).get("endpoints") or [""]
        return plugins.get("openaec-update", {}).get("id"), urllib.parse.urlsplit(ends[0]).hostname
    return None


def the_updates(tool, app):
    """The app looks for a newer version itself, unless the launcher keeps this copy up to date (openaec_update.rs)."""
    found = updater()
    if not found:
        print("      not tried: only for an app with a src-tauri")
        return
    id, host = found
    if not check(id and host, "tauri.conf.json has plugins.openaec-update.id and plugins.updater.endpoints"):
        return
    # The app gets this as its way to the internet: it hears where the app wants to go, and lets nothing through.
    asked, ear = [], socket.create_server(("127.0.0.1", 0))

    def listen():
        while True:
            try:
                line, _ = ear.accept()
            except OSError:
                return
            with line:
                line.settimeout(5)
                with contextlib.suppress(OSError):
                    asked.append((line.recv(1000).split() or [b"", b""])[1].decode("latin-1"))
                    line.sendall(b"HTTP/1.1 403 Forbidden\r\n\r\n")

    threading.Thread(target=listen, daemon=True).start()
    base = {"win32": "OpenAEC", "darwin": "Library/Application Support/OpenAEC"}.get(sys.platform, ".local/state/openaec")
    status = tool.home / base / "installer/updates.json"
    status.parent.mkdir(parents=True, exist_ok=True)
    launcher, started = status.with_name("openaec-installer"), status.with_name("started")
    launcher.write_text(f'#!/bin/sh\necho "$@" > "{started}"\n', encoding="utf-8")
    launcher.chmod(0o755)

    def looks_itself(screen, patience):
        asked.clear()
        way = f"http://127.0.0.1:{ear.getsockname()[1]}"
        window = subprocess.Popen([app], env=tool.env | screen | {"HTTPS_PROXY": way, "https_proxy": way}, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        since = time.monotonic()
        try:
            while time.monotonic() - since < patience and not any(to.split(":")[0] == host for to in asked):
                time.sleep(0.1)
            return time.monotonic() - since if any(to.split(":")[0] == host for to in asked) else None
        finally:
            window.terminate()
            try:
                window.wait(10)
            except subprocess.TimeoutExpired:
                window.kill()

    with a_screen() as screen, ear:
        if screen is None:
            print("      not tried: there is no screen for the app here (install xvfb)")
            return
        took = looks_itself(screen, 30)
        if not check(took, "without the launcher the app looks for a newer version itself", f"it did not go to {host} when it started: lookForUpdate() at the start, and what openaec_update.rs says at the top"):
            return
        status.write_text(json.dumps({"version": 2, "installer": str(launcher), "apps": {id: {"latest": "9999.1.0", "checked_at": int(time.time()), "copies": [app]}}}), encoding="utf-8")
        check(not looks_itself(screen, 2 * took + 3), "with the launcher the app leaves it to the launcher")
        check(not started.exists(), "the app does not start the launcher by itself")


def is_json(text):
    try:
        json.loads(text)
        return True
    except ValueError:
        return False


def the_assistant(tool, found, work):
    """The MCP server, without a window."""
    app, ids = found["app"], [c["id"] for c in found["commands"]]
    find, run = f"{app}_command_search", f"{app}_command_run"
    outside = work / "outside.ifcx"
    outside.write_text("{}", encoding="utf-8")
    inside = work / "inside"
    inside.mkdir()
    with Assistant(tool, "--headless", "--read-root", inside, "--write-root", inside) as mcp:
        check(sorted(mcp.tools()) == sorted([find, run]), f"mcp has two tools: {find} and {run}", mcp.tools())
        good, text = mcp.call(find)
        names = json.loads(text) if good else {}
        check(sorted(names.get("names", [])) == sorted(ids) and "commands" not in names, "searching without words gives only the names", text[:300])
        good, text = mcp.call(find, search="save the document in a file", max=2)
        hits = json.loads(text) if good else {}
        check(good and 1 <= len(hits.get("commands", [])) <= 2 and any(c["id"].startswith("file.save") for c in hits["commands"]), "a question in plain words finds file.save, and max counts", text[:300])
        check(good and not any("keywords" in c for c in hits.get("commands", [])), "the keywords are not in the answer")
        good, text = mcp.call(find, search="zzqx")
        check(good and json.loads(text).get("groups"), "nothing found gives the groups", text[:300])
        good, text = mcp.call(run, commands=[{"command": "document.inspect"}, {"command": "app.folders"}])
        check(good and len(json.loads(text).get("results", [])) == 2, "it runs more than one command in one call", text[:300])
        good, text = mcp.call(run, commands=[{"command": "file.save", "params": {"path": str(inside / "a.ifcx")}}, {"command": "no.such"}])
        check(not good and not (inside / "a.ifcx").exists(), "a mistake anywhere in the call: nothing runs", text)
        for name, params in [("file.open", {"path": str(outside)}), ("file.save", {"path": str(work / "b.ifcx")}), ("file.open", {"path": str(inside / ".." / "outside.ifcx")})]:
            good, text = mcp.call(run, commands=[{"command": name, "params": params}])
            check(not good and "folder" in text.lower(), f"{name} stays inside the folders the person chose ({Path(params['path']).name})", text)
        good, text = mcp.call(run, commands=[{"command": "file.save", "params": {"path": str(inside / "huis.ifcx")}}])
        check(good and (inside / "huis.ifcx").exists(), "file.save saves inside them", text)
    # The switch. The app is closed; without the person's yes nothing may start or open.
    own = tool.settings(app, {"allow": False})
    with Assistant(tool, "--when-closed", "headless") as mcp:
        good, text = mcp.call(run, commands=[{"command": "document.inspect"}])
        check(not good, "AI off is off, also when the app is closed", text[:300])
        # A program that is there and cannot connect an assistant. Not the tool: `connect` would start itself without end.
        listed = tool.settings("launcher", {"version": 1, "launcher": sys.executable, "apps": {app: {"allow": True, "whenAppClosed": "headless", "readFolder": str(inside), "writeFolder": str(inside)}}})
        good, text = mcp.call(run, commands=[{"command": "document.inspect"}])
        check(good, "the choice in the launcher goes before that of the app, from the next command on", text[:300])
        tool.settings("launcher", {"version": 1, "launcher": sys.executable, "apps": {app: {"allow": False}}})
        good, text = mcp.call(run, commands=[{"command": "document.inspect"}])
        check(not good, "off in the launcher is off", text[:300])
    check(tool.run("commands", "--json")[0] == 0, "the list of commands is there while AI is off")
    code, _, text = tool.run("connect")
    check(code == 2 and "claude" in text and "mcpServers" in text, "connect says which assistants it knows", text)
    # On Windows it would find the real settings of the person at this computer.
    if os.name != "nt":
        code, text, error = tool.run("connect", "cursor")
        settings = tool.home / ".cursor/mcp.json"
        server = json.loads(settings.read_text(encoding="utf-8"))["mcpServers"].get(f"openaec-{app}", {}) if settings.exists() else {}
        check(code == 0 and f"{app}_command_search" in text and Path(server.get("command", "")).resolve() == Path(tool.program).resolve() and server.get("args") == ["mcp"], "an assistant connects itself with connect", text + error + str(server))
    tool.crash(app)
    own.unlink()
    listed.unlink()


def the_api(tool, found, work):
    """`serve`, as another program uses it."""
    server = tool.start("serve", "--write-root", work)
    timer = threading.Timer(TIMEOUT, server.kill)
    timer.start()
    try:
        first = server.stdout.readline()
        if not check(is_json(first or b"-") and {"url", "key"} <= set(json.loads(first)), "serve first prints its url and key", first):
            return
        at = json.loads(first)
        check(at["url"].startswith("http://127.0.0.1:"), "serve listens on this computer only", at["url"])

        def ask(path, body=None, key=at["key"], **headers):
            request = urllib.request.Request(at["url"] + path, data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {key}"} if key else {}), **headers})
            try:
                with urllib.request.urlopen(request, timeout=TIMEOUT) as answer:
                    return answer.status, json.loads(answer.read() or b"null")
            except urllib.error.HTTPError as error:
                text = error.read()
                return error.code, json.loads(text) if is_json(text) else text

        status, body = ask("/v1/health", key=None)
        check(status == 200 and body.get("status") == "ok", "GET /v1/health answers without a key", (status, body))
        status, body = ask("/v1/openapi.json", key=None)
        check(status == 200 and str(body.get("openapi", "")).startswith("3.1") and "/v1/tools/document.inspect" in body.get("paths", {}), "GET /v1/openapi.json describes every command", status)
        status, body = ask("/v1/tools")
        check(status == 200 and len(body.get("tools", [])) == len(found["commands"]), "GET /v1/tools has every command", status)
        for path, body, key, right, headers in [
            ("/v1/tools/document.inspect", {}, at["key"], 200, {}),
            ("/v1/tools/document.inspect", {}, None, 401, {}),
            ("/v1/tools/document.inspect", {}, "wrong", 401, {}),
            ("/v1/tools/no.such", {}, at["key"], 404, {}),
            ("/v1/tools/document.inspect", {"nonsense": 1}, at["key"], 422, {}),
            ("/v1/tools/document.inspect", {}, at["key"], 403, {"Origin": "https://example.com"}),
        ]:
            status, answer = ask(path, body, key, **headers)
            shaped = status == 200 or (isinstance(answer, dict) and {"error_code", "melding", "remedie"} <= set(answer))
            check(status == right and shaped, f"POST {path} gives {right}" + (" to a web page" if headers else "" if key == at["key"] else f" with {'a wrong' if key else 'no'} key"), (status, answer))
        status, answer = ask("/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        check(status == 200 and len(answer.get("result", {}).get("tools", [])) == 2, "POST /mcp is the same MCP server", (status, answer))
    finally:
        timer.cancel()
        server.kill()
        server.wait()
        server.stdin.close()
        server.stdout.close()


def differs(before, after):
    return lossless.lost(lossless.load(before), lossless.load(after))


def with_a_node(text):
    """The file as another program saved it: one node more, and every other byte the same."""
    node = '{"path": "check-tool-other-program", "attributes": {"example::other": {"text": "é €", "number": 1.10000000000000000001}}}'
    count = len(json.loads(text.lstrip("\ufeff")).get("data", []))
    for place in re.finditer(r'"data"\s*:\s*\[', text):
        new = text[: place.end()] + node + ("," if count else "") + text[place.end():]
        if is_json(new.lstrip("\ufeff")) and len(json.loads(new.lstrip("\ufeff")).get("data", [])) == count + 1:
            return new
    raise ValueError("there is no data in this file")


def the_file(tool, found, work, given, changes):
    """The .ifcx: nothing is lost, whoever put it there."""
    find_run = f"{found['app']}_command_run"
    files = [("shared.ifcx, with things no tool knows,", SHARED)]
    if check(given, "--file: a document with everything the tool can make is given", "Make one, keep it with the tests of the tool, and give it here."):
        files.append(("the file with everything", Path(given)))
    for name, source in files:
        if not check(source and source.exists(), f"{name} is there", source):
            continue
        file, copy = work / f"own-{source.name}", work / f"copy-{source.name}"
        shutil.copy(source, file)
        code, _, err = tool.run("run", "--in", file, "--cmd", "file.save")
        if not check(code == 0, f"{name} opens and saves", err):
            continue
        check(file.read_bytes() == source.read_bytes(), f"{name}: saving without a change leaves every byte", differs(source, file) or "only the layout differs")
        code, _, err = tool.run("run", "--in", file, "--out", copy)
        check(code == 0 and not differs(source, copy), f"{name}: a copy under another name loses nothing", differs(source, copy) if code == 0 else f"exit {code}: {err}")
        with Assistant(tool, "--headless", "--read-root", work, "--write-root", work) as mcp:
            good, text = mcp.call(find_run, commands=[{"command": "file.open", "params": {"path": str(file)}}])
            check(good, f"{name}: an assistant opens it", text)
            opened, meanwhile = work / "opened.ifcx", work / "meanwhile.ifcx"
            shutil.copy(file, opened)
            text = file.read_text(encoding="utf-8")
            meanwhile.write_text(with_a_node(text), encoding="utf-8")
            shutil.copy(meanwhile, file)
            if not check(changes, "--change: a command that changes the document is given"):
                continue
            # A file of someone else has not the things some changes are about.
            works = [change for change in map(command, changes) if mcp.call(find_run, commands=[change])[0] or source != SHARED]
            if source == SHARED and not works:
                print("      none of the --change commands works in a file of someone else: give one that adds something")
                continue
            shutil.copy(opened, file)
            # An app with tabs only brings a file to the front that is open already, with what was changed in it.
            mcp.call(find_run, commands=[{"command": "file.close", "params": {"discard": True}}])
            mcp.call(find_run, commands=[{"command": "file.open", "params": {"path": str(file), "discard": True}}])
            shutil.copy(meanwhile, file)
            good, text = mcp.call(find_run, commands=works)
            if not check(good, f"{name}: the --change commands work", text):
                continue
            good, text = mcp.call(find_run, commands=[{"command": "file.save"}])
            if check(good, f"{name}: a change is saved while someone else saved it too", text):
                gone = lossless.overwritten(*map(lossless.load, (opened, meanwhile, file)))
                check(not gone, f"{name}: what someone else saved in the meantime stays", gone)
                check(file.read_bytes() != meanwhile.read_bytes(), f"{name}: the change is in the file")
                state = lambda: first_result(mcp.call(find_run, commands=[{"command": "document.inspect"}])[1])
                check(state().get("unsaved") is False, "document.inspect says that nothing is unsaved", state().get("unsaved"))
                good, text = mcp.call(find_run, commands=[{"command": "edit.undo"}])
                check(good and state().get("unsaved") is True, "edit.undo takes the change back", text)
    broken = work / "broken.ifcx"
    for content in ("", "{", "[]", '{"header": {}}'):
        broken.write_text(content, encoding="utf-8")
        code, _, err = tool.run("run", "--in", broken, "--cmd", "document.inspect")
        check(code == 1 and err.strip() and "panicked" not in err, f"a file with {content or 'nothing'!r} in it is refused, not shown as an empty document", f"exit {code}: {err}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("program")
    parser.add_argument("--file")
    parser.add_argument("--change", action="append", default=[])
    parser.add_argument("--app", help="the app itself: it is started and closed while an assistant works, on a screen nobody sees")
    parser.add_argument("--commands-only", action="store_true")
    parser.add_argument("--ifcx-only", action="store_true")
    options = parser.parse_args()
    program = Path(options.program).resolve()
    if not program.is_file():
        parser.error(f"{program} is not there: build it first")
    with tempfile.TemporaryDirectory(prefix="check-tool-") as home:
        tool, work = Tool(program, home), Path(home).resolve() / "work"
        work.mkdir()
        found = the_list(tool)
        if found and options.app and not options.ifcx_only:
            here, tool.program = tool.program, str(Path(options.app).resolve())
            code, text, err = tool.run("--cli", "commands", "--json")
            check(code == 0 and is_json(text), "the app with --cli is its command line, without a window (openaec_command::cli::hand_over)", err)
            tool.program = here
        if found:
            parts = [] if options.ifcx_only else [("run", lambda: the_line(tool, found, work)), ("mcp", lambda: the_assistant(tool, found, work)), ("serve", lambda: the_api(tool, found, work))]
            parts += [] if options.commands_only else [(".ifcx", lambda: the_file(tool, found, work, options.file, options.change))]
            if options.file and options.change and not options.ifcx_only:
                parts.append(("one document for everyone", lambda: the_document(tool, found, work, options.file, options.change)))
            if options.app and options.file and options.change and not options.ifcx_only:
                parts.append(("open and closed", lambda: the_switch(tool, found, work, str(Path(options.app).resolve()), options.file, options.change)))
            if options.app and not options.commands_only and not options.ifcx_only:
                parts.append(("updating", lambda: the_updates(tool, str(Path(options.app).resolve()))))
            for name, part in parts:
                print(f"\n{name}")
                try:
                    part()
                except Exception as error:  # noqa: BLE001: the rest still has something to say
                    check(False, f"{name}: the check could not go on", f"{type(error).__name__}: {error}")
            tool.crash(found["app"])
    print(f"\n{len(problems)} wrong." if problems else "\nAll fine.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
