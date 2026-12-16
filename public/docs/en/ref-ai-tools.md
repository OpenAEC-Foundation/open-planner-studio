# MCP tools (planner_*)

All tools an MCP client can call through the bridge, by group, with what they do and what they refuse. They all start with `planner_`. The connection prompt in the window *Connection details* names the current number, and the MCP client gets the full list with descriptions from the bridge itself (`tools/list`). How you turn it on is in [Connecting an MCP client](docs://howto-ai-assistent-koppelen).

## How to read this list

**Read** means: the tool changes nothing. That works during *Pause* and *Read-only* too. An open dialog does block it (see *When a tool is refused* below). A read tool always gives current dates: if the schedule is stale, it recalculates first, also during *Pause* and *Read-only*: those hold back changes, not the recalculation when reading. That recalculation adds no *Undo* step and does not mark the project as changed, because it only touches calculated fields. If you are in the middle of an edit (dragging a bar, typing in a field), it does not recalculate; the MCP client then gets the dates from before your edit with a notice that they are stale. If the project is in the *Dates as recorded* view, it does not recalculate; the MCP client then gets the recorded dates with a notice that they have not been recalculated.

**Change** means: the tool changes your project. It is refused during *Pause*, *Read-only* and when a dialog is open. That also goes for the tools without a label below (`planner_undo`, `planner_redo`, the file tools and the document tools, except `planner_list_documents`). Every change is one step in your undo history. If project data changes, the app recalculates the schedule afterwards by itself; you do not have to press *Calculate*. That also applies in the *Dates as recorded* view. Before the first change per document the app writes a backup, if *Auto-backup* is on.

**Bulk** means: one call can contain several items. An invalid item is then refused with a reason, and the valid items stay. The response names the refused items.

## Read: schedule

- `planner_get_project_info` (read) — project details and key figures: the number of tasks, relations, resources and milestones, the status date, the project end and duration, whether the schedule is stale, the calculation profile and a summary of the calendars. If the project has external relations, also their number and, per source project, how many links there are and how many miss their source task. A good first call.
- `planner_get_project_overview` (read) — the whole WBS tree in one response: per task id, WBS, name, duration, early dates, progress, critical, and the outgoing relations with their relation id.
- `planner_list_tasks` (read) — tasks with filters (critical, status, date window, tasks without relations, tasks with or without external relations) and paging. An external relation counts as a relation, also when it is on the phase above.
- `planner_get_task` (read) — one task in detail: dates, float, progress, constraints, deadline, calendar, assignments, predecessors and successors, interruptions, and the external relations: the task's own links and those of the phase above, with the anchor and the source. For an IFC file with a building model (experimental setting on) also the linked building elements, as in the *Properties* panel: how many, how many of them are not in the file, and per link input or output with the GlobalId.
- `planner_get_critical_path` (read) — the critical tasks with their total float, and the relations that drive the path. Optionally per page (`limit`, `offset`).
- `planner_list_resources` (read) — resources with capacity, rate, calendar, crew, availability and a summary of their assignments. If a resource comes from a library, it shows which fields are fixed.
- `planner_get_resource_histogram` (read) — load against capacity per resource, per day, week or month (week by default). With no window and no resources it gives a summary per resource; with a window or resources it gives the full series and the tasks that cause an overallocation.
- `planner_get_calendars` (read) — all calendars with their full definition and how many tasks and resources use them.

## Read: baselines and variance

- `planner_list_baselines` (read) — the saved baselines and which one is active.
- `planner_compare_baseline` (read) — the current plan against the active baseline: only the tasks that differ and the difference in project end, in working days with one decimal (working time on the current project calendar). Optionally per page (`limit`, `offset`). Without an active baseline it refuses.
- `planner_analyze_delay` (read) — delay analysis against the active baseline: the difference in delivery and the critical tasks that have moved. Optionally per page (`limit`, `offset`). Without an active baseline it refuses.

## Tasks and structure

- `planner_add_tasks` (change, bulk) — create tasks, including a nested WBS in one call. Each task gets its own temporary name (`tmp-…`) so a child can refer to its parent. Without a duration a task gets 5 working days. A milestone has duration 0. All tasks of one call succeed together or fail together.
- `planner_update_tasks` (change, bulk) — change fields of existing tasks: name, description, duration with unit (days or hours), duration type, work category, milestone, mandatory, priority, constraint, deadline, calendar and task type. Also a progress path: percent complete, actual start and actual finish. Any other key is refused with a reason. Progress needs a project status date: without one the tool refuses the progress per task. If a task without an actual start has a planned start after the status date, the MCP client has to pass `actualStart`.
- `planner_delete_tasks` (change) — delete tasks, including their whole subtree, relations and assignments. The response names exactly what went with them.
- `planner_move_task` (change) — put a task under another parent, with a position. A circular reference or putting a task under itself is refused.
- `planner_set_task_splits` (change) — set the interruptions of one task: after how many working days (or working hours) of work, and how many working days (or working hours) of pause. An empty list lifts all interruptions. See [Splitting a task](docs://howto-taak-splitsen).

## Relations

- `planner_add_dependencies` (change, bulk) — create relations with a type (`FS`, `SS`, `FF`, `SF` or the long form) and lag, for example `+2d`.
- `planner_update_dependencies` (change, bulk) — change the type, lag, predecessor or successor of an existing relation, by relation id. That is one step, instead of deleting and creating again.
- `planner_remove_dependencies` (change, bulk) — delete relations by relation id.
- `planner_refresh_external_links` (change) — refresh the anchors of the external relations from their source files, like *Refresh all external relations* in the app. The tool reads every source file once, without opening it as a document, and sets all new anchors in one step. Only sources inside your home folder. A link without a path is refreshed only when the same source project is read through another link. The answer says for each source file whether it was read, and which anchors changed. See [External relations to another project](docs://howto-externe-relaties).

## Project and calendars

- `planner_update_project` (change) — name, description, author, company, start date, end date, status date, progress mode and the project default for the task type. The start date is the anchor for new tasks. If the MCP client sets it later, only loose tasks move along (without a predecessor and without a constraint that sets a lower bound, such as *Start no earlier than*) and the response reports how many as `anchorsClamped`; the rest of the schedule stays put, see [New project and Project settings](docs://ref-projectinfo). The status date is not a label but the reference date of the calculation: on a schedule without progress, everything moves along. It is your reference date: an MCP client should only set it at your request, and only when there is real progress to record. The tool description and the skill *progress-update* say so too. The app does not enforce it: the tool sets every valid status date the MCP client sends. The end date is metadata only. If the MCP client sets the project default to *Fixed work*, the tasks that follow the default become tasks in hours: a task of 5 work days becomes 40 hours and the dates stay the same. The response lists those tasks in `hourMeasureTaskIds`.
- `planner_move_project` (change) — move the whole existing schedule to a new start date. The calendars do not move along, so the end can jump by a different number of days than the start. Baselines stay, unless the MCP client explicitly has them move too. See [Moving a project](docs://howto-project-verplaatsen).
- `planner_update_calendar` (change, bulk) — change or create calendars: working days, working hours, break, hour bands, holidays (generate for a country and region, or specify literally) and working exceptions. Generating for an existing calendar covers the year before the project start through the year after the later of the entered and calculated project end dates. With neither end date known, and always when creating a calendar, the span runs through three years after the start year. It cannot change which calendar is the project calendar.

## Resources and units

- `planner_manage_resources` (change, bulk) — create, change or delete resources: name, type (labor, equipment, material, subcontractor, crew or cost), description, maximum units, cost per hour, unit, calendar, crew and availability over time. It refuses to delete a resource that has assignments until the MCP client confirms explicitly. For a resource from a library, name, type, description, hourly rate and unit are fixed.
- `planner_manage_assignments` (change, bulk) — add, change, move or remove assignments: units per working day, curve and remaining work, or for a cost resource only a fixed amount (`costAmount`). Only on a leaf task (a milestone only takes a cost resource), and the same resource only once per task. What a change in units does to the duration depends on the task type of the task, as in [Choosing a task type](docs://howto-werkregel-kiezen).
- `planner_level_resources` (change) — level overallocation. Within the float by default, so the end date stays; with `constrainToFloat: false` the end may move. With a dry run the MCP client first gets a preview without changing anything. It skips material. See [Resolving overallocation](docs://howto-overbezetting-oplossen).
- `planner_clear_leveling` (change) — clear all leveling delays.

## Managing baselines

- `planner_save_baseline` (change) — save the current schedule as a baseline and make it active straight away. It recalculates stale dates first. Cannot be used in a script.
- `planner_activate_baseline` (change) — make a baseline active, or none at all.
- `planner_rename_baseline` (change) — rename a baseline.
- `planner_delete_baseline` (change) — delete one baseline. If it was the active one, the last remaining baseline becomes active, or none if nothing remains.

## Undoing

- `planner_undo` and `planner_redo` — undo or redo one step in the active document. The history is the same as yours. The response says whether anything was really reverted.

## Documents and files

- `planner_list_documents` (read) — all open documents with title, whether they are active and modified, the number of tasks, the project start and the calculated end.
- `planner_new_document` — a new, empty document in its own tab, without the *New project* window.
- `planner_duplicate_document` — copy the active document to a new tab, for a what-if or a tender variant. The copy is detached and has no file path. The copy shows as unsaved. There is no tool to close a document: you close a variant yourself.
- `planner_switch_document` — make another document active. Also the way to confirm, after you switched tabs, which document the MCP client works on.
- `planner_import_schedule` — open a schedule file from disk as a document: `.ifc`, `.xml` (Primavera P6 or MS Project, recognized by content), `.csv`, `.xer` and `.mpp` (MS Project 2010 through 2021). Nothing is merged with the current plan. The file opens in the active tab if that is empty and unchanged, otherwise in a new tab. A CSV has no calendar, so dates can shift. Only inside your user folder. After a CSV, XML or `.mpp` import the document has no save target; only an IFC takes over its path. An IFC from an older version of the app is converted to calculation in minutes on opening, like in the app. If tasks get a different start or finish, the response gives the number of tasks and the largest shift.
- `planner_export_ifc` — write the active document as an IFC file, in the IFC schema of the project (default IFC 4.3 ADD2). Only inside your user folder, and an existing file is only overwritten on explicit request. If the document was opened in a schema the app cannot write (such as IFC2X3), the tool refuses to write over that file itself, including a case variant or link to the same file. If the tool cannot establish that an existing target is a different file, it also refuses. This includes Windows, where the file layer provides no file ID. Choose a new file name, or save in the app yourself and answer the schema question. The project stays unsaved: an export is not a *Save*. Export leaves the document's save target and open schema question unchanged.

## Guide and source provenance

- `planner_get_planning_guide` (read) — the English guide for MCP clients (planning principles, with the tools for each principle), the two skills *goed-plannen* (setting up a schedule) and *progress-update* (updating progress), or everything. Choose with `part`: `guide`, `skill` (both skills) or `both`; `both` by default. Returns, for each skill, the places where it belongs and the download addresses. The parameter `language` is still accepted for older MCP clients, but the text is always English. Does not touch the schedule.
- `planner_inspect_xer_provenance` (read) — inspect the retained source semantics of an opened Primavera P6 file (`.xer`): what the file contained, with counts of the import and diagnostics. Free-text fields from the file stay invisible by default; the MCP client has to ask for them explicitly. Resource names also stay hidden by default, because a P6 resource is usually a person; the resource codes stay visible. The MCP client must ask you for permission before it requests the names, because they then go to the AI provider. Cannot be used in a script.

## The script

- `planner_batch` — run a script of at most 100 steps as one change: one undo step, one recalculation, one backup. If a step fails structurally, the whole script is rolled back and the response says per step what was carried out, failed or not reached. A refusal of one item inside a bulk step is not a structural failure: that item stays out and the rest is carried out. An error with code `CYCLE` rolls back the whole script. The refusals are at the top of the response, under `rejections`. Temporary names (`tmp-…`) from `planner_add_tasks` apply in later steps. Not allowed as a step: `planner_batch` itself, undo and redo, the document and file tools, `planner_save_baseline`, `planner_get_planning_guide` and `planner_inspect_xer_provenance`. A script is not a programming language: there are no variables, conditions or loops.

## When a tool is refused

The MCP client then gets a response with an error code and an explanation.

- `PAUSED` — *Pause* is on.
- `READ_ONLY` — *Read-only* is on.
- `DIALOG_OPEN` — a dialog is open. That counts for reading too, except for `planner_get_planning_guide`. The response names what is open by its internal name, for example `showTaskDialog`.
- `DOC_DRIFT` — you switched tabs while the MCP client was working. It has to confirm with `planner_switch_document` which document it works on.
- `VALIDATION` — the arguments do not match the schema, or the requested change is not allowed. The response almost always names the field that was wrong, and often what is allowed, such as the valid values.
- `NOT_FOUND` — an id or document does not exist.
- `CYCLE` — the change would create a circular reference. Everything in that call is rolled back.
- `SCOPE` — the file path lies outside your user folder.
- `BACKUP_FAILED` — the backup before the change failed; the change was not carried out.
- `INTERNAL` — an unexpected error while running a tool, for example a file operation that failed. The response gives the original error message.
- `STALE_PRECONDITION` — is part of the bridge's contract, but none of the current tools returns this code.

The bridge handles requests strictly one at a time. A request that sat in the queue longer than 110 seconds is no longer carried out by the app: the client has already received a time-out, and carrying it out would change things twice on a retry. A call that takes longer than 120 seconds gets a time-out from the bridge.

## What the MCP client cannot set

Per task the MCP client cannot set: hammock, manual scheduling, a second constraint, notes, color, activity codes, custom fields, external links and a leveling delay by hand. The app calculates the WBS code itself. At project level it cannot change the calculation profile and the calculation options. Settings, theme, language, extensions and updates are out of reach, and so is the resource library. It has no reports, layouts, filters or view either. The resource library applies to all your projects and falls outside *Undo*; that is why the MCP client cannot change it.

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
