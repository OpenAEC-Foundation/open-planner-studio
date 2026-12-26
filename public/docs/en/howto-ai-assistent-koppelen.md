# Connecting an MCP client

Goal: let an MCP client read along and work on your schedule, with insight into what it does and with limits that you set yourself.

## Let your assistant connect

Choose *MCP › Connect › Copy prompt* or copy the prompt below. Paste it into a new chat with your local assistant. It sets up and tests the connection. Your program may ask for approval or a restart. A cloud agent cannot reach the local bridge directly.

```prompt
Connect Open Planner Studio to the program hosting this chat. Perform the setup and test yourself. Identify the local MCP client from the environment. Preserve my settings and reuse an existing connection. Do not request, read or show tokens or passwords.

Use the official release via https://api.github.com/repos/OpenAEC-Foundation/open-planner-studio/releases/latest and verify the SHA-256 if available. In Claude Desktop use the .mcpb file. For other local stdio clients follow these steps.
1. Use Node.js 22 or later. If missing, install an official copy for this user where permitted, preserving any other installations.
2. Extract open-planner-studio-mcp-<version>.zip into a separate permanent folder. If the server ZIP is missing, extract the .mcpb file as a ZIP.
3. Add open-planner-studio through this client’s MCP settings. Use the absolute path to node as the command, the absolute path to server/index.mjs as the only argument. Leave OPS_MCP_ROOT out: the planner then uses the folders I choose in the app. Use t3_mcp_server_update in T3 Code, codex mcp add in Codex CLI and the native setup method in other clients.

Reload the connection and, through this client, call planner_command_run with the command guide.get. Do not change any schedule. Report a failed call as an error. On success check data.connectionMode.
- app means the desktop app answered. Report the active document title from envelope.documentTitle.
- headless means only the standalone planner answered. Call app.folders and name the folders it may use.
- If the field is missing, report that access to the open schedule is unconfirmed. Never infer access from a successful call or a document title alone.

If the mode is headless or the field is missing, ask me to choose MCP › Start bridge in the desktop app if the bridge is stopped. Then call the guide once more. Confirm access to the open schedule only if data.connectionMode is app.

Ask me only for a necessary step you cannot perform yourself, such as approval or a restart. For HTTP-only clients use MCP › Connect › Set up manually or connect via HTTP › MCP (Streamable HTTP) and have me set up authentication directly in the client.
```

## Set up a local server manually

Extract `open-planner-studio-mcp-<version>.zip` from the latest release (`https://github.com/OpenAEC-Foundation/open-planner-studio/releases/latest`). Keep both files together in the `server` folder. Use Node.js 22 or later. The server finds the active bridge automatically. Without a bridge it does what you chose at *When the app is closed* (step 1).

- **Cursor** uses `mcpServers` in `~/.cursor/mcp.json`.
- **Windsurf** uses `mcpServers` in `~/.codeium/windsurf/mcp_config.json`. Open the MCP settings in your client if the location differs.
- **Codex** uses `[mcp_servers.open-planner-studio]` in the active `config.toml`, normally `~/.codex/config.toml`.
- **GitHub Copilot in VS Code** uses `servers` and `type` set to `stdio` in your user profile’s `mcp.json`.
- **Claude Code** can use the command in *Connect*. **Claude Desktop** has its own installer, see step 3.
- **Other clients** that launch local programs use the same settings. Choose *MCP (stdio)* and enter the command, argument and environment variable in your client’s format.

In the dialog, enter absolute paths to the Node executable (for example `C:/Program Files/nodejs/node.exe`) and the extracted folder. Leave *Working folder (optional)* empty: the server then uses the folders under *Access for AI*. Run `node -p "process.execPath"` in your terminal to locate Node. Paste paths into the fields without surrounding quotes, then copy the generated example. Add only the new server. Reload the client and ask which tools it sees: there should be two, `planner_command_search` and `planner_command_run`. To work exclusively with files, see *Without the app*.

## When you need this

You want an MCP client to read, analyze or change your schedule. For example to have it draft a first WBS, correct tasks or explain the critical path. That works through the **Model Context Protocol** (MCP): a standard that lets an AI program, the **MCP client**, use tools of another program. For this, Open Planner Studio runs a small server on your own computer, the **bridge**. It offers two tools: `planner_command_search` lists the commands, and `planner_command_run` runs them. With the commands the MCP client reads and changes tasks, relations, resources, calendars, baselines, documents and files. Which commands there are and what they refuse is in [Commands for an MCP client](docs://ref-ai-tools). The MCP client works in the project you have open, not in a copy: a task it adds shows up in the Gantt straight away. It uses the same calculation and the same *Undo* history as you.

The bridge only works in the desktop app. If you allow the MCP connection in the browser, you do see the *MCP* tab, but the button *Start bridge* is grey with the text *The bridge only works in the desktop app.* For a local server without the bridge, follow the steps above. In the browser, *Back up now* and *Open backup folder* are grey too.

## Steps

### 1. Allow the MCP connection

1. Choose *Settings › Project › App settings*. You can also choose *File › App settings*, or the gear at the top.
2. Choose the group *Advanced* on the left and turn on [Allow MCP connection](settings://aiMode). The tab *MCP* appears in the ribbon.
3. If you want the bridge to be live as soon as the app starts, also turn on *Start bridge automatically*. That only switches when the MCP connection is on and only works in the desktop app. It is off by default, because opening a port is a deliberate choice.

If you turn the MCP connection off, the bridge stops and the tab *MCP* disappears.

In the same group *Advanced*, under [Access for AI](settings://aiAccess), you choose what an AI may do at all. This holds for every AI on this computer, also while the app is closed and while the MCP connection is off:

- *Let AI use this app*: on by default. When it is off, every AI gets an error, also through the Claude Desktop extension and the local server.
- *When the app is closed*: *Start the app* (the default) starts the app with the bridge on. If the MCP connection was off, the app turns it on, so that you see the tab *MCP*. *Work without a window* lets the AI work on files without the app. *Do nothing* gives the AI a message that the app is closed.
- *Open from* and *Save to*: the folders in which an AI opens and saves files. It opens files from both folders and saves only in *Save to*. Empty means your Documents folder. Choose another one with *Choose folder*, or go back with *Use Documents*. This limits only the AI: you yourself open and save wherever you want.

If you use the OpenAEC launcher, it decides this for all OpenAEC apps. The controls are then grey, with the text *The OpenAEC launcher decides this for all OpenAEC apps.* The app keeps your choice in the file `planner/agents.json` in the OpenAEC settings folder: `%APPDATA%\OpenAEC` on Windows, `~/Library/Application Support/OpenAEC` on macOS and `~/.config/openaec` on Linux.

### 2. Start the bridge

1. Go to the tab *MCP* and click *Start bridge* under *Server*.
2. Look at the status next to the button. It says *Off*, *Live on port 3877*, *Port 3877 in use* or *Error*. If starting succeeds, it says *Live on port 3877* and the button is called *Stop bridge*. With *Port 3877 in use* or *Error* the button stays *Start bridge*; see the pitfalls.

The bridge only listens on your own computer, on one port. By default that is 3877. In the group *Connection* you can choose another one under *Port*, but only while the bridge is stopped. The connection is plain HTTP on your own computer. The app itself sends nothing out. What the MCP client does with your schedule, for example what its provider does with it, falls outside the app.

### 3. Connect the MCP client

1. Click *Connect* under *Connection*. The window *Connection details* opens.
2. Click *Copy prompt* and paste the text into your local assistant. To see an example for your client, expand *Set up manually or connect via HTTP*.
3. Choose *MCP (Streamable HTTP)* for a direct connection to the active bridge. This works only while the bridge is running.

**Important.** The eye shows or hides the token. The copy buttons for *Authentication*, *Configuration snippet* and *Connection prompt* copy the real token. Keep it out of hosted chats, shared files and version control.

- *Endpoint* and *Authentication*: the separate details. The endpoint is `http://localhost:3877/mcp` with transport *streamable HTTP*. Every request needs a header `Authorization: Bearer` followed by your token. Your client must also support MCP sessions: when it connects, the bridge gives a session code in the header `Mcp-Session-Id`, and it refuses every later request without that code. Claude Code and `mcp-remote` do this by themselves.

**Connect again after an update of the app.** If your MCP client was already connected to an older version of the app, it does not send a session code yet, and the bridge refuses every request. So connect again after the update: start a new session in Claude Code, and quit Claude Desktop completely and start it again.

**Claude Code.** The configuration snippet fits Claude Code directly. Give this command in a terminal, with your own token instead of `<token>`:

```
claude mcp add --transport http open-planner-studio http://localhost:3877/mcp --header "Authorization: Bearer <token>"
```

You can also put the snippet in the file `.mcp.json` in your project folder. Then do not put that file in git, because the token gives access to your plan. A server from `.mcp.json` must be approved the first time in Claude Code.

**Claude Desktop.** For Claude Desktop there is an extension: the file `open-planner-studio-<version>.mcpb`. Claude Desktop installs it with a double-click. You do not need Node.js for it. The extension works with the app and without the app. It is quicker with the prompt at the top of this article; below are the steps by hand.

1. Download the `.mcpb` file from the latest release: `https://github.com/OpenAEC-Foundation/open-planner-studio/releases/latest`.
2. Double-click the file. Claude Desktop opens and shows the extension *Open Planner Studio*. Install it. If a double-click does not work, open *Settings › Extensions* in Claude Desktop and install the file there.
3. Turn on the extension and start a new chat. Ask Claude which tools of Open Planner Studio it sees: there should be two, `planner_command_search` and `planner_command_run`.

You do not enter a token or a port: while the bridge runs, the extension finds the app by itself. For each question from Claude, the extension chooses again:

- *The app is open and the bridge runs*: Claude works in the plan that is open in the app. You see each change in the app at once.
- *The app is closed, or the bridge is off*: the extension does what you chose at *When the app is closed* (step 1). With *Start the app* it starts the app with the bridge on and Claude works there. Is the app open with the bridge off, then Claude gets a message that asks you to start the bridge. If you do not see the tab *MCP*, first turn on *Allow MCP connection* under *Settings › Advanced*. With *Work without a window* Claude works on a schedule file in the folders under *Access for AI*. A change is in the file only when Claude saves the file. There is no automatic saving. While the app is open, Claude does not overwrite an existing file, but saves under a new name. With *Do nothing* Claude gets a message that the app is closed.

If the app opens or closes while Claude works, the extension switches and tells Claude. Claude then first chooses or opens the plan again, and only then changes something. If Claude still has changes without the app that are not saved, the extension keeps working without the app until Claude has saved them. This way no work is lost. If the extension cannot reach the app and may not start it or work without it, Claude sees only the tool `open_planner_studio_status`, with a message that tells you what to do.

**Claude Desktop without the extension.** If you cannot use the extension, connect Claude Desktop with the external tool `mcp-remote`. The configuration snippet does not fit Claude Desktop directly: in the file `claude_desktop_config.json` you name a program that Claude Desktop starts itself, not an address. `mcp-remote` needs Node.js. In Claude Desktop choose *Settings › Developer › Edit Config*, put this in the file (with your own token) and start Claude Desktop again:

```
{
  "mcpServers": {
    "open-planner-studio": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3877/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

The token is in `env` and not in `args` on purpose: on Windows, Claude Desktop breaks an argument that contains a space. A *custom connector* in Claude (*Customize › Connectors*) does not work with the bridge. Claude then connects from the Anthropic cloud, and that cannot reach the bridge on your own computer.

In the group *Connection* there is also the field *Token*. It is a long, random code that the app makes for you and stores on this computer. In the window it says *This token grants access to the open plan. Do not share it with others.* With the icon *New token* you make a new token. The app first asks *Generating a new token breaks all existing connections. Continue?* If the bridge is running, it restarts with the new token and the old one no longer works.

**How the extension finds the app.** While the bridge runs, the desktop app writes the port and the token to the file `mcp/runtime.json` in the app's data folder. The extension for Claude Desktop reads that file for each question. On Linux and macOS, only your user account can read the file. On Windows, the default ACL of your profile folder protects the file; the app does not check this separately. When you stop the bridge or turn off the MCP connection, the app removes the file. The app also keeps a list of open files in `mcp/open-files.json`, even when the MCP connection is off. While that file exists, the extension and the headless MCP server do not overwrite any existing file, also not a file that you just opened and that is not in the list yet. A new file is allowed. Reading is allowed too: Claude then sees the version on disk, without your changes that are not saved yet.

### 4. See what the MCP client does

1. Click *Activity panel* under *Activity*. In the side column the panel *MCP activity* opens.
2. Every call of the bridge is on a line, the newest at the top: time, what happened, how long it took, and whether it succeeded or not. Click a line to expand *Arguments* and *Response*.
3. With *Clear* you empty the list. The panel keeps the last 500 calls. As long as nothing has happened, it says *No MCP activity yet. Bridge calls will appear here.*

With the MCP connection on, there is a dot with *MCP* at the bottom right of the status bar. Its color shows the status of the bridge, and a click on it takes you to the tab *MCP*.

### 5. Set limits

Under *Safety* are the buttons with which you limit the MCP client:

- *Pause*: the MCP client may temporarily change nothing, reading is still allowed. The bridge stays active. The button becomes *Resume*.
- *Read-only*: all commands that change something are refused while this is on.
- *Auto-backup: on*: before the first change by the MCP client in a document, the app writes a backup in IFC or IFCX. This is on by default. With the button you turn it off, and then it says *Auto-backup: off*. This happens once per document each time you start the bridge.
- *Back up now*: makes a backup of the active document straight away. Afterwards it says *Backup created:* with the file name.
- *Open backup folder*: opens the folder with the backups.

The backups are in the folder `ai-backups` in the data folder of the app. The app keeps the recent backups and thins out older ones; exactly how is in [Commands for an MCP client](docs://ref-ai-tools).

### 6. Have the MCP client plan well

An MCP client only plans well if it knows the planning rules. This is what you do yourself:

1. **Do nothing for the core rules.** They come along when connecting: the bridge sends them in the `instructions` field of the MCP handshake. Whether your client puts them in its system prompt depends on the client.
2. **Have the guide read.** The connection prompt from the window *Connection details* asks the MCP client to read the guide with the command `guide.get`. If you do not use the prompt, ask yourself: *Read the planning guide with the command guide.get first, before you change anything.* You can read the guide yourself at `https://open-planner-studio.open-aec.com/agent/planning-guide.md`.
3. **Optional skills.** Ask the MCP client to run `guide.get` with `part` set to `skill`. Save each file as `<name>/SKILL.md` in your client’s skills directory. Clients without skill support can read the texts directly.

You can also download the files from `https://open-planner-studio.open-aec.com/skills/goed-plannen/SKILL.md` and `https://open-planner-studio.open-aec.com/skills/progress-update/SKILL.md`. If *goed-plannen* is still there from an older version of the app, replace it: that old text is in Dutch and points to the Help article instead of the guide for MCP clients.

Whether the MCP client really read the guide you can see in the *Activity panel*: there is then a call of `guide.get`. The final answer it gives should contain a list of assumptions: estimated durations, the chosen breakdown, relations it created itself and every constraint it set. If that list is missing, ask for it. After a progress update following *progress-update*, the answer should name the status date, the new finish date and the variance against the baseline.

## Pitfalls and what the app does then

**The MCP client changes something that you want to take back.** Every change by the MCP client is a step that you undo with *Undo* (Ctrl+Z). If the MCP client runs several commands in one call, everything that call changes in a document is one step: one *Undo* takes it all back. Afterwards the project is shown as unsaved. After a change the schedule is calculated again, so you do not have to press F5 yourself.

**The app refuses a call by the MCP client.** With *Pause* and *Read-only* the app refuses all changes and reading remains possible, including the recalculation of a stale schedule. If you are in the middle of an edit yourself, such as dragging a bar or typing in a field, the MCP client gets the dates from before your edit with a notice that they are stale. A dialog you have open does not stop the MCP client: it can read and make changes while you fill in the dialog. Only a few commands wait until you close it, such as opening another document, undo, or opening or closing a dialog, and every change waits while the app closes a document or quits. The MCP client then gets an error message that says why, with the internal name of what is open, for example `showTaskDialog`.

**You switch tabs while the MCP client is working.** The MCP client works on the document where its first change landed. If you switch tabs in the meantime, the app refuses its next change until it confirms that it wants to work on the other tab. That way nothing ends up in the wrong project. If the MCP client opens or duplicates a document itself, it works in that new document afterwards.

**The MCP client writes or opens a file.** The MCP client can save the schedule to its own file, save it under a new name, write a copy as an IFC file and open a schedule file as a new tab. It opens files only from the folders *Open from* and *Save to*, and saves only in *Save to* (step 1). The command `app.folders` tells it which folders those are. Other than the schedule's own file, it only overwrites an existing file if it explicitly asks to, and *Save as* never replaces an existing file.

**The status is *Port 3877 in use*.** Another program is using the port. The app's message is shown below it. The port field then stays locked (*Only editable while the server is stopped.*), even though the bridge is not running, and there is no stop button. That is a known shortcoming. Until it is fixed: turn *Allow MCP connection* off and on again. The status is then back to *Off* and you can choose another port. Then copy the connection details again, because the endpoint contains the port.

**The client cannot connect after a new token.** A new token breaks all existing connections. Give the client the new token, or paste the configuration snippet again. The extension in Claude Desktop reads the new token by itself; you do not have to do anything there.

**You stopped the bridge yourself and it does not start by itself.** *Start bridge automatically* works once each time the app starts. If you stop the bridge yourself, the app does not quietly turn it on again.

**The tab *MCP* is gone.** The MCP connection is off. Turn it on in step 1.

**A web page in your browser cannot talk to the bridge.** The bridge refuses every request that comes from a browser, and every request without the right token.

## Without the app

Without an active bridge, the local server and the Claude Desktop extension do what you chose at *When the app is closed* (step 1). With *Work without a window* they start the planner in the folders under *Access for AI*. To always work on disk, even while the bridge runs, start `node "<MCP_DIR>/server/headless.mjs" --transport stdio` directly from the same ZIP. With `--root "<WORK_DIR>"` it reads and writes only in that one folder.

Ask your assistant to open a schedule such as `~/Documents/plan.ifc`. Here `~` means your home folder; with `--root`, `~/plan.ifc` is a file in that folder. Changes do not appear in the Gantt chart and cannot be undone in the app. Ask your assistant to save the result before the server stops.

Before the first change per document, the server makes an MCP backup, like the app. An MCP client that chooses a path outside those folders, also through a shortcut (symbolic link), gets a refusal. While the app is open, the server does not overwrite an existing file.

## See also

- [Giving feedback](docs://howto-feedback-geven): if the connection works differently from what is described here, report it.
- [Commands for an MCP client](docs://ref-ai-tools): all commands by group, the error codes and how long backups are kept.
- [App settings](docs://ref-instellingen): the MCP settings.
