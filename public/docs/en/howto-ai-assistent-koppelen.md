# Connecting an MCP client

Goal: let an MCP client read along and work on your schedule, with insight into what it does and with limits that you set yourself.

## Quick: let Claude do it

Do you work with Claude Desktop or Claude Code? Then Claude can install the connection itself:

1. Click *Copy prompt* below.
2. Paste the prompt into a new chat with Claude and send it.

Claude then installs the extension for Open Planner Studio and explains what it does along the way. If you must do something yourself, such as click *Install* in Claude Desktop, Claude tells you exactly which click. You do not need a token for it.

```prompt
Install the Open Planner Studio extension for me, so that you can read and change my construction schedules in Open Planner Studio. Do as much as you can yourself. Before each step, say in one plain sentence what you are going to do and why. If you need me, ask one thing at a time and wait for my answer. If I must do something myself, tell me exactly which one click or action, and where.

What you need to know:
- The extension is one file, open-planner-studio-<version>.mcpb, on the newest release: https://github.com/OpenAEC-Foundation/open-planner-studio/releases/latest. The direct link is in https://api.github.com/repos/OpenAEC-Foundation/open-planner-studio/releases/latest (the file whose name ends in .mcpb). The file is a ZIP file.
- The extension works with the Open Planner Studio desktop app and without the app. When the app is open and its MCP bridge runs, you work in the plan that is open in the app. When the app is closed, you work on schedule files in a working folder that I choose.
- The installation needs no token and no password. Do not ask me for one, and do not read or show one.

If you run in Claude Desktop:
1. If you can download a file and open it on my computer, do that with the .mcpb file. If you cannot, give me the direct download link and tell me to double-click the file when the download is complete.
2. Claude Desktop then shows the extension Open Planner Studio. Tell me to click Install. Then tell me to choose, at Working folder, the folder with my schedule files.
3. Tell me to start a new chat and to ask you there which Open Planner Studio tools you see.

If you run in Claude Code:
1. Check that Node.js 22 or newer is installed. If it is not, tell me how to install it, and stop.
2. Ask me which folder holds my schedule files. That is the working folder.
3. Download the .mcpb file and unpack it into a new folder of its own in my user folder. Read manifest.json there: server.mcp_config tells how the server starts. Replace ${__dirname} with the unpacked folder and ${user_config.workdir} with the working folder.
4. Run claude mcp list. If a server with the name open-planner-studio is there already, ask me whether you may replace it. Do not show its settings, because they can contain a token.
5. Add the server for my user account, for example: claude mcp add open-planner-studio --scope user -e OPS_MCP_ROOT=<working folder> -- node <unpacked folder>/server/index.mjs
6. Tell me to start a new Claude Code session, and that /mcp there shows whether open-planner-studio is connected.

If you run somewhere else, such as claude.ai in the browser, tell me that this needs Claude Desktop or Claude Code. If you do not know where you run, ask me.

When the installation is done, explain in a few sentences:
- how I let you work in the open app: in Open Planner Studio, choose Settings › Project › App settings, group Advanced, and turn on Allow MCP connection. Then click Start bridge on the tab MCP.
- that without the app a change is in the file only after you save it, and that you do not overwrite an existing file while the app is open.
If a step fails, tell me in one sentence what went wrong and what I can do. Do not guess.
```

Do you prefer to do it yourself, or do you use another MCP client? Then follow the steps below.

## When you need this

You want an MCP client to read, analyze or change your schedule. For example to have it draft a first WBS, correct tasks or explain the critical path. That works through the **Model Context Protocol** (MCP): a standard that lets an AI program, the **MCP client**, use tools of another program. For this, Open Planner Studio runs a small server on your own computer, the **bridge**. It offers a set of tools, all with a name that starts with `planner_`: reading and changing tasks, relations, resources, calendars, baselines, documents and files. Which ones there are and what they refuse is in [MCP tools](docs://ref-ai-tools). The MCP client works in the project you have open, not in a copy: a task it adds shows up in the Gantt straight away. It uses the same calculation and the same *Undo* history as you.

The bridge only works in the desktop app. If you allow the MCP connection in the browser, you do see the *MCP* tab, but the button *Start bridge* is grey with the text *The bridge only works in the desktop app.* The rest of this article is about the desktop app. In the browser, *Back up now* and *Open backup folder* are grey too.

## Steps

### 1. Allow the MCP connection

1. Choose *Settings › Project › App settings*. You can also choose *File › App settings*, or the gear at the top.
2. Choose the group *Advanced* on the left and turn on [Allow MCP connection](settings://aiMode). The tab *MCP* appears in the ribbon.
3. If you want the bridge to be live as soon as the app starts, also turn on *Start bridge automatically*. That only switches when the MCP connection is on and only works in the desktop app. It is off by default, because opening a port is a deliberate choice.

If you turn the MCP connection off, the bridge stops and the tab *MCP* disappears.

### 2. Start the bridge

1. Go to the tab *MCP* and click *Start bridge* under *Server*.
2. Look at the status next to the button. It says *Off*, *Live on port 3877*, *Port 3877 in use* or *Error*. If starting succeeds, it says *Live on port 3877* and the button is called *Stop bridge*. With *Port 3877 in use* or *Error* the button stays *Start bridge*; see the pitfalls.

The bridge only listens on your own computer, on one port. By default that is 3877. In the group *Connection* you can choose another one under *Port*, but only while the bridge is stopped. The connection is plain HTTP on your own computer. The app itself sends nothing out. What the MCP client does with your schedule, for example what its provider does with it, falls outside the app.

### 3. Connect the MCP client

1. Click *Connect* under *Connection*. The window *Connection details* opens.
2. Choose what your client needs, see below.
3. The token is hidden. With the eye icon you show it. The copy buttons always copy the real value, even if the screen hides the token.
4. Have the MCP client request the list of tools. That check is also in the connection prompt: it should see the tools with the prefix `planner_`; the expected number is in the connection prompt.

The window offers four ways to connect:

- *Let Claude do it*: the same prompt as at the top of this article, with the button *Copy prompt*. This is for Claude Desktop and Claude Code. You do not need a token for it.
- *Configuration snippet*: a piece of configuration that you paste into the MCP settings of your client.
- *Connection prompt*: a text that you paste into your MCP client, after which it connects itself.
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
3. At *Working folder*, choose the folder with your schedule files. Claude uses this folder only when the app is closed. Claude then reads and writes only in that folder.
4. Turn on the extension and start a new chat. Ask Claude which tools of Open Planner Studio it sees.

You do not enter a token or a port: while the bridge runs, the extension finds the app by itself. For each question from Claude, the extension chooses again:

- *The app is open and the bridge runs*: Claude works in the plan that is open in the app. You see each change in the app at once.
- *The app is closed, or the bridge is off*: Claude works on a schedule file in the working folder. A change is in the file only when Claude saves the file. There is no automatic saving. While the app is open, Claude does not overwrite an existing file, but saves under a new name.

If the app opens or closes while Claude works, the extension switches and tells Claude. Claude then first chooses or opens the plan again, and only then changes something. If Claude still has changes without the app that are not saved, the extension keeps working without the app until Claude has saved them. This way no work is lost. If the extension cannot reach the app and there is no usable working folder, Claude sees only the tool `open_planner_studio_status`, with a message that tells you what to do.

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
- *Read-only*: all tools that change something are refused while this is on.
- *Auto-backup: on*: before the first change by the MCP client in a document, the app writes a backup in IFC or IFCX. This is on by default. With the button you turn it off, and then it says *Auto-backup: off*. This happens once per document each time you start the bridge.
- *Back up now*: makes a backup of the active document straight away. Afterwards it says *Backup created:* with the file name.
- *Open backup folder*: opens the folder with the backups.

The backups are in the folder `ai-backups` in the data folder of the app. The app keeps the recent backups and thins out older ones; exactly how is in [MCP tools](docs://ref-ai-tools).

### 6. Have the MCP client plan well

An MCP client only plans well if it knows the planning rules. This is what you do yourself:

1. **Do nothing for the core rules.** They come along when connecting: the bridge sends them in the `instructions` field of the MCP handshake. Whether your client puts them in its system prompt depends on the client.
2. **Have the guide read.** The connection prompt from the window *Connection details* asks the MCP client to read the guide with the tool `planner_get_planning_guide`. If you do not use the prompt, ask yourself: *Read the planning guide with planner_get_planning_guide first, before you change anything.* You can read the guide yourself at `https://open-planner-studio.open-aec.com/agent/planning-guide.md`.
3. **Optional: install the skills.** This only works with an MCP client that supports skills. Put the `SKILL.md` of *goed-plannen* and *progress-update* in `.claude/skills/goed-plannen/SKILL.md` and `.claude/skills/progress-update/SKILL.md` in the project folder the MCP client works in, or under `~/.claude/skills/` for every project.

You get the files in two ways. Ask the MCP client to call the tool `planner_get_planning_guide` with `part` set to `skill`: the response contains both texts and, for each skill, the places where it belongs. Or download them from `https://open-planner-studio.open-aec.com/skills/goed-plannen/SKILL.md` and `https://open-planner-studio.open-aec.com/skills/progress-update/SKILL.md`. If *goed-plannen* is still there from an older version of the app, replace it: that old text is in Dutch and points to the Help article instead of the guide for MCP clients.

Whether the MCP client really read the guide you can see in the *Activity panel*: there is then a call of `planner_get_planning_guide`. The final answer it gives should contain a list of assumptions: estimated durations, the chosen breakdown, relations it created itself and every constraint it set. If that list is missing, ask for it. After a progress update following *progress-update*, the answer should name the status date, the new finish date and the variance against the baseline.

## Pitfalls and what the app does then

**The MCP client changes something that you want to take back.** Every change by the MCP client is a step that you undo with *Undo* (Ctrl+Z). A series of changes that the MCP client passes on as one whole is one step. Afterwards the project is shown as unsaved. After a change the schedule is calculated again, so you do not have to press F5 yourself.

**The app refuses a call by the MCP client.** With *Pause* and *Read-only* the app refuses all changes and reading remains possible, including the recalculation of a stale schedule. If you are in the middle of an edit yourself, such as dragging a bar or typing in a field, the MCP client gets the dates from before your edit with a notice that they are stale. If you have a dialog open, for example the settings, a task dialog or the welcome window, or presentation mode is on, the app refuses all calls, including reading, until you close the dialog. The MCP client then gets an error message with the internal name of what is open, for example `showTaskDialog`. Only `planner_get_planning_guide` keeps working, because it does not read your schedule.

**You switch tabs while the MCP client is working.** The MCP client works on the document where its first change landed. If you switch tabs in the meantime, the app refuses its next change until it confirms that it wants to work on the other tab. That way nothing ends up in the wrong project. If the MCP client opens or duplicates a document itself, it works in that new document afterwards.

**The MCP client writes or opens a file.** The MCP client can write a schedule as an IFC file and open a schedule file as a new tab. It can only do that within your user folder. It only overwrites an existing file if it explicitly asks to.

**The status is *Port 3877 in use*.** Another program is using the port. The app's message is shown below it. The port field then stays locked (*Only editable while the server is stopped.*), even though the bridge is not running, and there is no stop button. That is a known shortcoming. Until it is fixed: turn *Allow MCP connection* off and on again. The status is then back to *Off* and you can choose another port. Then copy the connection details again, because the endpoint contains the port.

**The client cannot connect after a new token.** A new token breaks all existing connections. Give the client the new token, or paste the configuration snippet again. The extension in Claude Desktop reads the new token by itself; you do not have to do anything there.

**You stopped the bridge yourself and it does not start by itself.** *Start bridge automatically* works once each time the app starts. If you stop the bridge yourself, the app does not quietly turn it on again.

**The tab *MCP* is gone.** The MCP connection is off. Turn it on in step 1.

**A web page in your browser cannot talk to the bridge.** The bridge refuses every request that comes from a browser, and every request without the right token.

## Without the app

There is also an MCP server that works without the desktop app: the **headless MCP server**. It offers the same `planner_*` tools, but it works on a schedule file on disk instead of on your open project. So you do not see the changes in the Gantt chart, and *Undo* in the app does not apply to them. Use it when you do not want the app open, or on a computer without a screen.

The extension for Claude Desktop starts this server by itself when the app is closed (see step 3). The steps below are for another MCP client, such as Claude Code.

The release does not include a ready-made server download. You build it from the source code with `npm run build:mcp-server`; for that you need Node.js 22 or newer. The result is one file, `server.mjs`.

1. Choose a working folder with your schedule files. The server reads and writes only in that folder.
2. Connect your MCP client. For Claude Code, the command is below these steps.
3. Ask the MCP client to open a schedule, for example `~/plan.ifc`. In this server, `~` means the working folder.
4. Ask the MCP client to save the result. There is no automatic saving: the MCP client writes the file with `planner_export_ifc`. What it does not save is lost when the server stops.

For step 2 in Claude Code, give this command in a terminal, with your own paths:

```
claude mcp add open-planner -- node /path/to/server.mjs --root /path/to/working-folder
```

Before the first change per document, the server makes an MCP backup, like the app. An MCP client that chooses a path outside the working folder, also through a shortcut (symbolic link), gets a refusal. While the app is open, the server does not overwrite an existing file.

## See also

- [Giving feedback](docs://howto-feedback-geven): if the connection works differently from what is described here, report it.
- [MCP tools](docs://ref-ai-tools): all `planner_*` tools by group, the error codes and how long backups are kept.
- [App settings](docs://ref-instellingen): the MCP settings.
