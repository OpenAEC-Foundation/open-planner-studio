# Features

Open Planner Studio is a complete construction-planning application. Its core planning, editing,
reporting and project-file workflows are available in both the desktop app and browser.
Platform-specific features and limitations are called out below, including the desktop-only MCP
bridge and automatic updates.

## Scheduling

- **Critical Path Method (CPM)** — automatic calculation of early/late start and finish dates, total and free float, and the critical path.
- **Calculation shifts** — after Calculate (F5), see which tasks moved and why, inspect the project-finish change and restore the previous dates while that calculation is still the latest change. See [Why a task shifts](docs://uitleg-verschuivingen).
- **Work Breakdown Structure (WBS)** — a hierarchical task structure with collapsible summary tasks.
- **Relations** — Finish-Start, Start-Start, Finish-Finish and Start-Finish dependencies, each with a
  lag or lead in work days; relations can attach to milestones, ordinary tasks and summary tasks. A
  relation on a summary task is applied to each of its leaf tasks. A task cannot be linked to itself
  or to its own summary (ancestor); a relation on a summary without any leaf tasks is flagged as
  *no effect*.
- **External project links** — use anchor dates from another project file, an optionally enabled open document, or a project on the hosting site. Review changed anchors before accepting a new source version, inspect their origin and find projects that depend on your schedule. See [External relations to another project](docs://howto-externe-relaties).
- **Dependency editing** — link selected tasks in the order you selected them with Ctrl+F2, assign predecessors or successors from the right-click menu, add several together, and see predecessors and successors as separate lists. Step through the dependency chain and return to previously visited tasks. Dissolve reconnects neighbouring tasks when removing an activity; summary handling is configurable. See [Adding relations](docs://howto-relaties-leggen).
- **Manual scheduling** — mark a task or a selection as manually scheduled from Planning › Scheduling mode, the right-click menu, the Properties panel or a table column. The task keeps its dates while successors still calculate from them; brackets mark it in the Gantt, and MS Project XML reads and writes the setting. See [Manually scheduling a task](docs://howto-handmatig-plannen).
- **Constraints** — start/finish constraints (such as Start No Earlier Than) for permits, deliveries and fixed dates.
- **Milestones** — start, finish and mandatory inspection milestones. A series of milestones directly below each other collapses into one row; milestones on the same day share one diamond.
- **Baselines & progress** — capture baselines and track progress against them. Compare the active baseline and two earlier baselines together in the Gantt and in print. Actual dates may lie after the status date, with a warning until the status date catches up, and an *Expected finish* lets a running task finish on a set day.
- **Calculation profiles** — one scheduling engine, three schools: Primavera P6, Microsoft Project and
  Open Planner Studio. A profile is a named set of conventions (per project, switchable, with custom
  profiles as templates); the file's own calculation options stay per project. Under Primavera P6,
  unstarted *As Soon As Possible* activities follow their logic; *Keep the planned start from the file*
  makes the planned start their earliest start.
- **Dates as recorded** — when the app's own calculation differs from what a P6 or Microsoft Project file
  recorded, you can show the recorded dates instead and compare.
- **Working back from an end date** — start a new project from its delivery date only, let the app propose a start date by calculating backwards, or check an existing schedule against its end date and see which task drives the finish. See [New project and Project settings](docs://ref-projectinfo).

## Calendars

- **Work calendars** — configurable working days, start and finish times, breaks, holidays, the construction industry's collective holiday, and inspection moments.
- **Holiday generator** — national and regional sets for the Netherlands, Germany, Belgium, France, the United Kingdom, Austria, Switzerland, the United States (federal holidays with observed dates), Canada (per province or territory, or federal), Bolivia, Mexico (LFT art. 74, plus an optional construction set), Spain, Italy, Poland, Portugal, Czechia, Sweden, Denmark, Norway and Finland. Check the generated set against the project's actual working arrangements.
- **Resource calendars** — per-resource availability.
- **Days and hours** — hour planning is always available. Mix day and hour measures, including fractional days, on one time axis in minutes. Tasks can follow each other within a work day; the calendar and scheduling profile determine how the measure is counted. Convert a whole selection to days or hours in one step.
- **Contract weeks** — optionally show contract weeks (C1, C2, …) below the calendar weeks in the Gantt chart and its print, counted from the project start or a fixed contract date.

## Resources

- **Companies** — under *File › Companies* each company keeps its resources, calendars, company
  details, logo and contact details, shared by the projects linked to it; a project shows what it
  actually uses, with per-item provenance (from the company, project-only, or orphaned). See
  [Using the resource library](docs://howto-resourcebibliotheek-gebruiken) in the manual.
- **Assignments** — assign resources to tasks, with time-phased max-units availability.
- **Cost resources** — assign fixed amounts to tasks or milestones without work hours or capacity. The resource panel totals the amounts; IFC preserves them, while MS Project and P6 exports explicitly report their omission. See [Assigning a fixed amount](docs://howto-vast-bedrag-toekennen).
- **Task types and work** — a work rule per task (fixed duration and units, fixed duration and
  work, fixed work, fixed units — the MS Project task types and P6 duration types) decides which
  corner of work = remaining duration × units moves when you edit another; remaining work per
  assignment is editable in hours. Choose the project default in Project settings; an explicit
  choice also controls the corresponding field visibility. When the hours of other resources on a
  task change, a notice lists them, with Undo. See [Choosing a task type](docs://howto-werkregel-kiezen) in the manual.
- **Histogram & leveling** — a resource histogram plus automatic leveling options, including
  leveling priority per task and leveling within slack only.
- **Utilisation** — for the open projects linked to the same company, a cross-document view by
  day, week or month of where each company resource is booked and where the combined booking
  exceeds its capacity. Pick a shortage day to see the tasks involved and open one in its own project. See [Using the occupancy overview](docs://howto-bezettingsoverzicht-gebruiken) in the manual.

## Views & editing

- **Interactive Gantt chart** — a Canvas timeline paired with an accessible DOM task grid: drag & drop (including reordering or
  reparenting tasks by dragging their row vertically), zoom, a compressed working-days axis, week
  numbers and day names in the header, dependency arrows and hit-testing.
- **Open by dropping files** — drop supported planning files into the window to use the normal guarded file-open route. On the desktop, a file passed at start-up or to a running app opens the same way.
- **Table view** — a spreadsheet-style editor over the same model: one click selects a cell; use
  F2, Enter or typing to edit it, and double-click a drop-down cell to open its list. Arrow keys and
  Tab/Shift+Tab navigate cells, while Alt+Left and Alt+Right outdent and indent tasks.
- **Date picker** — date fields and date cells open the app's own calendar with week numbers and keyboard control; typing a date keeps working. See [Entering a date](docs://howto-datum-invoeren).
- **Work-category colours** — colour bars by work category; each custom category gets its own free colour in the Gantt, print and legend.
- **WBS levels** — colour bars by level of the task tree, and limit a layout or filter to the first levels.
- **Paste from a spreadsheet** — paste rows from Excel or another list on the *New task* row to create tasks in one step. See [Adding tasks and milestones](docs://howto-taken-en-mijlpalen-toevoegen).
- **Table columns** — automatic content-based sizing, remembered manual widths and a Calendar days column alongside working durations. Click a column header to sort, Shift+click to add a sort level; the WBS tree stays intact within each phase. See [Adjusting table columns](docs://howto-tabelkolommen-aanpassen).
- **Layouts** — saved views with filter, grouping and sorting, including the built-in *Hide completed* layout. See [Creating and using a layout](docs://howto-layouts-gebruiken).
- **Date markers** — optionally mark actual dates with `A` and constraint dates with `*` in the Start and Finish columns and the table reports; *Automatic* turns them on under the Primavera P6 profile.
- **Context menus** — right-click tasks for quick actions.
- **Office-style ribbon** — tabs for Start, Planning, Resources, View, Settings, Table, IFC,
  Report and (once enabled) MCP, plus a Backstage file menu. Relation actions are available from the
  task groups instead of a separate Relations tab.
- **Multi-document** — work on several projects at once and switch between them; the project overview shows each project's progress at its status date.
- **Schedule variants** — try changes in an independent copy, then use it as the main schedule after a full backup of the original. See [Working with several projects at once](docs://howto-meerdere-projecten).
- **Progress sheets** — exchange progress as Excel, compare the returned sheet with its export snapshot and the current plan, and resolve conflicting changes before applying them.

## IFC & interoperability

- **IFCX and IFC 4.3** — a new schedule and every import save as IFCX; an opened IFC (buildingSMART)
  stays IFC. There is no separate project format.
- **Planning IFC and building models** — open an IFC that also holds a building model or data from
  other programs, and keep that content through Save, Save As and export, with source-aware
  recovery. Files with a building model open up to 300 MB, with a warning above 150 MB that saving
  may run out of memory.
- **IFCX** — open and save schedules as `.ifcx` files, choose IFC or IFCX in desktop Save As, and
  save into another program's IFCX file while keeping its building model and everything else it
  wrote. One file can hold several schedules, each opened in its own tab.
- **Import/export** — CSV, Microsoft Project XML and Primavera P6 XML adapters, experimental
  Primavera P6 XER export, and read-only opening of native Microsoft Project `.mpp` files. P6 XML
  and XER export show explicit loss notices; save the editable project as IFCX or IFC. An imported
  original `.xer` travels inside the IFCX or IFC file as a source archive. CSV and MS Project XML keep custom text columns.
- **Weekly lists** — compare a client's CSV or Excel list with the open schedule by a key such as a
  project number, choose which changes to apply and undo the update in one step. See
  [Updating the schedule from a weekly list](docs://howto-weeklijst).

## MCP clients

- **Model Context Protocol server** — enable the MCP connection and start the bridge: an MCP
  assistant connects to the project you have open, reads it and edits it live, with every change
  visible immediately and undoable with Ctrl+Z.
- **Two tools, the app's own commands** — `planner_command_search` finds commands by keyword and
  `planner_command_run` runs them. Every button, shortcut and menu item runs such a command, and an
  assistant can use most of them: reading, scheduling, resources, the company library, calendars,
  baselines, documents and reports. See [Commands for an MCP client](docs://ref-ai-tools).
- **Batches** — one call runs from 1 to 500 commands; everything it changes in a document lands in
  your undo history as a single step.
- **Safety controls** — pause, read-only mode, automatic per-document backup before the first
  change, and an activity log of every call. The commands of the AI tab and most app-wide settings
  stay out of reach.
- **Access for AI** — under *Settings › Advanced* in the desktop app: whether an AI may use the app,
  what happens when it asks while the app is closed, and the folders it may open from and save to.
- **Desktop only, off by default** — the bridge runs in the desktop shell; it can optionally start
  automatically with the app.
- **Local MCP clients** — choose MCP → Connect for a standard stdio setup, a client-specific
  configuration or direct Streamable HTTP. The MCP ZIP and the Claude Desktop extension share
  the same server. It finds the running bridge automatically; when the app is closed, *Access for
  AI* decides what happens.
- **Headless MCP server** — developers can build the same tools as a standalone Node program,
  with stdio or authenticated loopback HTTP transport and file access limited to a working folder
  (`--root`) or otherwise to the folders of *Access for AI*.
  See [the headless MCP documentation](https://github.com/OpenAEC-Foundation/open-planner-studio/blob/main/docs/headless-mcp.md).

## Reporting

- **Progress curve** — planned, early, late and approximate actual S-curves with progress indicators and risk tasks, weighted by work days or by cost. The actual curve is reconstructed from current progress, not a stored daily history.
- **Report workspace** — five steps follow the Gantt paper: tasks and grouping, columns, bars and timeline, page, and header and footer. Use all tasks, the selected tasks, the current view or a layout, apply layout columns and bar options explicitly, and open the right step from the paper. Fill each header and footer box with a project field, short text or an image, and choose what the legend explains. A custom period limits the Gantt print to a date range. A Resource diagram layout shows resource bands.
- **Table reports** — Look-ahead, Critical, Progress report, Resource assignments and WBS summary can show all tasks, the tasks of the current view or those of a layout. The WBS summary shows planned cost per work package; baseline variances are in work days with one decimal, counted in working time.
- **House style** — a logo and contact details set once per company under *File › Companies*, used by the projects linked to that company and their files, and shown in the Gantt report header and footer. Copy the house style of another IFC or IFCX project. See [Setting up a house style](docs://howto-huisstijl-instellen).
- **Paper sizes** — ISO A and B, US (ANSI, such as Letter and Tabloid) and US architectural formats.
- **Live print preview** — choose columns, dates beside bars, repeating headers and page scale. Settings are remembered between sessions and shared across open windows. The preview draws the sheets in view; PDF export recalculates stale schedules first.
- **Report fonts** — five bundled families include monospace Liberation Mono. Supported TrueType fonts from this device or a file can be embedded in the PDF, subject to embedding permissions. See [Making and printing a report](docs://howto-rapport-maken-en-afdrukken).
- **Vector PDF export** — stays crisp at any zoom level and keeps text selectable and searchable, for
  Latin, Cyrillic, Greek, Arabic and Persian text; Chinese/Japanese/Korean text is vector when a font
  extension is installed and otherwise falls back to a raster image.

## Platform & experience

- **Desktop & browser** — Windows, macOS and Linux desktop builds (Tauri 2) plus a full-featured browser version, which you can also host yourself from a Docker image. See [Installation](Installation).
- **Site hosting** — integrated file versions and preferences, live host language and theme changes, and planning tools for the hosting site’s assistant. In the OpenAEC SuperCloud, *Tasks to the site* keeps the schedule's tasks with a project in ERPNext.
- **macOS integration** — native window controls and translated menus share the app's document and pending-input guards. See [macOS window and menu bar](docs://ref-macos).
- **Searchable settings** — one settings panel with search, eight groups, preview pictures and a reset button for every changed setting. See [Settings](docs://ref-instellingen).
- **Background saving** — the IFCX or IFC file is computed in the background and the status bar shows *Saving…*, *Saved* with the time, or *Unsaved*; closing waits for a running save.
- **System-aware appearance** — optionally follow the operating system or browser light/dark colour scheme, including live changes while the app remains open; High Contrast stays an explicit choice.
- **Auto-save & crash recovery** — recovery snapshots are written about every ten seconds and can
  restore open work after an unexpected close. For an existing saved IFCX or IFC file, you can separately
  opt in to writing changed work back to that same file on the same interval, per project or by
  default for every project you create or open.
- **Automatic updates** — the desktop app updates itself where the install type supports it, and
  shows a one-off "you've just been updated" summary the first time you reopen it afterwards.
- **29 languages** — Nederlands, English, Français, Deutsch, Español, 中文, Italiano, Português, Português (Brasil), Polski, Türkçe, العربية, 日本語, 한국어, فارسی, Русский, Українська, Čeština, Slovenčina, Српски, Hrvatski, Български, Magyar, Română, Svenska, Norsk bokmål, Dansk, Suomi and ລາວ, including right-to-left layout for Arabic and Persian. The in-app manual is available in 28 of them, with its own language picker independent of the interface language; with Português (Brasil) as the interface language it opens in Português; an article that is not yet translated shows the English text with a short notice.
- **Extensible** — a frontend extension system for importers, ribbon buttons, PDF fonts and more. Catalog extensions can be updated from *File › Extensions*, and verified official ones such as the tutorials update at startup. See [Extensions Authoring](Extensions-Authoring).
