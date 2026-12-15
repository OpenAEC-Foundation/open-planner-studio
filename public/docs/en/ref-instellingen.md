# App settings

Every setting of the app: what it does, its starting value, what changes and where you find it. For the calculation options of a project (calculation profile, critical definition) see [Calculation options and conventions](docs://ref-rekenopties-en-conventies): those belong to the project file, not to the app.

## Where to find them and how they work

The settings panel is in three places, and everywhere it is the same panel: the gear at the top of the window, *Settings › Project › App settings* and *File › App settings*. On the left are the groups *Appearance*, *Formats*, *Timeline*, *Workspace*, *Scheduling*, *House style*, *Notices*, *Advanced* and *About*. For each setting below, the group name opens the settings at exactly that setting.

**Search.** Type part of the name, a word from the explanation or a term from MS Project or P6, such as *Task Type*, in the search bar at the top. You then see the matching settings from all groups, under a heading per group. In the window the cursor is in the search bar straight away. / or Ctrl+F puts it back there, and Escape clears the search. A setting that does nothing right now, such as *Screen division* outside the *Position* mode, is greyed out in the search results, with the reason below it.

**Changed and reset.** When a setting differs from its starting value, a dot appears before its name and a button on the right resets the starting value. The button *Changed only* shows only those settings; the number after it is how many there are. *Language* does not count: there is no starting value for it that applies to everyone. For *Theme* the starting value is *Dark*; when Open Planner Studio runs embedded in a website, it is the theme of that website.

**Pictures.** For some settings each choice is a picture with its name below. Click a picture to make that choice. The picture shows what changes in the app, for example where the document tabs go or how a bar is drawn around a break.

A change takes effect immediately. There is no *Apply* button and no *Cancel*.

**App-wide, not per project.** All settings in this article apply to all your projects and belong to this device. The app keeps them in the storage of the app or of your browser, not in the project file. Someone else opening your file therefore sees their own settings. A browser whose storage you clear starts again with the starting values.


## Appearance

**Theme** — the colour scheme of the interface. Choose from *Dark*, *Light* and *High Contrast*. Default: *Dark*. Effect: the colours of the whole interface, including the Gantt and the histogram. Where: [Appearance](settings://theme).

**Follow system theme** — lets the colour scheme of your operating system decide. Default: off. Effect: the app is *Light* or *Dark*, depending on your system; the three theme cards are then switched off. *High Contrast* does not follow your system: you pick it yourself. If you switch this off, the theme that was on screen at that moment stays. Where: [Appearance](settings://theme), under *Theme*.

**Language** — the language of the interface. Default: the language of your browser or system if the app knows it, otherwise English. Effect: all texts in the app; the languages are sorted by their short code. Arabic and Persian mirror the interface from right to left. You set the language of the Help articles separately, under *Documentation language* in *File › Help*. Where: [Appearance](settings://language).

**Font** — the font of the whole interface. Choose from *Default*, *System*, *Serif* and *Monospace*. Default: *Default*. Effect: headings and text in the window, and the text in the Gantt and the histogram. A web app does not follow your system font by itself; that is why you choose it here. Where: [Appearance](settings://fontFamily).

**Text size** — scale of the interface. Choose from 90%, 100%, 110% and 125%. Default: 100%. Effect: the text and layout of the ribbon, the panels and the dialogs get larger or smaller, and the row height of the table and the Gantt scales along. There is no choice above 125%, because button labels in the ribbon then break over several lines. Where: [Appearance](settings://fontScale).

## Formats

**Date format** — how dates appear in the app. Choose from *dd-mm-yyyy*, *mm-dd-yyyy* and *yyyy-mm-dd*. Default: *dd-mm-yyyy*. Effect: dates in the table, the dialogs, the reports and the print, and the order of the three boxes in a date field. Files and calculations do not change: only the display. Where: [Formats](settings://dateNotation).

**Time format** — how clock times appear in the app. Choose from *24-hour (13:00)* and *12-hour (1:00 PM)*. Default: *24-hour (13:00)*. Effect: the times in the calendar window, the date and time of tasks in hours (table, splits, messages) and the *Hour* timescale in the Gantt. In a time field you may type either form: *13:00*, *1300*, *13*, *1:00 PM* or *1 pm*. Midnight as the end of the day is *24:00* or *12:00 AM*. Files and calculations do not change: they stay 24-hour. Where: [Formats](settings://timeNotation).

**Date markers** — whether a marker follows the dates in *Start* and *Finish*: `A` for an actual date, `*` for a date with a constraint. Choose from *Automatic*, *Always on* and *Off*. Default: *Automatic*, which is on for a project with the *Primavera P6* scheduling profile and off otherwise. Effect: the task list, the table on the *Table* tab and the table reports (screen and PDF, with the legend as a footnote). Only the display changes: copying, exporting and the file keep only the date. Each marker explained: [Date markers](docs://ref-tabelkolommen#date-markers). Where: [Formats](settings://dateMarkers).

**Duration display** — in which unit the duration of a task is shown. In the OPS profile the choices are disabled, with the reason below them: each task shows its own unit. Under P6 and MSP the choice is active. Choose from *Automatic (native unit per task)*, *Always days* and *Always hours*. Default: *Automatic (native unit per task)*. Effect: the duration and the remaining duration in the task grid, the Properties panel, the bar labels of the Gantt, the tooltip, the print and the reports, and the lag of relationships. With *Automatic* a day task shows days, an hour task shows hours, and a calculated phase the project's *Default measure for new tasks*. Exception: the WBS summary always shows a phase in work days, also in a project with the hour measure. With *Always days* or *Always hours* everything is in that one unit: the app converts using the hours per day of the task calendar, for example `2.25d` for a task of 18 hours at 8 hours per day, rounded to two decimals. The pieces and gaps of a split task follow the choice only for a task that counts in hours: with *Always days* they show in days. A task that counts in days always shows its pieces and gaps in workdays, in the Properties panel and in the Gantt, also with *Always hours*, because each workday is one step of the split, however long it is. A value you type in a split field is rounded to the nearest whole hour or workday of the task; a pause greater than zero stays at least one step, and `0` removes the pause. A lag converts using the hours per day of the calendar that the scheduling option for lag chooses, or 24 hours for elapsed time. Only the display changes; the task and the relationship keep their own unit. If you leave a shown lag unchanged, or type the same value in another way, the stored value stays. An empty field or `0` without a sign removes the lag, also when it shows as `+0d` or `-0d`. Clock times next to a date stay. Where you see and choose the unit per task is described under *Allow mixed day/hour planning*. Where: [Formats](settings://durationDisplay).

**Week starts on** — the first day of the week. Choose from *Monday* and *Sunday*. Default: *Monday*. Effect: the week layout and week numbers of the time scale in the Gantt and in the reports (the Gantt chart print), the order of the weekdays in the *Calendars* window, and the first column and week numbers of the calendar at a date field (see [Entering a date](docs://howto-datum-invoeren)). Where: [Formats](settings://weekStartDay).

## Timeline

**Show only working days** — compresses the timeline axis. Default: off. Effect: weekends and holidays from the project calendar are skipped, so a task of 5 working days is exactly 5 columns wide. When off, the Gantt shows the non-working days of the project calendar in grey, also under a task with a calendar of its own; a block of holidays three days wide or more gets its name, for example *Bouwvak (Noord)*. When on, those grey days and names are gone. The shortcuts for *Jump to today* and *Fit to project* then also count in working days. The report has its own checkbox with the same name, which is independent of this setting. Where: [Timeline](settings://compressNonWorkdays).

**Show quarter-hours when zoomed in far** — an extra fine time scale. Default: off. Effect: you can zoom in further and the hour scale gets an extra quarter-hour row. Dragging an hour bar can then snap to quarter-hours instead of whole hours. Where: [Timeline](settings://quarterHourZoom).

**Task bars at interruptions** — whether an hour task is drawn in blocks. Choose from *Never split*, *Split when selected* and *Always split*. Default: *Split when selected*. Effect: the bar of an hour task is then drawn per working block instead of as one continuous block. *Split when selected* does that only for the selected task. It only concerns hour tasks; a task that is really split (with *Split task*) shows its interruption regardless of this setting. Where: [Timeline](settings://barSplitMode).

**Scroll and zoom** — what the scroll wheel does over the Gantt. Choose from *Position*, *Keys* and *Zoom + drag*. Default: *Zoom + drag*. Effect: with *Zoom + drag* the wheel zooms around the cursor, Shift+wheel scrolls through the rows, you pan the timeline by dragging the background and Ctrl+drag (Cmd on a Mac) draws a selection box. With *Position* the function of the wheel depends on where your cursor is; Ctrl+wheel always zooms and Shift+wheel always scrolls horizontally. With *Keys* you choose yourself which key does what. The choice also applies to the second timeline of the split view. Where: [Timeline](settings://scrollMode).

**Screen division** — where the cursor is for which function. In the group it only appears in the *Position* mode; a search shows it greyed out. Choose from *Left/right*, *Top/bottom* and *Top-right corner*. Default: *Left/right*. Effect: with *Left/right* the wheel scrolls vertically over the left half and horizontally over the right half. With *Top/bottom* the wheel scrolls horizontally over the top 30% (near the time scale) and vertically below it. With *Top-right corner* the wheel scrolls horizontally in the top-right quadrant and vertically in the rest. Where: [Timeline](settings://positionDivision).

**Mouse wheel per key** — which key belongs to which wheel function. In the group it only appears in the *Keys* mode; a search shows it greyed out. For each function you choose from *Scroll*, *Ctrl + scroll* or *Shift + scroll*. Default: *Vertical* is *Scroll*, *Zoom* is *Ctrl + scroll* and *Horizontal* is *Shift + scroll*. Effect: if you pick a key that is already in use, it swaps with the function that had it. Where: [Timeline](settings://modifierMap).

## Workspace

**Document switch style** — how you switch between open projects. Choose from *Horizontal tabs*, *Vertical tabs* and *Pill*. Default: *Horizontal tabs*. Effect: *Horizontal tabs* puts a tab bar under the ribbon; *Vertical tabs* a project bar on the left; *Pill* a small project button in the title bar. Where: [Workspace](settings://documentChrome).

**Switch tabs with the mouse wheel** — whether the mouse wheel over the ribbon (tabs and buttons) switches tabs. Default: on. Effect: on makes wheel down go to the next tab and wheel up to the previous one. Off makes the wheel do nothing there. Where: [Workspace](settings://ribbonWheel). See [The ribbon, tab by tab](docs://ref-lint).

**Auto-fit columns** — the column widths of the task table follow their content. Default: off. Effect: every column fits its width to the values in that column, after opening and after each confirmed edit. A long column header is then cut off. If you drag a column yourself, it keeps your width until you double-click the column edge. Where: [Workspace](settings://autoFitColumns). See [Adjusting table columns](docs://howto-tabelkolommen-aanpassen).

**Turn on AutoSave by default** — enable AutoSave for projects you create or open from now on. Initially off. Open tabs keep their current setting. Find it in [Workspace](settings://autoSaveByDefault). See [Turning on AutoSave](docs://howto-automatisch-opslaan).

## Scheduling

**Enable construction mode** — construction-oriented starting values for new projects. Default: on. Effect: on gives a new project the calendar *Bouwkalender NL* with the Dutch public holidays, lets you choose a builders' holiday when generating holidays, offers the phasing templates *Residential construction* and *Commercial / renovation* and gives new tasks the work category *Construction*. Off gives the calendar *Standaardkalender* without holidays, only the template *Empty* and the work category *Other*. A new task under a parent task that has a work category takes over that work category first; *Construction* or *Other* applies after that. Existing tasks and calendars do not change. Where: [Scheduling](settings://constructionMode).

**Calculate automatically** — recalculates the schedule as soon as it is out of date. Default: off. Effect: off means you press *Calculate* (F5) yourself. On makes the app recalculate the schedule within a fraction of a second after a change to tasks, relations or calendar. During a drag gesture or while you type in a field, the app waits and calculates once when you are done. After a failed calculation it only calculates again once you have changed something. Where: [Scheduling](settings://autoCalc).

**Use task types** — the task type and work fields in the app. Default: off. Effect: on shows the *Task type* field on a task and the work column for the assignments, and makes the table column *Task type* available. Off hides them; duration and units stay and the work follows. A project that already contains task type or work data, for example from an `.mpp` or `.xer` file, always shows them, even if the setting is off. Where: [Scheduling](settings://taskTypes). See [Choosing a task type](docs://howto-werkregel-kiezen).

**Allow mixed day/hour planning** — whether you choose the unit per task. Default: on. Effect: on shows the *Duration unit* drop-down next to the duration of every task. Off hides that drop-down. Where: [Scheduling](settings://mixedDayHour). See [Plan a task in hours](docs://howto-taak-in-uren-plannen).

**Dissolve on a summary task** — what *Dissolve* does with a summary task. Choose from *The whole phase, with subtasks* and *Only the summary row*. Default: *The whole phase, with subtasks*. Effect: the whole phase removes the summary task with all its subtasks, like *Delete*, and links every predecessor from outside the phase to every successor outside the phase. Only the summary row removes just the summary task: its subtasks move up one level, into its place, and its own relations move to the first and last subtasks, with their type and lag. Where: [Scheduling](settings://dissolveSummaryMode). See [Selecting, deleting and undoing tasks](docs://howto-taken-selecteren-verwijderen).

## House style

**Default house style** — *Company*, *Address*, *Postal code*, *Town*, *Country (address)*, *Phone*, *E-mail*, *Website* and *Logo*. Default: empty. Effect: every new project on this device gets a copy. After that the house style belongs to the project and travels with the file; a change here does not change existing projects. If the app runs embedded in a website, that website keeps the default, like your other settings. Where: [House style](settings://houseStyle). See [Setting up a house style](docs://howto-huisstijl-instellen).

## Notices

**Show an explanation after opening** — one checkbox per format: *Primavera file (.xer)*, *MS Project file (.mpp)*, *MS Project XML*, *Primavera P6 XML* and *CSV file*. Default: all on. Effect: on shows a window with a short explanation of the format after you open such a file: what the app took over, what it did not, and how saving and writing back work. *Don't show again for …* in that window clears the checkbox here; here you turn it back on. An IFC file, an example and a project that an MCP client or an extension opens never get this explanation. Where: [Notices](settings://formatNotices). See [Opening and saving a file](docs://howto-bestand-openen-en-opslaan).

## Advanced

**Allow MCP connection** — lets an MCP client work with your schedule. Default: off. Effect: on shows the *MCP* tab with the MCP bridge, so an MCP client can work with your schedule over the Model Context Protocol. Off hides the tab and stops the bridge. Where: [Advanced](settings://aiMode). See [Connecting an MCP client](docs://howto-ai-assistent-koppelen).

**Start bridge automatically** — starts the MCP bridge when the app starts. Can only be switched on when *Allow MCP connection* is on. Default: off. Effect: the bridge is live straight away, so an MCP client can connect without you first opening the *MCP* tab. This only works in the desktop app, and once per start: if you switch the bridge off yourself afterwards, it does not start again. Where: [Advanced](settings://aiAutostart).

**Enable debug terminal** — a log panel for troubleshooting. Default: off. Effect: on puts a terminal button in the status bar, which shows or hides the log panel. Off closes the panel. Where: [Advanced](settings://debugTerminal).

**Show classic view buttons** — a replaced feature, marked *Legacy*. Default: off. Effect: on puts a group *Display* back on the *View* tab with the separate buttons *Columns…*, *Filter…*, *Group…* and *Sort…*. They have been replaced by the plus in the table header, the layout buttons and the layout window. Where: [Advanced](settings://classicViewControls).

## About

**Version** — the version number of the app, with two buttons. *Check for updates* opens the update window. *What's new* shows the news of the current version. Where: [About](settings://version).

An automatically detected update waits until the welcome screens and any active tutorial guide have closed. You can still check manually using the button.

**Experimental** — click the version number repeatedly for 5 seconds to show this hidden section under *Version*. Every experimental feature has a toggle and is off by default. The app remembers your choices on this device. *Hide* hides the section and keeps the choices. Where: [About](settings://experimental).

**Open IFC with a building model** — in the *Experimental* section. When on, also opens IFC files with a building model or data from other programs. If such a file is larger than 150 MB, it opens with a warning without a timer (it does not disappear after 5 seconds like an ordinary info): saving can fail because memory runs out, and recent changes can then be lost. Above 300 MB such a file does not open, with a message. A schedule without a building model and without data from other programs gets no such warning, and neither does an IFC2X3 file without a building model: it opens as a schedule, with a message that the data from other programs is not included when saving. Saving keeps the building model: in the desktop app, Save writes over the opened file itself if it is in your home folder. Save As writes to a new name, or replaces another existing file in your home folder in the same way when you choose and confirm it in your computer's dialog, also when that file itself contains a building model or data from another program. A schedule without a building model can do this too, and Ctrl+S on a new document without a file does the same. The app does not replace a file it cannot read or a file with a second name (a link). Just before replacing, the app compares the file with the version it read after your choice: if it changed, saving stops and the file stays as it is. If the version the app moved aside turns out to be different after all, the app keeps it as a separate copy next to the file, with a message. A readable file that is not IFC counts as an ordinary file. The desktop app always refuses a file that is open in another tab for *Save As* and *Export*, also for a schedule without a building model. *Export* → IFC of a schedule with a building model replaces, in the desktop app, an existing file you choose and confirm in the dialog in the same way; your schedule and its save target are kept. *Export* does not replace the schedule's own file: use *Save* for that. A schedule without a building model does not export over a file with a building model. If you switch this setting while an MCP client is connected, have it refresh its tool list or connect again; otherwise it may still use the old description of the export. If another program changed the file in the meantime, saving stops or the app keeps that version as a separate copy next to the file; only a change at exactly the same moment can still be lost. You can save your own schedule file without foreign content, even when you have not changed a task. AutoSave also works for such a file, on its own rhythm: after 30 seconds of rest, and at most 5 minutes after your first change (see [Turning on AutoSave](docs://howto-automatisch-opslaan)). If you open an IFC file that is already open in a tab, the app goes to that tab; that tab keeps its content. If the file has changed in the meantime, a strip above that tab says so. If the app does not know which version the tab has, the file opens in a new tab (see [Opening and saving a file](docs://howto-bestand-openen-en-opslaan)). If another program linked a task to building elements, the *Properties* panel shows how many (see [Task dialog and properties panel](docs://ref-taak-eigenschappen)).

**Start tour** — the introductory tour again. Effect: closes the *App settings* window and starts the tour from the first step. Where: [About](settings://tour).

**Statistics…** — how often the app has been downloaded. Effect: opens the window *Download statistics* with public figures from GitHub Releases; nothing is collected from you. It is a button, not a setting. Where: [About](settings://stats). In the window:

- *Downloads per operating system* — per system the columns *Downloads*, *Installers* (what a person downloads) and *Updates* (what the updater in the app fetches), with a *Total*. On Linux the two cannot be separated: the updater fetches the same `.deb`, `.rpm` or `.AppImage` file that people also download by hand, so there only the snap file counts as an installer. Below it *Update checks from the app*: how often the updater in an installed app has fetched the version file from GitHub to look for a new version. Those are checks, not installs.
- *Per release* — the same downloads per version, with the date; first the six newest, with *Show all … releases* for the rest.
- *Source* — the date of the figures (GitHub Releases, updated weekly) and *Refresh now*. The app keeps fetched figures for half an hour. If fetching fails, the window says so. Installs via the Snap Store do not go through GitHub and are missing.

**Benchmark…** — measures the performance of the scheduling engine. Effect: opens a window in which you have a test schedule of a chosen size generated and the core phases measured. Your open project is left untouched. It is a button, not a setting: there is nothing to remember. Where: [About](settings://benchmark).

## Remembered display choices outside the panel

The app also keeps these choices on this device, but you set them at the item itself, not in the settings panel.

**Baseline overlay** — the active baseline as a narrow strip under the task bar. Which baselines are also in the strip belongs to the project, not to this device. Default: on. Where: *View › Baselines & progress › Baseline overlay*.

**Progress line** — the zigzag line of progress at the status date. Default: on. Effect: the line only appears when the project has a status date, and then replaces the separate status date line. Where: *View › Baselines & progress › Progress line*.

**Status date line** — a dotted line at the status date. Default: on. Effect: if the progress line is on, it draws the marking itself. Where: *View › Baselines & progress › Status date line*.

**Resource accent** — a thin stripe in the resource colour under the task bar. Default: off. Where: *View › Bars › Resource accent*.

**Float band** — the float as a band behind non-critical bars; not for completed tasks. Default: on. Where: *View › Bars › Float band*.

**Dates beside bars** — one label per bar with the name and the dates (*name | start to finish*), in the date notation; inside the bar if it fits completely, otherwise to the right of it. Default: off. Where: *View › Bars › Dates beside bars*.

**Bar colors** — what the colour of a bar depends on. Choose from *Critical path*, *Per task — automatic*, *By WBS level* and *By category*. Default: *Critical path*. In it, critical bars are red by default, near-critical amber and the others blue. Effect: the Gantt on screen. The report has its own bar colours; only with *As in the view* does it follow this choice. Where: *View › Bars › Bar colors*.

**Histogram** — the histogram strip under the Gantt. Default: off. Where: *Resources › Histogram › Histogram*, *View › Panels › Histogram* or Ctrl+Shift+H. You set the height of the strip (default 160 pixels, between 80 and 480) by dragging its edge.

**Mini-map** — an overview map of the timeline. Default: off. Where: *View › Presentation › Mini-map*.

**Collapse the ribbon** — a compact ribbon. Default: off. Where: the arrow button at the bottom right of the ribbon.

**Width of the task table** — default 350 pixels, between 150 and 800. You set it by dragging the divider next to the table, or with left arrow and right arrow when the divider has focus.

**Width of the right panel** — default 280 pixels, between 200 and 900. You set it by dragging the edge of the panel.

**Height of *Properties* and *Warnings* in the right panel** — default 240 and 220 pixels, between 120 and 2000. *Properties* has that height when the resource list is open too. You set the height with the drag handle between the sections. The app does not remember whether the sections are open or closed.

**Also remembered, described elsewhere** — the columns of the table ([Adjusting table columns](docs://howto-tabelkolommen-aanpassen)), your layouts ([Creating and using a layout](docs://howto-layouts-gebruiken)), the report options ([Report types](docs://ref-rapporttypes)), your own calculation profile templates ([Calculation options and conventions](docs://ref-rekenopties-en-conventies)) and the *Documentation language* of Help (*File › Help*) are also kept by the app on this device, not in the project file.

## See also

- [Calculation options and conventions](docs://ref-rekenopties-en-conventies): the options that belong to a project.
- [Plan a task in hours](docs://howto-taak-in-uren-plannen): duration and the unit selector.
- [Choosing a task type](docs://howto-werkregel-kiezen): what *Use task types* makes visible.
- [Keyboard shortcuts](docs://ref-sneltoetsen): all keys of the app, including those for zooming and scrolling.
