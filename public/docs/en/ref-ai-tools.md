# Commands for an MCP client

Everything an MCP client can do in Open Planner Studio is a command with a name such as `task.update` or `baseline.save`. This page lists all commands by group, with what they do and what they refuse. How you turn on the connection is in [Connecting an MCP client](docs://howto-ai-assistent-koppelen).

## How an MCP client reaches the commands

The MCP client sees two tools. `planner_command_search` finds the commands. Without `search` it gives only their names (`names`), so the list does not fill the MCP client's memory. With `search` it gives the commands that match, best first: per command what it does, its parameters, whether it needs the open app (`needsApp`) and whether it changes something (`changes`). Not every word has to match: `tasks` finds `task`, `postpone` also finds `move`, and every command has English keywords, such as `holiday` for `calendar.update`. It gives at most `max` commands, 20 by default; when some are left out, `total` says how many matched. When nothing matches, `groups` names the groups of commands. `planner_command_run` runs from 1 to 500 commands in one call, in the given order.

Before anything runs, the app checks every command in the call. An unknown command name is refused with the names that come closest. An unknown or wrong parameter is refused with the place where it went wrong and the parameters the command does take, sometimes with a hint, for example that the WBS code is derived. Then nothing has run.

A call is carried out as one: all of it, or nothing. If a command fails, the app takes back what the commands before it changed, and the MCP client gets an error that names the command and why it failed. Everything one call changes in a document is one step in *Undo*: you or the MCP client take it back at once. A temporary name (`tmp-…`) that one command creates, for example for a new task or resource, can be used by the commands after it in the same call. When it succeeds, the answer has `results`: a result per command, with its data.

Some commands cannot be taken back: saving, exporting, writing a report and changing the library. In a call they come after every command that can be taken back; otherwise nothing runs. They run one by one once the rest has succeeded. If one of them fails, what came before it stays done, and the error says so. A command that changes which document or which step of *Undo* is current (switching tabs, opening or closing a document, `edit.undo`, `edit.redo`, `schedule.undoShift`) cannot be in a call with other commands: send it on its own.

## How to read this list

**Read** means: the command changes nothing. That works during *Pause* and *Read-only* too, and while you have a dialog open. A read command always gives current dates: if the schedule is stale, it recalculates first, also during *Pause* and *Read-only*: those hold back changes, not the recalculation when reading. That recalculation adds no *Undo* step and does not mark the project as changed, because it only touches calculated fields. If you are in the middle of an edit (dragging a bar, typing in a field), it does not recalculate; the MCP client then gets the dates from before your edit with a notice that they are stale. If the project is in the *Dates as recorded* view, it does not recalculate; the MCP client then gets the recorded dates with a notice that they have not been recalculated.

**Change** means: the command changes your project, the open documents or your saved templates and layouts. It is refused during *Pause* and *Read-only*. That also goes for the commands without a label below (`edit.undo`, `edit.redo`, the file commands and the document commands, except `document.list`). A dialog you have open does not stop it: the MCP client can keep working while you fill in a dialog, and *OK* in the calendar, filter or layout dialog saves only what you changed there. A few commands do wait for a dialog; see *When a command is refused* below. Every change to project data is a step in your undo history; a call with several commands is one step. Saved templates and layouts fall outside *Undo*. If project data changes, the app recalculates the schedule afterwards by itself; you do not have to press *Calculate*. That also applies in the *Dates as recorded* view. Before the first change per document the app writes a backup, if *Auto-backup* is on.

**Bulk** means: one command can contain several items. If one item is refused, the whole command changes nothing. That goes for a parameter that does not match the description (an unknown field, a wrong type, a value outside the allowed values, an empty list) and for an item the schedule does not allow, for example a relation that would make a loop. The answer names every refused item with its reason. An item that is already as asked, such as a relation that already exists with the same lag, is not refused: it changes nothing.

## Read: schedule

- `project.get` (read) — project details and key figures: the number of tasks, relations, resources and milestones, the status date, the project end and duration, whether the schedule is stale, the calculation profile and a summary of the calendars. If the project has external relations, also their number and, per source project, how many links there are and how many miss their source task. A good first command.
- `document.inspect` (read) — the whole WBS tree in one answer: per task id, WBS, name, duration, early dates, progress, critical, and the outgoing relations with their relation id.
- `task.list` (read) — tasks with filters (critical, status, date window, tasks without relations, tasks with or without external relations) and paging. An external relation counts as a relation, also when it is on the phase above.
- `task.get` (read) — one task in detail: dates, float, progress, constraints, deadline, calendar, assignments, predecessors and successors, interruptions, and the external relations: the task's own links and those of the phase above, with the anchor and the source. For an IFC file with a building model also the linked building elements, as in the *Properties* panel: how many, how many of them are not in the file, and per link input or output with the GlobalId.
- `structure.list` (read) — the activity codes with their values, and the custom fields of the project.
- `schedule.criticalPath` (read) — the critical tasks with their total float, and the relations that drive the path. Optionally per page (`limit`, `offset`).
- `resource.list` (read) — resources with capacity, rate, calendar, crew, availability and a summary of their assignments. If a resource comes from a library, it shows which fields are fixed.
- `resource.histogram` (read) — load against capacity per resource, per day, week or month (week by default). With no window and no resources it gives a summary per resource; with a window or resources it gives the full series and the tasks that cause an overallocation.
- `calendar.list` (read) — all calendars with their full definition and how many tasks and resources use them.

## Read: baselines and variance

- `baseline.list` (read) — the saved baselines and which one is active.
- `baseline.compare` (read) — the current plan against the active baseline: only the tasks that differ and the difference in project end, in working days with one decimal (working time on the current project calendar). Optionally per page (`limit`, `offset`). Without an active baseline it refuses.
- `schedule.analyzeDelay` (read) — delay analysis against the active baseline: the difference in delivery and the critical tasks that have moved. Optionally per page (`limit`, `offset`). Without an active baseline it refuses.

## Tasks and structure

- `task.add` (change) — create tasks, including a nested WBS in one command. Each task gets its own temporary name (`tmp-…`) so a child can refer to its parent, and later commands in the same call can refer to it too. Without a duration a task gets 5 working days, or 5 hours if new tasks in the project are in hours. That applies to every duration type. A milestone has duration 0. A task can get the same fields as with `task.update`, so also a start date, which becomes a *Start no earlier than* constraint. All tasks of one command succeed together or fail together. When a new task is the first subtask of a task, that task becomes a phase and its resource assignments pass to the first of its new subtasks that is not a milestone and has no subtasks of its own; when there is no such subtask the command is refused. `phaseAssignments: "remove"` removes them instead. Relationships stay as they are.
- `task.update` (change, bulk) — change fields of existing tasks: name, description, duration with unit (days or hours), duration type, work category, milestone, mandatory, priority, constraint, deadline, expected finish, calendar and task type, and also start date, WBS code (only while automatic numbering is off), hammock, second constraint and notes. A hammock that becomes a milestone stops being a hammock. `durationUnit` without a duration converts the task to days or hours and keeps its length. The work category can be cleared with `null` or given a colour. Also a progress path: percent complete, actual start and actual finish. Any other key is refused with a reason. Progress needs a project status date: when the project has none, the MCP client passes the date you give in `progress.statusDate`, and the project gets it. A duration and progress in one item are settled together, as in the task window. If a task without an actual start has a planned start after the status date, the MCP client has to pass `actualStart`.
- `task.delete` (change, bulk) — delete tasks, including their whole subtree, relations and assignments. The answer names exactly what went with them. An MCP client always names the tasks; without names the command deletes the tasks you selected, as the Delete key does.
- `task.move` (change) — put a task under another parent, with a position. A circular reference or putting a task under itself is refused. When the move gives a task its first subtask, that task becomes a phase and its resource assignments pass to the moved task; when the moved task is a milestone or has subtasks of its own, the move is refused. `phaseAssignments: "remove"` removes them instead. Relationships stay as they are.
- `task.indent` and `task.outdent` (change) — indent tasks under the task above them, or move them one level up. Refused while the task list is filtered, grouped or sorted.
- `task.setInterruptions` (change) — set the interruptions of one task: after how many working days (or working hours) of work, and how many working days (or working hours) of pause. Part of a day or hour is allowed, as long as it comes to a whole minute. An empty list lifts all interruptions. See [Splitting a task](docs://howto-taak-splitsen).
- `task.setCodes` (change, bulk) — give tasks an activity code value or a custom field value, or clear it, as the task window does. The value must fit the field type.
- `progress.import` (change) — take percent complete and actual dates from a progress sheet, as *Update progress from a spreadsheet* does: an `.xlsx` file in the folders you may open from, or the rows as text. Rows are matched by task id or WBS code; where the sheet and the planning both changed since the export you say which wins. `dryRun` shows the plan per row first.
- `weekly.import` (change) — update the schedule from a weekly list, as *Update schedule from a weekly list* does: an `.xlsx` or `.csv` file in the folders you may open from, or the headers and rows as text. A key column matches tasks by WBS code or a text field; new rows become tasks, changed dates and texts update tasks, and a header without a field can fill a new text field. `dryRun` shows the changes first; `take` picks which ones to apply.
- `structure.edit` (change) — create, rename and delete activity codes, their values and custom fields, and change the order of the values, as the *Codes & fields* window does. Deleting a code or field also clears it on every task and from grouping and sorting. One refused action changes nothing.

## Relations

- `dependency.add` (change, bulk) — create relations with a type (`FS`, `SS`, `FF`, `SF` or the long form) and lag: in days (`+2d`), hours (`+4h`), a percentage of the predecessor's duration (`+50%`) or elapsed time (`+2ed`, `+4eh`). `0` is no lag.
- `dependency.update` (change, bulk) — change the type, lag, predecessor or successor of an existing relation, by relation id. That is one step, instead of deleting and creating again.
- `dependency.delete` (change, bulk) — delete relations by relation id.
- `externalLink.findDependents` — search your folders for projects that have external relations to this one, as *Find dependent projects* does in the app. It needs the open app.
- `externalLink.refresh` (change) — refresh the anchors of the external relations from their source files, like *Refresh all external relations* in the app. The command reads every source file once, without opening it as a document, and sets all new anchors in one step. Only sources in the folders an MCP client may open from (see `app.folders`). A link without a path is refreshed only when the same source project is read through another link. With `linkId` it reads only the source of that one relation. The answer says for each source file whether it was read, and which anchors changed. See [External relations to another project](docs://howto-externe-relaties).
- `externalLink.edit` (change) — add, change or remove external relations, as the *External (cross-project) link* window does. The anchor is read from a source file in the folders you may open from, or from another planning of the same IFCX file that is open in a tab, or you give it yourself (`anchorDate`). One refused action changes nothing.
- `externalLink.updates` and `externalLink.settleUpdate` (change) — the changed sources the app noticed, and *Accept* or *Later* on one of them, as the notice bar does. They need the open app.

## Project and calendars

- `project.update` (change) — name, description, author, company, start date, end date, status date, progress mode and the project default for the task type, and the rest of *Project settings*: contact details and logo, contract weeks, the unit of new tasks, the IFC schema and the calculation profile and options. A different calculation profile can move dates in the whole schedule. The start date is the anchor for new tasks. If the MCP client sets it later, only loose tasks move along (without a predecessor and without a constraint that sets a lower bound, such as *Start no earlier than*) and the answer reports how many as `anchorsClamped`; the rest of the schedule stays put, see [New project and Project settings](docs://ref-projectinfo). The status date is not a label but the reference date of the calculation: on a schedule without progress, everything moves along. It is your reference date: an MCP client should only set it at your request, and only when there is real progress to record. The command description and the skill *progress-update* say so too. The app does not enforce it: the command sets every valid status date the MCP client sends. The end date is metadata only. If the MCP client sets the project default to *Fixed work*, the tasks that follow the default become tasks in hours: a task of 5 work days becomes 40 hours and the dates stay the same. The answer lists those tasks in `hourMeasureTaskIds`.
- `project.move` (change) — move the whole existing schedule to a new start date. The calendars do not move along, so the end can jump by a different number of days than the start. Baselines stay, unless the MCP client explicitly has them move too. See [Moving a project](docs://howto-project-verplaatsen).
- `project.renumberWbs` (change) — give every task a new WBS code in outline order. `project.wbsAutoNumber` (change) switches automatic WBS numbering on or off.
- `project.renameTaskType` (change) — rename one of the project's own work categories; every task with it shows the new name. A name another category already has is refused.
- `taskType.list` (read) names your own work categories, which the app keeps for every project, and those of the open project. `taskType.add`, `taskType.rename` and `taskType.remove` (change) add, rename or remove one of your own. A renamed category also changes in the open project when no task there has it, unless another category there already has the name, then the project keeps the old name; when tasks have it, the MCP client asks you first and then uses `project.renameTaskType`. They need the open app.
- `schedule.calculate` — recalculate the schedule now, as *Calculate* (F5) does. Usually not needed: after a change the app recalculates by itself.
- `schedule.undoShift` — take back the shift of dates by the last recalculation, as *Undo* does in the notice about shifted tasks. Only possible as long as nothing has changed since.
- `calendar.update` (change, bulk) — change or create calendars: working days, working hours, break, hour bands, holidays (generate for a country and region, or specify literally) and working exceptions. Generating for an existing calendar covers the year before the project start through the year after the later of the entered and calculated project end dates. With neither end date known, and always when creating a calendar, the span runs through three years after the start year. It cannot change which calendar is the project calendar.
- `calendar.replaceAll` (change) — replace all calendars at once, as *OK* in the calendar dialog does: the complete list, each calendar whole. A calendar left out is deleted; its tasks and resources then follow the project calendar. It also chooses the project calendar.

## Resources and units

- `resource.edit` (change, bulk) — create, change or delete resources: name, type (labor, equipment, material, subcontractor, crew or cost), description, maximum units, cost per hour, unit, calendar, crew, colour and availability over time. It refuses to delete a resource that has assignments until the MCP client confirms explicitly. For a resource from a library, name, type, description, hourly rate and unit are fixed; change them in the library with `library.editResources`, or untie the resource first with `library.unlink`.
- `assignment.edit` (change, bulk) — add, change, move or remove assignments: units per working day, curve, remaining work and the work per day (`contour`, in phases, as in the window *Hour distribution in phases*), or for a cost resource only a fixed amount (`costAmount`). Only on a leaf task (a milestone only takes a cost resource), and the same resource only once per task. What a change in units does to the duration depends on the task type of the task, as in [Choosing a task type](docs://howto-werkregel-kiezen).
- `resource.level` (change) — level overallocation. Within the float by default, so the end date stays; with `constrainToFloat: false` the end may move. With a dry run the MCP client first gets a preview without changing anything. It skips material. See [Resolving overallocation](docs://howto-overbezetting-oplossen).
- `resource.clearLeveling` (change) — clear all leveling delays.

## Resource library

The resource library applies to all your projects. These commands need the open app. A change to the library itself falls outside *Undo*: before the first library change per session the app writes a backup of the whole library, if *Auto-backup* is on.

- `library.list` (read) — the companies of the library; with a company, its house style, resources and calendars.
- `library.editCompanies` (change) — create, copy, rename or delete companies, choose the default company and set the contact details and logo. The library keeps at least one company.
- `library.editResources` (change, bulk) — create, change or delete resources of a company, with the same fields as `resource.edit`. A change reaches every open project linked to that company.
- `library.editCalendars` (change, bulk) — create, change or delete calendars of a company, each calendar whole.
- `library.link` (change) — link the project to a company, or unlink it. The answer lists the resources and calendars that are not yet tied to the library, with a suggested match by name.
- `library.connect` (change) — tie project resources or calendars to items of the library; they take over the library's values.
- `library.unlink` (change) — untie resources from the library; they stay in the project as its own.
- `library.useInProject` (change) — add resources and calendars from the library to the project.
- `library.share` (change) — put a project resource or calendar into the library of the linked company.
- `library.resolve` (change) — settle a resource or calendar that differs from the library: take the library's values, or write the project's values into the library.
- `library.export` — write a company of the library to an IFCX file. An MCP client writes only a new file, in the folder *Save to*.
- `library.import` (change) — read a library file, from the folders *Open from* and *Save to*: as a new company, or in place of the resources and calendars of a company.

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
- `project.new` — a new project in its own tab, as the *New project* window makes it: details, a calendar with holidays and working hours, starting phases and the calculation profile, optionally linked to a company of the resource library.
- `document.addPlanning` — add a new, empty planning to the IFCX file of the active document. It opens in its own tab and is saved into that same file. It needs the open app.
- `document.duplicate` — copy the active document to a new tab, for a what-if or a tender variant. As a variant, like *Create variant*, you can later take it over as the plan. The copy is detached and has no file path. The copy shows as unsaved.
- `document.close` — close an open document, as its close button does. If it has unsaved changes, the app asks you first. It needs the open app.
- `document.switch` — make another document active. Also the way to confirm, after you switched tabs, which document the MCP client works on.
- `document.useVariant` — take over the active variant as the plan, like *Use as main schedule*: first a backup of the plan, then the replacement.
- `app.folders` (read) — the folders in which the MCP client may open files (`read`) and save them (`write`). You choose them in *Settings › Advanced › Access for AI*; empty means your Documents folder. These folders limit only the MCP client, not you.
- `file.open` — open a schedule file from disk as a document: `.ifc`, `.xml` (Primavera P6 or MS Project, recognized by content), `.csv`, `.xer` and `.mpp` (MS Project 2010 through 2021). Nothing is merged with the current plan. The file opens in the active tab if that is empty and unchanged, otherwise in a new tab. A CSV has no calendar, so dates can shift. An MCP client opens only from the folders *Open from* and *Save to*. After a CSV, XML or `.mpp` import the document has no save target; only an IFC takes over its path. An IFC from an older version of the app is converted to calculation in minutes on opening, like in the app. If tasks get a different start or finish, the answer gives the number of tasks and the largest shift.
- `file.export` — write the active document as an IFC file, in the IFC schema of the project (default IFC 4.3 ADD2). An MCP client writes only in the folder *Save to*, and an existing file is only overwritten on explicit request. If the document was opened in a schema the app cannot write (such as IFC2X3), the command refuses to write over that file itself, including a case variant or link to the same file. If the command cannot establish that an existing target is a different file, it also refuses. This includes Windows, where the file layer provides no file ID. Choose a new file name, or save in the app yourself and answer the schema question. The project stays unsaved: an export is not a *Save*. Export leaves the document's save target and open schema question unchanged.
- `file.save` and `file.saveAs` — save the active document, as *Save* and *Save as* do in the app. An MCP client may run them too, but only for a file in the folders you let it save to, and with *Save as* it always names a file that does not exist yet. Before its first change an automatic backup is made, if that is on. Without the app, `file.saveAs` needs a `path` and only writes a new file, and a plan with a building model or data from another program is saved only in the app.
- `file.exportAs` — export the active document in another format: the app asks you where. For IFC it can also write the resource library of the linked company to a second file, or leave the building model out. `file.openRecent` opens a file from the list of recent files, `file.openExample` one of the examples that come with the app. These need the open app.
- `file.autoSave` — save the active document to its own file after each change, or stop doing so. It needs a file the app may write to without asking. An MCP client may switch it on only for a file in the folders you let it save to. `file.autoSaveByDefault` does the same for new documents; it is for you, and an MCP client that runs it is refused. Both need the open app.
- `site.projects` and `site.saveTasks` — on a site that keeps records: the projects there, and keeping the tasks of the open planning with their dates in one of them, as *Tasks to the site* does. They need the open app.
- `report.pdf` — write a report of the active document as a PDF. Without `report` it is the Gantt report, with the settings you last used in the Report Studio. With `report` it is one of the reports of the panel *Report*, with the options you last chose there: `milestones`, `variance`, `lookAhead`, `critical`, `progress`, `progressCurve`, `health`, `resourceLoading`, `resourceAssignments` or `wbsSummary`. Give a `path` ending in `.pdf`, in the folder *Save to*; it only writes a new file. `language` picks the language of the report texts; without it, the language of the app. If the schedule is out of date, it is calculated first. Without the app, the report uses the standard settings and English, and a report with characters the report fonts do not have (such as Chinese, Japanese or Korean) is refused, because only the app can put those in as an image.
- `document.preview` (read) — one page of the Gantt report as a picture, with the same settings as `report.pdf`. This lets the MCP client see the result without writing a file. `page` chooses the page; `pages` in the answer says how many there are. `language` chooses the language of the report texts.
- `app.screenshot` (read) — a picture of the app window, as you see it. It needs the open app.

## Working on the selection

These commands work on the tasks you selected, as the buttons and the right-click menu do. They take no task ids: the MCP client first selects with `edit.select`, or changes tasks by id with `task.update`. They need the open app.

- `edit.select`, `edit.selectAll` and `edit.deselect` — select tasks, all tasks, or nothing. `edit.deselect` also ends drawing relations, splitting and tracing, and closes the task dialog and the project overview, as Escape does.
- `edit.copy` and `edit.paste` (change) — copy the selected tasks with the relations among them, and paste them below the selection.
- `task.insert` (change) — add a task or milestone where you work: near, above or below the selection, as a subtask of the first selected task, at the end, or on a date. The new task is selected and its name field gets the focus.
- `task.setScheduling`, `task.setDurationUnit`, `task.setMilestone`, `task.setPriority` and `task.setCalendar` (change) — set the scheduling mode (manual or automatic), the duration unit, milestone or not, the leveling priority or the calendar of the selected tasks.
- `task.setProgress` (change) — set the percent complete. On a summary task it sets its subtasks. If a task needs an actual start, the app asks you.
- `task.dissolve` (change) — dissolve the selected summary tasks: their subtasks move to the parent.
- `task.reorder` (change) — move the one selected task one place up or down among its siblings.
- `task.removeInterruption` (change) — remove one interruption of the one selected task, or all of them.
- `resource.assign` (change) — assign a resource to the one selected task, which has no subtasks.
- `dependency.chain` (change) — link the selected tasks finish-to-start, in the order you selected them. `dependency.pick` opens the *Properties* panel at the predecessors or successors, for you to choose them.
- `template.insert`, `template.save` and `template.delete` (change) — insert a WBS template as subtasks of the first selected task (or at the top level when nothing is selected), save the first selected task with its subtasks as a template, or delete a template.

## View

- `view.zoom` — zoom the Gantt chart one step in or out, back to the default, or so the whole project fits. Back to the default with `toStart` also scrolls back to the start of the chart and the top of the list. `view.timeScale` chooses the time scale and `view.goToToday` scrolls to the status date or today.
- `view.panel` — show or hide a panel, such as *Properties*, the resource histogram, the schedule warnings, the columns, the mini map or the activity panel. `view.histogramResource` chooses whose load the histogram shows.
- `view.overlay` — show or hide what is drawn over the bars: the baseline, the progress line, the status date line, float, relations and dates. `view.compareBaseline` shows one baseline as a comparison, and `view.barColors` chooses how the bars are colored.
- `view.mode` — switch presentation mode, the split view, drawing relations or splitting tasks on or off. `view.trace` highlights the predecessors, successors or both of the selected task.
- `view.sort`, `view.group`, `view.filter` and `view.clearFilter` — sort, group or filter the task list by fields, as the filter window does, or show every task again. `view.collapse` and `view.expand` collapse or expand summary tasks or groups.
- `column.list` names the columns a task list shows and the columns it can add. `column.add`, `column.remove`, `column.move`, `column.pin` and `column.width` show, hide, move, pin or size a column, and `column.reset` brings back the standard columns. `surface` chooses the list next to the Gantt chart or the table view.
- `layout.list` (read) and `layout.apply` list the saved layouts and apply one; `layout.apply` can also apply settings once without saving them. `layout.save` (change) saves a new layout or saved filter, or replaces a saved one. `layout.duplicate` and `layout.delete` (change) copy or delete one.
- `view.tab` opens a tab of the ribbon or a page of the *File* menu, and `view.compactRibbon` makes the ribbon compact.

Without `on` or `open`, a switch goes to the other state. The commands without a label only change what you see, not your project: they also work during *Pause* and *Read-only*, and while a dialog is open. They need the open app.

## Dialogs and the window

- `view.dialog` — open or close a dialog for you, such as the task dialog, *Project settings*, *App settings*, a calendar, leveling, the baselines, the filter or the shortcuts. What you fill in there stays yours: the MCP client does not fill in dialogs, and while you have one open it cannot open or close a dialog.
- `window.minimize`, `window.maximize` and `window.close` — operate the app window. Closing asks about unsaved work first.

The commands on the *MCP* tab (*Pause*, *Read-only*, *Auto-backup*, the backups and *Access for AI*) are for you only. The MCP client does not see them and cannot run them.

## Guide and source provenance

- `guide.get` (read) — the English guide for MCP clients (planning principles, with the commands for each principle) and the two skills *goed-plannen* (setting up a schedule) and *progress-update* (updating progress). Choose with `part`: `guide` (the default), `goed-plannen` (the guide and that skill, to install), `progress-update` (that skill, to read) or `skill` (both skills, to install). To install, it also returns where each skill belongs and its download address. Does not touch the schedule.
- `xer.inspect` (read) — inspect the retained source semantics of an opened Primavera P6 file (`.xer`): what the file contained, with counts of the import and diagnostics. Free-text fields from the file stay invisible by default; the MCP client has to ask for them explicitly. Resource names also stay hidden by default, because a P6 resource is usually a person; the resource codes stay visible. The MCP client must ask you for permission before it requests the names, because they then go to the AI provider.

## When a command is refused

The MCP client then gets an answer with an error code and an explanation.

- `PAUSED` — *Pause* is on.
- `READ_ONLY` — *Read-only* is on.
- `DIALOG_OPEN` — the command waits for something you have open. That happens only in these cases: the app is closing a document, quitting or installing an update (every change); a dialog is open and the command opens, switches or closes a document (you cannot do that with a dialog open either), opens or closes a dialog, or is `edit.undo`, `edit.redo` or `schedule.undoShift` (you share the undo history); the app is saving and asks you a question (the file commands and the other commands that write); or the app asks you a question about a task, such as the actual start, and the command could ask another one (`task.insert`, `template.insert`, `task.setProgress`). Reading never waits for a dialog. The answer says why and names what is open by its internal name, for example `showTaskDialog`.
- `DOC_DRIFT` — you switched tabs while the MCP client was working. It has to confirm with `document.switch` which document it works on.
- `VALIDATION` — the command or a parameter is unknown, the parameters do not match the description, or the requested change is not allowed. The answer almost always names the field that was wrong, and often what is allowed, such as the valid values.
- `NEEDS_APP` — the command needs the open app, and the MCP client works with `planner-cli` without a window.
- `NOT_FOUND` — an id or document does not exist.
- `CYCLE` — the change would create a circular reference. That command changes nothing.
- `SCOPE` — the file path lies outside the folders the MCP client may use. `app.folders` names them.
- `NOT_ALLOWED` — you switched off *Let AI use this app*, or the OpenAEC launcher does not let AI use the app. Every command is refused, also without the app. Only you can change that.
- `BACKUP_FAILED` — the backup before the change failed; the change was not carried out.
- `INTERNAL` — an unexpected error while running a command, for example a file operation that failed. The answer gives the original error message.
- `STALE_PRECONDITION` — is part of the contract of the commands, but none of the current commands returns this code.

The app carries out the commands of an MCP client strictly one at a time.

## What the MCP client cannot set

Per task the MCP client cannot set the color or a leveling delay by hand. While automatic WBS numbering is on, the app calculates the WBS code itself. Settings, theme, language, extensions and updates are out of reach, except the compact ribbon. The report settings are out of reach too: with the app, `report.pdf` uses the ones you last chose; `planner-cli` without a window uses the standard settings.

## What the app stores

- **The activity panel** keeps the last 500 calls, only while the app is open. Arguments and responses are cut off after 20 kB per field. *Clear* empties the list.
- **Backups** are in the app’s `ai-backups` folder. Choose *Open backup folder* to find them. New backup names start with the project name and a timestamp. They end in `.ops-<hash>.ifc` or `.ops-<hash>.ifcx`. The backups of the resource library are in the folder `library` and end in `.ops-<hash>.json`. During cleanup the app uses the hash to check that each backup is complete and unchanged. An IFCX backup keeps the model reference and links to the building elements. Keep the model itself as well. Place the backup alongside the model to check the links when opening the schedule. A saved project file has one folder across all sessions. A document you never saved gets its own folder per session. Each time you start the app, it makes a backup before the first change to each document. You can make extra backups with *Back up now*.
- **Thinning out** happens by itself, per folder. Of the last 7 days they all stay, up to 20; whatever the running session made always stays. After that one per week remains up to 30 days old, one per month up to a year, and then one per year. The backups of a document you never saved disappear completely after a year. Files in the folder that do not belong to the app are left alone.

## See also

- [Connecting an MCP client](docs://howto-ai-assistent-koppelen): connect with `planner-cli`, set limits, install the skill.
- [App settings](docs://ref-instellingen): the two MCP switches.
- [Notifications and warnings](docs://ref-meldingen): the MCP dot in the status bar.
