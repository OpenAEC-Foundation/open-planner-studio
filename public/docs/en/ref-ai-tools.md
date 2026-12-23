# Commands for an MCP client

Everything an MCP client can do in Open Planner Studio is a command with a name such as `task.update` or `baseline.save`. This page lists all commands by group, with what they do and what they refuse. How you turn on the connection is in [Connecting an MCP client](docs://howto-ai-assistent-koppelen).

## How an MCP client reaches the commands

The MCP client sees two tools. `planner_command_list` lists the commands: per command its name, what it does, its parameters, whether it needs the open app (`needsApp`) and whether it changes something (`changes`). With `search` it keeps only the commands whose name or description contains every word. `planner_command_run` runs from 1 to 500 commands in one call, in the given order.

Before anything runs, the app checks every command in the call. An unknown command name is refused with the names that come closest. An unknown or wrong parameter is refused with the place where it went wrong and the parameters the command does take, sometimes with a hint, for example that the WBS code is derived. Then nothing has run.

Each command is carried out completely or not at all. The run stops at the first command that fails; the commands before it stay done, and the answer says how many there were. Everything one call changes in a document is one step in *Undo*: you or the MCP client take it back at once. A temporary name (`tmp-…`) that one command creates, for example for a new task or resource, can be used by the commands after it in the same call. The answer has a result per command that ran, with its data or its error.

## How to read this list

**Read** means: the command changes nothing. That works during *Pause* and *Read-only* too. An open dialog does block it (see *When a command is refused* below). A read command always gives current dates: if the schedule is stale, it recalculates first, also during *Pause* and *Read-only*: those hold back changes, not the recalculation when reading. That recalculation adds no *Undo* step and does not mark the project as changed, because it only touches calculated fields. If you are in the middle of an edit (dragging a bar, typing in a field), it does not recalculate; the MCP client then gets the dates from before your edit with a notice that they are stale. If the project is in the *Dates as recorded* view, it does not recalculate; the MCP client then gets the recorded dates with a notice that they have not been recalculated.

**Change** means: the command changes your project or the open documents. It is refused during *Pause*, *Read-only* and when a dialog is open. That also goes for the commands without a label below (`edit.undo`, `edit.redo`, the file commands and the document commands, except `document.list`). Every change to project data is a step in your undo history; a call with several commands is one step. If project data changes, the app recalculates the schedule afterwards by itself; you do not have to press *Calculate*. That also applies in the *Dates as recorded* view. Before the first change per document the app writes a backup, if *Auto-backup* is on.

**Bulk** means: one command can contain several items. If one item is refused, the whole command changes nothing. That goes for a parameter that does not match the description (an unknown field, a wrong type, a value outside the allowed values, an empty list) and for an item the schedule does not allow, for example a relation that would make a loop. The answer names every refused item with its reason. An item that is already as asked, such as a relation that already exists with the same lag, is not refused: it changes nothing.

## Read: schedule

- `project.get` (read) — project details and key figures: the number of tasks, relations, resources and milestones, the status date, the project end and duration, whether the schedule is stale, the calculation profile and a summary of the calendars. If the project has external relations, also their number and, per source project, how many links there are and how many miss their source task. A good first command.
- `document.inspect` (read) — the whole WBS tree in one answer: per task id, WBS, name, duration, early dates, progress, critical, and the outgoing relations with their relation id.
- `task.list` (read) — tasks with filters (critical, status, date window, tasks without relations, tasks with or without external relations) and paging. An external relation counts as a relation, also when it is on the phase above.
- `task.get` (read) — one task in detail: dates, float, progress, constraints, deadline, calendar, assignments, predecessors and successors, interruptions, and the external relations: the task's own links and those of the phase above, with the anchor and the source. For an IFC file with a building model also the linked building elements, as in the *Properties* panel: how many, how many of them are not in the file, and per link input or output with the GlobalId.
- `schedule.criticalPath` (read) — the critical tasks with their total float, and the relations that drive the path. Optionally per page (`limit`, `offset`).
- `resource.list` (read) — resources with capacity, rate, calendar, crew, availability and a summary of their assignments. If a resource comes from a library, it shows which fields are fixed.
- `resource.histogram` (read) — load against capacity per resource, per day, week or month (week by default). With no window and no resources it gives a summary per resource; with a window or resources it gives the full series and the tasks that cause an overallocation.
- `calendar.list` (read) — all calendars with their full definition and how many tasks and resources use them.

## Read: baselines and variance

- `baseline.list` (read) — the saved baselines and which one is active.
- `baseline.compare` (read) — the current plan against the active baseline: only the tasks that differ and the difference in project end, in working days with one decimal (working time on the current project calendar). Optionally per page (`limit`, `offset`). Without an active baseline it refuses.
- `schedule.analyzeDelay` (read) — delay analysis against the active baseline: the difference in delivery and the critical tasks that have moved. Optionally per page (`limit`, `offset`). Without an active baseline it refuses.

## Tasks and structure

- `task.add` (change) — create tasks, including a nested WBS in one command. Each task gets its own temporary name (`tmp-…`) so a child can refer to its parent, and later commands in the same call can refer to it too. Without a duration a task gets 5 working days, or 5 hours if new tasks in the project are in hours. That applies to every duration type. A milestone has duration 0. All tasks of one command succeed together or fail together.
- `task.update` (change, bulk) — change fields of existing tasks: name, description, duration with unit (days or hours), duration type, work category, milestone, mandatory, priority, constraint, deadline, calendar and task type. Also a progress path: percent complete, actual start and actual finish. Any other key is refused with a reason. Progress needs a project status date: without one the command is refused. If a task without an actual start has a planned start after the status date, the MCP client has to pass `actualStart`.
- `task.delete` (change, bulk) — delete tasks, including their whole subtree, relations and assignments. The answer names exactly what went with them. An MCP client always names the tasks; without names the command deletes the tasks you selected, as the Delete key does.
- `task.move` (change) — put a task under another parent, with a position. A circular reference or putting a task under itself is refused.
- `task.indent` and `task.outdent` (change) — indent tasks under the task above them, or move them one level up. Refused while the task list is filtered, grouped or sorted.
- `task.setInterruptions` (change) — set the interruptions of one task: after how many working days (or working hours) of work, and how many working days (or working hours) of pause. Part of a day or hour is allowed, as long as it comes to a whole minute. An empty list lifts all interruptions. See [Splitting a task](docs://howto-taak-splitsen).

## Relations

- `dependency.add` (change, bulk) — create relations with a type (`FS`, `SS`, `FF`, `SF` or the long form) and lag: in days (`+2d`), hours (`+4h`), a percentage of the predecessor's duration (`+50%`) or elapsed time (`+2ed`, `+4eh`). `0` is no lag.
- `dependency.update` (change, bulk) — change the type, lag, predecessor or successor of an existing relation, by relation id. That is one step, instead of deleting and creating again.
- `dependency.delete` (change, bulk) — delete relations by relation id.
- `externalLink.refresh` (change) — refresh the anchors of the external relations from their source files, like *Refresh all external relations* in the app. The command reads every source file once, without opening it as a document, and sets all new anchors in one step. Only sources inside your home folder. A link without a path is refreshed only when the same source project is read through another link. The answer says for each source file whether it was read, and which anchors changed. See [External relations to another project](docs://howto-externe-relaties).

## Project and calendars

- `project.update` (change) — name, description, author, company, start date, end date, status date, progress mode and the project default for the task type. The start date is the anchor for new tasks. If the MCP client sets it later, only loose tasks move along (without a predecessor and without a constraint that sets a lower bound, such as *Start no earlier than*) and the answer reports how many as `anchorsClamped`; the rest of the schedule stays put, see [New project and Project settings](docs://ref-projectinfo). The status date is not a label but the reference date of the calculation: on a schedule without progress, everything moves along. It is your reference date: an MCP client should only set it at your request, and only when there is real progress to record. The command description and the skill *progress-update* say so too. The app does not enforce it: the command sets every valid status date the MCP client sends. The end date is metadata only. If the MCP client sets the project default to *Fixed work*, the tasks that follow the default become tasks in hours: a task of 5 work days becomes 40 hours and the dates stay the same. The answer lists those tasks in `hourMeasureTaskIds`.
- `project.move` (change) — move the whole existing schedule to a new start date. The calendars do not move along, so the end can jump by a different number of days than the start. Baselines stay, unless the MCP client explicitly has them move too. See [Moving a project](docs://howto-project-verplaatsen).
- `calendar.update` (change, bulk) — change or create calendars: working days, working hours, break, hour bands, holidays (generate for a country and region, or specify literally) and working exceptions. Generating for an existing calendar covers the year before the project start through the year after the later of the entered and calculated project end dates. With neither end date known, and always when creating a calendar, the span runs through three years after the start year. It cannot change which calendar is the project calendar.

## Resources and units

- `resource.edit` (change, bulk) — create, change or delete resources: name, type (labor, equipment, material, subcontractor, crew or cost), description, maximum units, cost per hour, unit, calendar, crew and availability over time. It refuses to delete a resource that has assignments until the MCP client confirms explicitly. For a resource from a library, name, type, description, hourly rate and unit are fixed.
- `assignment.edit` (change, bulk) — add, change, move or remove assignments: units per working day, curve and remaining work, or for a cost resource only a fixed amount (`costAmount`). Only on a leaf task (a milestone only takes a cost resource), and the same resource only once per task. What a change in units does to the duration depends on the task type of the task, as in [Choosing a task type](docs://howto-werkregel-kiezen).
- `resource.level` (change) — level overallocation. Within the float by default, so the end date stays; with `constrainToFloat: false` the end may move. With a dry run the MCP client first gets a preview without changing anything. It skips material. See [Resolving overallocation](docs://howto-overbezetting-oplossen).
- `resource.clearLeveling` (change) — clear all leveling delays.

## Managing baselines

- `baseline.save` (change) — save the current schedule as a baseline and make it active straight away. It recalculates stale dates first.
- `baseline.activate` (change) — make a baseline active, or none at all.
- `baseline.rename` (change) — rename a baseline.
- `baseline.delete` (change) — delete one baseline. If it was the active one, the last remaining baseline becomes active, or none if nothing remains.

## Undoing

- `edit.undo` and `edit.redo` — undo or redo one step in the active document. The history is the same as yours. The answer says whether anything was really reverted.

## Documents and files

- `document.list` (read) — all open documents with title, whether they are active and modified, the number of tasks, the project start and the calculated end.
- `file.new` — a new, empty document in its own tab, without the *New project* window.
- `document.duplicate` — copy the active document to a new tab, for a what-if or a tender variant. The copy is detached and has no file path. The copy shows as unsaved. There is no command to close a document: you close a variant yourself.
- `document.switch` — make another document active. Also the way to confirm, after you switched tabs, which document the MCP client works on.
- `file.open` — open a schedule file from disk as a document: `.ifc`, `.xml` (Primavera P6 or MS Project, recognized by content), `.csv`, `.xer` and `.mpp` (MS Project 2010 through 2021). Nothing is merged with the current plan. The file opens in the active tab if that is empty and unchanged, otherwise in a new tab. A CSV has no calendar, so dates can shift. Only inside your user folder. After a CSV, XML or `.mpp` import the document has no save target; only an IFC takes over its path. An IFC from an older version of the app is converted to calculation in minutes on opening, like in the app. If tasks get a different start or finish, the answer gives the number of tasks and the largest shift.
- `file.export` — write the active document as an IFC file, in the IFC schema of the project (default IFC 4.3 ADD2). Only inside your user folder, and an existing file is only overwritten on explicit request. If the document was opened in a schema the app cannot write (such as IFC2X3), the command refuses to write over that file itself, including a case variant or link to the same file. If the command cannot establish that an existing target is a different file, it also refuses. This includes Windows, where the file layer provides no file ID. Choose a new file name, or save in the app yourself and answer the schema question. The project stays unsaved: an export is not a *Save*. Export leaves the document's save target and open schema question unchanged.
- `file.save` and `file.saveAs` — save the active document, as *Save* and *Save as* do in the app. They are for you: an MCP client that runs them is refused and writes a copy with `file.export` instead. They need the open app.

## View

- `view.zoomIn` and `view.zoomOut` — zoom the Gantt chart in or out one step.
- `view.histogram` and `view.warnings` — show or hide the resource histogram or the panel with schedule warnings. Without `show` the panel switches to the other state.

These four commands only change what you see, not your project: they also work during *Pause*, *Read-only* and with a dialog open. They need the open app.

## Guide and source provenance

- `guide.get` (read) — the English guide for MCP clients (planning principles, with the commands for each principle) and the two skills *goed-plannen* (setting up a schedule) and *progress-update* (updating progress). Choose with `part`: `guide` (the default), `goed-plannen` (the guide and that skill, to install), `progress-update` (that skill, to read) or `skill` (both skills, to install). To install, it also returns where each skill belongs and its download address. Does not touch the schedule.
- `xer.inspect` (read) — inspect the retained source semantics of an opened Primavera P6 file (`.xer`): what the file contained, with counts of the import and diagnostics. Free-text fields from the file stay invisible by default; the MCP client has to ask for them explicitly. Resource names also stay hidden by default, because a P6 resource is usually a person; the resource codes stay visible. The MCP client must ask you for permission before it requests the names, because they then go to the AI provider.

## When a command is refused

The MCP client then gets an answer with an error code and an explanation.

- `PAUSED` — *Pause* is on.
- `READ_ONLY` — *Read-only* is on.
- `DIALOG_OPEN` — a dialog is open. That counts for reading too, except for `guide.get` and the view commands. The answer names what is open by its internal name, for example `showTaskDialog`.
- `DOC_DRIFT` — you switched tabs while the MCP client was working. It has to confirm with `document.switch` which document it works on.
- `VALIDATION` — the command or a parameter is unknown, the parameters do not match the description, or the requested change is not allowed. The answer almost always names the field that was wrong, and often what is allowed, such as the valid values.
- `NEEDS_APP` — the command needs the open app, and the MCP client is connected to the planner without the app.
- `NOT_FOUND` — an id or document does not exist.
- `CYCLE` — the change would create a circular reference. That command changes nothing.
- `SCOPE` — the file path lies outside your user folder.
- `BACKUP_FAILED` — the backup before the change failed; the change was not carried out.
- `INTERNAL` — an unexpected error while running a command, for example a file operation that failed. The answer gives the original error message.
- `STALE_PRECONDITION` — is part of the bridge's contract, but none of the current commands returns this code.

The bridge handles requests strictly one at a time. A request that sat in the queue longer than 110 seconds is no longer carried out by the app: the client has already received a time-out, and carrying it out would change things twice on a retry. A call that takes longer than 120 seconds gets a time-out from the bridge.

## What the MCP client cannot set

Per task the MCP client cannot set: hammock, manual scheduling, a second constraint, notes, color, activity codes, custom fields, external links and a leveling delay by hand. The app calculates the WBS code itself. At project level it cannot change the calculation profile and the calculation options. Settings, theme, language, extensions and updates are out of reach, and so is the resource library. Of the view it can only zoom and show or hide two panels; reports, layouts and filters are out of reach. The resource library applies to all your projects and falls outside *Undo*; that is why the MCP client cannot change it.

## What the app stores

- **The token** is on this computer, in the stored settings of the app. It is 64 characters long and random. *New token* replaces it.
- **The port** is 3877 by default and can only be changed while the bridge is stopped.
- **The activity panel** keeps the last 500 calls, only while the app is open. Arguments and responses are cut off after 20 kB per field. *Clear* empties the list.
- **Backups** are in the app’s `ai-backups` folder. Choose *Open backup folder* to find them. New backup names start with the project name and a timestamp. They end in `.ops-<hash>.ifc` or `.ops-<hash>.ifcx`. During cleanup the app uses the hash to check that each backup is complete and unchanged. An IFCX backup keeps the model reference and links to the building elements. Keep the model itself as well. Place the backup alongside the model to check the links when opening the schedule. A saved project file has one folder across all sessions. A document you never saved gets its own folder per session. Each time you start the bridge, the app makes a backup before the first change to each document. You can make extra backups with *Back up now*.
- **Thinning out** happens by itself, per folder. Of the last 7 days they all stay, up to 20; whatever the running session made always stays. After that one per week remains up to 30 days old, one per month up to a year, and then one per year. The backups of a document you never saved disappear completely after a year. Files in the folder that do not belong to the app are left alone.

## See also

- [Connecting an MCP client](docs://howto-ai-assistent-koppelen): start the bridge, connect, install the skill.
- [App settings](docs://ref-instellingen): the two MCP switches.
- [Notifications and warnings](docs://ref-meldingen): the MCP dot in the status bar.
