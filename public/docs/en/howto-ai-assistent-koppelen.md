# Connecting an MCP client

Goal: let an MCP client read along and work on your schedule, with insight into what it does and with limits that you set yourself.

## Let your assistant connect

Choose *MCP › Connect* and copy the prompt, or copy the prompt below. Paste it into a new chat with your assistant on this computer. It connects itself with `planner-cli` and tests the connection. Your assistant may ask you to approve a command or to start a new session. A cloud agent cannot reach `planner-cli` on your computer.

```prompt
Connect yourself to Open Planner Studio on this computer. Do not change any schedule while you do this, and keep my other settings.

1. Run planner-cli connect in a terminal. It recognises you and adds the MCP server openaec-planner to your settings. If it asks which assistant you are, run it again with your name: claude, codex, gemini, cursor or claude-desktop. If the command is not found, tell me: in Open Planner Studio, MCP › Connect then says whether the command still has to be installed, with a button for it; a terminal that was open before the installation does not see it yet; with the snap the command is open-planner-studio.planner-cli.
2. Run planner-cli send guide.get. Report a failed call as an error, with its message. On success, read the planning guide it returns and follow it from now on, and check data.connectionMode.
- app means the desktop app answered: the commands work in the schedule I have open.
- headless means planner-cli works without a window. Run planner-cli send app.folders and name the folders it may use.

The tools planner_command_search and planner_command_run appear in your next session. Until then, find a command with planner-cli commands --search WORDS and run it with planner-cli send ID '{JSON}'. Ask me only for a step you cannot do yourself, such as approving a command or starting a new session.
```

## Set it up yourself

`planner-cli` comes with the desktop app. The Windows installer and the deb and rpm packages put it on your PATH. On macOS and with the AppImage the app offers once to install the command; if you said no, or it did not work, *MCP › Connect* says so, with *Install*. With the AppImage the command goes in `~/.local/bin`; if that folder is not on your PATH, the app tells you. With the snap the command is called `open-planner-studio.planner-cli`: write that wherever this page or *Set it up yourself* says `planner-cli`, also as `command` in a configuration. Open a new terminal afterwards. In *MCP › Connect › Set it up yourself* you choose your client and copy what it needs.

- **Claude Code**, **Codex**, **Gemini CLI**, **Cursor** and **Claude Desktop** connect with one command: `planner-cli connect claude`, `planner-cli connect codex`, `planner-cli connect gemini`, `planner-cli connect cursor` or `planner-cli connect claude-desktop`. It adds the server `openaec-planner` and keeps your other servers. Start a new session in your client afterwards; quit Claude Desktop completely and start it again.
- **Windsurf** uses `mcpServers` in `~/.codeium/windsurf/mcp_config.json`. Open the MCP settings in your client if the location differs.
- **GitHub Copilot in VS Code** uses `servers` and `type` set to `stdio` in your user profile’s `mcp.json`.
- **Other clients** that launch local programs use the same settings. Choose *MCP (stdio)*: the command is `planner-cli` with the one argument `mcp`.

Add only the new server. Reload the client and ask which tools it sees: there should be two, `planner_command_search` and `planner_command_run`.

**Connected an earlier version?** Remove the old server `open-planner-studio` from your client's MCP settings: it started a Node server that no longer exists. In Claude Desktop, also remove the extension *Open Planner Studio* under *Settings › Extensions*. `planner-cli connect` adds the new server `openaec-planner` but leaves the old one alone.

## When you need this

You want an MCP client to read, analyze or change your schedule. For example to have it draft a first WBS, correct tasks or explain the critical path. That works through the **Model Context Protocol** (MCP): a standard that lets an AI program, the **MCP client**, use tools of another program. For this, the desktop app comes with the program `planner-cli`. Your MCP client starts it as `planner-cli mcp`. It offers two tools: `planner_command_search` lists the commands, and `planner_command_run` runs them. With the commands the MCP client reads and changes tasks, relations, resources, calendars, baselines, documents and files. Which commands there are and what they refuse is in [Commands for an MCP client](docs://ref-ai-tools). While the app is open, the MCP client works in the project you have open, not in a copy: a task it adds shows up in the Gantt straight away. It uses the same calculation and the same *Undo* history as you.

`planner-cli` only comes with the desktop app. In the browser there is no MCP server. If you show the *MCP* tab in the browser, *Back up now* and *Open backup folder* are grey.

## Steps

### 1. Choose what an AI may do

1. Choose *Settings › Project › App settings*. You can also choose *File › App settings*, or the gear at the top.
2. Choose the group *Advanced* on the left. Under [Access for AI](settings://aiAccess) you choose what an AI may do at all. This holds for every AI on this computer, also while the app is closed:

- *Let AI use this app*: on by default. When it is off, every AI that connects through `planner-cli mcp` gets an error. A separate session that you start yourself with `--headless`, `--in`, `--read-root` or `--write-root` (see *Without the app* below) is not governed by these settings: there you name the file and the folders yourself.
- *When the app is closed*: *Start the app* (the default) starts the app, and the AI works there. *Work without a window* lets the AI work on files without the app. *Do nothing* gives the AI a message that the app is closed.
- *Open from* and *Save to*: the folders in which an AI opens and saves files. It opens files from both folders and saves only in *Save to*. Empty means your Documents folder. Choose another one with *Choose folder*, or go back with *Use Documents*. This limits only the AI: you yourself open and save wherever you want.

If you use the OpenAEC launcher, it decides this for all OpenAEC apps. The controls are then grey, with the text *The OpenAEC launcher decides this for all OpenAEC apps.* The app keeps your choice in the file `planner/agents.json` in the OpenAEC settings folder: `%APPDATA%\OpenAEC` on Windows, `~/Library/Application Support/OpenAEC` on macOS and `~/.config/openaec` on Linux.

3. Turn on [Show the MCP tab](settings://aiMode) in the same group. The tab *MCP* appears in the ribbon, with the window to connect, the safety buttons and the activity panel. This only shows the tab: an AI may use the app as you chose under *Access for AI*, also while the tab is hidden.

### 2. Connect the MCP client

1. Click *Connect* on the tab *MCP*. The window *Connection details* opens.
2. Copy the prompt and paste it into your assistant, or expand *Set it up yourself* and choose your client (see *Set it up yourself* above).

The MCP client reaches the app through `planner-cli` on your own computer. There is no port, password or token for you to manage. The app itself sends nothing out. What the MCP client does with your schedule, for example what its provider does with it, falls outside the app.

For each command `planner-cli` chooses again where it runs:

- *The app is open*: the command works in the plan that is open in the app. You see each change in the app at once.
- *The app is closed*: `planner-cli` does what you chose at *When the app is closed* (step 1). With *Start the app* it starts the app and the MCP client works there. With *Work without a window* it works on a schedule file in the folders under *Access for AI*. A change is in the file when the MCP client saves the file. When nobody has asked anything for ten minutes, `planner-cli` also tries to save every changed document in its own file, and stops. A schedule that has no file yet, or whose file it may not write (for example one that is only in *Open from*), is kept with its changes, and the app takes it over when you open it. With *Do nothing* the MCP client gets a message that the app is closed.

If the app opens or closes while the MCP client works, `planner-cli` hands the open document over, so that no work is lost.

The app keeps a list of its open files in `mcp/open-files.json` in the app's data folder. While the app runs, `planner-cli` without a window does not overwrite a file that the app has open, and no existing file at all, also not a file that you just opened and that is not in the list yet. A new file is allowed. Reading is allowed too: the MCP client then sees the version on disk, without your changes that are not saved yet.

### 3. See what the MCP client does

1. Click *Activity panel* under *Activity*. In the side column the panel *MCP activity* opens.
2. Every call from an assistant is on a line, the newest at the top: time, the commands it asked for, how long it took, and whether it succeeded or not. A call that failed ran none of its commands, or only those its error names. Click a line to expand *Arguments* and *Response*.
3. With *Clear* you empty the list. The panel keeps the last 500 calls. As long as nothing has happened, it says *No MCP activity yet. Commands from an assistant appear here.*

### 4. Set limits

Under *Safety* are the buttons with which you limit the MCP client:

- *Pause*: the MCP client may temporarily change nothing, reading is still allowed. The button becomes *Resume*.
- *Read-only*: all commands that change something are refused while this is on.
- *Auto-backup: on*: before the first change by the MCP client in a document, the app writes a backup in IFC or IFCX. This is on by default. With the button you turn it off, and then it says *Auto-backup: off*. This happens once per document each time you start the app.
- *Back up now*: makes a backup of the active document straight away. Afterwards it says *Backup created:* with the file name.
- *Open backup folder*: opens the folder with the backups.

The backups are in the folder `ai-backups` in the data folder of the app. The app keeps the recent backups and thins out older ones; exactly how is in [Commands for an MCP client](docs://ref-ai-tools).

### 5. Have the MCP client plan well

An MCP client only plans well if it knows the planning rules. This is what you do yourself:

1. **Do nothing for the start.** When it connects, `planner-cli mcp` tells the MCP client how to begin, in the `instructions` field of the MCP handshake: `document.inspect` reads the open document and `app.folders` says where it may open and save files. Whether your client puts that in its system prompt depends on the client.
2. **Have the guide read.** The connection prompt from the window *Connection details* asks the MCP client to read the guide with the command `guide.get`. If you do not use the prompt, ask yourself: *Read the planning guide with the command guide.get first, before you change anything.* You can read the guide yourself at `https://open-planner-studio.open-aec.com/agent/planning-guide.md`.
3. **Optional skills.** Ask the MCP client to run `guide.get` with `part` set to `skill`. Save each file as `<name>/SKILL.md` in your client’s skills directory. Clients without skill support can read the texts directly.

You can also download the files from `https://open-planner-studio.open-aec.com/skills/goed-plannen/SKILL.md` and `https://open-planner-studio.open-aec.com/skills/progress-update/SKILL.md`. If *goed-plannen* is still there from an older version of the app, replace it: that old text is in Dutch and points to the Help article instead of the guide for MCP clients.

Whether the MCP client really read the guide you can see in the *Activity panel*: there is then a line with `guide.get` that succeeded. The final answer it gives should contain a list of assumptions: estimated durations, the chosen breakdown, relations it created itself and every constraint it set. If that list is missing, ask for it. After a progress update following *progress-update*, the answer should name the status date, the new finish date and the variance against the baseline.

## Pitfalls and what the app does then

**The MCP client changes something that you want to take back.** Every change by the MCP client is a step that you undo with *Undo* (Ctrl+Z). If the MCP client runs several commands in one call, everything that call changes in a document is one step: one *Undo* takes it all back. Afterwards the project is shown as unsaved. After a change the schedule is calculated again, so you do not have to press F5 yourself.

**The app refuses a call by the MCP client.** With *Pause* and *Read-only* the app refuses all changes and reading remains possible, including the recalculation of a stale schedule. If you are in the middle of an edit yourself, such as dragging a bar or typing in a field, the MCP client gets the dates from before your edit with a notice that they are stale. A dialog you have open does not stop the MCP client: it can read and make changes while you fill in the dialog. Only a few commands wait until you close it, such as opening another document, undo, or opening or closing a dialog, and every change waits while the app closes a document or quits. The MCP client then gets an error message that says why, with the internal name of what is open, for example `showTaskDialog`.

**You switch tabs while the MCP client is working.** The MCP client works on the document where its first change landed. If you switch tabs in the meantime, the app refuses its next change until it confirms that it wants to work on the other tab. That way nothing ends up in the wrong project. If the MCP client opens or duplicates a document itself, it works in that new document afterwards.

**The MCP client writes or opens a file.** The MCP client can save the schedule to its own file, save it under a new name, write a copy as an IFC file and open a schedule file as a new tab. It opens files only from the folders *Open from* and *Save to*, and saves only in *Save to* (step 1). The command `app.folders` tells it which folders those are. Other than the schedule's own file, it only overwrites an existing file if it explicitly asks to, and *Save as* never replaces an existing file.

**The tab *MCP* is gone.** *Show the MCP tab* is off. Turn it on in step 1. An MCP client can still use the app.

**The assistant cannot find `planner-cli`.** Choose *MCP › Connect*: if the command is not installed yet, the window says so, with *Install*. Otherwise open a new terminal, or start your assistant again: a program that was already running before the installation does not see the new PATH yet. With the snap the command is `open-planner-studio.planner-cli`.

## Without the app

With *Work without a window* at *When the app is closed* (step 1), `planner-cli` works on files in the folders under *Access for AI* while the app is closed. To always work on files apart from the app, also while it is open, start `planner-cli mcp --headless` with `--read-root "<FOLDER>"` and `--write-root "<FOLDER>"`: it then reads and writes only in those folders, in a document of its own. With `--in "<FILE>"` it starts with that file open.

Ask your assistant to open a schedule such as `~/Documents/plan.ifc`. Here `~` means your home folder. Changes do not appear in the Gantt chart and cannot be undone in the app. Ask your assistant to save the result before it stops.

Before the first change per document, `planner-cli` makes an MCP backup, like the app. An MCP client that chooses a path outside those folders, also through a shortcut (symbolic link), gets a refusal. While the app is open, `planner-cli` without a window does not overwrite an existing file.

## See also

- [Giving feedback](docs://howto-feedback-geven): if the connection works differently from what is described here, report it.
- [Commands for an MCP client](docs://ref-ai-tools): all commands by group, the error codes and how long backups are kept.
- [App settings](docs://ref-instellingen): the MCP settings.
